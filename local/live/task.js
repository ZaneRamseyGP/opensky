"use strict";
const consent = require("./consent");
const lasting = require("./lasting");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { Brain, topicsFor, complex, conceptual } = require("./brain");
const { Work } = require("./work");
const { Operator } = require("./operator");
const fileJobs = require("./file-jobs");
const darkMode = require("./dark-mode");
const { uncertain, manual } = require("./research");
const diagnostics = require("./diagnostics");
const catalog = require("./catalog");
const barWidgets = require("./widgets");
const { word } = require("./library");
const norm = (s) =>
  s
    .toLowerCase()
    .trim()
    .replace(/^(?:hey,? )?open ?sky[, ]+|[.!?]+$/gi, "")
    .replace(/\s+/g, " ")
    .trim();
const alias = new Map(
  Object.entries({
    "google chrome": "chrome",
    "google chrome stable": "chrome",
    "chrome browser": "chrome",
    "google chrome browser": "chrome",
    "google chromium": "chromium",
    "mozilla firefox": "firefox",
    "the browser": "browser",
    "web browser": "browser",
    "default browser": "browser",
    "google mail": "gmail",
    "g mail": "gmail",
    "e-mail": "email",
    "my email": "email",
    inbox: "gmail",
    "gmail inbox": "gmail",
    "google mail inbox": "gmail",
    web: "browser",
    "internet browser": "browser",
    "chrome web browser": "chrome",
    "my browser": "browser",
    "files app": "files",
    "calculator app": "calculator",
    "file manager": "files",
    "file explorer": "files",
    folio: "files",
    "text editor": "editor",
    "plain text editor": "editor",
    plain: "editor",
    "terminal emulator": "terminal",
    foot: "terminal",
    omacalc: "calculator",
    obsidian: "notes",
    "system settings": "settings",
    "hermes agent": "hermes",
    "hermes desktop": "hermes",
    "codex desktop": "codex",
    chatgpt: "codex",
    "chat gpt": "codex",
    "claude desktop": "claude",
  }),
);
const appVerb =
  /^(?:(?:can|could|would|will) you )?(?:please )?(?:go ahead and )?(?:open(?: up)?|launch|bring up|start(?: up)?|switch to|focus|pull up|show me) (?:(?:my|the|a|an) )?(.+?)(?: app(?:lication)?)?(?:,? please| for me)?$/;
const choice =
  /^(?:no,? |actually,? |instead,? |i meant |try |use |go with |please use )?(.+?)(?: instead| please| works| is fine)?$/;
const control = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const native =
  /^(?:please )?(?:click|double[ -]click|right[ -]click|scroll|press|type|paste|select|choose|drag|move|tap|point|highlight|draw|label|mark|copy|record|take a screenshot|show numbers|hide numbers|find on|zoom|go back|go forward|new tab|switch apps|close (?:the |this )?(?:window|tab)|fill|pick|tick|untick|check (?:the |this )?box|expand|collapse|navigate|go to|search for)\b/i;
const knownFolder =
  /^(?:desktop|downloads|documents|pictures|videos|.+ folder)$/i;
// A visual question can mention the desktop without the word "screen".
// Keep it in the reviewed local vision path even if it mentions a setting.
function visualQuestion(text) {
  const s = norm(text);
  if (s === "what do you see installed") return false;
  return (
    /^(?:(?:can|could|would) you (?:tell me )?|please |tell me )?(?:what(?:['’]s)?|which|where|is|are|how many|read|identify|describe|find)\b/.test(
      s,
    ) &&
    (/\b(?:on (?:my|this|the) (?:screen|desktop)|in (?:this|the current) (?:window|image|dialog|menu|tab|picture)|do you see|can you see)\b/.test(
      s,
    ) ||
      /\b(?:the|that|this) (?:[\p{L}\d-]+ ){0,4}(?:button|icon|checkbox|dialog|text field|banner|dropdown|pop-up|tooltip|label)\b/u.test(
        s,
      ))
  );
}
const group = [
  ["chrome", "firefox", "chromium", "browser"],
  ["mail", "gmail", "email"],
  ["notes", "editor", "textedit", "notepad"],
  ["spotify", "music"],
];
function findApp(text, apps) {
  const key = norm(text);
  const id = alias.get(key) || key;
  return apps.find((a) => a.id === id || norm(a.name) === key);
}
// Speech can substitute consonants in a brand. Keep the entire product
// name exact and limit correction to a single, registered browser brand.
function spokenBrowser(value) {
  const input = /^([a-z]{5,10}) (chrome|firefox)(?: browser)?$/.exec(value);
  if (!input) return;
  const [, brand, product] = input;
  const target = product === "chrome" ? "google" : "mozilla";
  if (brand.length !== target.length) return;
  const differences = [...brand].filter(
    (letter, i) => letter !== target[i],
  ).length;
  if (differences <= 2) return target + " " + product;
}
function speechPreview(text) {
  const requested = appVerb.exec(norm(text));
  const repaired = requested && spokenBrowser(requested[1]);
  if (!repaired || repaired === requested[1]) return text;
  return repaired === "google chrome"
    ? "Open Google Chrome"
    : "Open Mozilla Firefox";
}
// Use actual program identities when explaining a launch failure. Matching
// the word "Chrome" in a question is never by itself permission to open it.
function diagnoseApps(s, apps, lastApp) {
  if (
    native.test(s) ||
    (!/\b(?:missing|not found|no launcher|can['’]?t|cannot|won['’]?t|wouldn['’]?t|couldn['’]?t|didn['’]?t|doesn['’]?t|refuses?|not (?:installed|open|working|running)|failed|trouble opening|wrong (?:app|browser)|error opening|unable to (?:open|start)|already open|instead of)\b/.test(
      s,
    ) &&
      !/^(?:is|check if|check whether|do i have).* (?:open|running)(?: right now)?$/.test(
        s,
      ))
  )
    return [];
  if (
    /\b(?:installing|packages?|plugin|extensions?|websites?|tabs?|password|downloads?|sync|profile|connection|internet|cookies?|servers?|email links?)\b/.test(
      s,
    )
  )
    return [];
  const tokens = " " + s.replace(/[^a-z0-9]+/g, " ") + " ";
  const ids = apps
    .filter((a) => a.id !== "browser" && tokens.includes(" " + a.id + " "))
    .map((a) => a.id);
  if (!ids.length && lastApp && /\b(?:that|it|the app)\b/.test(s))
    ids.push(lastApp);
  if (!ids.length && /\bbrowser\b/.test(s)) ids.push("browser");
  return ids.slice(0, 4);
}
// A greeting or polite prefix alone doesn't tie a question to an old goal.
// Conversely the reference may come after the verb ("describe its design").
function needsContext(input) {
  if (!input) return true;
  const s = norm(input).replace(
    /^(?:(?:can|could|would|will) you )?(?:please )?/,
    "",
  );
  return (
    /\b(?:its|it|their|them|they|that|those|these|this|former|latter|previous|earlier|above|same|both|either one|other one|you (?:said|mentioned|suggested|recommended))\b/.test(
      s,
    ) ||
    /^(?:yes|no|instead|actually|what about|how about|now|try|keep|again|continue|resume|go ahead|i meant|go on|what if)\b/.test(
      s,
    ) ||
    /^(?:why|why not|explain|tell me more|go deeper|think harder|in depth|what next|which one|elaborate)$/.test(
      s,
    ) ||
    /\b(?:the|any|other) (?:trade[ -]?offs?|pros and cons|alternatives|root causes?|architecture)(?: in depth| again)?$/.test(
      s,
    ) ||
    /\bmy (?:mac|computer|laptop|hardware|gpu|cpu|desktop|display|system|setup|config(?:uration)?)\b/.test(
      s,
    )
  );
}
// The last turns of a conversation that is still going on. What the person wanted kept on this
// computer is never among them.
const TALK = 10 * 60000;
function lately(task, most = 3) {
  const now = task.now?.() ?? Date.now();
  return (task.turns ?? []).slice(-most).filter((t) => !t.kept && now - (t.at ?? 0) < TALK);
}
// "Another one", "and in winter?": few words, right after an answer, go on with it.
function goesOn(task, input) {
  return typeof input === "string" && norm(input).split(/\s+/).length <= 5 && !conceptual(input) && !complex(input) && lately(task, 1).length > 0;
}
function topicQuery(s) {
  // Inventory answers describe the current machine, not a concept.
  if (
    conceptual(s) ||
    complex(s) ||
    // These are different devices or questions. A speaker volume check
    // cannot establish whether the microphone is muted, for example.
    /\b(?:microphone|input volume|audio input|mic|headset|cpu (?:clock|frequency|speed)|clock (?:rate|speed)|displayport|hdmi|plugged into|thumb drive|usb|sd card|network drive|removable drive|external disk|external drive|flash drive|across the room)\b/.test(
      s,
    ) ||
    /\b(?:which|what) workspaces (?:are (?:occupied|in use)|have (?:windows|apps|something))\b/.test(
      s,
    ) ||
    /\b(?:didn['’]?t|did not) (?:ask|say|intend|mean|tell|want)\b/.test(s) ||
    (/\b(?:graphics (?:card )?(?:load|usage)|gpu (?:load|usage|utili[sz]ation))\b/.test(
      s,
    ) &&
      /\b(?:battery|volume|workspace|brightness)\b/.test(s)) ||
    /\b(?:auto(?:matic)?[ -]?(?:brightness|dimming)|adaptive brightness|files? (?:are )?(?:taking|using|occupying)|folders? (?:are )?(?:taking|using|occupying)|(?:gpu|cpu|graphics (?:card|processor)) (?:heat|thermal|temp)|how hot|default (?:app|application|program) for (?:opening )?(?:pdfs?|music|movies|images?|photos?|documents?))\b/.test(
      s,
    ) ||
    /\b(?:mouse|wireless keyboard|headset|earbuds?|headphones?|controller|phone|airpods?|external (?:screen|monitor|display)|temperatures?|thermal(?:s)?|logs?|journal|cycle count)\b/.test(
      s,
    ) ||
    /\b(?:ideal|advisable|good|normal|appropriate|suitable|recommended|average|optimal|typical|sensible) (?:[\w-]+ ){0,2}(?:settings?|volume|levels?|ram|memory|brightness|charge|space|usage|themes?|workspaces?)\b/.test(
      s,
    ) ||
    /\b(?:(?:and|then|also|before|after) (?:please )?(?:send|post|share|set|use|adjust|halve|double|raise|lower|reduce|increase|bump|boost|dim|mute|unmute|quit|kill|stop|switch|close|open|start|change|remove|launch|delete|move|restart|turn)|send|publish|share|upload|post|forward|broadcast)\b/.test(
      s,
    ) ||
    /\b(?:explain|how .+ works?|difference between|walk (?:me|us) through|teach (?:me|us)|text (?!editor\b))\b/.test(
      s,
    )
  )
    return [];
  s = s.replace(
    /^(?:(?:can|could|would|will) you )?(?:please )?(?=check |tell |show |list |report )/,
    "",
  );
  if (
    /^(?:how loud (?:are|is) (?:the |my )?(?:speakers?|sound|audio|volume)(?: set)?(?: (?:right )?now)?|(?:do not|don['’]?t) (?:change|adjust) (?:the |my )?(?:volume|sound|audio)[, ]+(?:just )?(?:tell me|show me|check) (?:the |my )?(?:current )?(?:volume|level|setting))$/.test(
      s,
    )
  )
    return ["audio"];
  if (
    /^(?:which|what) (?:browser|app|program) (?:is (?:configured|set) to |will )?(?:handle|open)s? (?:my |web |https? )?links$/.test(
      s,
    )
  )
    return ["defaults"];
  if (
    /^(?:what|which) (?:omarchy )?theme (?:am i (?:using|running)|is (?:active|current|set|on))$/.test(
      s,
    )
  )
    return ["theme"];
  if (
    /^(?:check |show (?:me )?|tell me )?(?:what |which |how do i (?:find|check) )(?:.*?)(?:mailto|https? links?|email links?|default (?:app|handler|browser|mail|email|e-mail))/.test(
      s,
    ) &&
    !/\b(?:why|change|different|wrong|problem|should|instead|failed|broke|alternative|install|doesn['’]?t|not)\b/.test(
      s,
    )
  )
    return ["defaults"];
  if (
    /^(?:which|what) (?:app|application|browser|program) (?:(?:handles|opens) (?:my )?(?:https? |email |mail )?links?|opens when i click (?:an? )?(?:e-?mail address|e-?mail link|web link))$/.test(
      s,
    )
  )
    return ["defaults"];
  if (
    /^(?:what(?: is|['’]s)|tell me|show me) (?:the name of )?(?:my|the) (?:active |current )?(?:desktop |omarchy )?theme$/.test(
      s,
    )
  )
    return ["theme"];
  if (
    /^how (?:much|long|often) .+\b(?:does|would|will|usually|typically|normally)\b/.test(
      s,
    ) &&
    /\b(?:battery|power|ram|memory|space|gpu|cpu|storage)\b/.test(s)
  )
    return [];
  if (
    /^(?:remind me,? )?(?:which|what) (?:program|app|application|browser) (?:(?:does (?:this (?:machine|laptop|computer)|my (?:mac|computer|laptop)) use |do i use )?(?:to (?:open|follow)|when i (?:open|follow|click)) (?:a |an )?(?:web |email |http )?links?|(?:do i have|have i got) (?:set )?as (?:my |the )?default for (?:email|mail|web links|the web))$/.test(
      s,
    ) ||
    /^when i (?:click|open|follow) (?:a |an )?(?:web|email) link,? (?:which|what) (?:program|app|application|browser) (?:opens|gets|handles) it by default$/.test(
      s,
    )
  )
    return ["defaults"];
  const t = topicsFor(s);
  if (!t.length) return [];
  if (
    /^(?:(?:please )?(?:show|tell|list|check|report|describe)(?: me)? |(?:which|how (?:much|many)|what(?:[’']s| is| are)?|is|are|do i have|am i using) )/.test(
      s,
    ) &&
    !/\b(?:why|should|wrong|failed|failing|broken|issue|problem|fix|change|need|slow|error|high|too|stuck|recommend|best|better|install|move|put|want|add|speed up|open a|how do|how can|using up|could|caus\w*)\b/.test(
      s,
    )
  ) {
    if (/\b(default|defaults|handler|mailto)\b/.test(s)) return ["defaults"];
    if (
      /\b(?:windows?|apps?)\b/.test(s) &&
      /\b(open|running|active|visible|foreground)\b/.test(s)
    ) {
      // A list of visible apps does not answer which workspace is active.
      // Collect both observations if the user explicitly asked for both.
      if (
        /\band\b/.test(s) &&
        /\b(?:(?:current|active) workspace|(?:what|which) workspace (?:am i|i['’]m|i am) on)\b/.test(
          s,
        ) &&
        !/\b(?:don['’]?t|not|never|skip|without|except|avoid)\b/.test(s)
      )
        return ["workspaces", "windows"];
      return ["windows"];
    }
    if (
      /^(?:what|which|is|are|check|tell|show|list|describe|how|do|am)\b/.test(
        s,
      ) &&
      /\b(?:available|installed|ram|hardware|memory|system info|disk|storage|workspaces?|display|resolution|speakers?|volume|brightness|level|percentage|battery|muted|charging|theme|on this (?:mac|computer|laptop)|cpu|gpu|agx|mlx|default|screen size)\b/.test(
        s,
      )
    )
      return t;
  }
  if (
    /^(?:battery|display|volume|sound|system|system info|cpu|gpu|agx|mlx|gpu usage|current theme|workspaces|audio|defaults|brightness|disk space|memory usage|open windows|running apps)(?: status| level)?$/.test(
      s,
    )
  )
    return t;
  return [];
}
function touchStatus() {
  let status = "";
  try {
    status = fs.readFileSync("/run/omarchy-mac/touchid", "utf8").trim();
  } catch {}
  if (status === "unsupported:m1-family")
    return "Omarchy reports unsupported:m1-family for this Mac’s built-in Touch ID reader. It can’t verify fingerprints for sudo on this installation. No authentication settings changed.";
  if (["available", "ready"].includes(status))
    return (
      "Omarchy reports Touch ID is " +
      status +
      ". Use Omarchy’s fingerprint settings to review enrollment. I didn’t change authentication."
    );
  return "I couldn’t verify Touch ID support on this installation. No authentication settings changed.";
}
function safeDraft(q, apps, machine) {
  if (!q || control.test(q) || q.includes("\n")) return null;
  const s = norm(q);
  const matched = appVerb.exec(s);
  if (matched) {
    const candidate = findApp(matched[1], apps);
    // Only an explicit request to open the separate agent app can launch it.
    return candidate?.installed && candidate.id !== "hermes"
      ? { type: "app", id: candidate.id, label: "Open " + candidate.name }
      : null;
  }
  const proposal = machine.parse(q);
  if (proposal) return { type: "proposal", proposal, label: proposal.label };
  if (
    /^(?:scroll (?:up|down)|press (?:tab|escape|left|right|up|down)|click [\p{L}\p{N} -]{1,58})$/iu.test(
      q,
    )
  )
    return { type: "draft", input: q, label: "Review desktop step" };
  return null;
}
// Turning something off holds at once, even when it can't be saved.
const unsaved = (allow) =>
  allow
    ? "I couldn’t save that. Nothing changed."
    : "Off until Opensky restarts. I couldn’t save it, so please turn it off again later.";
// Instead of handing work in a window to the local screen model.
const lost = Object.freeze({
  type: "message",
  text: "I can’t tell which window this is for. Bring it to the front, or name it, such as “In Calculator, …”.",
});
// Every place where a route holds words of the person.
function wordsOf(route) {
  const list = [route.text, route.type === "sequence" && route.goal, route.input];
  for (const it of route.items ?? []) if (it?.route) list.push(it.input, ...wordsOf(it.route));
  if (route.usual) list.push(...wordsOf(route.usual));
  const seen = new Set();
  const inside = (intent) => {
    if (!intent || typeof intent !== "object" || seen.has(intent)) return;
    seen.add(intent);
    for (const key of ["goal", "question", "query", "prompt", "answer", "topic", "text"]) list.push(intent[key]);
    list.push(typeof intent.change === "string" ? intent.change : intent.change?.text);
    if (intent.loop) list.push(intent.loop.goal, ...(intent.loop.notes ?? []));
    inside(intent.step);
    inside(intent.intent);
    for (const next of Array.isArray(intent.rest) ? intent.rest : []) inside(next);
  };
  inside(route.intent);
  return [...new Set(list.filter((s) => typeof s === "string" && s.trim()))];
}
// The buttons that only say yes to what was asked for.
const approvals = new Set(["apply", "applyWidget", "moveWindowApply", "fileJobApply", "fileJobUndo", "documentApply", "documentRevert", "schemeApply", "catalog"]);
const severalSteps = (text) => {
  const job = require("./in-front").task(text);
  return !!job && !job.opening && / and | then |[,;]/i.test(job.body);
};
class Task {
  constructor({
    brain = new Brain(),
    persistPolicy = false,
    work = new Work({ models: brain.models }),
    system = diagnostics,
    programs = catalog,
    widgets = barWidgets,
    touch = touchStatus,
    gpu = (signal) => require("./gpu").sample(signal, brain.models),
    consult = (text) => require("./app").consult(text),
    now = Date.now,
    files = new fileJobs.FileJobs(),
    scheme = darkMode,
    operator = new Operator({
      desktop: new (require("./browser").Desktop)({ launcher: brain.launcher }),
      now,
    }),
  } = {}) {
    this.brain = brain;
    this.operator = operator;
    this.files = files;
    this.scheme = scheme;
    this.work = work;
    this.system = system;
    this.programs = programs;
    this.widgets = widgets;
    this.touch = touch;
    this.gpu = gpu;
    this.consult = consult;
    this.now = now;
    this.policyStore = persistPolicy ? brain.online : null;
    this.auto = persistPolicy ? brain.online.automatic() : true;
    this.policyDirty = false;
    this.clear(false);
  }
  clear(release = true) {
    this.operator.clear();
    this.work.clear();
    this.reversal = null;
    this.plan = null;
    this.pending = new Map();
    this.suggestionEpoch = {};
    this.suggestible = new WeakSet();
    this.suggestedTask = null;
    this.turns = [];
    this.lastApp = null;
    this.lastWidget = null;
    this.goal = "";
    this.paused = false;
    this.follow = null;
    this.last = null;
    this.recent = null;
    if (release) {
      this.operator.hints?.clear();
      this.brain.stop();
    }
  }
  // Only the main process uses this interface, through the explicit
  // two-press Voice scroll control. It is never a text or model tool.
  async scrollCandidate(signal, review = false) {
    return require("./scroll/session").candidate(
      this.operator.desktop,
      signal,
      review,
    );
  }
  async startScroll(target, signal, present) {
    return require("./scroll/session").begin(
      this.operator.desktop,
      target,
      signal,
      present,
    );
  }
  scrollDirection(text) {
    return require("./scroll/session").direction(text);
  }
  farewell(text) {
    return require("./farewell").farewell(text);
  }
  voiceGate(inTalk) {
    const gate = new (require("./voice").ForegroundGate)(16000);
    gate.continuous = (text) => inTalk?.(text) === true;
    // A timing hint only. The operator checks the foreground afresh at
    // dispatch and the named page key is still behind its own button.
    gate.canOfferPage = (text) =>
      (/^scroll (?:down|up)[.!?]?$/i.test(text.trim()) ||
        !!require("./voice-revision").page(
          text,
          this.operator.pendingPage?.()?.step.action,
        )) &&
      inTalk?.(text) === true &&
      this.operator.desktop?.candidate?.() === true;
    return gate;
  }
  dismissChoice(id) {
    if (
      typeof id === "string" &&
      this.suggestedTask &&
      this.pending.get(id)?.step === this.suggestedTask
    )
      this.dismissSuggestion();
  }
  dismissSuggestion() {
    this.suggestionEpoch = {};
    if (!this.suggestedTask) return;
    this.suggestedTask = null;
    this.lastApp = null;
    this.paused = false;
    this.pending.clear();
  }
  showSuggestion(confirm, text) {
    this.goal = text;
    this.follow = null;
    this.lastApp = null;
    this.suggestedTask = confirm;
    return this.say(
      "Did you mean “" +
        confirm.label +
        "”? I haven’t run it. Choose the button to run it.",
      {
        source: confirm.quick
          ? "Desktop shortcut · Local"
          : confirm.semantic
            ? "Suggested by MiniLM · Local"
            : "Suggested by d1 · Local",
        remember: false,
        paused: true,
        steps: [
          confirm,
          {
            type: "reason",
            text,
            allowCloud: false,
            localOnly: true,
            label: "Answer locally",
          },
          { type: "cancel", label: "Cancel" },
        ],
      },
    );
  }
  holdVoice({ repeatReading = false } = {}) {
    if (repeatReading) {
      // Drop unexecuted proposals and their continuation. Keep prior completed
      // turns, the local model and the already authorized Talk session.
      this.abandon();
      this.goal = "";
      this.paused = false;
      this.recent = this.last = null;
      return;
    }
    this.interruptReview({ discard: true });
    this.follow = null;
    this.lastApp = null;
    this.plan = null;
  }
  interruptReview(options) {
    this.operator.interruptReview?.(options);
    this.dismissSuggestion();
    // Any visible buttons predate the interruption, including an app
    // replacement or a pending volume change. Recreate them on review.
    this.pending.clear();
  }
  consume(id, type) {
    if (typeof id !== "string") return;
    const pending = this.pending.get(id);
    if (
      !pending ||
      this.now() > pending.expires ||
      (type && pending.step.type !== type)
    )
      return;
    this.pending.clear();
    return pending.step;
  }
  choice(step) {
    const id = randomUUID();
    // What was answered for this request holds for the buttons it leaves.
    if (!step.consent) {
      consent.carry(step);
      consent.carry(step.intent);
    }
    this.pending.set(id, { step, expires: this.now() + 120000 });
    return { label: step.label, id, primary: !!step.primary };
  }
  say(reply, options = {}) {
    let {
      source = "Local",
      steps = [],
      goal = this.goal,
      remember = true,
      done = false,
      paused = false,
      checks = [],
      user = this.recent,
    } = options;
    if (require("./see-switch").lab()) console.error("SAID", String(reply).replace(/\s+/g, " ").slice(0, 160));
    this.pending.clear();
    this.paused = paused;
    const text = String(reply || "What should I check next?")
      .trim()
      .slice(0, 4000);
    if (remember && user) {
      this.turns.push({
        user: user.slice(0, 1000),
        reply: text.slice(0, 1400),
        at: this.now(),
        ...(options.observation ? { observation: true } : {}),
        // It never becomes part of a later question to the cloud.
        ...(consent.keptHere() ? { kept: true } : {}),
      });
      this.turns = this.turns.slice(-8);
    }
    const buttons = steps
      .filter(Boolean)
      .slice(0, 4)
      .map((step) => this.choice(step));
    const result = {
      kind: done ? "done" : "thread",
      ...(this.suggestedTask &&
        steps[0] === this.suggestedTask && { suggestion: buttons[0].id }),
      ...(options.browser && { browser: true }),
      text,
      goal: goal || "",
      buttons,
      source,
      paused,
      checks: checks.slice(0, 8),
      auto: this.auto,
    };
    this.last = result;
    return result;
  }
  tools(text = this.goal) {
    if (!text || text.length > 2048 || control.test(text) || !consent.may(text)) return [];
    return [{ type: "cloud", text, label: "Ask cloud…" }];
  }
  blocked(input, reason) {
    const typed = /^(?:please )?(?:type|paste|write|fill|enter|copy)\b/i.test(
      input || "",
    );
    this.goal = typed
      ? "Enter text in the intended field"
      : String(input || this.goal || "Desktop step").slice(0, 280);
    this.follow = { type: "blocked" };
    this.recent = this.goal;
    const msg = String(reason || "I couldn’t verify that step.")
      .replace(/^Paused · /, "")
      .slice(0, 350);
    const focus =
      /focus|target|control|changed|window|took over|takeover|moved/i.test(msg);
    return this.say(
      msg +
        "\n\n" +
        (focus
          ? "Which app or field should I use? Select it and tell me what to do next."
          : "What should I try next? I can check this Mac or help you work through it."),
      {
        paused: true,
        steps: [
          {
            type: "check",
            topics: focus ? ["windows"] : ["windows", "defaults"],
            label: "Check apps",
          },
          {
            type: "reason",
            text: "What else can I check to finish this task?",
            label: "Find another way",
          },
          !typed && this.operator.question(this.goal),
          ...this.tools(typed ? "" : this.goal),
        ],
      },
    );
  }
  get apps() {
    return this.brain.launcher.inventory();
  }
  abandon() {
    this.dismissSuggestion();
    this.operator.clear();
    this.work.clear();
    this.reversal = null;
    this.pending.clear();
    this.follow = this.plan = null;
    this.lastApp = null;
    this.lastWidget = null;
  }
  setAuto(auto) {
    if (typeof auto !== "boolean") return false;
    if (this.auto === auto && !this.policyDirty) return true;
    if (this.policyStore) {
      try {
        this.policyStore.setAutomatic(auto);
        this.policyDirty = false;
      } catch {
        this.auto = false;
        this.policyDirty = true;
        this.onPolicy?.();
        return false;
      }
    }
    this.auto = auto;
    this.onPolicy?.();
    return true;
  }
  policy(input, spoken = false) {
    const s = norm(input);
    const share = /^cloud (pages|screen|text|mail|files|all) (on|off)$/.exec(s);
    if (share)
      return spoken && share[2] === "on"
        ? {
            type: "message",
            text: "Nothing changed. Type “" + s + "” to allow that.",
          }
        : { type: "policy", share: share[1], allow: share[2] === "on" };
    const other = /^cloud openai (on|off)$/.exec(s);
    if (other)
      return spoken && other[1] === "on"
        ? {
            type: "message",
            text: "Nothing changed. Type “" + s + "” to allow that.",
          }
        : { type: "policy", openai: other[1] === "on" };
    const steps = /^ask every step (on|off)$/.exec(s);
    if (steps)
      return spoken && steps[1] === "off"
        ? {
            type: "message",
            text: "Nothing changed. Type “" + s + "” to allow that.",
          }
        : { type: "policy", everyStep: steps[1] === "on" };
    if (
      /^(?:local only|stay local|use local only|turn off cloud|disable cloud)$/.test(
        s,
      )
    )
      return { type: "policy", auto: false };
    if (
      /^(?:auto mode|hybrid mode|use hybrid mode|allow automatic cloud|turn on cloud)$/.test(
        s,
      )
    )
      return spoken && !this.auto
        ? {
            type: "message",
            text: "Still local only. Type “hybrid mode” to allow automatic use.",
          }
        : { type: "policy", auto: true };
    if (
      /^(?:what mode|routing|cloud status|which model are you using)$/.test(s)
    )
      return { type: "policy", auto: this.auto, inspect: true };
  }
  // The only way to start an operation is a direct user turn or an
  // unexpired, single-use button from a trusted local renderer.
  route(input, options = {}) {
    return this.choose(input, options);
  }
  choose(input, options) {
    // A workspace is the desktop's own: no model is asked for it, and what else the words say is
    // done there. See workspaces.js.
    const own = ["step", "point", "visual", "saved", "part"].some((k) => options[k]);
    // "visual" is a command from the Live window. Without a point or a shortcut it is a request like any other.
    const live = options.visual && !["step", "point", "saved", "part"].some((k) => options[k]);
    if (!own) input = require("./desk").screens(input);
    const move = own && !live ? null : require("./workspaces").parse(input, { moved: !!this.movedAt && Date.now() - this.movedAt < 5 * 60000, lately: !!this.wentAt && Date.now() - this.wentAt < 15 * 60000 });
    // Several workspaces or windows, "in the background", a tab: see desk.js. A question that is
    // open gets its answer first.
    const desk = (own && !live) || options.nodesk ? null : require("./desk"), open = desk && require("./see-loop").openWindows();
    if (move && !(desk && desk.beyond(input))) return { type: "workspace", want: move };
    const asked = this.seeing?.until > Date.now() && !this.seeing.paused;
    const drawing = desk && !asked && require("./draw").wants(input, { shown: require("./draw").layer().shown, front: open?.find((c) => c.focusHistoryID === 0) });
    // "Show me how to tie a tie on YouTube" is a search there.
    const there = drawing?.lesson && require("./goto").wants(input);
    if (there?.query) return { type: "workspace", goto: there };
    if (drawing && (!drawing.lesson || this.canShow(input, open))) return { type: "workspace", draw: drawing };
    // What comes and goes: "every time it appears", "tell me when it's done". See again.js.
    const again = desk && !asked && open?.length && !require("./cloud-text").stayLocal.test(input) && require("./again").wants(input);
    if (again && (["quiet", "which"].includes(again.do) || require("./fast-cloud").shared().ready("screen"))) return { type: "workspace", again };
    let now = desk && desk.quick(input, open, this.elsewhere);
    if (now?.do === "open") now = desk.opens(now, this, input);
    if (now) return { type: "workspace", desk: { goal: input, quick: now } };
    // A site has an address and what plays takes commands: nothing has to be looked for. See goto.js.
    const straight = desk && !asked && this.straight(input, open);
    if (straight) return { type: "workspace", ...straight };
    // "And open the calculator", as people go on in a conversation, is "open the calculator".
    if (!own && typeof input === "string") input = input.replace(/^\s*(?:(?:and|then|now|also|ok(?:ay)?)\b[\s,]+)+(?=(?:please )?(?:open|launch)\b)/i, "");
    const usual = this.usualRoute(input, options);
    const why = desk && !asked && !usual?.force && desk.wants(input, open, usual);
    if (why) return { type: "workspace", desk: { goal: input, why } };
    if (move) return { type: "workspace", want: move };
    const other = (...kinds) => kinds.some((k) => options[k]) || usual?.force;
    if (live && !usual && typeof input === "string") return require("./see-loop").rather(input);
    if (other("point", "visual", "saved", "part", "live")) return usual;
    // Typed work in a window that is open goes there, whatever its words
    // would open or ask otherwise.
    const found = other("step", "voice", "speech") ? usual : (require("./in-front").route(this.operator, input, usual) ?? usual);
    // Work in a window or a page is done by sight, typed or spoken.
    const loop = require("./see-loop");
    return loop.route(this, input, usual, found) ?? loop.spoken(input, found) ?? (options.step ? null : require("./plain-open").route(input, found)) ?? found ?? (own ? undefined : loop.rather(input));
  }
  straight(input, open) {
    const player = require("./player").wants(input, open);
    if (player) return { player };
    const all = (require("./here").seen(open ?? []) ?? []).filter((c) => c.pid !== process.pid && c.mapped && !c.hidden).sort((a, b) => a.focusHistoryID - b.focusHistoryID);
    const goto = require("./goto").wants(input, all[0], all);
    if (!goto) return null;
    // An app that is installed is opened as an app, unless the browser is asked for.
    const app = goto.key && !goto.browser && findApp(goto.site.toLowerCase(), this.apps);
    return app ? null : { goto };
  }
  // "How do I ...?" is shown on the screen when it is about something there, or about an app.
  canShow(input, open) {
    const front = open?.filter((c) => c.pid !== process.pid && c.mapped && !c.hidden);
    if (!front?.length || require("./cloud-text").stayLocal.test(input) || !require("./fast-cloud").shared().ready("screen")) return false;
    const usual = this.usualRoute(input, {});
    return !usual || ["reason", "check", "lookup", "see", "message", "operator", "clarify", "commandhelp", "appinfo"].includes(usual.type);
  }
  usualRoute(input, options = {}) {
    if (
      options.voice &&
      !options.point &&
      !options.saved &&
      !options.part &&
      !["type", "paste"].includes(options.step?.action)
    ) {
      const revise = require("./voice-revision");
      if (!options.step) {
        const topics = require("./voice-cues").voiceRead(input);
        if (topics) return { type: "check", topics };
      }
      const veto = revise.sequenceVeto(input);
      if (veto) return { type: veto === "Stop" ? "stop" : "pause", hold: true };
      if (revise.waiting(input))
        return {
          type: "message",
          hold: true,
          text: "I held that step. What should I use instead?",
        };
      const next =
        revise.replacement(input) ||
        revise.levelAfter(this.follow, input, this.now());
      if (next) {
        if (next.kind === "click") {
          const picked = this.operator.route(next.command, {
            voice: true,
            goal: this.goal,
          });
          const intent = picked?.intent;
          const step = intent?.kind === "native" ? intent.request : intent;
          if (
            step?.kind === "interact" &&
            step.action === "click" &&
            norm(step.label) === norm(next.label)
          )
            return picked;
        }
        const draft = safeDraft(next.command, this.apps, this.brain.machine);
        if (draft)
          return { type: "reviewAgain", draft, correction: next.command };
        return {
          type: "message",
          text:
            "I heard “" +
            next.command +
            "” but couldn’t verify that option. What should I use?",
        };
      }
    }
    const route = this.classify(input, options);
    const result =
      require("./rephrase").refine(this, input, options, route, (t) =>
        this.classify(t, options),
      ) || route;
    const standalone =
      typeof input === "string" &&
      !result?.force &&
      !["step", "point", "visual", "saved", "voice", "speech", "part"].some(
        (k) => options[k],
      ) &&
      !this.plan &&
      (!this.paused || this.suggestedTask) &&
      !this.follow &&
      !this.operator.review &&
      !this.operator.interrupted &&
      !this.operator.state?.suspended &&
      !this.operator.state?.mail &&
      this.brain.models?.decision?.ask;
    if (
      standalone &&
      (!result || ["check", "lookup", "reason"].includes(result.type)) &&
      !this.paused &&
      (!this.goal || !needsContext(input))
    ) {
      const intent = require("./local-intent");
      const text = require("./polite").polite(input).trim();
      const threshold = require("./measure").capacity(text);
      if (threshold) {
        this.brain.models.prepareDecision?.(false);
        return { type: "diagnose", intent: threshold };
      }
      const request = intent.identify(text);
      const id = request?.id;
      const match = id && intent.resolve(id, this);
      // Prefer a specific read-only diagnostic over a broad inventory
      // match. Any newly recognized launch remains a one-use suggestion.
      if (match && ["check", "diagnose", "gpu"].includes(match.route.type)) {
        this.brain.models.prepareDecision?.(false);
        // Avoid a broad GPU/CPU sample when a contextual question only
        // asks for the programs using most memory (or the reverse).
        const metric = id === "processes" && request.metric;
        if (metric === "ram" || metric === "cpu")
          return { type: "diagnose", intent: { kind: metric } };
        return match.route;
      }
      if (
        !options.live &&
        match?.route.type === "app" &&
        result?.type !== "check"
      ) {
        const local = { type: "reason", text, allowCloud: false };
        this.suggestible.add(local);
        return local;
      }
    }
    if (
      standalone &&
      !options.live &&
      result?.type === "reason" &&
      result.allowCloud === true
    )
      this.suggestible.add(result);
    return result;
  }
  classify(
    input,
    {
      step,
      point = false,
      visual = false,
      saved = false,
      voice = false,
      part = false,
      speech = voice,
    } = {},
  ) {
    if (point || saved || typeof input !== "string") return;
    const t = (part ? input : require("./polite").polite(input)).trim(),
      s = norm(t);
    if (!s) return;
    if (
      this.suggestedTask &&
      !part &&
      /^(?:(?:open|focus|start|launch|use|switch to) (?:that|it|that one|the first one)|continue|carry on|resume|keep (?:going|working)|retry|again|try again|do (?:that|it)|can you (?:open|do) (?:it|that)(?: for me)?|go ahead|yes(?: please)?|sure|okay|ok)$/.test(
        s,
      )
    )
      return {
        type: "message",
        reminder: this.suggestedTask,
        text: "Use the suggestion button or type the full command.",
      };
    if (
      !part &&
      !step &&
      !voice &&
      !speech &&
      !visual &&
      /^(?:models|model settings|show models|model usage|choose model)$/.test(s)
    )
      return { type: "models" };
    if (t.length > 2048 || control.test(t))
      return {
        type: "message",
        ...(!control.test(t) && { long: true }),
        text: "Please use up to 2,048 plain characters.",
      };
    if (!part && !step && !voice && !speech && !visual) {
      const windowRequest = require("./omarchy-window").parse(t);
      if (windowRequest) return windowRequest;
    }
    if (
      !part &&
      (!step ||
        !["type", "paste"].includes(step.action) ||
        / (?:in|into) (?:the )?.+ (?:field|box|input)$/i.test(t) ||
        // A quoted value and a place for it. Typing all of that as it stands
        // would put the request itself into whatever has the focus.
        /^\S+ (?:"[^"]+"|“[^”]+”|'[^']+') (?:in|into) \S/i.test(t))
    ) {
      const page = this.operator.route(t, { voice, goal: this.goal });
      // Live's Act button has already handed a reviewed visual click to
      // the screen controller. Keep its coordinate and appearance reviews
      // even if a native widget happens to have the same label.
      if (
        visual &&
        page?.intent?.kind === "native" &&
        page.intent.request?.kind === "interact" &&
        page.intent.request.action === "click"
      )
        return;
      if (page) return page;
    }
    if (step && step.action !== "open") return;
    if (/^(?:pause|hold on|pause work|wait a moment)$/.test(s))
      return { type: "pause" };
    const mode = this.policy(t, voice || speech || part || !!step);
    if (mode) return mode;
    const explicit =
      /^(?:ask (?:the )?)?cloud(?:\s*[.!?:,]+|[\s:,]+([\s\S]+))?$/i.exec(t);
    if (explicit) return { type: "cloud", text: explicit[1] || this.goal };
    if (!step && !part) {
      const pendingReview = [...this.pending.values()].find(({ step }) =>
        ["documentApply", "documentRevert"].includes(step.type),
      );
      if (pendingReview) {
        if (
          /^(?:no|no thanks|don’t|don't|discard|discard it|never mind)$/.test(s)
        )
          return { type: "cancel" };
        if (
          /^(?:yes(?: please)?|sure|okay|ok|save(?: it)?|go ahead|do it|apply|confirm|continue|create file|save edit|restore file)$/.test(
            s,
          )
        ) {
          if (this.now() >= pendingReview.expires)
            return {
              type: "message",
              text: "The review has expired. Please request the change again.",
            };
          return pendingReview.step.type === "documentApply"
            ? { type: "documentReview", proposal: pendingReview.step.proposal }
            : { type: "undo" };
        }
      }
      if (
        /^(?:show |list )?(?:me )?(?:your |my )?(?:local tools|work tools|desktop tools|tools|what can you do locally)$/.test(
          s,
        )
      )
        return { type: "localTools" };
      if (
        /^(?:show|read) (?:me )?(?:the )?(?:source passage|passage|file excerpt)$/.test(
          s,
        )
      ) {
        const entry = [...this.pending.values()].find(
          ({ step }) =>
            step.type === "document" && step.intent.kind === "passage",
        );
        if (entry && this.now() < entry.expires) return entry.step;
        return {
          type: "message",
          text: "Ask a question about a Work document first, then choose Show passage.",
        };
      }
      const job = fileJobs.parse(t);
      if (job && ((!voice && !speech) || job.kind === "one")) return { type: "fileJob", job };
      if (!voice && !speech) {
        const mode = darkMode.parse(t);
        if (mode) return { type: "scheme", mode };
      }
      const intent = this.work.parse(t);
      if (intent) return { type: "document", intent };
    }
    // Split only independent requests with unambiguous verbs. Never split
    // literal text, a dictation, a path, a quoted phrase or a model draft.
    if (
      !part &&
      !step &&
      !/[\n"'‘’“”\x60/\\;:]/.test(t) &&
      !/^(?:type|write|paste|search|remember|ask|cloud|tell|email|send|use hermes|say)\b/i.test(
        s,
      )
    ) {
      const parts = t.split(
        /(?:,?\s+(?:and then|then|and|next)\s+|,\s*)(?=(?:please )?(?:open|check|show|list|set|mute|unmute|switch to|launch|tell me|what|which|how much|how many)\b)/i,
      );
      if (parts.length > 1 && parts.length <= 5) {
        const items = parts.map((input) => ({
          input,
          route: this.route(input, { part: true, voice, speech }),
        }));
        if (
          items.every((item) =>
            ["app", "check", "proposal", "lookup"].includes(item.route?.type),
          )
        ) {
          // Topic detection accepts conversational wording. It can also
          // swallow a condition on an earlier or later command. In a
          // spoken chain with effects, require each diagnostic to match
          // in full before starting the first step.
          if (
            (voice || speech) &&
            items.some(({ route }) => route.type !== "check") &&
            items.some(
              ({ input, route }) =>
                route.type === "check" &&
                (require("./speech-speed").policy(input) !== "read" ||
                  require("./voice-cues").standaloneOnly(input)),
            )
          )
            return {
              type: "message",
              hold: true,
              text: "I held those steps. Please say the first one on its own.",
            };
          return { type: "sequence", items, goal: t };
        }
      }
    }
    if (
      /^(?:stop(?: all| everything| now)?|end task|never ?mind|cancel|start over|new task)$/.test(
        s,
      )
    )
      return { type: "stop" };
    if (/^(?:help|what can you do|what can i ask)$/.test(s))
      return { type: "help" };
    const doc =
      /^(?:show |find |search |look up |list |what are (?:the )?)?(?:omarchy )?(?:commands?(?: for)?|command help|how to use omarchy|lookup)(?:\s+(.+))?$/.exec(
        s,
      );
    if (doc) return { type: "commandhelp", text: doc[1] || "" };
    const habit = require("./habits").wants(t);
    const pace = require("./pace").wants(t);
    if (pace) return { type: "pace", slow: pace === "slower" };
    if (habit) return { type: { show: "memory", drop: "forget", keep: "remember" }[habit.do], ...(habit.text && { text: habit.text }) };
    if (
      /^(?:use hermes|ask hermes|work in hermes|hand (?:it|this) (?:off )?to hermes|let hermes handle (?:this|it)|workstation)(?:\b|$)/i.test(
        s,
      )
    )
      return {
        type: "message",
        text: "This task stays in Opensky. Describe the work you’d like me to do here.",
      };
    if (
      !step &&
      !native.test(s) &&
      /\b(?:touch ?id|finger ?prints?)\b/.test(s) &&
      /^(?:check|what|will|is|are|does|can (?:this|i|you check)|how (?:do i|can i) (?:check|use)|touch ?id|finger ?print)\b/.test(
        s,
      ) &&
      !/\b(?:external|usb|yubi|website|browser|android|tracking|firefox)\b/.test(
        s,
      )
    )
      return { type: "touch" };
    if (
      /^(?:(?:can|could|would) you )?(?:please )?(?:(?:open|start|create|write|compose) )?(?:a |an )?(?:new |blank )?(?:email draft|gmail draft|draft email|email compose window|gmail compose window)$/.test(
        s,
      ) ||
      /^(?:compose (?:a |an )?(?:new )?e-?mail|new e-?mail|start a new e-?mail)$/.test(
        s,
      )
    )
      return { type: "compose" };
    if (
      /^(?:show|list|what|which).*?\b(?:shared )?skills?\b/.test(s) &&
      !/\b(?:add|install|download|build|create|use to|should|best)\b/.test(s)
    )
      return { type: "skills", text: t };
    if (
      /^(?:check|inspect) (?:the |my )?(?:apps|applications|programs)$/.test(s)
    )
      return { type: "check", topics: ["windows", "defaults"] };
    if (
      /^(?:list|show|what|which|what are)(?: me)? (?:my |the )?(?:installed |available )?(?:apps|applications|programs)(?: (?:are installed|can you open|do i have|are available|can you use)(?: on this (?:computer|mac))?)?$/.test(
        s,
      )
    )
      return { type: "apps" };
    const check =
      /^(?:is|do i have|can you (?:check if|see if) (?:i have )?|check if) (.{1,55}?)(?: (?:installed|available|on this (?:computer|mac)))?(?: here)?$/.exec(
        s,
      );
    if (check) {
      const app = findApp(
        check[1].replace(/ (really|actually|even|already)$/, ""),
        this.apps,
      );
      if (app && !/ opened?$/.test(s)) return { type: "appinfo", id: app.id };
      if (!app && / installed$/.test(s) && !this.system.parse(t))
        return { type: "lookup", text: check[1], info: true };
    }
    if (
      /^(?:can you open|are you able to open|do you have|check|do you know how to open|can you find) (?:the )?(.*)$/.test(
        s,
      )
    ) {
      const key = s.replace(
        /^(?:can you open|are you able to open|do you have|check|do you know how to open|can you find) (?:the )?/,
        "",
      );
      const app = findApp(key, this.apps);
      if (app && !s.startsWith("can you open "))
        return { type: "appinfo", id: app.id };
    }
    if (
      /^(?:open|bring up|start|launch|show) (?:opensky )?live(?: panel)?$/.test(
        s,
      )
    )
      return { type: "live" };
    if (
      /^(?:undo|undo that|revert that|put it back|go back to how it was)$/.test(
        s,
      )
    )
      return { type: "undo" };
    if (
      /^(?:continue|carry on|resume|keep (?:going|working)|retry|again|try again|do it|can you do (?:it|that)(?: for me)?|open it|open that|go ahead|yes(?: please)?|sure|okay|ok)$/.test(
        s,
      )
    ) {
      if (
        ["app", "unknown"].includes(this.follow?.type) &&
        this.follow.until > this.now()
      ) {
        if (/^(?:yes|ok|okay|sure|do it|go ahead)/.test(s) && this.follow.onYes)
          return this.follow.onYes;
        if (
          /^(?:yes|ok|okay|sure|open it|do it|go ahead)/.test(s) &&
          this.follow.offer
        )
          return { type: "app", id: this.follow.offer, substitute: true };
        if (
          this.follow.id &&
          /^(?:try again|retry|again|resume|continue|carry on|keep going|keep working)$/.test(
            s,
          )
        )
          return { type: "app", id: this.follow.id, substitute: true };
      }
      if (this.follow?.type === "suggested" && this.follow.until > this.now())
        return { type: "reviewAgain", draft: this.follow.draft };
      if (/^(?:open it|open that)$/.test(s) && this.lastApp)
        return { type: "app", id: this.lastApp };
      if (this.goal && !this.paused && this.last?.kind === "done")
        return { type: "asknext" };
      return this.goal
        ? {
            type: "reason",
            text:
              "Continue helping with this goal: " +
              this.goal.slice(0, 1000) +
              ". Check the situation again first. Do not repeat an action that may have run.",
          }
        : { type: "asknext" };
    }
    if (
      this.follow &&
      /^(?:no|no thanks|neither|something else|another way|nope)$/.test(s)
    )
      return { type: "clarify" };
    if (!step && visualQuestion(t)) return;
    if (
      !step &&
      /^(?:(?:can|could|would) you )?(?:please )?(?:(?:check|diagnose|show|inspect|troubleshoot|measure) (?:my |the |this )?(?:(?:system|mac|computer|local ai|laptop|model|desktop) )?(?:performance|load|slowdown|resource usage)|performance (?:report|check)|what(?:'s|’s| is) slowing (?:down )?(?:my |the |this )?(?:mac|laptop|computer|desktop|system|local ai|model)(?: down)?|why (?:is|are) (?:my |the |this )?(?:mac|laptop|computer|system|local ai|model|desktop|local models|local model) (?:running |getting )?(?:so |very )?(?:slow|sluggish|laggy|hot))(?: right now| now| today| lately)?$/.test(
        s,
      )
    ) {
      return { type: "diagnose", intent: { kind: "performance" } };
    }
    if (!step && !native.test(s)) {
      const intent = this.widgets.parse(t, this.lastWidget);
      if (intent) return { type: "widget", intent };
      if (this.brain.launcher.inspect) {
        const ids = diagnoseApps(s, this.apps, this.lastApp);
        if (ids.length) return { type: "appcheck", ids };
      }
    }
    if (
      !step &&
      /^(?:(?:can|could|would) you )?(?:please )?(?:(?:check|inspect|show|tell me|show me|measure|diagnose|explain|what is|what['’]?s|which apps? (?:are|is)|why is|who is) )?(?:(?:using|using up|on|causing|driving|running on|running|happening on|consuming|taking up|loading|my|the|apple|all of|100%|all) )*(?:gpu|agx)(?: (?:usage|activity|load|utilization|performance|memory|power|status|busy|so busy|at 100%|running at 100%|at 100 percent|running at 100 percent|right now|now))*$/.test(
        s,
      )
    )
      return { type: "gpu" };
    if (this.brain.machine.isRelative?.(t))
      return { type: "relative", text: t };
    if (!step && !native.test(s)) {
      const action = this.system.parse(t);
      if (
        action &&
        !(action.kind === "which" && findApp(action.value, this.apps))
      )
        return { type: "diagnose", intent: action };
    }
    const viewed = topicQuery(s);
    if (viewed.length) return { type: "check", topics: viewed };
    if (
      /^(?:check|look around|check again|inspect|check the computer|check this computer|what do you see installed|check the system)$/.test(
        s,
      )
    )
      return { type: "check", topics: ["defaults", "windows", "system"] };
    const adjustment = this.brain.machine.parse(t);
    if (adjustment) return { type: "proposal", proposal: adjustment };
    if (step?.action === "open" && knownFolder.test(step.text)) return;
    const open = appVerb.exec(s);
    if (open && !knownFolder.test(open[1])) {
      const requested = speech ? spokenBrowser(open[1]) || open[1] : open[1];
      const app = findApp(requested, this.apps);
      if (app) return { type: "app", id: app.id };
      if (
        !/^(?:show me|switch to workspace)\b/.test(s) &&
        /^[\p{L}\p{N} .'-]{1,46}$/u.test(open[1]) &&
        !/\b(?:this|that|it|tab|and|then|next|last|previous|new|page|file|document|folder|window|menu|workspace|site|button|dialog|panel|url|link|option|project|download|second|first|profile|com|org|net|io)\b/.test(
          open[1],
        ) &&
        // These stand in a window, no program is called so.
        !/^(?:top|bottom|latest|newest|biggest|third|fourth|fifth|main) |\b(?:story|article|post|thread|video|headline|result|section|comments?|replies|reviews|captions|subtitles|description|transcript|channel|playlist)$|\b(?:story|article|post|thread|video|headline|result|section) (?:about|on|of|from|by|with|where|that)\b/.test(
          open[1].replace(/^(?:the|my) /, ""),
        )
      )
        return { type: "lookup", text: open[1] };
    }
    if (
      this.follow?.type === "app" ||
      this.follow?.type === "unknown" ||
      this.follow?.type === "choice"
    ) {
      const candidate = findApp(choice.exec(s)[1], this.apps);
      if (candidate) return { type: "app", id: candidate.id, substitute: true };
    }
    if (
      step ||
      native.test(s) ||
      /\b(on (?:my |the |this )?screen|what (?:can you|do you) see|visible|this (?:button|field|window|image|screen|dialog|page|error|menu)|screenshot|highlight|over here)\b/.test(
        s,
      )
    )
      return;
    if (
      /^(?:open|focus|use|start|launch|switch to) (?:that|it|that one|the first one)$/.test(
        s,
      )
    )
      return this.lastApp
        ? { type: "app", id: this.lastApp }
        : { type: "clarify" };
    if (
      /^(?:what did you (?:do|try|check)|what was my (?:task|request)|where were we|show (?:the )?(?:chat|conversation|task history)|history)$/.test(
        s,
      )
    )
      return { type: "history" };
    if (
      /^(?:how (?:do|can) i (?:open|start|launch)|where is)(?: the)? (.+?)$/.test(
        s,
      )
    ) {
      const app = findApp(
        s.split(/\b(?:open|start|launch|where is)\s+(?:the )?/).at(-1),
        this.apps,
      );
      if (app) return { type: "appinfo", id: app.id };
    }
    if (
      /^(?:click|type|press|copy|paste|record|go to|open|launch|close|switch|turn on|turn off|navigate|see|select|choose|scroll|save|move|drag|mark|watch|read)\b/.test(
        s,
      ) &&
      !/\b(?:and|then|before|after|figure out|help|troubleshoot|fix|why|install|setup|set up|settings|other way)\b/.test(
        s,
      )
    )
      return;
    const force =
      /^(?:think harder|use deeper reasoning|ask for a second opinion)$/.test(
        s,
      );
    return {
      type: "reason",
      text: force && this.goal ? this.goal : t,
      allowCloud: !voice && !speech && !visual && !step && !part && !force,
      force,
    };
  }
  async app(id, signal, status) {
    const apps = this.apps,
      app = apps.find((x) => x.id === id);
    if (!app) return this.say("Which app did you mean?");
    this.goal = "Open " + app.name;
    this.lastApp = id;
    status("Checking " + app.name + "…");
    try {
      const result = await this.brain.launcher.launch(id, signal);
      signal.throwIfAborted();
      if (!result?.verified) throw Error();
      this.follow = null;
      return this.say(
        app.name + (result.method === "focus" ? " is active" : " opened"),
        { done: true },
      );
    } catch (e) {
      signal.throwIfAborted();
      const alternatives = (group.find((g) => g.includes(id)) || [])
        .map((key) => apps.find((a) => a.id === key))
        .filter((a) => a && a.id !== id && a.id !== "browser" && a.installed);
      // Two apps that both fail must not be offered in turn.
      this.tried = (this.tried ?? new Set()).add(id);
      const offer = alternatives.find((a) => !this.tried.has(a.id));
      this.follow = {
        type: "app",
        id,
        offer: offer?.id,
        until: this.now() + 120000,
      };
      const msg =
        e.code === "NOT_INSTALLED"
          ? "I found no launcher or open window for " + app.name + "."
          : e.code === "PERMISSION"
            ? "I couldn’t check the desktop permissions for " + app.name + "."
            : "I couldn’t verify that " + app.name + " came to the front.";
      return this.say(
        msg +
          " " +
          (offer
            ? "Should I open " + offer.name + " instead?"
            : "Which app should I try, or should I check the installation?"),
        {
          paused: true,
          steps: [
            offer && {
              type: "app",
              id: offer.id,
              substitute: true,
              label: "Open " + offer.name,
              primary: true,
            },
            { type: "app", id, label: "Retry", substitute: true },
            {
              type: "check",
              topics: ["defaults", "windows"],
              label: "Check apps",
            },
            {
              type: "reason",
              text: "How else could I complete this task on this installation?",
              label: "Find another way",
            },
          ],
        },
      );
    }
  }
  lookup(text, info = false) {
    const entry = this.programs.lookup(text);
    if (entry) {
      this.goal = (info ? "Check for " : "Open ") + entry.name;
      this.follow = { type: "unknown" };
      return this.say(
        "I found " +
          entry.name +
          " in the system app menu. Open it and verify the window?",
        {
          paused: true,
          steps: [
            { type: "cancel", label: "Cancel" },
            {
              type: "catalog",
              entry,
              label: "Open " + entry.name + " once",
              primary: true,
            },
          ],
        },
      );
    }
    const key = norm(text),
      names = this.brain.library.apps();
    const match = names.find((n) => norm(n) === key);
    const related = this.apps.filter(
      (a) =>
        a.installed &&
        (word(a.name).some((w) => key.includes(w)) ||
          word(key).some((w) => norm(a.name).includes(w))),
    );
    const similar = names
      .filter((n) => !match && word(key).some((w) => norm(n).includes(w)))
      .slice(0, 3);
    this.goal = (info ? "Check for " : "Open ") + (match || text);
    const offer =
      !match &&
      related.length === 1 &&
      word(key).some((k) => k.length >= 4 && word(related[0].name).includes(k))
        ? related[0]
        : null;
    this.follow = {
      type: "unknown",
      offer: offer?.id,
      until: this.now() + 120000,
    };
    return this.say(
      (match
        ? "I found " +
          match +
          " in the app menu. " +
          (info ? "" : "I don’t have a verified launcher for it. ")
        : "I didn’t find a desktop entry for “" + text + "”. ") +
        (similar.length ? "I found " + similar.join(", ") + ". " : "") +
        (offer
          ? "Should I open " + offer.name + " instead?"
          : info
            ? "Would you like help opening it?"
            : "Which app should I use, or should I check further?"),
      {
        paused: true,
        steps: [
          ...related.slice(0, 1).map((a) => ({
            type: "app",
            id: a.id,
            substitute: true,
            label: "Open " + a.name,
          })),
          {
            type: "reason",
            text: "Help me locate this application on this installation.",
            label: "Investigate",
          },
          ...this.tools(),
        ],
      },
    );
  }
  // A typed request that no fixed wording matched. Claude says which known
  // job it is, if any. The job's own review still comes before any change.
  // "Rename the second layer" fits the window in front, or it is no work for
  // a window and takes its usual way.
  async fit(route, { input, signal, status, voice }) {
    const go = (next) => this.perform(next, { input, signal, status, voice });
    const { text, usual, page } = route;
    let seen = null;
    status(page ? "Checking the page in front…" : "Checking the window in front…");
    if (page) {
      const about = require("./page-intent");
      seen = await this.operator.glance?.(text, signal);
      signal.throwIfAborted();
      // The computer's own settings count, unless the page has one by that name.
      if ((about.own.has(usual?.type) || usual?.type === "operator") && !about.contested(text, seen)) return go(usual);
      if (usual?.type === "lookup" && !about.touches(text, seen)) return go(usual);
      const found = about.plainly(text, seen) && this.operator.pageTask(text);
      if (found) return go(found);
      if ((about.asks.test(text) || about.elsewhere(text)) && !about.worth(text, seen)) {
        this.understood = text;
        return go(usual ?? { type: "reason", text, allowCloud: true });
      }
    } else {
      const { fit, route: found } = await this.operator.fits(text, signal);
      signal.throwIfAborted();
      if (found) return go(found);
      // Nothing there has these words, and they do name an app.
      if (fit === "no" && usual && usual.type !== "reason") return go(usual);
    }
    const meant = await this.understand(text, signal, status, seen);
    signal.throwIfAborted();
    if (page && usual?.type === "operator" && meant?.type !== "operator") return go(usual);
    if (meant && (usual?.type !== "app" || meant.type === "operator")) return go(meant);
    this.understood = text; // Not asked twice.
    if (usual) return go(usual);
    return go(lost);
  }
  // "seen" is what a local look at the page in front found, once it was taken.
  async understand(input, signal, status, seen) {
    const fast = this.brain.models?.fast;
    const { understand, worthAsking } = require("./understand");
    const about = require("./page-intent");
    if (about.forNobody(input)) return null;
    if (seen === undefined && fast?.ready?.("text") === true) seen = await this.operator.glance?.(input, signal);
    const page = about.worth(input, seen) ? about.hint(input, seen) : undefined;
    if (page && this.operator.answers(input)) page.waiting = true;
    if ((!page && !worthAsking(input)) || fast?.ready?.("text") !== true) return null;
    status?.(fast.asking ?? "Asking Claude…");
    const job = await consent.within(consent.here(), () => understand(fast, input, signal, page));
    if (!job) return null;
    // Work for the computer or for the chat, which only looks like the page's.
    if (job.kind === "page" && seen && !page && (about.computers(input, seen) || about.elsewhere(input))) return null;
    if (job.kind === "read") return this.operator.pageRead(input);
    if (job.kind === "theme") return { type: "scheme", mode: job.to };
    if (job.kind === "page")
      return (
        this.operator.pageTask(input) ??
        (this.operator.look?.(input)?.front?.native
          ? this.operator.desktopTask(input)
          : null) ??
        lost
      );
    if (job.kind === "repeat") return this.operator.repeatTask(job.label);
    return { type: "fileJob", job };
  }
  // Every typed or spoken request, button and answer comes through here and is
  // done at once. Only a plain "keep this on this computer" in the person's own
  // words holds all of it here: this request, and the buttons it leaves behind.
  // See consent.js.
  async handle(route, options) {
    options.signal.throwIfAborted();
    const { intent } = route;
    // A review, a scroll or a tab within an open task goes on with that task.
    const open = route.type === "operator" && ["apply", "navigate", "tabSwitch", "steer", "resumeGoal"].includes(intent?.kind) ? this.operator.loop : null;
    const loop = intent?.loop ?? open;
    const run = async (answer) => {
      const result = await consent.within(answer, async () => this.unasked(await this.carryOut(route, options), options));
      if (answer && !answer.go) lasting.holdsFor(this.brain?.models?.fast ?? this.brain?.models ?? this).keep(options.input, result?.text);
      return result;
    };
    const before = [route, intent].map(consent.carried).concat(loop?.cleared, consent.here()).reduce(consent.join, null);
    if (before && !before.go) return run(before);
    loop?.leaveOut();
    // Other routes carry the program's own sentences.
    const words = [options.input, ...wordsOf(route)].filter((s) => typeof s === "string" && s.trim());
    // A question about the last answer takes the last turns along.
    if (route.type === "reason" && (route.force || needsContext(options.input) || goesOn(this, options.input))) {
      const last = this.turns.slice(-2);
      if (last.some((turn) => turn.kept)) return run(consent.kept);
      words.push(...last.map((turn) => turn.user));
    }
    return run(words.some((s) => consent.open(s, before) === "stay") ? consent.kept : before);
  }
  // What the person asked for needs no second yes: the step that a card would
  // offer is done at once. With "ask before every step" the card stays.
  async unasked(result, options) {
    for (let i = 0; i < 20 && this.freely; i++) {
      const id = result?.buttons?.find((b) => approvals.has(this.pending.get(b.id)?.step.type))?.id;
      if (!id) break;
      result = await this.carryOut(this.consume(id), options);
    }
    return result;
  }
  get freely() {
    try {
      return this.brain.online.asksEveryStep() === false;
    } catch {
      return false;
    }
  }
  async carryOut(route, options) {
    const { signal } = options;
    signal.throwIfAborted();
    // A short "Pause" can also be a withdrawn chain collapsed by
    // the recognizer. Keep the goal, never an implicit launch offer.
    if (
      (route.hold || route.type === "pause") &&
      (options.voice || options.speech)
    )
      this.holdVoice();
    if (!["operator", "reason"].includes(route.type))
      this.brain.models?.prepareDecision?.(false);
    if (route.type === "sequence") {
      this.plan = {
        goal: route.goal,
        items: route.items,
        done: [],
        until: this.now() + 120000,
      };
      return this.advance(this.plan, options);
    }
    const plan = this.plan;
    if (plan && plan.until > this.now()) {
      const waiting = plan.items[0]?.route;
      if (route.type === "reviewAgain" && route.correction) {
        // Swap only the exact pending level. A later read remains useful,
        // but never carry a launch or another edit over to a new approval.
        if (
          waiting?.type === "proposal" &&
          this.follow?.draft === waiting &&
          route.draft?.type === "proposal" &&
          ["volume", "brightness"].includes(waiting.proposal.kind) &&
          route.draft.proposal.kind === waiting.proposal.kind &&
          plan.items.slice(1).every(({ route }) => route.type === "check")
        ) {
          plan.items[0] = { input: route.correction, route: route.draft };
          plan.goal = plan.items.map((it) => it.input).join(", then ");
          return this.advance(plan, options);
        }
        this.plan = null;
      }
      if (
        (route.type === "app" &&
          route.substitute &&
          ["app", "lookup"].includes(waiting?.type)) ||
        (route.type === "catalog" && waiting?.type === "lookup") ||
        (route.type === "apply" && waiting?.proposal === route.proposal)
      ) {
        return this.advance(plan, options, route);
      }
      if (
        ![
          "history",
          "policy",
          "pause",
          "check",
          "help",
          "continue",
          "reviewAgain",
          "clarify",
          "apps",
          "skills",
          "commandhelp",
        ].includes(route.type)
      )
        this.plan = null;
    } else this.plan = null;
    return this.perform(route, options);
  }
  async advance(plan, options, replacement) {
    const { signal, status = () => {} } = options;
    const total = plan.done.length + plan.items.length;
    while (plan.items.length && this.plan === plan) {
      signal.throwIfAborted();
      const item = plan.items[0];
      const step = replacement || item.route;
      replacement = undefined;
      const prefix = "Step " + (plan.done.length + 1) + " of " + total;
      const result = await this.perform(step, {
        ...options,
        input: item.input,
        status: (msg) => status(prefix + " · " + msg),
      });
      signal.throwIfAborted();
      if (this.plan !== plan) return;
      this.goal = plan.goal;
      if (
        result.paused ||
        step.type === "proposal" ||
        step.type === "lookup" ||
        /Check unavailable here\./.test(result.text)
      ) {
        plan.until = this.now() + 120000;
        const remaining = plan.items
          .slice(1)
          .map((it) => it.input)
          .join(", then ");
        const text = [
          ...plan.done,
          result.text,
          remaining && "Still to do · " + remaining,
        ]
          .filter(Boolean)
          .join("\n\n");
        this.paused = true;
        return (this.last = {
          ...result,
          kind: "thread",
          paused: true,
          text,
          goal: plan.goal,
        });
      }
      plan.done.push(result.text);
      plan.items.shift();
    }
    signal.throwIfAborted();
    this.plan = null;
    this.follow = null;
    return this.say(plan.done.join("\n\n"), {
      remember: false,
      goal: plan.goal,
      source: "Local · " + total + " steps",
    });
  }
  async perform(route, { input, signal, status = () => {}, voice = false }) {
    signal.throwIfAborted();
    this.pending.clear();
    this.recent = input || null;
    const { type, text, proposal } = route;
    if (["cancel", "stop"].includes(type)) this.seeing = null; // A task by sight that waits.
    const savedSuggestion = this.suggestedTask;
    this.dismissSuggestion();
    const suggestionEpoch = this.suggestionEpoch;
    if (
      type === "message" &&
      savedSuggestion &&
      savedSuggestion === route.reminder &&
      savedSuggestion.until > this.now()
    )
      return this.showSuggestion(savedSuggestion, this.goal);
    if (type === "suggestedTask") {
      const pending = savedSuggestion;
      if (
        !voice &&
        pending &&
        pending === route &&
        pending.until > this.now()
      ) {
        const current = require("./local-intent").resolve(pending.id, this);
        if (current && current.option.label === pending.label)
          return this.perform(current.route, {
            signal,
            status,
            input: current.option.command,
          });
      }
      return this.say(
        "That suggestion expired. Tell me what you want to do now.",
        { remember: false },
      );
    }
    if (!["documentApply", "documentReview"].includes(type))
      this.work.candidate = null;
    if (
      ![
        "document",
        "documentApply",
        "documentReview",
        "documentRevert",
        "undo",
        "history",
        "pause",
        "policy",
        "cancel",
      ].includes(type)
    )
      this.work.last = "";
    if (type === "operator") {
      const result = await this.operator.handle(this, route, {
        input,
        signal,
        status,
        voice,
      });
      const more = this.operator.stuck && require("./see-loop").instead(input);
      return more ? this.perform(more, { input, signal, status, voice }) : result;
    }
    if (!["pause", "policy", "history", "help", "continue"].includes(type))
      this.operator.clear();
    if (type !== "workspace") this.movedAt = 0;
    // Work on the screen begins without the marks that were drawn on it.
    if (!route.draw) require("./draw").layer().clear();
    if (type === "workspace" && route.draw) return require("./draw").act(this, route.draw, { input, signal, status }, async () => {
      const next = this.choose(input, { nodesk: true, ...(voice && { voice }) }) ?? { type: "reason", text: input, allowCloud: true };
      return this.perform(next, { input, signal, status, voice });
    });
    if (type === "workspace" && route.again) {
      const go = (words) => this.perform(this.choose(words, { nodesk: words === input, ...(voice && { voice }) }) ?? { type: "reason", text: words, allowCloud: true }, { input: words, signal, status, voice });
      return require("./again").act(this, route.again, { input, signal, status }, () => go(input), { next: go });
    }
    if (type === "workspace" && route.player) return require("./player").act(this, route.player, { input, signal, status, voice });
    if (type === "workspace" && route.goto) {
      const done = await require("./goto").act(this, route.goto, { input, signal, status, voice });
      // No browser is in front: the app of that name in the menu, or the site in a window of its own.
      return done ?? this.perform({ type: "lookup", text: route.goto.key ? route.goto.site.toLowerCase() : route.goto.url }, { input: "open " + route.goto.site, signal, status, voice });
    }
    if (type === "workspace" && route.desk) return require("./desk").act(this, route.desk, { input, signal, status, voice }, async () => {
      const next = this.choose(route.desk.goal ?? input, { nodesk: true, ...(voice && { voice }) }) ?? { type: "reason", text: input, allowCloud: true };
      return this.perform(next, { input, signal, status, voice });
    });
    if (type === "workspace") return require("./workspaces").act(this, route.want, { input, signal, status, voice });
    if (type === "see") return require("./see-loop").handle(this, route, { input, signal, status, voice });
    if (["omarchyMenu", "moveWindow", "moveWindowApply"].includes(type)) {
      this.follow = null;
      this.goal = type === "omarchyMenu" ? "Omarchy menu" : "Move window";
      const windows = require("./omarchy-window");
      const safe = { remember: false, source: "Omarchy · Local" };
      try {
        if (type === "moveWindow") {
          const preview = await windows.preview(route.workspace, signal);
          signal.throwIfAborted();
          return this.say(preview.label, {
            ...safe,
            paused: true,
            steps: [
              { type: "cancel", label: "Cancel" },
              {
                type: "moveWindowApply",
                proposal: preview,
                label: "Move once",
                primary: true,
              },
            ],
          });
        }
        const reply =
          type === "omarchyMenu"
            ? await windows.menu(signal)
            : await windows.change(proposal, signal);
        signal.throwIfAborted();
        return this.say(reply, safe);
      } catch (error) {
        signal.throwIfAborted();
        return this.say(error.message, { ...safe, paused: true });
      }
    }
    if (type === "localTools") {
      this.follow = null;
      return this.say(
        'Use these tools right here in Opensky.\n\nSystem · Check performance, check GPU, show failed services, is git installed?, what is using the most RAM?\n\nDocuments · List work files, read notes.md, summarize it, search my files for wallpaper.\n\nEdits · Create notes.md with Hello, replace "Hello" with "Hi" in notes.md, or draft ideas.md about a teal theme. I’ll show you the change first.\n\nDesktop · Open Google Chrome, show widgets, set volume to 40%, commands for theme.',
        {
          goal: "Local tools",
          remember: false,
          steps: [
            {
              type: "document",
              intent: { kind: "list", path: "." },
              label: "Work files",
            },
            {
              type: "diagnose",
              intent: { kind: "failed" },
              label: "Failed services",
            },
            {
              type: "diagnose",
              intent: { kind: "performance" },
              label: "Performance",
            },
            { type: "skills", text: "Show skills", label: "Show skills" },
          ],
        },
      );
    }
    if (type === "diagnose") {
      this.follow = null;
      if (route.intent.kind === "performance") {
        status("Sampling the GPU, CPU and memory…");
        this.goal = input || "Check performance";
        const [detail, activity, cpu, memory] = await Promise.all([
          this.brain.facts(["system"], signal),
          this.gpu(signal).catch(() => "Apple GPU counters unavailable."),
          this.system
            .inspect({ kind: "cpu" }, signal)
            .catch(() => "CPU sample unavailable."),
          this.system
            .inspect({ kind: "ram" }, signal)
            .catch(() => "Memory sample unavailable."),
        ]);
        signal.throwIfAborted();
        return this.say(
          [activity, cpu, memory, detail.system].filter(Boolean).join("\n\n"),
          {
            user: this.goal,
            source: "Performance · Local",
            observation: true,
            checks: [
              "GPU engine counters",
              "CPU",
              "Resident memory",
              "System memory",
              "Local model workers",
            ],
            steps: [
              {
                type: "reason",
                text: "Explain the last performance sample. Identify what actually used compute, CPU or RAM, and suggest a safe next check. Resident memory is not evidence of active processing. State what remains uncertain.",
                label: "Explain",
              },
              {
                type: "diagnose",
                intent: { kind: "performance" },
                label: "Sample again",
              },
              {
                type: "diagnose",
                intent: { kind: "failed" },
                label: "Failed services",
              },
            ],
          },
        );
      }
      status("Checking the local system…");
      const result = await this.system.inspect(route.intent, signal);
      signal.throwIfAborted();
      this.goal = input || "Check local services";
      return this.say(result, {
        source: "System · Local",
        observation: true,
        checks: [route.intent.kind],
        user: this.goal,
        steps: [
          {
            type: "reason",
            text: "Explain the last system result and suggest a safe next step.",
            label: "Explain",
          },
          { type: "localTools", label: "Local tools" },
        ],
      });
    }
    if (
      [
        "document",
        "documentApply",
        "documentReview",
        "documentRevert",
      ].includes(type)
    ) {
      this.follow = null;
      this.lastApp = null;
      this.recent = null;
      this.goal = "Work documents";
      const options = {
        remember: false,
        source: "Work · Local",
        goal: this.goal,
      };
      try {
        if (type === "document" || type === "documentReview") {
          const result =
            type === "document"
              ? await this.work.run(route.intent, { signal, status })
              : this.work.review(proposal, false, true);
          signal.throwIfAborted();
          const body =
            result.text.length > 3980
              ? result.text.slice(0, 3920) +
                "\n\nShowing the first part. Search Work for a specific phrase."
              : result.text;
          return this.say(body, {
            ...options,
            goal: result.goal || this.goal,
            source: result.model
              ? require("./cloud-text").named[this.brain.models?.reason?.answeredBy]
                ? require("./cloud-text").named[this.brain.models.reason.answeredBy] +
                  " · Your file"
                : "Qwen · Local file"
              : options.source,
            steps: result.steps || [
              { type: "localTools", label: "Local tools" },
            ],
          });
        }
        if (type === "documentApply") {
          this.reversal = null;
          status("Saving and checking the document…");
          const result = await this.work.apply(proposal, signal);
          signal.throwIfAborted();
          this.reversal = { file: proposal, until: this.now() + 120000 };
          return this.say(result, {
            ...options,
            goal: proposal.label,
            steps: [
              {
                type: "document",
                intent: { kind: "read", path: proposal.path },
                label: "Read file",
              },
              { type: "undo", label: "Undo…" },
            ],
          });
        }
        const previous = this.reversal;
        this.reversal = null;
        if (
          !previous ||
          previous.file !== proposal ||
          this.now() >= previous.until
        )
          return this.say(
            "The file undo has expired. Review the document again.",
            options,
          );
        status("Checking the document before undo…");
        const result = await this.work.undo(proposal, signal);
        signal.throwIfAborted();
        return this.say(result, options);
      } catch (error) {
        signal.throwIfAborted();
        const message =
          error.constructor?.name === "FileError"
            ? error.message
            : "I couldn’t finish that local file step.";
        return this.say(message + " Which Work document should I check?", {
          ...options,
          paused: true,
          steps: [
            {
              type: "document",
              intent: { kind: "list", path: "." },
              label: "Work files",
            },
            { type: "localTools", label: "Local tools" },
          ],
        });
      }
    }
    if (
      ["app", "catalog", "applyWidget", "compose", "openDraft"].includes(type)
    )
      this.reversal = null;
    if (type === "stop") {
      this.clear();
      this.onEnd?.();
      return { kind: "stop" };
    }
    if (type === "pause") {
      this.brain.stop();
      this.onPause?.();
      return this.say(
        "Task paused. Tell me what to change, or continue when you’re ready.",
        {
          remember: false,
          paused: true,
          steps: [{ type: "continue", label: "Continue" }],
        },
      );
    }
    if (type === "continue")
      return this.handle(this.route("continue"), {
        input: "Continue",
        signal,
        status,
      });
    if (type === "models") {
      const opened = !!this.openModels?.();
      return this.say(
        opened
          ? "Choose a model and usage limit in Live."
          : "Open Live and choose Models to review provider settings.",
        { remember: false },
      );
    }
    if (type === "policy" && typeof route.everyStep === "boolean") {
      if (voice && !route.everyStep)
        return this.say("Nothing changed. Type that setting to allow it.", {
          remember: false,
        });
      try {
        this.brain.online.setAskEveryStep(route.everyStep);
      } catch {
        return this.say("I couldn’t save that. Nothing changed.", {
          remember: false,
        });
      }
      return this.say(
        route.everyStep
          ? "On. I’ll ask before every click again."
          : "Off. I do what you ask right away. Press Escape or say “stop” to cancel.",
        { remember: false },
      );
    }
    if (type === "policy" && typeof route.openai === "boolean") {
      if (voice && route.openai)
        return this.say("Nothing changed. Type that setting to allow it.", {
          remember: false,
        });
      try {
        this.brain.online.setSharesOpenAI(route.openai);
      } catch {
        return this.say(unsaved(route.openai), { remember: false });
      }
      return this.say(
        route.openai
          ? "If Claude can’t answer, OpenAI can now receive what you already share with Claude, through your ChatGPT sign-in. Type “cloud openai off” to stop."
          : "Off. OpenAI no longer receives anything as the backup.",
        { remember: false },
      );
    }
    if (type === "policy" && route.share) {
      const online = this.brain.online;
      // Emails, files and other text are one setting. "all" is all three.
      const all = route.share === "all";
      const scope = ["screen", "pages"].includes(route.share)
        ? route.share
        : "text";
      if (voice && route.allow)
        return this.say("Nothing changed. Type that setting to allow it.", {
          remember: false,
        });
      try {
        const allow = route.allow === true;
        online.setShares({
          pages: all ? allow : online.shares("pages"),
          screen: all ? allow : online.shares("screen"),
          text: all ? allow : online.shares("text"),
          [scope]: allow,
        });
      } catch {
        return this.say(unsaved(route.allow), { remember: false });
      }
      const fast = this.brain.models?.fast;
      if (!route.allow) (fast?.stopAll ?? fast?.stop)?.call(fast);
      const what =
        all
          ? "the page text, emails, files, system details and window pictures your requests need"
          : scope === "pages"
            ? "page text and link names for website questions"
            : scope === "text"
              ? "the emails, files and system details your questions need"
              : "a picture of the window you ask me to click in";
      return this.say(
        route.allow
          ? "Claude Haiku can now receive " +
              what +
              ", through your Claude sign-in. Type “cloud " +
              (all ? "all" : scope) +
              " off” or “local only” to stop."
          : "Off. Opensky no longer sends " + what + ".",
        { remember: false },
      );
    }
    if (type === "policy") {
      if (voice && route.auto && !this.auto)
        return this.say(
          "Still local only. Type “hybrid mode” to allow automatic use.",
          { remember: false },
        );
      if (route.inspect ? this.policyDirty : !this.setAuto(route.auto))
        return this.say(
          "Local only for now. I couldn’t save this setting. Type “local only” to retry before restarting.",
          { remember: false },
        );
      const blocked =
        this.auto && require("./providers").automaticStatus(this.brain.online);
      return this.say(
        this.auto
          ? blocked
            ? "Automatic mode. " +
              blocked +
              (blocked.startsWith("Using local")
                ? ""
                : " Local reasoning is available.")
            : "Automatic mode. Complex typed questions can use " +
              (this.brain.online?.label || "Codex with your ChatGPT plan") +
              ". " +
              (this.brain.online?.shares?.("text")
                ? "Claude can also read the emails, files and page text your questions need. Voice"
                : this.brain.online?.shares?.("screen")
                ? "Cloud screen is on, so clicks can send a picture. Voice"
                : this.brain.online?.shares?.("pages")
                  ? "Cloud pages is on, so website questions can send page text. Screen, voice"
                  : "Screen, voice") +
              " and saved preferences stay local. Type “models” for limits."
          : "Local only. Automatic " +
              (this.brain.online?.name || "Codex") +
              " reasoning is off. Type “hybrid mode” to enable it.",
        {
          remember: false,
          steps: [
            {
              type: "policy",
              auto: !this.auto,
              label: this.auto ? "Stay local" : "Enable auto",
            },
          ],
        },
      );
    }
    if (type === "message") return this.say(text, { remember: false });
    if (["fileJob", "fileJobApply", "fileJobUndo"].includes(type)) {
      this.follow = null;
      this.lastApp = null;
      this.recent = null;
      this.goal = "Work files";
      const options = { remember: false, source: "Work · Local" };
      try {
        if (type === "fileJob") {
          status("Looking in Work…");
          const card = await this.files.preview(route.job, signal);
          return this.say(card.text, {
            ...options,
            paused: true,
            steps: [
              { type: "cancel", label: "Cancel" },
              { type: "fileJobApply", card, label: card.label, primary: true },
            ],
          });
        }
        this.reversal = null;
        if (type === "fileJobUndo")
          return this.say(this.files.undo(signal), options);
        const reply = this.files.apply(route.card, signal);
        this.reversal = { files: true, until: this.now() + 120000 };
        return this.say(reply, {
          ...options,
          steps: [{ type: "undo", label: "Undo…" }],
        });
      } catch (error) {
        signal.throwIfAborted();
        return this.say(
          error.code === "FILES"
            ? error.message
            : "I couldn’t finish that file step. Check the folder in Work.",
          { ...options, paused: true },
        );
      }
    }
    if (["scheme", "schemeApply"].includes(type)) {
      this.follow = null;
      this.goal = "Light or dark mode";
      const options = { remember: false, source: "Omarchy · Local" };
      try {
        if (type === "scheme") {
          const value = route.value || "prefer-" + route.mode;
          if ((await this.scheme.read(signal)) === value)
            return this.say(
              "Apps are already set to " + route.mode + " mode.",
              options,
            );
          const back = value === "default";
          return this.say(
            (back
              ? "Go back to no light or dark preference?"
              : "Set apps and websites to " + route.mode + " mode?") +
              " Your Omarchy theme stays the same.",
            {
              ...options,
              paused: true,
              steps: [
                { type: "cancel", label: "Cancel" },
                {
                  type: "schemeApply",
                  value,
                  label: back
                    ? "Restore"
                    : "Use " + route.mode + " mode",
                  primary: true,
                },
              ],
            },
          );
        }
        this.reversal = null;
        const before = await this.scheme.change(route.value, signal);
        signal.throwIfAborted();
        this.reversal = { scheme: before, until: this.now() + 120000 };
        return this.say(
          route.value === "default"
            ? "Restored and checked."
            : "Apps now use " +
                route.value.replace("prefer-", "") +
                " mode. I checked the setting.",
          { ...options, steps: [{ type: "undo", label: "Undo…" }] },
        );
      } catch {
        signal.throwIfAborted();
        return this.say(
          "I couldn’t verify light or dark mode. Check it before trying again.",
          { ...options, paused: true },
        );
      }
    }
    if (type === "touch") {
      this.goal = "Touch ID support";
      this.follow = null;
      return this.say(this.touch(), {
        checks: ["Omarchy Mac hardware status"],
      });
    }
    if (type === "gpu") {
      status("Sampling GPU activity…");
      this.goal = input || "GPU activity";
      this.follow = null;
      const [info, activity] = await Promise.all([
        this.brain.facts(["system"], signal),
        this.gpu(signal).catch(
          () => "The GPU activity counters are unavailable here.",
        ),
      ]);
      signal.throwIfAborted();
      return this.say([activity, info.system].filter(Boolean).join("\n\n"), {
        user: this.goal,
        observation: true,
        checks: ["GPU engine counters", "System memory", "Local model workers"],
        steps: [
          { type: "gpu", label: "Sample again" },
          {
            type: "reason",
            text: "Explain these GPU readings and the likeliest sources of load. Don’t guess when evidence is missing.",
            label: "Explain",
          },
          ...this.tools(),
        ],
      });
    }
    if (type === "compose") {
      this.goal = "Open an empty Gmail draft";
      this.follow = null;
      if (!this.brain.launcher.canCompose?.())
        return this.blocked(
          input,
          "I couldn’t confirm Gmail as the mail handler.",
        );
      return this.say(
        "Open an empty compose window in Gmail? You can then review and send it yourself.",
        {
          steps: [
            { type: "cancel", label: "Cancel" },
            { type: "openDraft", label: "Open blank draft", primary: true },
          ],
        },
      );
    }
    if (type === "openDraft") {
      status("Opening a blank Gmail draft…");
      try {
        const msg = await this.brain.launcher.compose(signal);
        signal.throwIfAborted();
        return this.say(msg, { user: "Open blank draft" });
      } catch {
        signal.throwIfAborted();
        return this.blocked(
          "Open an empty Gmail draft",
          "I couldn’t verify a new window. Please check Gmail before retrying.",
        );
      }
    }
    if (type === "help")
      return this.say(
        "Ask about this Mac, tell me to change a setting or give me a desktop task. If I pause, correct me or say “continue”. Try “show skills”, “remember that I prefer dark themes”, “local only” or “local tools”.",
        { remember: false },
      );
    if (type === "commandhelp") {
      status("Looking up the installed command guide…");
      const refs = text
        ? await this.brain.library.references(text, 7)
        : await this.brain.library.commands();
      signal.throwIfAborted();
      if (!text)
        return this.say(
          refs.length +
            " installed Omarchy commands. Ask for a topic, for example “commands for theme” or “commands for battery”.",
          { remember: false },
        );
      const lines = refs.map(
        (doc) =>
          doc.route +
          (doc.args ? " " + doc.args : "") +
          "\n" +
          doc.summary +
          (doc.admin ? " · Administrator approval required" : ""),
      );
      return this.say(
        lines.join("\n\n") ||
          "I didn’t find that topic in the command catalog. Which setting or app is it for?",
        {
          source: "Installed command guide",
          goal: text,
          checks: refs.map((d) => d.route),
        },
      );
    }
    if (type === "history") {
      const recent = this.turns
        .slice(-5)
        .map(
          (t) => "You · " + t.user.slice(0, 120) + "\n" + t.reply.slice(0, 270),
        )
        .join("\n\n");
      return this.say(
        recent || "No earlier turns in this task. What are we working on?",
        { remember: false },
      );
    }
    if (type === "undo") {
      const reversal = this.reversal;
      this.follow = null;
      if (reversal && this.now() < reversal.until) {
        if (reversal.scheme)
          return this.perform(
            {
              type: "scheme",
              value: reversal.scheme,
              mode: reversal.scheme.replace("prefer-", ""),
            },
            { input, signal, status, voice },
          );
        if (reversal.files)
          return this.say("Put the files back the way they were?", {
            source: "Work · Local",
            remember: false,
            steps: [
              { type: "cancel", label: "Cancel" },
              { type: "fileJobUndo", label: "Put back", primary: true },
            ],
          });
        if (reversal.file) {
          const p = reversal.file;
          const action =
            p.kind === "create"
              ? "Remove the document I just created"
              : "Restore the document before my edit";
          return this.say(action + "?\n\nWork/" + p.path + "\n\n" + p.summary, {
            source: "Work · Local",
            remember: false,
            steps: [
              { type: "cancel", label: "Cancel" },
              {
                type: "documentRevert",
                proposal: p,
                label:
                  p.kind === "create" ? "Remove created file" : "Restore file",
              },
            ],
          });
        }
        return this.perform(
          { type: "proposal", proposal: reversal.proposal },
          { input, signal, status, voice },
        );
      }
      this.reversal = null;
      return this.say(
        "There’s no recent setting or document I can restore here. What should I check?",
        { paused: true },
      );
    }
    if (type === "asknext")
      return this.say(
        this.goal
          ? "What should I change or check next?"
          : "What would you like me to do?",
        { remember: false },
      );
    if (type === "clarify") {
      this.follow = { type: "choice" };
      return this.say("What would you like me to try instead?", {
        paused: true,
        steps: [{ type: "apps", label: "Available apps" }, ...this.tools()],
      });
    }
    if (type === "apps") {
      const ready = this.apps.filter((a) => a.installed).map((a) => a.name);
      const rest = this.brain.library.apps().filter((n) => !ready.includes(n));
      this.follow = { type: "choice" };
      return this.say(
        "I can open or focus " +
          [...new Set(ready)].join(", ") +
          ".\n\nAlso in the app menu · " +
          rest.join(", ") +
          ".\n\nWhich one do you need?",
        { goal: "App inventory" },
      );
    }
    if (type === "skills") {
      const all = this.brain.library.names(),
        hits = this.brain.library.search(text, 6).map((x) => x.id);
      return this.say(
        all.length +
          " local skills and guides. " +
          (hits.length ? "Relevant · " + hits.join(", ") + ".\n\n" : "") +
          all.join(", ") +
          "\n\nTell me what you want to do and I’ll look up the relevant instructions.",
        { goal: "Shared skills", remember: false },
      );
    }
    if (type === "pace") {
      require("./pace").set(route.slow);
      return this.say(route.slow ? "I’ll work slower, so that you can follow. Say “normal speed” for the quick way." : "Back to full speed.", { remember: false, done: true });
    }
    if (type === "memory") {
      const notes = this.brain.memory.list();
      return this.say(notes.length ? "You told me:\n" + notes.map((n) => "• " + n).join("\n") : "Nothing yet. Say “remember that…”, “always…” or “from now on…”.", { remember: false, goal: "What I remember" });
    }
    // Saying it is the approval, and "forget that" takes it back.
    if (type === "remember" || type === "forget")
      try {
        if (type === "remember") {
          this.brain.memory.add(text);
          return this.say("I’ll remember that.", { remember: false, done: true });
        }
        const gone = text ? this.brain.memory.remove(text) : this.brain.memory.clear();
        return this.say(text ? (gone?.length ? `Forgotten: ${gone.join("; ")}` : "I have no note about that.") : "I’ve forgotten everything you told me to keep.", { remember: false });
      } catch (e) {
        return this.say(e?.code === "SECRET" ? e.message : "I couldn’t save that. I saved nothing.", { remember: false });
      }
    if (type === "cancel") {
      this.follow = null;
      return this.say("Cancelled. What should I do next?", {
        remember: false,
        paused: true,
      });
    }
    if (type === "cloud") {
      const ok = this.consult(text || "");
      return this.say(
        ok
          ? "Review your question in Opensky Live."
          : "Open Live to review your question.",
        { remember: false, done: true },
      );
    }
    if (type === "live") {
      require("./app").show();
      return this.say("Live panel opened", { done: true, remember: false });
    }
    if (type === "widget") {
      if (route.intent.id) this.lastWidget = route.intent.id;
      this.goal = input || "Omarchy bar";
      this.follow = null;
      const { text: answer, proposal: widget } = this.widgets.inspect(
        route.intent,
      );
      return this.say(answer + (widget ? "\n\n" + widget.command : ""), {
        source: "Omarchy · Local",
        checks:
          route.intent.kind === "difference"
            ? []
            : ["Installed widgets", "Bar layout"],
        steps: widget
          ? [
              { type: "cancel", label: "Cancel" },
              {
                type: "applyWidget",
                proposal: widget,
                label: "Apply once",
                primary: true,
              },
            ]
          : this.tools(),
      });
    }
    if (type === "applyWidget") {
      status("Checking the bar layout…");
      try {
        const answer = await this.widgets.change(proposal, signal);
        signal.throwIfAborted();
        return this.say(answer, { user: proposal.label });
      } catch (error) {
        signal.throwIfAborted();
        return this.blocked(proposal.label, error.message);
      }
    }
    if (type === "catalog") {
      status("Checking " + route.entry.name + "…");
      try {
        const msg = await this.programs.open(route.entry, signal);
        signal.throwIfAborted();
        this.follow = null;
        return this.say(msg, { done: true, user: "Open " + route.entry.name });
      } catch {
        signal.throwIfAborted();
        return this.blocked(
          "Open " + route.entry.name,
          "I couldn’t verify that application window.",
        );
      }
    }
    if (type === "fit") return this.fit(route, { input, signal, status, voice });
    if (type === "app") {
      if (!route.substitute) this.tried = new Set();
      // "Switch to the settings": a window that has it in its title comes before the app.
      const want = !route.substitute && require("./plain-open").wants(input);
      const got = want?.kind === "window" && (await require("./plain-open").act(this, want, { signal, status, sure: true }));
      if (got) return got;
      return this.app(route.id, signal, status);
    }
    if (type === "plain") {
      const { want } = route;
      return (await require("./plain-open").act(this, want, { signal, status })) ?? this.say(`I didn’t find a file called “${want.name}” in your usual folders.`, { source: "Opensky", goal: "Open " + want.name, paused: true });
    }
    if (type === "lookup") {
      const want = !route.info && require("./plain-open").wants(input);
      // "Open wikipedia" names a site, "open wikipedia.pdf" and "the notion file" don't.
      if (!route.info && !want?.exact && !want?.said && want?.plain !== false && !this.programs.lookup(text)) {
        const site = await require("./see-open").named(this, text, { signal, status });
        if (site) return site;
      }
      // An app of that name in the menu comes first.
      const got = want && (want.exact || want.said || !this.programs.lookup(text)) && (await require("./plain-open").act(this, want, { signal, status }));
      return got || this.lookup(text, route.info);
    }
    if (type === "appcheck") {
      status("Checking launchers and open windows…");
      const ids = new Set(route.ids);
      const browsers = group[0].some((id) => ids.has(id));
      if (browsers) {
        ids.add("chrome");
        ids.add("chromium");
      }
      const rows = await this.brain.launcher.inspect([...ids], signal);
      signal.throwIfAborted();
      const available = rows.filter((a) => a.installed || a.windows > 0);
      const recommended =
        available.find((a) => route.ids.includes(a.id)) || available[0];
      const choices = available.filter(
        (a) => a.id !== "browser" || available.length === 1,
      );
      const lines = rows.map(
        (a) =>
          a.name +
          " · " +
          (a.installed ? "launcher " + a.methods[0] : "no known launcher") +
          (a.windows == null
            ? " · window check unavailable"
            : " · " +
              a.windows +
              " open window" +
              (a.windows === 1 ? "" : "s")),
      );
      const intro =
        browsers &&
        ids.has("chromium") &&
        (route.ids.includes("chrome") || route.ids.includes("chromium"))
          ? "Google Chrome and Chromium use different launchers and window names. Looking for one can miss the other."
          : "";
      const suggest = recommended
        ? "Should I " +
          (recommended.windows > 0 ? "focus " : "open ") +
          recommended.name +
          "?"
        : "Which app should I look for instead?";
      this.goal = input || this.goal || "Check installed apps";
      this.lastApp = route.ids[0];
      this.follow = {
        type: "app",
        id: route.ids[0],
        offer: recommended?.id,
        until: this.now() + 120000,
      };
      return this.say(
        [intro, lines.join("\n"), suggest].filter(Boolean).join("\n\n"),
        {
          checks: ["Installed launchers", "Hyprland windows"],
          steps: [
            ...choices.slice(0, 2).map((a) => ({
              type: "app",
              id: a.id,
              label: (a.windows > 0 ? "Focus " : "Open ") + a.name,
              primary: a === recommended,
            })),
            ...this.tools(),
          ],
        },
      );
    }
    if (type === "appinfo") {
      const app = this.apps.find((x) => x.id === route.id);
      this.lastApp = app.id;
      this.goal = "Check for " + app.name;
      this.follow = {
        type: "app",
        id: app.id,
        offer: app.installed ? app.id : undefined,
        onYes: !app.installed ? { type: "appcheck", ids: [app.id] } : undefined,
        until: this.now() + 120000,
      };
      return this.say(
        app.installed
          ? app.name +
              " has a launcher here. I found " +
              app.methods.join(", ") +
              ". Open it?"
          : "I couldn’t find a launcher for " +
              app.name +
              ". Should I check for a running window or look for alternatives?",
        {
          steps: [
            {
              type: app.installed ? "app" : "appcheck",
              ids: [app.id],
              id: app.id,
              label: app.installed ? "Open " + app.name : "Check windows",
              primary: true,
            },
            { type: "apps", label: "Other apps" },
          ],
        },
      );
    }
    if (type === "check") {
      // A separate question must not leave a stale "yes" armed for an
      // unrelated app or setting. Keep the original goal for recovery buttons.
      if (
        input &&
        this.follow &&
        !this.plan &&
        !/^(?:check again|check apps|check windows|look around|check (?:this |the )?computer)$/i.test(
          input,
        )
      )
        this.follow = null;
      if (!this.goal || !this.follow) this.goal = input || "Check this Mac";
      status("Inspecting this Mac…");
      // A reviewed Live command can carry a direct reading after its
      // spoken flag is cleared. Use the already selected topics. The
      // fixed reader delegates every other request to brain.facts.
      const data = await require("./voice-cues").finalReadings(
        this.brain,
        route.topics,
        signal,
      );
      signal.throwIfAborted();
      return this.say(
        Object.values(data).join("\n\n") +
          (this.follow ? "\n\nWhat should I try next?" : ""),
        {
          checks: Object.keys(data),
          steps: [
            {
              type: "reason",
              text: "Explain these results and help me with the current task.",
              label: "Explain",
            },
            ...this.tools(),
          ],
        },
      );
    }
    if (type === "relative") {
      status("Checking the current setting…");
      try {
        const p = await this.brain.machine.relative(text, signal);
        signal.throwIfAborted();
        if (!p) throw Error("I couldn’t identify that change.");
        return this.perform(
          { type: "proposal", proposal: p },
          { input, status, signal, voice },
        );
      } catch (err) {
        signal.throwIfAborted();
        return this.blocked(
          input,
          /^(?:Choose a|Could not check)/.test(err.message)
            ? err.message
            : "I couldn’t choose a safe target from the current setting. Give me a specific level or workspace.",
        );
      }
    }
    if (type === "proposal") {
      this.goal = proposal.label;
      this.follow = {
        type: "suggested",
        draft: route,
        correctUntil: this.now() + 12000,
        until: this.now() + 120000,
      };
      return this.say(
        proposal.label + "? I’ll check the result after applying it.",
        {
          steps: [
            { type: "cancel", label: "Cancel" },
            { type: "apply", proposal, label: "Apply once", primary: true },
          ],
        },
      );
    }
    if (type === "apply") {
      status("Applying and checking…");
      this.follow = null;
      const reversal = this.reversal;
      this.reversal = null;
      if (
        proposal.restore &&
        (reversal?.proposal !== proposal || this.now() >= reversal.until)
      )
        return this.say(
          "The undo period has ended. Check the current setting before choosing a new value.",
          { paused: true },
        );
      try {
        let restore;
        const result = await this.brain.machine.change(
          proposal,
          signal,
          (p) => {
            restore = p;
          },
        );
        signal.throwIfAborted();
        if (restore)
          this.reversal = { proposal: restore, until: this.now() + 120000 };
        return this.say(result, {
          user: proposal.label,
          steps: restore ? [{ type: "undo", label: "Undo…" }] : [],
        });
      } catch (error) {
        signal.throwIfAborted();
        return this.blocked(
          proposal.label,
          /^The (?:volume|mute|workspace|brightness) setting or device changed\./.test(
            error.message,
          )
            ? error.message
            : "I couldn’t verify the change. It may already have taken effect.",
        );
      }
    }
    if (type === "draft") return { kind: "draft", text: route.input };
    if (type === "reviewAgain") {
      const draft = route.draft;
      if (route.correction) {
        this.lastApp = null;
        this.follow = null;
        this.goal = route.correction;
      }
      if (draft.type === "proposal")
        return this.perform(draft, { signal, status, input });
      return this.say(
        route.correction
          ? "Changed to “" +
              route.correction +
              "”. Review this step to continue."
          : "Review this next step before continuing.",
        {
          steps: [draft, { type: "cancel", label: "Cancel" }],
          remember: false,
        },
      );
    }
    if (type === "reason") {
      const contextual = !!route.force || needsContext(input) || goesOn(this, input);
      // A delayed local decision must not hand an earlier prompt to a different provider.
      const automatic = this.auto;
      const profile = this.brain.online?.active?.fingerprint;
      if (
        this.suggestible.delete(route) &&
        !complex(text) &&
        // "Copy it into my notes and save" is not a wish to open Notes.
        !severalSteps(text) &&
        !voice &&
        !route.force &&
        !this.plan &&
        (!contextual || !this.goal) &&
        !this.paused &&
        !this.follow &&
        input &&
        require("./polite").polite(input).trim() === text
      ) {
        const choice = await require("./local-intent").propose(
          this,
          text,
          signal,
          status,
        );
        signal.throwIfAborted();
        if (suggestionEpoch !== this.suggestionEpoch)
          throw new DOMException("Cancelled", "AbortError");
        if (choice) {
          return this.showSuggestion(
            {
              type: "suggestedTask",
              id: choice.id,
              label: choice.label,
              quick: choice.quick === true,
              semantic: choice.semantic === true,
              until: this.now() + 60000,
              primary: true,
            },
            text,
          );
        }
      }
      if (
        !voice &&
        !route.force &&
        !route.localOnly &&
        !this.plan &&
        !this.paused &&
        input &&
        this.understood !== text &&
        (!contextual || !this.goal) &&
        require("./polite").polite(input).trim() === text
      ) {
        const meant = await this.understand(text, signal, status);
        signal.throwIfAborted();
        if (meant) return this.perform(meant, { input, signal, status });
      }
      this.understood = null;
      this.brain.models?.prepareDecision?.(false);
      const resume = !!this.goal && contextual;
      if (!resume) this.goal = text;
      this.follow = null;
      const reference = this.operator.question(text);
      const useGuide = !!(
        reference &&
        !route.localOnly &&
        this.auto &&
        !contextual &&
        !voice &&
        manual(text) &&
        !route.force
      );
      const result = await this.brain.advise(text, this.turns, signal, {
        local: route.localOnly === true,
        status,
        followUp: contextual,
        allowCloud:
          automatic &&
          this.auto &&
          profile === this.brain.online?.active?.fingerprint &&
          !voice &&
          !contextual &&
          !useGuide &&
          route.allowCloud === true,
        force: route.force,
      });
      signal.throwIfAborted();
      if (useGuide && uncertain(result))
        return this.operator.handle(this, reference, {
          input,
          signal,
          status,
          voice,
        });
      const draft = safeDraft(result.draft, this.apps, this.brain.machine);
      if (draft)
        this.follow = { type: "suggested", draft, until: this.now() + 120000 };
      return this.say(
        result.say +
          (draft?.type === "draft"
            ? "\n\nSuggested step · " + draft.input
            : ""),
        {
          source: result.source,
          // The card is titled with what was asked now, unless that is only a "why?".
          ...(resume && text.split(/\s+/).length > 4 && { goal: text }),
          checks: result.checks,
          steps: [
            draft,
            reference,
            { type: "localTools", label: "Local tools" },
            ...this.tools(this.goal),
          ],
          user: text,
        },
      );
    }
    return this.say("Tell me what to try next.", { remember: false });
  }
}
// The window in front only, cut and covered as for a cloud click. Nothing is
// sent from here, and any doubt gives no picture.
async function picture(driver, signal) {
  const click = require("./cloud-click");
  const { same } = require("./window-scope");
  const electron = require("electron");
  const before = await click.scope(signal);
  if (!before || !click.ready()) return null;
  const { name } = await driver.monitor();
  const shot = await driver.screenshot(name);
  const after = await click.scope(signal);
  signal.throwIfAborted();
  if (!same(before, after)) return null;
  // The fast capture gives plain pixels, the older one a PNG file.
  const image = Buffer.isBuffer(shot?.image)
    ? electron.nativeImage.createFromBitmap(shot.image, {
        width: shot.width,
        height: shot.height,
      })
    : Buffer.isBuffer(shot)
      ? electron.nativeImage.createFromBuffer(shot)
      : null;
  if (!image || image.isEmpty()) return null;
  return click.view(image.toDataURL(), electron, after)?.image ?? null;
}
const applied = new WeakSet();
let active;
function install(linux) {
  if (applied.has(linux)) return;
  const make = linux.linux;
  linux.linux = (...args) => {
    const driver = make(...args);
    if (driver.hypr) {
      driver.desk = active = new Task({ persistPolicy: true });
      driver.numbered = new (require("./numbered").Numbered)({ monitor: () => driver.monitor() });
      active.operator.picture = (signal) => picture(driver, signal);
      active.operator.aside = (need, rather, signal) => {
        const { BrowserWindow, screen } = require("electron");
        const all = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
        const clients = () => require("./hypr-info").read("clients", signal);
        const { aside } = require("./placement");
        const bar = all.find((w) => w.webContents.getURL().endsWith("/bar.html"));
        const panel = all.find((w) => w.getTitle() === "Opensky Live");
        // The Live panel lies over other windows too, and the picture of the
        // window doesn't show it.
        return Promise.all([
          aside(bar, screen, clients, need, rather, signal),
          aside(panel, screen, clients, need, rather, signal, "Opensky Live"),
        ]).then(([was]) => was);
      };
    }
    return driver;
  };
  applied.add(linux);
}
module.exports = {
  Task,
  needsContext,
  lately,
  install,
  active: () => active,
  findApp,
  topicQuery,
  safeDraft,
  speechPreview,
  visualQuestion,
};
