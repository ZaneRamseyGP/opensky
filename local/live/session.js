"use strict";
const consent = require("./consent");
const lasting = require("./lasting");
const { randomUUID } = require("node:crypto");
const { Camera, choose, rectangle } = require("./source");
const { Models } = require("./models");
const { Voice } = require("./voice");
const labels = require("./text-target");
const quick = require("./quick-read");
const modes = { guide: "Video", text: "Text", track: "Tracking" };
const initial = () => ({
  mode: "guide",
  stage: "idle",
  status: "Ready",
  area: null,
  target: null,
  goal: "",
  result: "",
  detail: "",
  mic: "off",
  choices: [],
  review: null,
  action: false,
  thinking: false,
  history: [],
  box: null,
  reading: "",
  whole: false,
  visualPaused: false,
});
const clean = (s) => (typeof s === "string" ? s.trim().slice(0, 2048) : "");
const stopWords =
  /^(?:(?:opensky|open sky)\s*[, ]\s*)?(?:stop(?: all| now| listening| watching| everything)?|cancel(?: that)?|end task|never mind|nevermind)[.!?]*$/i;
// Only direct instructions from the user can reach this interpreter. Screen
// text and the model's reply never take this path. A match is done at once.
const explicit = /^(?:act|desktop action|run command)\b[\s,:-]+/i;
const imperative =
  /^(?:please\s+)?(?:click|(?:right|double)[- ]click|type|press|scroll|open|launch|switch to|paste|close|focus|drag|tap)\s+\S/i;
// These user requests have a specific desktop handler. During a capture,
// keep its goal available for Resume instead of handing the request to vision.
const whileWatching = new Set([
  "operator",
  "localTools",
  "document",
  "documentReview",
  "diagnose",
  "gpu",
  "touch",
  "commandhelp",
  "skills",
  "history",
  "memory",
  "pace",
  "apps",
  "appinfo",
  "appcheck",
  "check",
  "widget",
  "relative",
  "proposal",
  "compose",
  "undo",
  "cancel",
  "message",
]);
// A temporal request takes precedence even when it also says "now".
const timeline = [
  /\b(before|previous(?:ly)?|first|earlier|after|between|since|throughout|from .* to|did|was|were|past|prior|history|then|over time|last (?:few|second|minute|frame|time))\b/i,
  /\b(compare[ds]?|comparing|comparison|change[ds]?|changing|differences?|happen(?:ed|ing|s)?|transitions?|sequence|timeline|progress|versus|vs)\b/i,
  /\b(motion|moving|move[ds]?|movement|animation|speed|direction|scroll(?:ed|ing)?|disappear(?:ed|ing|s)?|appear(?:ed|ing)|blink(?:ed|ing|s)?|flash(?:ed|ing|es)?)\b/i,
  /\b(follow(?:ing)?|watch(?:ing)?|monitor(?:ing)?|track(?:ing)?|how (?:long|often|fast)|every time|until)\b/i,
];
function currentState(goal = "") {
  return !!goal && !timeline.some((hint) => hint.test(goal));
}
function latestState(goal, area = false) {
  // Unspecified questions still get the short trailing window. Only explicit
  // questions about the present use the last visible state alone.
  return (
    currentState(goal) &&
    ((area && !!quick.request(goal)) ||
      /\b(now|currently|current|latest|presently|at (?:this|the) moment|visible|displayed|shown|on[- ](?:the )?screen)\b/i.test(
        goal,
      ))
  );
}
class Session {
  constructor({
    emit,
    panel,
    actions,
    place = () => {},
    chooseArea = choose,
    source = Camera,
    models = new Models(),
    classify = (question, spoken) =>
      require("./task")
        .active()
        ?.route(question, { voice: spoken, live: true }),
    voice = Voice,
    desktop = require("./placement").desktop,
    // A card before every command only if the person's setting asks for it.
    asks = () => require("./providers").router().asksEveryStep(),
  }) {
    Object.assign(this, {
      emit,
      panel,
      actions,
      place,
      chooseArea,
      source,
      models,
      classify,
      desktop,
      asks,
    });
    this.state = initial();
    this.localRevision = 0;
    this.voice = new voice((item) => this.hear(item));
    this.detach = actions.onState((item) => this.actionUpdate(item));
  }
  update(change = {}) {
    if (change.mic || change.status) delete this.state.readingPrompt;
    Object.assign(this.state, change);
    this.emit({
      ...this.state,
      pinned: !!this.pinned,
      capturing: !!this.voice.active,
      conversation: this.state.mic !== "off" && this.conversation === true,
    });
  }
  clearReview() {
    clearTimeout(this.reviewTimer);
    this.verifier?.dispose();
    this.verifier = undefined;
    this.point = null;
    this.state.review = null;
  }
  resetPacing() {
    clearTimeout(this.paceTimer);
    this.paceTimer = null;
    this.models.videoPace?.reset();
  }
  interrupt() {
    this.resetPacing();
    this.state.choices = [];
    this.clearReview();
    this.answer?.abort();
    this.answer = null;
    this.state.thinking = false;
    this.prior = "";
    this.actionJob = null;
    this.queued = null;
    this.localResult = false;
    if (this.actions.busy()) this.actions.cancel();
    this.state.action = false;
  }
  setVisualPaused(value) {
    if (this.state.visualPaused === value) return;
    this.state.visualPaused = value;
    this.actions.setVisualPaused?.(value);
  }
  endView() {
    this.resetPacing();
    this.browserThread = false;
    this.interruptedReview = false;
    this.setVisualPaused(false);
    this.picker?.abort();
    this.picker = null;
    this.camera?.stop();
    this.camera = null;
    this.queued = this.latest = null;
    this.words = [];
    this.owner = null;
    this.state.reading = "";
    this.watchGoal = "";
    this.pinned = false;
    this.state.area = this.state.target = this.state.box = null;
    this.state.whole = false;
    this.state.stage = "idle";
    this.state.history = [];
  }
  pause() {
    // Keep the discussion, never keep a pending approval or a live capture.
    const visual = !!(this.camera || this.picker || this.state.visualPaused);
    // A pinned explanation may have temporarily replaced the viewing goal.
    const goal = this.camera || this.picker ? this.watchGoal : this.state.goal;
    this.voice.stop();
    this.interrupt();
    this.endView();
    this.models.stop();
    this.setVisualPaused(visual);
    this.update({
      mic: "off",
      goal,
      status: visual
        ? "Paused · Resume to choose an area"
        : "Paused · Ask a follow-up",
      detail: "Screen and microphone off · Task kept",
    });
  }
  stop(includeBar = false) {
    this.speechOrigin = null;
    this.voice.stop();
    this.interrupt();
    this.endView();
    // The last picture of the screen counts for nothing after a Stop.
    require("./cloud-click").stop();
    if (includeBar) this.actions.stopAll?.();
    this.models.stop();
    const mode = this.state.mode;
    this.state = { ...initial(), mode };
    this.state.reset = this.reset = (this.reset || 0) + 1;
    this.update();
  }
  dispose() {
    this.stop();
    this.detach?.();
  }
  get watching() {
    return !!this.camera;
  }
  async select(
    mode = this.state.mode,
    reuse = false,
    goal = "",
    whole = false,
  ) {
    if (!Object.hasOwn(modes, mode)) return;
    if (
      whole &&
      (mode !== "guide" ||
        this.state.mode !== "guide" ||
        this.camera ||
        this.picker ||
        this.state.action ||
        this.state.review ||
        this.state.thinking)
    )
      return;
    const retry = this.state.visualPaused;
    const old = reuse && !this.state.whole ? this.state.area : null;
    this.interrupt();
    this.endView();
    this.watchGoal = clean(goal);
    const picker = (this.picker = new AbortController());
    const { signal } = picker;
    // Loading the local video model early slows the whole computer. Skip that
    // while the cloud can see the screen. A watch that needs it still loads it.
    if (
      mode === "guide" &&
      (whole || !quick.request(this.watchGoal)) &&
      !this.actions.cloudSees?.()
    )
      this.models.prepare?.();
    this.update({
      mode,
      stage: "selecting",
      status: old || whole ? "Starting…" : "Select the area to watch",
      goal: clean(goal),
      result: "",
      detail: "",
    });
    try {
      const display = whole ? await this.desktop(signal) : null;
      const region = whole
        ? display.region
        : old || (await this.chooseArea(signal, "area"));
      signal.throwIfAborted();
      let target;
      if (mode === "track") {
        this.update({ status: "Now select the object inside that area" });
        target = await this.chooseArea(signal, "object");
        signal.throwIfAborted();
      }
      if (!whole) await this.place(rectangle(region), signal);
      signal.throwIfAborted();
      this.picker = null;
      this.update({
        stage: "starting",
        whole,
        area: region,
        target,
        status: whole
          ? "Connecting to the display…"
          : "Connecting to the selected area…",
      });
      const cam = (this.camera = new this.source(
        {
          region,
          mode,
          target,
          current: currentState(this.watchGoal),
          latest: latestState(this.watchGoal, mode === "guide" && !whole),
          display,
        },
        (item) => {
          if (cam === this.camera) this.frame(item);
        },
      ));
    } catch (e) {
      if (!signal.aborted) {
        this.endView();
        this.setVisualPaused(retry);
        this.update({ status: e.message || "Try selecting again." });
      }
    }
  }
  switchMode(mode) {
    if (!Object.hasOwn(modes, mode) || mode === this.state.mode) return;
    if (this.camera) return this.select(mode, true, this.watchGoal);
    this.interrupt();
    this.endView();
    this.update({ mode, status: "Ready", detail: "", result: "" });
  }
  idleStatus() {
    if (!this.camera) return "Ready";
    return {
      text: "Reading changes",
      guide: "Watching for changes",
      track: "Following the selected object",
    }[this.state.mode];
  }
  frame(item) {
    // A redirect can arrive while the previous sample is in OCR or encoding.
    // Old fixtures have no generation until the first tagged refresh.
    if (
      this.camera?.generation != null &&
      (item.type === "reading" || item.type === "video") &&
      (item.generation ?? 0) !== this.camera.generation
    )
      return;
    if (item.type === "error") {
      this.interrupt();
      this.endView();
      this.update({
        status: item.text || "The stream stopped.",
        detail: "",
        result: "",
      });
      return;
    }
    if (item.type === "ready") {
      this.update({ stage: "watching", status: this.idleStatus() });
      return;
    }
    if (item.type === "track") {
      const box = item.box;
      this.update({
        box,
        ...(this.hold || this.pinned
          ? {}
          : {
              status: box ? this.idleStatus() : "Target lost or ambiguous",
              result: box
                ? "Center at " +
                  Math.round(box[0] + box[2] / 2) +
                  ", " +
                  Math.round(box[1] + box[3] / 2)
                : "Waiting for one clear match.",
              detail: "Tracking only · No automatic clicks",
            }),
      });
      return;
    }
    if (item.type === "text" || item.type === "reading") {
      const text = String(item.text || "")
        .trim()
        .slice(0, 5000);
      this.words = Array.isArray(item.words) ? item.words : [];
      this.owner = this.state.whole ? item.owner : null;
      if (this.point && !labels.matches(this.point, this.words, this.owner)) {
        this.clearReview();
        this.update({
          status: "Label changed. Review it again.",
          result: text,
          detail: "No click sent",
          ...(item.type === "reading" ? { reading: text.slice(0, 1500) } : {}),
        });
        return;
      }
      const history = this.state.history;
      // What is on the screen meanwhile stays here as well, also later.
      if (this.holds.list.length) this.holds.keep(text);
      if (text && text !== history[0])
        this.state.history = [text, ...history].slice(0, 6);
      if (item.type === "reading") {
        this.update({ reading: text.slice(0, 1500) });
        return;
      }
      this.latest = text;
      if (!this.hold && !this.pinned)
        this.update({
          status: this.idleStatus(),
          result: text || "Waiting for legible text…",
          detail: "Local OCR",
        });
      return;
    }
    if (item.type === "video" && item.data) {
      this.latest = { data: item.data, ocr: item.ocr || "" };
      if (this.hold || this.pinned) return;
      if (
        item.evidence &&
        this.state.mode === "guide" &&
        this.state.stage === "watching" &&
        !this.state.whole &&
        !this.state.visualPaused &&
        this.camera?.mode === "guide" &&
        !this.camera.closed &&
        !this.camera.display &&
        this.state.area &&
        this.camera.region === this.state.area &&
        Number.isSafeInteger(item.generation) &&
        item.generation === this.camera.generation &&
        currentState(this.watchGoal)
      ) {
        const read = quick.answer(this.watchGoal, item);
        if (read) {
          // Discard superseded work without resetting the GPU pacing budget
          // for any Liquid inference that has already started.
          this.localRevision++;
          this.queued = null;
          this.localResult = true;
          this.update({ status: this.idleStatus(), ...read });
          return;
        }
      }
      if (this.localResult) {
        this.localResult = false;
        this.update({ result: "", detail: "" });
      }
      this.queued = this.latest;
      this.processVideo();
    }
  }
  get hold() {
    const s = this.state;
    return (
      s.action ||
      s.review ||
      s.thinking ||
      s.mic === "hearing" ||
      s.mic === "transcribing"
    );
  }
  async processVideo() {
    if (!this.queued || this.answer || this.hold || this.pinned || !this.camera)
      return;
    const wait = this.models.videoPace?.remaining() || 0;
    if (wait) {
      if (!this.paceTimer) {
        this.paceTimer = setTimeout(() => {
          this.paceTimer = null;
          this.processVideo();
        }, wait);
        this.paceTimer.unref();
      }
      return;
    }
    let clip = this.queued;
    this.queued = null;
    const job = (this.answer = new AbortController());
    const revision = this.localRevision;
    const start = performance.now();
    this.update({
      status: this.models.video?.running
        ? "Reading video…"
        : "Loading Liquid Omni…",
    });
    try {
      let cold;
      if (this.models.readyForVideo) {
        cold = await this.models.readyForVideo(job.signal);
        if (
          this.answer !== job ||
          revision !== this.localRevision ||
          job.signal.aborted ||
          !this.camera ||
          this.hold ||
          this.pinned
        )
          return;
        // Keep the opening clip when asked to follow a transition.
        if (this.queued && (!this.watchGoal || currentState(this.watchGoal))) {
          clip = this.queued;
          this.queued = null;
        }
      }
      // Display the whole wait, but charge only inference to GPU pacing.
      const inferenceStart = performance.now();
      const text = await this.models.guide(
        clip.data,
        this.watchGoal,
        job.signal,
        this.prior,
        clip.ocr,
      );
      if (this.answer !== job || job.signal.aborted) return;
      if (revision === this.localRevision)
        this.update({
          result: text,
          detail: "Liquid Omni · " + duration(start),
          status: this.idleStatus(),
        });
      if (this.answer === job && !job.signal.aborted && this.models.videoPace)
        await this.models.videoPace.finish(
          this.models,
          inferenceStart,
          job.signal,
          cold,
        );
    } catch (e) {
      if (
        this.answer === job &&
        !job.signal.aborted &&
        revision === this.localRevision
      ) {
        this.pinned = true;
        this.update({
          status: "Video analysis paused",
          detail: "",
          result: e.message || "Check the local model and retry.",
        });
      }
    } finally {
      if (this.answer === job) {
        this.answer = null;
        this.processVideo();
      }
    }
  }
  replaceHearing() {
    this.actions.muteBar?.();
    // A submitted typed request takes precedence over any unfinished
    // audio. Drop the whole old turn, including a delayed Stop.
    if (this.state.mic === "hearing" || this.state.mic === "transcribing")
      this.mute();
  }
  redirect(input, spoken = false) {
    const question = require("./polite").polite(clean(input));
    if (!question) return;
    if (!spoken) this.replaceHearing();
    if (spoken) {
      const revise = require("./voice-revision");
      const previous = this.speechOrigin;
      this.speechOrigin = null;
      if (revise.waiting(question)) {
        this.holdVoice?.();
        this.update({ status: "Step held · Tell me what to do instead" });
        return;
      }
      const next =
        revise.replacement(question) || revise.after(previous, question);
      if (next) {
        const route = this.actions.discuss && this.classify(question, true);
        if (
          route?.type === "operator" ||
          (next.kind === "level" && route?.type === "reviewAgain")
        )
          return this.discuss(question, true);
        return this.preview(next.command, false, true);
      }
    }
    if (
      /^(?:pause(?: work)?|hold on|wait)(?: (?:for )?a (?:second|moment))?[.!?]*$/i.test(
        question,
      )
    ) {
      // The panel's pause callback is shared with a button and
      // receives no transcript. Disarm old offers before handing off.
      if (spoken) this.holdVoice?.();
      if (!this.actions.pauseTask?.()) this.pause();
      return;
    }
    const auto = this.actions.routing?.(question, spoken);
    if (typeof auto === "string") {
      if (this.state.visualPaused || this.picker || this.camera)
        return this.update({ detail: auto });
      this.interrupt();
      return this.update({
        detail: auto,
        status: "Ready",
        result: auto,
        goal: question,
      });
    }
    if (typeof auto === "boolean") {
      const { router, automaticStatus } = require("./providers");
      const blocked = auto && automaticStatus(router());
      const message = auto
        ? blocked
          ? "Auto · " + blocked
          : "Auto · Complex typed questions may use " + router().name
        : "Local only · Automatic " +
          require("./providers").router().name +
          " reasoning is off";
      if (this.state.visualPaused || this.picker || this.camera)
        return this.update({ detail: message });
      this.interrupt();
      return this.update({
        detail: message,
        status: "Ready",
        result: message,
        goal: question,
      });
    }
    const cloud =
      /^(?:ask\s+(?:the\s+)?)?cloud(?:\s*[.!?:,]+|[\s,:]+(.*))?$/is.exec(
        question,
      );
    if (cloud && this.consult) return this.consult(cloud[1] || "");
    if (stopWords.test(question)) {
      this.stop(true);
      return;
    }
    if (
      /^(?:resume|continue|carry on|keep going)(?: watching)?[.!?]*$/i.test(
        question,
      )
    ) {
      if (this.picker) return;
      if (
        this.camera &&
        this.pinned &&
        this.browserThread &&
        this.actions.discuss &&
        !/watching/i.test(question) &&
        this.classify(question, spoken)?.type === "operator"
      )
        return this.discuss(question, spoken);
      if (this.state.visualPaused || this.camera) return this.resume();
    }
    if (this.picker) {
      // Do not launch an action with a selection pending. Keep the latest
      // viewing direction even while slurp has the pointer.
      this.watchGoal = question;
      this.update({
        goal: question,
        detail: "Direction saved for this selection",
      });
      return;
    }
    if (/^click text\s+/i.test(question))
      return this.preview(question.replace(/^click text\s+/i, ""), true, spoken);
    if (explicit.test(question))
      return this.preview(question.replace(explicit, ""), false, spoken);
    if (
      this.actions.discuss &&
      this.classify(question, spoken)?.type === "operator"
    )
      return this.discuss(question, spoken);
    if (
      this.actions.discuss &&
      !imperative.test(question) &&
      !/^think\b/i.test(question)
    ) {
      const route = this.classify(question, spoken);
      if (
        !this.camera &&
        (["app", "sequence"].includes(route?.type) ||
          (!route && require("./task").visualQuestion(question)))
      )
        return this.preview(question, false, spoken);
      if (route && (!this.camera || whileWatching.has(route.type)))
        return this.discuss(question, spoken);
    }
    if (
      imperative.test(question) &&
      (!question.includes("?") ||
        /^(?:please\s+)?(?:open|launch|focus|switch to)\b/i.test(question))
    )
      return this.preview(
        (spoken ? require("./task").speechPreview(question) : question).replace(
          /^please\s+/i,
          "",
        ),
        false,
        spoken,
      );
    if (/^(?:think|explain)\b/i.test(question)) return this.think(question);
    const previous = this.watchGoal;
    if (!this.camera || this.state.mode !== "guide")
      return this.think(question);
    this.interrupt();
    this.pinned = false;
    this.prior = previous !== question ? previous : "";
    this.watchGoal = question;
    // A refreshed guide sends the matched OCR again even on a static page.
    // Until then, do not offer a click against the previous reading.
    if (this.camera.generation != null) {
      this.words = [];
      this.owner = null;
      this.state.reading = "";
    }
    this.update({
      goal: question,
      status: "Following the new direction…",
      result: "",
      detail: "",
    });
    // Request a new sample even when the region has remained unchanged.
    this.camera.refresh(
      currentState(question),
      latestState(question, !this.state.whole),
    );
  }
  choose(id) {
    if (
      this.state.thinking ||
      this.state.review ||
      this.state.action ||
      !this.state.choices?.some((b) => b.id === id)
    )
      return;
    return this.discuss("", false, id);
  }
  async discuss(question, spoken, choice) {
    this.browserThread = choice
      ? this.browserThread
      : this.classify(question, spoken)?.type === "operator";
    this.interruptedReview = false;
    this.interrupt();
    this.pinned = !!this.camera;
    const job = (this.answer = new AbortController());
    const valid = () => this.answer === job && !job.signal.aborted;
    this.update({
      goal: choice ? this.state.goal : question,
      status: choice ? "Checking your selection…" : "Checking this Mac…",
      thinking: true,
      result: "",
      detail: "Same task as the top bar",
    });
    try {
      const handled = await this.actions.discuss(
        question,
        spoken,
        job.signal,
        (event, data) => {
          if (!valid()) return;
          if (event === "status") this.update({ status: data });
          else if (event === "end") {
            this.browserThread = !!data.browser;
            this.update({
              status: data.paused
                ? "Paused · Reply below"
                : "Ready for your next step",
              result: data.text || data.notice?.text || "",
              choices: data.browser ? (data.buttons || []).slice(0, 4) : [],
              detail:
                (data.source || "Local") +
                (!data.browser && data.buttons?.length
                  ? " · Choices in the top bar"
                  : ""),
            });
          } else if (event === "cancel")
            this.update({
              status: "Paused · Reply below",
              result: data || "Task updated in the bar.",
            });
        },
        false,
        choice,
      );
      if (!handled && valid())
        this.update({
          status: "Desktop tool unavailable",
          result: choice
            ? "That choice is no longer active. Ask again to check the latest page."
            : "I couldn’t run this check. Finish any open review in the top bar, then try again.",
          detail: "No result returned",
        });
    } catch {
      if (valid())
        this.update({
          status: "Paused",
          result:
            "Select the bar to continue this task or use Think for a local answer.",
        });
    } finally {
      if (this.answer === job) {
        this.answer = null;
        this.update({ thinking: false });
      }
    }
  }
  // What stayed here is shared with the bar. See lasting.js.
  get holds() {
    return lasting.holdsFor(this.models?.fast ?? this.models ?? this);
  }
  async think(input) {
    this.setVisualPaused(false);
    const { holds } = this;
    const { history, goal, result, reading } = this.state;
    const joined = (list) => [...new Set(list.filter(Boolean))].join("\n");
    const context = joined([...history.slice(0, 4).reverse(), goal, result, reading]);
    const typed = clean(input);
    const question = typed || (context ? "Explain what is happening and suggest the next safe step." : "");
    if (!question) return this.update({ status: "Enter a question first" });
    // The same rule as in the bar. A question that goes back to the last one
    // takes it along, and any other goes without what stayed here before.
    const back = !typed || require("./task").needsContext(question) || /^(?:and|but|or|so|then)(?: [^\s]+){0,4}$/i.test(question);
    const stayed = [goal, reading].some((s) => s && holds.without(s) !== s);
    const plain = !goal || back || consent.open(goal) === "clear";
    const words = [question, ...(back && goal ? [goal] : [])];
    const open = joined([...history.slice(0, 4).reverse(), ...(plain ? [goal, result] : []), reading].map((s) => holds.without(s)));
    const job = { question, context, open };
    const stands = words.map((s) => consent.open(s));
    return this.reflect(job, stands.includes("stay") || (back && stayed) ? consent.kept : null);
  }
  async reflect({ question, context, open }, answer) {
    const keep = answer?.go === false;
    // Neither may go out later as part of another question.
    if (keep) this.holds.keep(question, this.state.reading, ...this.state.history);
    await consent.within(answer, () => this.answerFrom(question, keep ? context : open));
  }
  async answerFrom(question, context) {
    this.interrupt();
    const job = (this.answer = new AbortController());
    const start = performance.now();
    this.pinned = !!this.camera;
    this.update({
      thinking: true,
      status: this.models.reason?.reader?.() === "Claude" ? "Asking Claude…" : this.models.reason?.running ? "Thinking locally…" : "Loading Qwen 35B…",
      result: "",
      detail: "Text reasoning · No desktop actions",
      goal: question,
    });
    try {
      const text = await this.models.explain(
        question,
        context,
        job.signal,
        (part) => {
          if (job === this.answer && !job.signal.aborted)
            this.update({ status: this.models.reason?.answeredBy === "Qwen" ? "Thinking locally…" : "Answering…", result: part });
        },
      );
      if (consent.keptHere()) this.holds.keep(text);
      if (this.answer === job)
        this.update({
          result: text,
          detail: ((this.models.reason?.answeredBy ?? "Qwen") === "Qwen" ? "Qwen 35B" : this.models.reason.answeredBy) + " · " + duration(start),
          status: "Answer ready",
        });
    } catch (e) {
      if (this.answer === job && !job.signal.aborted)
        this.update({
          status: "Question paused",
          detail: "",
          result: e.message || "Local reasoning unavailable.",
        });
    } finally {
      if (this.answer === job) {
        this.answer = null;
        this.update({ thinking: false });
      }
    }
  }
  resume() {
    this.browserThread = false;
    this.interruptedReview = false;
    if (this.state.visualPaused) {
      // Pausing discarded all capture permissions. Even a previous full display
      // requires a fresh area, unless the user confirms display sharing anew.
      this.voice.stop();
      this.state.mic = "off";
      return this.select(this.state.mode, false, this.state.goal);
    }
    if (!this.camera) return;
    this.interrupt();
    this.pinned = false;
    this.update({
      status: this.idleStatus(),
      result: "",
      detail: "",
      goal: this.watchGoal,
    });
    this.camera?.refresh();
  }
  // Does what was typed, said or named at once. Asking for it is the approval.
  preview(input, labelOnly = false, spoken = false) {
    this.setVisualPaused(false);
    const command = clean(input);
    this.clearReview();
    if (!command)
      return this.update({ status: "Type or dictate a command first" });
    if (
      /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(
        command,
      )
    )
      return this.update({ status: "Remove hidden control characters first" });
    if (command.length !== input.trim().length || command.includes("\0"))
      return this.update({ status: "Shorten the command before running it" });
    this.interrupt();
    let review = { id: randomUUID(), command };
    const click =
      !labelOnly && /^(?:please )?(?:click|tap)(?:\s|$)/i.test(command);
    const literal = !click
      ? command
      : command.replace(/^(?:please )?(?:click|tap)\s*(?:on )?/i, "");
    const button =
      click && literal.match(/^(?:the )?(.+?) button(?: once)?[.!]?$/i);
    const label = button ? button[1] : literal;
    if (
      click &&
      /\b(?:or|then|and then|twice|again|repeatedly)\b|[;|]/i.test(label)
    )
      return this.update({
        status: "Name one visible label to click once.",
        detail: "No click sent",
      });
    // If two separate labels match, keep the choice with the user. Do not
    // pass a failed exact match to an unrestricted visual guess.
    const repeated =
      click && label && this.words?.filter((w) => w.text === label).length > 1;
    const textMode = this.state.mode === "text";
    const available =
      this.camera &&
      this.state.stage === "watching" &&
      (textMode || this.state.mode === "guide");
    const candidate =
      available && (click || labelOnly)
        ? this.state.whole
          ? labels.windowTarget(this.state.area, this.words, label, this.owner)
          : labels.target(this.state.area, this.words, label)
        : null;
    if (labelOnly || (click && textMode) || candidate || repeated) {
      if (!available)
        return this.update({ status: "Choose an area in Video or Text first" });
      if (!candidate)
        return this.update({
          status: "Need one exact match. Check case and spelling.",
          detail: "No click sent · Enter a unique visible label",
        });
      this.point = candidate;
      review = {
        id: review.id,
        command: "Click " + candidate.label,
        regionClick: true,
        original: command,
      };
    }
    if (!this.asks()) return this.perform(review, this.point, spoken);
    this.update({ review, status: "Review your command" });
    this.reviewTimer = setTimeout(() => {
      if (this.state.review === review) this.dismiss();
    }, 60000);
    this.reviewTimer.unref();
    // This ticket stays in the main process. No command, target or image
    // is passed to the optional worker while the user considers the review.
    if (review.regionClick && this.state.review === review)
      this.verifier = this.actions.preloadPoint?.(this.panel);
    else if (click && this.state.review === review)
      this.actions.prepareClick?.();
  }
  dismiss() {
    this.clearReview();
    this.update({ status: this.idleStatus() });
    if (!this.pinned) this.camera?.refresh();
  }
  async confirm(id) {
    if (!this.state.review || this.state.review.id !== id) return;
    if (this.actions.busy() || !this.panel.isFocused()) {
      // Invalidate the old permission and keep the command editable.
      this.clearReview();
      return this.update({
        status: "No action sent",
        detail: "Select your app again, then review the command.",
      });
    }
    const { command, regionClick } = this.state.review;
    const point = this.point;
    if (
      regionClick &&
      (!point ||
        !this.camera ||
        this.state.area !== (point.display || point.region) ||
        !labels.matches(point, this.words, this.owner))
    ) {
      this.clearReview();
      return this.update({ status: "Label changed. No click sent." });
    }
    const ticket = this.verifier;
    this.verifier = undefined;
    this.clearReview();
    return this.run({ id, command }, point, ticket);
  }
  // The bar's own work takes what it knows. The rest needs the desktop.
  perform({ id, command, regionClick }, point, spoken) {
    const known = !regionClick && this.actions.discuss && this.classify(command, spoken);
    // A switch of workspace takes the focus along, which would stop an action on the screen.
    if (["operator", "workspace"].includes(known?.type)) return this.discuss(command, spoken);
    this.point = null;
    // "No, the other one" right after it is about this command.
    this.last = { command, until: Date.now() + 20000 };
    return this.run({ id, command }, regionClick && point, regionClick ? this.actions.preloadPoint?.(this.panel) : undefined);
  }
  async run({ id, command }, point, ticket) {
    try {
      this.pinned = !!this.camera;
      this.actionJob = id;
      this.update({
        action: true,
        status: "Preparing desktop action…",
        goal: command,
        result: "",
        detail: "Opensky · Active display",
      });
      await this.actions.run(
        command,
        this.panel,
        point || undefined,
        this.state.whole === true,
        ticket,
      );
    } catch {
      if (this.actionJob === id)
        this.update({ action: false, status: "Desktop action stopped" });
    } finally {
      ticket?.dispose();
    }
  }
  actionUpdate({ state, text }) {
    if (!this.state.action) return;
    const working = ["running", "status", "approval"].includes(state);
    if (working) this.update({ status: text || "Working…" });
    else if (state === "done" && this.camera) {
      this.pinned = false;
      this.update({
        action: false,
        status: "Done · Watching for changes",
        result: text || "",
        goal: this.watchGoal,
        detail: "Opensky · Desktop",
      });
      this.camera.refresh();
    } else
      this.update({
        action: false,
        status:
          {
            answer: "Answer ready",
            done: "Finished",
            error: "Action unavailable",
            paused: "Action paused",
            cancelled: "Stopped",
          }[state] || "Ready",
        result: text || "",
        detail: "Opensky · Desktop",
      });
  }
  hear({ type, text, reading }) {
    // Progress is replaceable status only. Never route, save, confirm,
    // copy to a prompt, or render it as a final answer.
    if (type === "speech-progress") {
      if (
        this.conversation &&
        this.voice.active &&
        this.state.mic === "hearing"
      ) {
        const hint = clean(text).slice(0, 120);
        if (!hint) return this.update({ status: "Hearing you…" });
        this.update({
          status: reading ? clean(reading) + " · " + hint : "Hearing · " + hint,
        });
      }
      return;
    }
    if (type === "repeat-reading") {
      if (
        !this.conversation ||
        !this.voice.active ||
        this.state.mic !== "transcribing"
      )
        return;
      this.interruptedReview = false;
      this.speechOrigin = null;
      this.browserThread = false;
      this.holdVoice?.({ repeatReading: true });
      this.clearReview();
      this.update({
        mic: "listening",
        status: text,
        readingPrompt: true,
        detail: "",
        result: "",
        transcript: "",
        choices: [],
        goal:
          this.camera || this.picker
            ? this.watchGoal
            : this.state.visualPaused
              ? this.state.goal
              : "",
      });
      return;
    }
    if (type === "error" || type === "idle") {
      this.update({
        mic: "off",
        status: text,
        ...(this.interruptedReview && {
          detail: "Step paused. Say “continue” or type a correction.",
        }),
      });
      this.interruptedReview = false;
      return;
    }
    if (type === "speech-start") {
      this.speechOrigin = this.state.review?.command || (this.last?.until > Date.now() && this.last.command) || null;
      this.interruptedReview = !!(
        this.browserThread &&
        (this.state.choices?.length || this.answer)
      );
      this.interrupt();
      if (this.voice.active) this.actions.interruptRead?.();
      this.update({ mic: "hearing", status: "Hearing you…" });
    } else if (type === "listening" || type === "transcribing") {
      const mic = type === "listening" ? "listening" : "transcribing";
      const interrupted = ["hearing", "transcribing"].includes(this.state.mic);
      this.update({
        mic,
        status:
          mic === "transcribing"
            ? "Transcribing…"
            : this.interruptedReview
              ? "Paused · Say “continue” or correct the step"
              : this.idleStatus(),
      });
      if (mic === "listening") this.interruptedReview = false;
      if (mic === "listening" && interrupted && !this.pinned && !this.hold)
        this.camera?.refresh();
    } else if (type === "transcript") {
      this.interruptedReview = false;
      const phrase = clean(text);
      this.update({
        mic: this.voice.active ? "listening" : "off",
        transcript: phrase,
      });
      if (
        stopWords.test(phrase) ||
        /^(?:(?:opensky|open sky)\s*[, ]\s*)?(?:stop|cancel)\b/i.test(phrase)
      )
        return this.stop(true);
      // "Thank you" ends the listening. What it is doing goes on.
      if (this.conversation && require("./farewell").farewell(phrase))
        return void this.mute();
      return this.redirect(phrase, true);
    }
  }
  barTakeover() {
    // A review button in Live must not survive a bar turn. Revoking
    // its ticket does not end screen viewing or confirm anything.
    const old = !!(this.state.review || this.state.choices?.length);
    if (old) {
      this.clearReview();
      this.state.choices = [];
      this.interruptedReview = false;
    }
    if (!this.mute() && old) {
      this.update({
        status: this.idleStatus(),
        detail: "Previous review closed",
      });
      if (!this.pinned) this.camera?.refresh();
    }
    return old;
  }
  mute() {
    this.speechOrigin = null;
    if (this.voice.active || this.state.mic !== "off") {
      this.voice.stop();
      this.update({ mic: "off", status: this.idleStatus() });
      if (!this.pinned) this.camera?.refresh();
      return true;
    }
    return false;
  }
  listen(continuous = false) {
    if (!this.mute()) {
      this.actions.muteBar?.();
      this.conversation = continuous === true;
      this.voice.start({
        continuous: this.conversation,
        stream: this.conversation,
      });
    }
  }
}
function duration(t) {
  const ms = performance.now() - t;
  return ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(1) + " s";
}
module.exports = { Session, currentState };
