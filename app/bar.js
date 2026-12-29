const $ = (id) => document.getElementById(id);
const input = $("prompt");
const panel = $("bar");
// A non-interactive status stays out of the keyboard and approval paths.
const stripStatus = h("span.strip-status", { hidden: true });
$("command").append(stripStatus);
const talkButton = h(
  "button",
  {
    id: "talk",
    hidden: true,
    title: "Talk · Stays on until you turn it off or say “thank you”",
    "aria-label": "Start hands-free listening",
    onclick: (e) => {
      if (
        e.isTrusted &&
        !talkButton.hidden &&
        document.hasFocus() &&
        !document.hidden
      )
        void beginVoice(false, undefined, true);
    },
  },
  "Talk",
);
let scrollPossible = false,
  scrollOnly = false,
  previewScrollId = 0,
  scrollTimer;
const scrollButton = h(
  "button",
  {
    id: "scroll-talk",
    hidden: true,
    title: "Allow voice scrolling on this Chrome page…",
    "aria-label": "Review voice scrolling on this Chrome page",
    onclick: async (e) => {
      if (
        !e.isTrusted ||
        scrollButton.hidden ||
        !document.hasFocus() ||
        document.hidden
      )
        return;
      const id = ++previewScrollId;
      const offer = await sky
        .invoke("voice", false, undefined, true, "scroll-preview")
        .catch(() => null);
      if (
        id !== previewScrollId ||
        !offer ||
        scrollButton.hidden ||
        !document.hasFocus() ||
        document.hidden
      )
        return;
      const current = () =>
        id === previewScrollId &&
        !$("sheet").hidden &&
        $("sheet").dataset.kind === "scroll-scope";
      function dismiss() {
        if (!current()) return;
        closeSheet();
        refresh();
      }
      const approve = btn(
        "pri",
        "Start for 12s",
        (event) => {
          if (
            !event.isTrusted ||
            !current() ||
            !document.hasFocus() ||
            document.hidden ||
            input.value.trim() ||
            voice ||
            busy ||
            !scrollPossible
          )
            return;
          dismiss();
          void beginVoice(false, undefined, true, offer.token);
        },
        { id: "start-scroll" },
      );
      openSheet(
        "scroll-scope",
        h(".scroll-head", null, "Voice scroll"),
        h(".scroll-tab", { dir: "auto", title: offer.title }, offer.title),
        h(
          ".scroll-help",
          null,
          "Wait for “Scroll only”. Say “scroll down” or “scroll up” for this page. Say “stop” or use the mouse or keyboard to turn off the local mic.",
        ),
        two(btn("sec", "Cancel", dismiss), approve),
      );
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(dismiss, 15000);
      announce(
        "Voice scroll. Confirm the Chrome tab before starting the microphone.",
      );
    },
  },
  "Scroll…",
);
$("go").before(scrollButton, talkButton);
const collapseChat = h(
  "button",
  {
    id: "collapse-chat",
    hidden: true,
    title: "Collapse to the blue button and pause capture",
    "aria-label": "Collapse chat",
    onclick: () => sky.send("launcher", "collapse"),
  },
  draw("close"),
);
const cornerChat = h(
  "button",
  {
    id: "corner-chat",
    hidden: true,
    title: "Click to open Opensky · Drag to move",
    "aria-label": "Open Opensky chat",
  },
  h("img", { src: "../assets/icon.svg", alt: "", draggable: "false" }),
);
$("command").append(collapseChat);
panel.append(cornerChat);
let grip = null,
  dragged = false;
cornerChat.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  dragged = false;
  grip = {
    id: e.pointerId,
    x: e.screenX,
    y: e.screenY,
    dx: e.clientX,
    dy: e.clientY,
  };
  cornerChat.setPointerCapture(e.pointerId);
};
cornerChat.onpointermove = (e) => {
  if (!grip || grip.id !== e.pointerId || !(e.buttons & 1)) return;
  if (!dragged && Math.hypot(e.screenX - grip.x, e.screenY - grip.y) < 4)
    return;
  dragged = true;
  sky.send(
    "launcher",
    "move",
    Math.round(e.screenX - grip.dx),
    Math.round(e.screenY - grip.dy),
  );
};
cornerChat.onpointerup = cornerChat.onlostpointercapture = () => {
  grip = null;
};
cornerChat.onpointercancel = () => {
  grip = null;
  dragged = true;
};
cornerChat.onclick = (e) => {
  if (!dragged || !e.detail) sky.send("launcher", "expand");
  dragged = false;
};
const closeReply = $("close-reply");
let practice = "";
const lastBarButton = () => ($("go").hidden ? $("gear") : $("go"));
const wave = new Wave($("wave"));
closeReply.append(draw("close"));
$("go").append(draw("mic"));
$("stop").append(draw("stop"));

let prefs,
  lesson,
  // What the bar is doing. Only the main process changes it, except for a
  // voice session that is starting here.
  mode = "idle",
  said = "",
  hint = "",
  over = false,
  voice = false,
  handsFree = false,
  audioReady = false,
  busy = false,
  stream,
  context,
  audioTimer,
  doneTimer,
  recordTimer,
  recorder,
  display,
  opening,
  displayVersion = 0,
  version = 0;
const video = document.createElement("video");
video.muted = true;

// Match the native surface to the painted strip, even when collapsing a
// tall reply. A delayed shrink leaves an empty compositor backdrop on X11.
let size = { width: 240, height: 42 };
const measure = document.createElement("canvas").getContext("2d");
function wantedWidth() {
  if (!scrollButton.hidden) return Math.min(356, screen.availWidth - 24);
  if (["thread", "steering"].includes($("sheet").dataset.kind))
    return Math.min(402, screen.availWidth - 24);
  if (!$("sheet").hidden || !$("settings").hidden) return 352;
  // Pointing at the bar shows Settings in the field's room. Growing from the
  // center would move the microphone out from under the pointer.
  if (mode === "idle" && (!hint || input.value))
    return input.value || (over && prefs?.localTask)
      ? 320
      : !talkButton.hidden
        ? // “Scroll…” shows up when the pointer arrives. Its room is there from
          // the start, or the microphone would slide away under the click.
          Math.min(356, screen.availWidth - 24)
        : handsFree
          ? 292
          : 240;
  if (handsFree && !said) return 292;
  if (mode === "listening" && !said) return prefs?.localTask ? 240 : 190;
  const style = getComputedStyle(input);
  measure.font = style.font || style.fontSize + " sans-serif";
  const extra = { listening: 180, paused: 88 + $("carry").offsetWidth };
  return Math.min(
    400,
    Math.max(
      handsFree || !talkButton.hidden ? 292 : 220,
      Math.ceil(measure.measureText(said || hint).width) +
        (extra[mode] || 118) +
        (handsFree ? 80 : 0),
    ),
  );
}
function resize(width, height) {
  if (width === size.width && height === size.height) return;
  size = { width, height };
  sky.send("resize", width, height);
}
function fit() {
  if (!cornerChat.hidden) return;
  setRoom();
  const width = wantedWidth();
  panel.style.width = width + "px";
  const height = panel.offsetHeight;
  if (!height) return;
  resize(width, height);
}
new ResizeObserver(fit).observe(panel);
// Moving to a shorter display can leave the panel itself unchanged. Fit
// open pages on a screen change and read the work area when opening one.
function setRoom() {
  const room = Math.max(160, (screen.availHeight || 800) - 24);
  panel.style.setProperty("--room", room + "px");
}
setRoom();
screen.addEventListener?.("change", fit);

function announce(text) {
  if ($("live").textContent !== text) $("live").textContent = text;
}
function refresh() {
  // A missed phrase can briefly return to idle with Talk still on. Never
  // allow a settings page to cover its indicator and Stop button.
  if (handsFree && !$("settings").hidden) {
    reset();
    sky.send("stop", "type-instead");
    return;
  }
  collapseChat.hidden = !prefs?.localTask;
  const typed = !!input.value.trim();
  const idle = mode === "idle" || mode === "steering";
  if (
    $("sheet").dataset.kind === "scroll-scope" &&
    (typed || voice || busy || !scrollPossible || mode !== "idle")
  )
    closeSheet();
  const running =
    voice || busy || ["listening", "working", "waiting"].includes(mode);
  const recording = mode === "recording";
  panel.classList.toggle(
    "wide",
    idle && (over || typed || !$("settings").hidden),
  );
  panel.classList.toggle("listening", mode === "listening");
  panel.classList.toggle("heard", mode === "listening" && !!said);
  // An input method such as Korean only works in a field that has the
  // keyboard. While typing is possible the field is there, only unseen.
  const unseen = !idle && typable();
  const back = input.hidden;
  panel.classList.toggle("unseen", unseen);
  input.hidden = !idle && !unseen;
  if (prefs?.localTask)
    input.title = prefs.taskAuto
      ? "Local first · Complex typed questions may use your selected model. Type “models” to change it."
      : "Local only · Type “hybrid mode” to allow your selected model for complex typed questions.";
  const hasReply = !$("sheet").hidden && $("sheet").dataset.kind === "reply";
  input.placeholder = lesson
    ? lesson.editor
      ? tr("Edit workflow…")
      : tr("Learning · {count}/8", { count: lesson.count })
    : mode === "steering"
      ? "Add a correction…"
      : !$("sheet").hidden && $("sheet").dataset.kind === "thread"
        ? "Reply or change direction…"
        : hasReply
          ? tr("Ask a follow-up…")
          : hint ||
            (prefs?.oneWindow ? tr("One window only") : tr("Ask Opensky…"));
  closeReply.hidden = !!lesson || !hasReply || !idle || running;
  closeReply.title = tr("Close");
  closeReply.setAttribute("aria-label", closeReply.title);
  const localMic = !!(
    voice &&
    (handsFree || (prefs?.localTask && prefs.hears === "here"))
  );
  const showRoute =
    prefs?.localTask &&
    mode === "idle" &&
    !typed &&
    !hint &&
    $("sheet").hidden &&
    $("settings").hidden;
  stripStatus.hidden = !localMic && !showRoute;
  stripStatus.classList.toggle("live-mic", localMic);
  stripStatus.classList.toggle("ready-mic", localMic && audioReady);
  stripStatus.classList.toggle(
    "short-mic",
    localMic && !handsFree && (mode !== "listening" || !!said),
  );
  stripStatus.textContent = localMic
    ? audioReady
      ? handsFree
        ? scrollOnly
          ? "Scroll only"
          : "Hands-free"
        : "Local mic"
      : "Starting…"
    : prefs?.taskAuto
      ? "Auto"
      : "Local";
  stripStatus.title = localMic
    ? audioReady
      ? handsFree
        ? scrollOnly
          ? "Local mic on · Say “Scroll up”, “Scroll down” or “Stop”"
          : "Local mic on until you turn it off or say “thank you”"
        : "Local microphone on"
      : "Starting local microphone"
    : input.title;
  $("stop").title = localMic ? "Stop listening and end task" : tr("Stop");
  $("stop").setAttribute("aria-label", $("stop").title);
  $("words").hidden = idle || (mode === "listening" && !said);
  $("words").textContent = said;
  $("rec").hidden = !recording;
  $("wave").hidden = mode !== "listening";
  $("gear").hidden =
    !idle || localMic || mode === "steering" || !!prefs?.wayland;
  const open = !$("settings").hidden;
  $("gear").replaceChildren(draw(open ? "close" : "gear"));
  $("gear").title = tr(open ? "Close" : "Settings");
  $("gear").setAttribute("aria-label", $("gear").title);
  $("carry").hidden = mode !== "paused";
  $("mark").hidden = !["working", "done"].includes(mode);
  $("mark").className = "st " + (mode === "done" ? "ok" : "go");
  $("stop").hidden = !(running || recording || lesson);
  // Typing works without a microphone. The button then sends what's written.
  const voiceOff =
    !!lesson || prefs?.oneWindow || prefs?.wayland || prefs?.voice === false;
  talkButton.hidden = !(
    prefs?.localTask &&
    prefs.hears === "here" &&
    !voiceOff &&
    !typed &&
    mode === "idle" &&
    !running &&
    !open &&
    ($("sheet").hidden || ["thread", "reply"].includes($("sheet").dataset.kind))
  );
  scrollButton.hidden =
    talkButton.hidden || !scrollPossible || !$("sheet").hidden || !!hint;
  $("go").hidden =
    (running && !(mode === "steering" && typed)) ||
    recording ||
    ["paused", "done"].includes(mode)
      ? true
      : voiceOff && !typed;
  $("go").classList.toggle("mic", !typed);
  $("go").classList.toggle("stop", typed);
  $("go").replaceChildren(draw(typed ? "send" : "mic"));
  $("go").title =
    !typed && !talkButton.hidden
      ? "Talk · Stays on until you turn it off or say “thank you”"
      : tr(typed ? "Send" : "Start listening");
  $("go").setAttribute("aria-label", $("go").title);
  if (mode === "listening") wave.start();
  else wave.stop();
  // The button that had the keyboard may just have gone.
  const at = document.activeElement;
  if (
    (unseen || (idle && back && !open)) &&
    (!at || at === document.body || at.closest("[hidden]"))
  )
    input.focus();
  fit();
}
function show(next, text = "") {
  clearTimeout(doneTimer);
  clearInterval(recordTimer);
  mode = next;
  said = text;
  hint = "";
  if (!["idle", "listening"].includes(next)) closeSheet();
  announce(next === "listening" ? tr("Listening") : text);
  refresh();
}
let updateRequest,
  // The button of a pause that Enter in the empty bar presses.
  carryOn;
function answerUpdate(action = "dismiss") {
  if (updateRequest === undefined) return;
  sky.send("next", action, updateRequest);
  updateRequest = undefined;
}
function closeSheet() {
  if ($("sheet").dataset.kind === "scroll-scope") {
    ++previewScrollId;
    clearTimeout(scrollTimer);
  }
  answerUpdate();
  carryOn = undefined;
  $("sheet").hidden = true;
  $("sheet").dataset.kind = "";
  $("sheet").replaceChildren();
}
function openSheet(kind, ...nodes) {
  // A replacement can arrive without first closing the old sheet.
  answerUpdate();
  carryOn = undefined;
  if (!$("settings").hidden) closeSettings();
  $("sheet").replaceChildren(...nodes.filter(Boolean));
  $("sheet").dataset.kind = kind;
  $("sheet").hidden = false;
  $("sheet").scrollTop = 0;
  refresh();
}

// Replies are data. Only bold, lists and web addresses get any formatting.
function inline(text) {
  return text
    .split(/(\*\*[^*\n]+\*\*|https:\/\/[^\s<>"”)\]]+[^\s<>"”)\].,;:!?])/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4
        ? h("b", null, part.slice(2, -2))
        : part.startsWith("https://")
          ? h(
              "a",
              {
                role: "link",
                tabindex: "0",
                onclick: () => sky.invoke("openLink", part).catch(fail),
                onkeydown: (e) => e.key === "Enter" && e.currentTarget.click(),
              },
              part,
            )
          : part,
    );
}
// The same marks would only be noise to a screen reader.
const withoutMarks = (text) =>
  text
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^[^\S\n]*#{1,6}[^\S\n]+/gm, "");
function reply(text) {
  const node = h(".reply", {
    role: "region",
    "aria-label": tr("Answer"),
    tabindex: "0",
    dir: "auto",
    lang: input.lang,
  });
  let list;
  for (const line of text.split("\n")) {
    // Numbers have room for two digits. A year at the start of a line is text.
    const item = /^\s*(?:([-*•])|(\d{1,2})[.)])\s+(.+)/.exec(line);
    if (item) {
      const [, bullet, number, content] = item;
      const kind = bullet ? "ul" : "ol";
      // A blank line or a bullet between two steps starts another list. Count
      // on from the number in the reply, or every step would be number 1.
      if (list?.localName !== kind)
        node.append((list = h(kind, { start: number })));
      list.append(h("li", null, ...inline(content)));
      continue;
    }
    list = null;
    const plain = line.trim().replace(/^#{1,6}\s+/, "");
    if (plain) node.append(h("p", null, ...inline(plain)));
  }
  return node;
}
// Keep the scroll container and unchanged paragraphs while the answer grows.
// Replacing the sheet on each update drops keyboard focus and text selection.
function showReply(text) {
  const next = reply(text);
  const current = document.querySelector("#sheet .reply");
  if (!current) return openSheet("reply", next);
  const top = current.scrollTop;
  const focused = current.contains(document.activeElement);
  current.lang = next.lang;
  let index = 0;
  for (const child of [...next.children]) {
    const old = current.children[index++];
    if (!old) current.append(child);
    else if (!old.isEqualNode(child)) old.replaceWith(child);
  }
  while (current.children.length > index) current.lastChild.remove();
  if (focused && !current.contains(document.activeElement))
    current.focus({ preventScroll: true });
  current.scrollTop = top;
  refresh();
}
// A problem or a decision. The main process sends the words and names the
// action behind each button. Nothing here can approve anything.
function notice({
  title,
  text,
  left,
  right,
  progress,
  updateRequest: request,
}) {
  mode = "idle";
  said = "";
  const button = (kind, b) =>
    btn(kind, b.label, () => {
      if (request !== undefined) {
        if (request !== updateRequest) return;
        answerUpdate(b.act);
      }
      closeSheet();
      refresh();
      if (request !== undefined) return;
      if (b.act === "settings") openSettings(b.page);
      else if (b.act === "mic") sky.invoke("permissions", "mic").catch(fail);
      else sky.send("next", b.act);
    });
  const buttons = [left && button("sec", left), right && button("pri", right)];
  openSheet(
    "notice",
    h("b.sh", null, title),
    h("p.sp2", { dir: "auto" }, text),
    progress !== undefined &&
      h(".prog", null, h("i", { style: `width:${progress}%` })),
    (left || right) && two(...buttons.filter(Boolean)),
  );
  updateRequest = request;
  if (right?.act === "carry") carryOn = buttons[1];
  announce(title + ". " + text);
}
// Something to say when the bar has nothing else to show. It never covers a
// reply, a problem or Settings, and never interrupts listening.
let offered,
  closing,
  settled = false;
function offer(data = offered) {
  offered = data;
  if (!data || !settled) return;
  if (lesson || voice || busy || starting !== undefined || mode !== "idle")
    return;
  if (!$("settings").hidden || !$("sheet").hidden || input.value.trim()) return;
  offered = undefined;
  notice(data);
  $("sheet").dataset.kind = "offer";
  closing = data.close;
  if (data.seen) sky.send("next", data.seen);
}
function fail(e) {
  notice({
    title: tr("That didn’t work"),
    text: tr(reason(e)),
    right: { label: tr("OK"), act: "dismiss" },
  });
}
function taskButton(label, fn, primary = false) {
  return h(
    "button.btn.sm." + (primary ? "pri" : "sec"),
    {
      onclick: (e) => {
        if (!e.isTrusted) return;
        e.currentTarget.disabled = true;
        if (fn() === false) e.currentTarget.disabled = false;
      },
    },
    label,
  );
}
function showTask({
  text,
  source,
  goal,
  paused,
  checks,
  buttons,
  auto,
  suggestion,
}) {
  $("sheet").dataset.suggestion = suggestion || "";
  show(voice ? "listening" : "idle");
  const details = checks?.length
    ? h(
        "details.taskchecks",
        null,
        h("summary", null, "What I checked"),
        h(
          "p",
          null,
          checks.map((x) => x.replace(/^skill:/, "Guide · ")).join(" · "),
        ),
      )
    : null;
  const stepNodes = (buttons || []).map((b) =>
    taskButton(
      b.label,
      () => {
        if (input.value.trim()) {
          input.focus();
          refresh();
          return false;
        }
        sky.send("next", "task", b.id);
      },
      b.primary,
    ),
  );
  openSheet(
    "thread",
    h(
      ".tasktop",
      null,
      h("span", null, (paused ? "Paused · " : "") + source),
      h(
        "span.taskmode",
        {
          title:
            "Say or type “local only”. Type “hybrid mode” to turn automatic use back on.",
        },
        auto ? "Auto" : "Local only",
      ),
    ),
    goal && h(".taskgoal", { title: goal, dir: "auto" }, goal),
    h(".tasktext", { tabindex: "0", dir: "auto" }, text),
    details,
    stepNodes.length > 0 && h(".taskbuttons", null, ...stepNodes),
    h(
      ".tasklinks",
      null,
      taskButton("History", () => sky.send("command", "show task history")),
      taskButton("Browser", () => sky.send("command", "browser tools")),
      taskButton("Open Live", () => sky.send("command", "Open Live")),
      taskButton("End task", () => sky.send("command", "end task")),
    ),
  );
  announce(text);
}
function finish({ kind, text, notice: problem, ...props }) {
  clearTimeout(startErrorTimer);
  if (kind === "thread") return showTask({ text, ...props });
  if (kind === "notice") return notice(problem);
  if (kind === "paused") return show("paused", text);
  if (kind === "missed" && !text) return show(voice ? "listening" : "idle");
  if (kind === "missed" || kind === "note") {
    show("idle");
    hint = text;
    announce(text);
    doneTimer = setTimeout(() => {
      show(voice ? "listening" : "idle");
    }, 5000);
    return refresh();
  }
  if (kind === "reply") {
    show(voice ? "listening" : "idle");
    showReply(text);
    return announce(withoutMarks(text));
  }
  show("done", text);
  doneTimer = setTimeout(() => {
    if (mode === "done") show(voice ? "listening" : "idle");
  }, 2000);
}

panel.onmouseenter = () => {
  // Keep the mic and × still while moving the pointer onto them.
  if (prefs?.localTask) return;
  over = true;
  refresh();
};
input.onclick = () => {
  if (!prefs?.localTask) return;
  over = true;
  refresh();
};
panel.onmouseleave = () => {
  over = false;
  refresh();
};
let preparing = false;
input.oninput = (event) => {
  typing();
  if (handsFree && event.isTrusted) {
    reset();
    sky.send("stop", "type-instead");
  }
  refresh();
  if (prefs?.localTask) {
    if (!event.isTrusted || document.activeElement !== input) return;
    const text = input.value.trimStart();
    if (!text && preparing) {
      preparing = false;
      sky.send("warm", "discard");
    } else if (
      !preparing &&
      text.length >= 6 &&
      text.length <= 160 &&
      /^(?:(?:hey )?(?:can|could|would|will) you|i (?:want|need|would like)|(?:please )?(?:show me|take me|help me|where|find|locate|look for|which|how much|how many|how do|do i|is there|what time|what does|does the))\b/i.test(
        text,
      )
    ) {
      // Only this fixed, local hint crosses IPC. Never send partial typing.
      preparing = true;
      const navigation =
        /^(?:please )?(?:find|locate|look for|take me to)\b/i.test(text);
      sky.send("warm", navigation ? "navigation" : "decision");
    }
  } else if (!lesson && !prefs?.wayland && input.value.length === 1)
    sky.send("warm");
};
$("gear").onfocus = () => {
  over = true;
  refresh();
};
$("gear").onblur = () => {
  over = panel.matches(":hover");
  refresh();
};
function releaseDisplay() {
  displayVersion++;
  lastSample = null;
  pendingFrame?.finish();
  if (recorder?.state === "recording") recorder.stop();
  const current = display;
  display = null;
  opening = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  current?.getTracks().forEach((t) => t.stop());
}
function muteMic() {
  version++;
  clearTimeout(audioTimer);
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  voice = handsFree = audioReady = waiting = scrollOnly = false;
}
function reset() {
  muteMic();
  releaseDisplay();
  busy = false;
  if (!["idle", "done", "paused"].includes(mode)) show("idle");
  refresh();
}
// Opening Settings ends listening and screen sharing, also when voice is
// still connecting.
function stopListening() {
  if (!voice && starting !== version) return;
  reset();
  sky.send("stop");
}
let silent = false;
// A local version can offer a microphone that doesn't hear what the speakers
// play. Chromium's own echo cancellation only knows the sound of this app.
async function openMicrophone() {
  const devices = navigator.mediaDevices;
  const clear = (
    (await devices.enumerateDevices?.().catch(() => [])) ?? []
  ).find((d) => d.kind === "audioinput" && d.label === "Opensky microphone");
  const open = (more) =>
    devices
      .getUserMedia({
        audio: { channelCount: 1, noiseSuppression: true, ...more },
      })
      .catch(() => null);
  return (
    (clear &&
      (await open({
        deviceId: { exact: clear.deviceId },
        echoCancellation: false,
        autoGainControl: true,
      }))) ||
    open({ echoCancellation: true })
  );
}
async function startVoice(automatic, trialId, continuous, scope) {
  const v = version;
  const session = await sky.invoke(
    "voice",
    automatic,
    trialId,
    ...(continuous || scope ? [continuous] : []),
    ...(scope ? [scope] : []),
  );
  if (v !== version || !session) return;
  handsFree = session.continuous === true;
  scrollOnly = session.scrollOnly === true;
  if (scrollOnly !== !!scope || (scrollOnly && (!handsFree || session.capture)))
    return endTalk();
  voice = true;
  if (handsFree && (document.hidden || !$("settings").hidden)) return endTalk();
  show("listening");
  const mic = await openMicrophone();
  if (v !== version) {
    mic?.getTracks().forEach((t) => t.stop());
    return;
  }
  // No microphone is connected, or the system or another app keeps it. Opening
  // the bar says so once. Later only somebody who asks to speak hears about it.
  if (!mic) {
    const known = automatic && silent;
    silent = true;
    sky.send("stop", ...(known ? [] : ["microphone"]));
    return reset();
  }
  silent = false;
  stream = mic;
  function audioFailed() {
    if (v !== version) return;
    sky.send("stop", "microphone");
    // Drop queued audio and release capture before the main process replies.
    reset();
  }
  const track = mic.getAudioTracks()[0];
  if (!track || track.readyState === "ended" || track.enabled === false)
    return audioFailed();
  track.onended = audioFailed;
  // Even complete silence produces a block every 20 ms. Start the deadline
  // after permission is granted, and avoid scheduling a timer per block.
  let lastBlock = performance.now();
  function checkAudio() {
    if (v !== version) return;
    // Chromium can supply a muted track while the device is opening.
    // Give it a short start window, without counting silent filler as input.
    const limit = !audioReady && track.muted ? 1500 : 5000;
    const remaining = limit - (performance.now() - lastBlock);
    if (remaining <= 0) return audioFailed();
    audioTimer = setTimeout(checkAudio, remaining);
  }
  track.onmute = () => {
    if (v !== version) return;
    if (audioReady) return audioFailed();
    clearTimeout(audioTimer);
    checkAudio();
  };
  checkAudio();
  const rate = session.rate || 24000;
  context = new AudioContext({ sampleRate: rate });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.onprocessorerror = audioFailed;
  processor.port.onmessage = ({ data }) => {
    if (!voice || v !== version) return;
    if (track.readyState === "ended" || track.enabled === false)
      return audioFailed();
    if (track.muted) {
      if (audioReady) audioFailed();
      return;
    }
    if (data?.byteLength !== rate / 25) return audioFailed();
    lastBlock = performance.now();
    if (!audioReady) {
      audioReady = true;
      refresh();
    }
    wave.set(loudness(data));
    sky.send("audio", data);
  };
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(context.destination);
  await context.resume();
  if (v === version && session.capture) {
    try {
      await capture();
    } catch (error) {
      // Cancelling one screen request leaves the microphone running. So does a
      // refusal by Windows. A request that needs the screen asks again, and
      // then says what's wrong or gets a single picture.
      if (error !== screenCancelled && error.message !== refused) throw error;
    }
  }
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (mode === "steering" && !input.value.trim()) return;
  if (input.value.trim()) {
    clearTimeout(startErrorTimer);
    closeSheet();
    preparing = false;
    // Keep a rejected edit in place. Only the main process can end review.
    if (lesson?.editor) sky.send("command", input.value, lesson.editor);
    else {
      sky.send("command", input.value);
      input.value = "";
    }
    refresh();
  } else if (carryOn) carryOn.onclick();
  else if (lesson || prefs?.wayland || prefs?.voice === false) return;
  else if (voice) sky.send("stop");
  // It listens on until the person ends it: here, or with "thank you" or "we're done".
  else if (prefs?.localTask && prefs.hears === "here")
    await beginVoice(false, undefined, true);
  else await beginVoice();
};
// A second press while voice is still connecting would open another
// microphone that Stop never releases.
let starting;
// Stop clears the bar before a startup error shows. Only a new message or
// request may replace that error.
let startErrorTimer;
async function beginVoice(
  automatic = false,
  trialId,
  continuous = false,
  scope,
) {
  if (lesson || starting === version) return;
  clearTimeout(startErrorTimer);
  if ($("sheet").dataset.kind === "offer") closeSheet();
  const requested = (starting = version);
  try {
    await startVoice(automatic, trialId, continuous, scope);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    sky.send("stop");
    startErrorTimer = setTimeout(() => fail(e), 60);
  } finally {
    if (starting === requested) starting = undefined;
  }
}
// The bar was just opened. Listen, unless there's something to read first or
// the microphone isn't allowed yet. Opening the bar never asks for that.
let opened = false,
  // From opening until the first words. Typing is still possible then.
  waiting = false;
async function listenOnOpen() {
  if (!opened || !settled) return;
  opened = false;
  if (
    lesson ||
    prefs.localTask ||
    prefs.oneWindow ||
    !prefs.onboarded ||
    !prefs.configured ||
    !prefs.autoListen
  )
    return;
  if (!["ready", "test"].includes(prefs.permissions.mic)) return;
  if (voice || busy || mode !== "idle" || input.value) return;
  if (!$("settings").hidden || !$("sheet").hidden) return;
  waiting = true;
  await beginVoice(true);
}
// Typing instead of speaking goes into the bar and stops listening. Words that
// were heard are already a request.
const ended = () => ["paused", "done"].includes(mode);
function typable() {
  return (
    $("settings").hidden &&
    (waiting || ended() || (mode === "listening" && !said))
  );
}
function typing() {
  if (!typable()) return;
  const quiet = ended() && !voice;
  if (ended()) show("idle");
  // After a pause the microphone can still be on.
  if (!quiet) {
    reset();
    if (prefs?.localTask) sky.send("stop", "type-instead");
    else sky.send("stop");
  }
}
// A key pressed anywhere else in the bar, such as on Stop.
function typeInstead(e) {
  if (e.target === input || !typable()) return;
  if (e.metaKey || e.ctrlKey || e.altKey || [...e.key].length !== 1) return;
  if (e.key === " " && e.target.closest?.("button")) return;
  e.preventDefault();
  typing();
  input.value += e.key;
  refresh();
  input.focus();
}
// A click on the words or the wave leaves the keyboard with the field.
$("command").onmousedown = (e) => {
  if (!panel.classList.contains("unseen") || e.target.closest("button")) return;
  e.preventDefault();
  input.focus();
};
closeReply.onclick = () => {
  if (closeReply.hidden || $("sheet").dataset.kind !== "reply") return;
  closeSheet();
  refresh();
  sky.send("hide");
};
function endTalk() {
  if (handsFree) reset();
  sky.send("stop");
}
$("stop").onclick = endTalk;
document.addEventListener("visibilitychange", () => {
  if (!document.hidden || !handsFree) return;
  sky.send("launcher", "talk-hidden");
});
$("carry").onclick = () => sky.send("next", "carry");
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (!cornerChat.hidden) {
    if (e.key === "Escape") sky.send("hide");
    return;
  }
  // Sending clears the prompt and turns Send into the microphone button.
  // A held Enter on either control must not toggle voice.
  if (
    e.key === "Enter" &&
    e.repeat &&
    (e.target === input || e.target === $("go"))
  )
    return e.preventDefault();
  // There is nothing to send while the field can't be seen.
  if (e.key === "Enter" && e.target === input && mode !== "idle") {
    e.preventDefault();
    if (mode === "paused") $("carry").onclick();
    return;
  }
  // The practice buttons are in a separate window. Cross over only at
  // the ends of the idle bar, leaving the usual Tab order intact inside it.
  if (
    practice &&
    e.key === "Tab" &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    mode === "idle" &&
    !voice &&
    !busy &&
    $("settings").hidden &&
    $("sheet").hidden &&
    e.target === (e.shiftKey ? input : lastBarButton())
  ) {
    e.preventDefault();
    return sky.send("next", e.shiftKey ? "practice:last" : "practice");
  }
  if (e.key !== "Escape") return typeInstead(e);
  if (handsFree) {
    e.preventDefault();
    return endTalk();
  }
  if (!$("settings").hidden) settingsBack();
  else if (lesson) sky.send("stop");
  else if (!$("sheet").hidden) {
    const { kind } = $("sheet").dataset;
    if (kind === "notice" && updateRequest === undefined)
      sky.send("next", "dismiss");
    if (kind === "offer" && closing) sky.send("next", closing);
    if (kind === "thread" && $("sheet").dataset.suggestion)
      sky.send("next", "dismissSuggestion", $("sheet").dataset.suggestion);
    closeSheet();
    refresh();
  } else sky.send("hide");
};
const screenCancelled = Error("Cancelled");
const refused =
  "Opensky couldn’t see the screen. Check screen capture in Windows Settings.";
function capture() {
  if (opening) return opening;
  if (display) return Promise.resolve();
  const v = displayVersion;
  opening = (async () => {
    // Chromium keeps to a frame rate by dropping frames, even the last one
    // before the screen goes still. Then every picture is an old one.
    const s = await navigator.mediaDevices
      .getDisplayMedia({ video: true, audio: false })
      .catch((cause) => {
        // The source can fail even when Windows already allows sharing.
        throw Error(
          prefs?.platform === "win32" && cause?.name === "NotReadableError"
            ? refused
            : "Opensky couldn’t see the screen.",
          { cause },
        );
      });
    if (v !== displayVersion) {
      s.getTracks().forEach((t) => t.stop());
      throw screenCancelled;
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) sky.send("stop");
    };
    video.srcObject = s;
    await video.play();
    if (v !== displayVersion) throw screenCancelled;
    opening = null;
  })().catch((error) => {
    if (v !== displayVersion) throw screenCancelled;
    releaseDisplay();
    throw error;
  });
  return opening;
}
const frameCanvas = document.createElement("canvas");
let lastSample,
  pendingFrame,
  captureEpoch = 0;

// Live samples about once a second. A burst of video frames is a hint
// that the monitor may still be presenting a scroll when the user asks.
function noteSample(track, previous) {
  try {
    if (
      track.getSettings().displaySurface !== "monitor" ||
      track.readyState !== "live" ||
      track.muted
    )
      return;
    const count = video.getVideoPlaybackQuality().totalVideoFrames;
    if (!Number.isSafeInteger(count) || count < 1) return;
    const at = performance.now();
    const elapsed = previous && at - previous.at;
    const moving =
      previous?.track === track &&
      elapsed >= 800 &&
      elapsed <= 1500 &&
      count - previous.count >= 8;
    lastSample = { track, at, count, moving };
  } catch {
    // Missing playback metadata leaves ordinary sampling unchanged.
  }
}

// The first callback can still present the old page. A still desktop
// might never produce another frame, so bound the wait before drawing.
function waitForMonitor(track) {
  const { promise, resolve } = Promise.withResolvers();
  const wait = { track, promise, finish };
  pendingFrame = wait;
  let callback,
    remaining = 2;
  const timer = setTimeout(finish, 120);
  function finish() {
    if (pendingFrame !== wait) return;
    pendingFrame = null;
    clearTimeout(timer);
    try {
      if (callback != null) video.cancelVideoFrameCallback(callback);
    } catch {
      // A track can disappear before the timer fires. Ignore late callbacks.
    }
    resolve();
  }
  function next() {
    if (pendingFrame !== wait) return;
    try {
      callback = video.requestVideoFrameCallback(() =>
        --remaining ? next() : finish(),
      );
    } catch {
      finish();
    }
  }
  next();
  return wait;
}
async function media(kind, arg, fresh = false, windowOnly = false) {
  if (fresh) {
    // Bind every GNOME recording to a new verified source. Leave the voice
    // session and any newer recording alone on failure or cancellation.
    releaseDisplay();
    const current = displayVersion;
    try {
      return await media(kind, arg);
    } finally {
      if (current === displayVersion) releaseDisplay();
    }
  }
  const current = displayVersion,
    epoch = captureEpoch;
  await capture();
  if (current !== displayVersion) throw screenCancelled;
  if (
    windowOnly &&
    display.getVideoTracks()[0]?.getSettings?.().displaySurface !== "window"
  ) {
    releaseDisplay();
    throw Error(
      "Focus the window, open the bar with your shortcut and type “use this window”.",
    );
  }
  const previous = lastSample;
  lastSample = null;
  if (!windowOnly && kind === "frame" && arg === "listening")
    noteSample(display.getVideoTracks()[0], previous);
  if (!windowOnly && kind === "frame" && arg === "request") {
    if (epoch !== captureEpoch) throw screenCancelled;
    let wait = pendingFrame;
    if (
      !wait &&
      previous?.moving &&
      performance.now() - previous.at <= 1500 &&
      previous.track === display.getVideoTracks()[0] &&
      typeof video.requestVideoFrameCallback === "function" &&
      typeof video.cancelVideoFrameCallback === "function"
    )
      wait = waitForMonitor(previous.track);
    if (wait) {
      await wait.promise;
      if (
        current !== displayVersion ||
        epoch !== captureEpoch ||
        display?.getVideoTracks()[0] !== wait.track ||
        wait.track.readyState !== "live" ||
        wait.track.muted
      )
        throw screenCancelled;
    }
  }
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  if (kind === "zoom") return detailSample(frameCanvas, video, arg);
  if (kind !== "crop")
    return drawScreen(frameCanvas, video, { x: 0, y: 0, width: w, height: h });
  const c = document.createElement("canvas");
  const r = arg;
  c.width = Math.max(1, Math.round((w * r.w) / 1000));
  c.height = Math.max(1, Math.round((h * r.h) / 1000));
  c.getContext("2d").drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  return c.toDataURL();
}
function record(seconds) {
  const started = performance.now();
  const clock = (s) =>
    Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  const tick = () => {
    said = tr("Recording, {now} of {total}", {
      now: clock(
        Math.min(seconds, Math.floor((performance.now() - started) / 1000)),
      ),
      total: clock(seconds),
    });
    refresh();
  };
  show("recording");
  tick();
  announce(said);
  recordTimer = setInterval(tick, 500);
}
sky.on("ui", async (name, data) => {
  switch (name) {
    case "scrollPossible":
      scrollPossible = data === true;
      if (!scrollPossible) ++previewScrollId;
      refresh();
      break;
    case "corner":
      over = false;
      grip = null;
      dragged = false;
      if (data) {
        // Preserve an unsent draft in the mounted input. Never leave a
        // pending approval on the screen after the task was interrupted.
        reset();
        closeSheet();
        if (!$("settings").hidden) closeSettings();
        mode = "idle";
        hint = said = "";
        clearTimeout(doneTimer);
      }
      panel.classList.toggle("corner", data);
      cornerChat.hidden = !data;
      if (data) cornerChat.focus({ preventScroll: true });
      else {
        // Re-send the measured width even when a reopened draft still
        // has the exact dimensions it had before the native shrink.
        size = { width: 36, height: 36 };
        refresh();
        input.focus({ preventScroll: true });
      }
      break;
    case "micOff":
      muteMic();
      if (mode === "listening") show("working");
      refresh();
      break;
    case "prefs":
      applyPrefs(data);
      break;
    case "open":
      openSettings(data);
      break;
    case "practice":
      if (!data) {
        if ($("live").textContent === practice) announce("");
        input.removeAttribute("aria-description");
        practice = "";
        break;
      }
      practice = [
        data.title,
        data.text,
        tr("Press Shift+Tab for {button}.", { button: data.button }),
      ].join(" ");
      input.setAttribute("aria-description", practice);
      announce(practice);
      break;
    case "focus":
      if ($("settings").hidden)
        (practice && data === "last" ? lastBarButton() : input).focus();
      break;
    case "opened":
      // Opening the bar again starts something new.
      if (mode === "paused") show("idle");
      opened = true;
      listenOnOpen();
      break;
    case "draft":
      input.value = data;
      refresh();
      break;
    case "lesson":
      if (!data) {
        if (lesson?.editor) input.value = "";
        if ($("sheet").dataset.kind === "reply") closeSheet();
      }
      lesson = data;
      if (lesson?.editor) {
        input.value = lesson.draft;
        input.focus();
      }
      refresh();
      break;
    case "listen":
      if (!voice) beginVoice(false, data);
      // Carry on can arrive before the first transcript, with the mic still on.
      else if (mode === "paused") show("listening");
      break;
    case "review":
      // The question has its own window, right on top of the bar.
      if (data) show("waiting", tr("Waiting for you"));
      else if (mode === "waiting") show(voice ? "listening" : "working");
      break;
    case "status":
      clearTimeout(startErrorTimer);
      if (mode === "waiting" || mode === "recording") break;
      if (voice) waiting = false;
      show("working", data);
      break;
    case "steering":
      clearTimeout(doneTimer);
      clearTimeout(startErrorTimer);
      mode = "steering";
      said = hint = "";
      if (
        prefs.localTask &&
        /^(?:Reading visible controls|Checking the field|Checking the control|Checking Chrome’s Find field)/.test(
          data,
        )
      ) {
        closeSheet();
        show("working", data);
        break;
      }
      openSheet(
        "steering",
        h(
          ".tasktop",
          null,
          h("span", null, data),
          taskButton("Pause", () => sky.send("command", "pause")),
        ),
      );
      if (document.hasFocus()) input.focus();
      announce(data);
      break;
    case "clearTask":
      if (
        ["steering", "thread"].includes($("sheet").dataset.kind) ||
        (handsFree && $("sheet").dataset.kind === "reply")
      ) {
        closeSheet();
        show("idle");
      }
      break;
    case "listening":
      if (voice) {
        // Show completed replies between requests, never behind a new one.
        if (
          handsFree &&
          ["thread", "steering", "reply"].includes($("sheet").dataset.kind)
        )
          closeSheet();
        show("listening");
      }
      break;
    case "answering": {
      clearTimeout(startErrorTimer);
      // A reply that is still being written.
      mode = "working";
      said = tr("Answering");
      showReply(data);
      break;
    }
    case "partial":
      if (mode === "listening") {
        waiting = false;
        said = data;
        refresh();
      }
      break;
    case "record":
      record(data);
      break;
    case "end":
      finish(data);
      break;
    case "busy":
      busy = data;
      if (
        !busy &&
        ["working", "recording", "waiting", "steering"].includes(mode)
      )
        show(voice ? "listening" : "idle");
      refresh();
      break;
    case "offer":
      // Nothing to offer any more, for example after a rejected update.
      if (!data && $("sheet").dataset.kind === "offer") closeSheet();
      offer(data ?? null);
      break;
    case "update":
      // Progress stays where it is. Closing it doesn't stop the download.
      if ($("sheet").dataset.kind === "update")
        $("sheet").querySelector(".prog i").style.width = data.percent + "%";
      else if (!data.percent) {
        notice({ ...data, progress: 0 });
        $("sheet").dataset.kind = "update";
      }
      break;
    case "reset":
      reset();
      break;
    case "release":
      // A previous task can finish while the microphone is opening.
      releaseDisplay();
      break;
    case "cancel":
      captureEpoch++;
      pendingFrame?.finish();
      // Keep a ready stream for this voice session. A pending open belongs
      // to the cancelled command and must not hold up its replacement.
      if (opening) releaseDisplay();
      else if (recorder?.state === "recording") recorder.stop();
      break;
    case "media":
      try {
        sky.send(
          "result",
          data.id,
          await media(data.kind, data.arg, data.fresh, data.windowOnly),
        );
      } catch (e) {
        sky.send("result", data.id, null, e.message);
      }
  }
});
