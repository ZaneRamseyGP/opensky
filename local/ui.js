"use strict";
const q = (selector) => document.querySelector(selector);
const control = window.live.control;
const goal = q("#goal");
const review = q("#review");
const help = q("#instructions");
const share = q("#share");
const normalScope = q("#scope").textContent;
function steps(s) {
  const out = q("#choices");
  const buttons =
    s.thinking || s.action || s.review || s.cloud ? [] : s.choices || [];
  const stamp = buttons.map((b) => b.id).join(" ");
  if (stamp === out.dataset.current) return;
  out.dataset.current = stamp;
  out.hidden = !buttons.length;
  // Only the answer scrolls when browser actions are present. Keep one
  // keyboard scroll target ahead of the action buttons in the tab order.
  q("#view").tabIndex = buttons.length ? -1 : 0;
  if (buttons.length) {
    q("#answer").tabIndex = 0;
    q("#answer").scrollTop = 0;
    q("#view").scrollTop = 0;
  } else q("#answer").removeAttribute("tabindex");
  out.replaceChildren(
    ...buttons.map(({ id, label, primary }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      if (primary) button.classList.add("primary");
      button.onclick = (event) => {
        if (
          !event.isTrusted ||
          !document.hasFocus() ||
          out.hidden ||
          review.open ||
          goal.value.trim()
        ) {
          if (goal.value.trim()) goal.focus();
          return;
        }
        for (const b of out.children) b.disabled = true;
        control("choice", id);
      };
      return button;
    }),
  );
}
const hints = {
  guide: [
    "Choose an area to watch",
    "Keep this panel outside the selection. Type or speak to change direction as the screen updates.",
  ],
  text: [
    "Follow changing text",
    "Select a line or block of text. Your last six readings will appear here. Use Think for an explanation.",
  ],
  track: [
    "Follow one object",
    "Choose where the object can move. Then select the object itself. A distinct shape or color works best.",
  ],
};
let state = {},
  pendingId = null,
  selectingDraft;
function put(selector, value) {
  const e = q(selector),
    text = String(value || "");
  if (e.textContent !== text) e.textContent = text;
}
function showMap(s) {
  const m = q("#map");
  m.hidden = !s.box || !s.area || s.pinned || s.mode !== "track";
  if (m.hidden) return;
  const [x, y, w, h] = s.area.split(/[, x]/).map(Number);
  const [left, top, width, height] = s.box;
  m.style.width = (85 * w) / h + "px";
  const mark = q("#mark");
  Object.assign(mark.style, {
    left: (100 * (left - x)) / w + "%",
    top: (100 * (top - y)) / h + "%",
    width: (100 * width) / w + "%",
    height: (100 * height) / h + "%",
  });
}
const settings = q("#model-settings");
const provider = q("#model-provider");
const cap = q("#model-cap");
const unlimited = q("#model-unlimited");
const saveModels = q("#models-save");
function updateModels() {
  const capped = !unlimited.checked;
  cap.disabled = !capped;
  q("#model-number").hidden = !capped;
  const choice = state.models?.choices.find((c) => c.id === provider.value);
  put(
    "#model-detail",
    choice
      ? choice.detail +
          (capped && cap.valueAsNumber === 0
            ? " Zero blocks all provider requests until you raise the limit."
            : capped && cap.valueAsNumber <= state.models.used
              ? " No requests left at this limit until 00:00 UTC."
              : state.auto
                ? " Auto is on. Eligible complex typed questions may use this model after you save."
                : " Local only is on. Automatic requests stay off after you save.")
      : "",
  );
  q("#model-detail").hidden = !choice?.detail;
  saveModels.disabled = !choice || (capped && !cap.validity.valid);
}
function showUsage(usage) {
  const box = q("#model-session");
  box.hidden =
    !usage || !(usage.priced + usage.missing + usage.unpriced + usage.pending);
  if (box.hidden) return;
  const amount = (n) =>
    n.toLocaleString("en-US", { maximumSignificantDigits: 3 });
  const { priced, credits, average, seconds, unpriced, missing, pending } =
    usage;
  put(
    "#model-session-total",
    priced
      ? "Since launch · " +
          priced +
          " priced · ≈ " +
          amount(credits) +
          " credits"
      : "Since launch · No cost estimate",
  );
  put(
    "#model-session-rate",
    priced
      ? "Per priced request · " +
          amount(average) +
          " credits on average ≈ " +
          amount(seconds) +
          " s of Skydive Default at paid rates. Pro allowance use may differ."
      : "",
  );
  const other = [
    unpriced && unpriced + " without a known rate",
    missing && missing + " without token counts",
    pending && pending + " pending",
  ].filter(Boolean);
  put(
    "#model-session-other",
    other.length ? "Excluded · " + other.join(" · ") : "",
  );
}
function showModels(draft) {
  if (!draft) {
    if (settings.open) settings.close();
    return;
  }
  // While editing, keep the user's choice and limit across unrelated updates.
  const fresh = !settings.open || settings.dataset.id !== draft.id;
  if (fresh) {
    for (const box of [share, help]) if (box.open) box.close();
    settings.dataset.id = draft.id;
    provider.replaceChildren(
      ...draft.choices.map((choice) => {
        const option = document.createElement("option");
        option.value = choice.id;
        option.textContent = choice.label;
        return option;
      }),
    );
    provider.value = draft.selected;
    unlimited.checked = draft.cap === "unlimited";
    cap.value = unlimited.checked ? "" : draft.cap;
    q(".model-body").scrollTop = 0;
  }
  showUsage(draft.sessionUsage);
  put(
    "#model-usage",
    draft.cap === "unlimited"
      ? draft.used +
          (draft.used === 1 ? " request" : " requests") +
          " today (UTC) · No daily limit in Opensky"
      : `${draft.used} of ${draft.cap} requests today (UTC)`,
  );
  put(
    "#model-tokens",
    draft.measured
      ? `Tokens for ${draft.measured} measured ${draft.measured === 1 ? "request" : "requests"} · ${draft.input.toLocaleString()} input (including ${draft.cached.toLocaleString()} cached) · ${draft.output.toLocaleString()} output`
      : "No token counts reported today.",
  );
  put("#model-error", draft.error);
  q("#model-error").hidden = !draft.error;
  if (fresh || draft.error) updateModels();
  if (!settings.open) settings.showModal();
  if (fresh) q("#models-cancel").focus();
}
const consult = q("#consult");
const codexNotice = q("#cloud-notice").textContent;
const question = q("#cloud-question");
const cloudSend = q("#cloud-send");
const cloudCancel = q("#cloud-cancel");
function updateSend() {
  cloudSend.disabled = !question.value.trim() || question.readOnly;
}
function showConsult(draft) {
  if (!draft) {
    if (consult.open) consult.close();
    question.value = "";
    put("#cloud-answer", "");
    return;
  }
  const model = draft.model || "Codex";
  put("#cloud-heading", "Ask " + model);
  put(
    "#cloud-notice",
    draft.notice ||
      (model === "Codex" || model === "Codex (ChatGPT)"
        ? codexNotice
        : `This sends your question to ${model}. Remove secrets first.`),
  );
  put("#cloud-send", "Send to " + model);
  q("#cloud-answer").setAttribute("aria-label", model + " answer");
  const fresh = !consult.open || consult.dataset.id !== draft.id;
  if (fresh) {
    for (const box of [share, review, help]) if (box.open) box.close();
    consult.dataset.id = draft.id;
    question.value = draft.text;
    question.scrollTop = 0;
    if (!consult.open) consult.showModal();
  }
  const done = !!draft.answer;
  put("#cloud-model", model);
  put(
    "#cloud-status",
    draft.pending
      ? `Waiting for ${model}… Cancelled requests may count toward usage.`
      : draft.error || (done ? model + " answer · Advice only" : ""),
  );
  q("#cloud-status").hidden = !(draft.pending || draft.error || done);
  q("#cloud-setup").hidden = !draft.setup;
  q("#cloud-answer").hidden = !done;
  put("#cloud-answer", draft.answer);
  question.readOnly = !!draft.pending || done;
  cloudSend.hidden = done;
  put("#cloud-cancel", done ? "Close" : "Cancel");
  updateSend();
  if (fresh || draft.pending) cloudCancel.focus();
  if (done && consult.dataset.answered !== draft.id) {
    consult.dataset.answered = draft.id;
    q("#cloud-answer").focus();
    q("#cloud-answer").scrollTop = 0;
  }
}
function render(s) {
  const changed = state.mode !== s.mode,
    reset = s.reset !== state.reset;
  if (changed || reset) q("#view").scrollTop = 0;
  if (reset) {
    selectingDraft = undefined;
    goal.value = "";
    if (help.open) help.close();
    if (share.open) share.close();
  }
  if (s.stage === "watching" && selectingDraft !== undefined) {
    if (goal.value === selectingDraft) goal.value = "";
    selectingDraft = undefined;
  }
  if (s.stage === "idle" && state.stage === "selecting")
    selectingDraft = undefined;
  if (
    s.action &&
    state.review &&
    (goal.value.trim() === state.review.command ||
      goal.value.trim() === state.review.original)
  )
    goal.value = "";
  state = s;
  document.body.dataset.mode = s.mode;
  for (const button of document.querySelectorAll("[data-mode]"))
    button.setAttribute("aria-pressed", String(s.mode === button.dataset.mode));
  q("#label").hidden =
    s.mode === "track" || !s.area || s.pinned || (s.whole && !s.reading);
  q("#desktop").hidden =
    s.mode !== "guide" ||
    s.stage !== "idle" ||
    !!(s.action || s.thinking || s.review);
  if (share.open && (q("#desktop").hidden || s.mic === "hearing"))
    share.close();
  q("#start").disabled = s.stage === "selecting";
  put("#start span", s.area && !s.whole ? "Reselect" : "Choose area");
  q("#lamp").className =
    s.area || s.mic !== "off" || s.action || s.thinking ? "on" : "idle";
  // A repeat suggestion needs more space than the single-line status.
  // Keep it out of the answer history and remove it on the next onset.
  const repeating =
    s.readingPrompt && s.conversation && s.capturing && s.mic === "listening";
  const status =
    s.mic === "listening" && (s.status === "Ready" || repeating)
      ? s.conversation
        ? "Listening · Hands-free"
        : "Listening · One request"
      : s.status;
  put("#status", status);
  q("#status").title = status;
  q("#resume").hidden = !(
    (s.visualPaused || (s.pinned && s.area)) &&
    !s.review &&
    !s.action &&
    !s.thinking
  );
  q("#resume").title = s.visualPaused
    ? "Choose a new area with the microphone off"
    : "Resume watching";
  q("#intro").hidden = !!(
    repeating ||
    s.area ||
    s.result ||
    s.thinking ||
    s.action ||
    s.stage === "selecting"
  );
  const quick =
    s.task &&
    s.mode === "guide" &&
    !s.area &&
    !s.goal &&
    !s.visualPaused &&
    !s.review &&
    !s.cloud &&
    !s.transcript &&
    s.mic === "off" &&
    !q("#intro").hidden;
  q("#quick").hidden = !quick;
  const [title, description] =
    s.conversation && !s.area
      ? [
          "You can keep talking",
          "Speak again to interrupt. Say “stop listening” to finish, or use End talk to mute.",
        ]
      : quick
        ? [
            "Ask a question or follow the screen",
            "Continue the conversation here or choose an area to watch. Keep this panel outside the selection.",
          ]
        : hints[s.mode];
  put("#intro strong", title);
  put("#intro p", description);
  const context =
    s.review?.command ||
    (s.mode === "guide" || s.pinned || !s.area ? s.goal : "") ||
    s.transcript;
  q("#context").hidden = !context;
  put("#context", context);
  q("#context").title = context || "";
  showMap(s);
  put("#answer", repeating ? s.status : s.result);
  steps(s);
  q("#reading").hidden = s.mode !== "guide" || !s.reading || s.pinned;
  put("#reading", s.reading);
  const older =
    s.mode === "text" && !s.pinned
      ? s.history.filter((item, i) => i !== 0 || s.result !== item)
      : [];
  q("#history").hidden = !older.length;
  put("#history", older.join("\n\n"));
  // Listen releases its audio stream before recognition finishes. The
  // pending turn is still cancellable, even with the microphone off.
  const pendingTranscript = s.mic === "transcribing" && !s.capturing;
  const detail =
    s.detail ||
    (s.area
      ? "Watching " + s.area
      : pendingTranscript
        ? "Voice stays local · Select Transcribing… to cancel"
        : s.capturing
          ? "Voice stays local · Say “thank you” to turn the mic off"
          : s.auto
            ? "Auto · Complex typed questions may use " +
              (s.provider || "Codex")
            : "Local only · Screen off");
  put("#detail", detail);
  q("#detail").title = detail;
  const mic = {
    off: "Listen",
    hearing: "Hearing…",
    transcribing: "Transcribing…",
    listening: "Listening",
  };
  const activeMic = s.mic !== "off";
  const talking = activeMic && !!s.conversation;
  if (activeMic !== micState.on || talking !== micState.talk) {
    micState = { on: activeMic, talk: talking };
  }
  q("#mic").hidden = talking;
  q("#talk").hidden = activeMic && !talking;
  q("#talk").setAttribute("aria-pressed", String(talking));
  put("#talk", talking ? "End talk" : "Talk");
  q("#talk").title = talking
    ? "Turn off the local microphone"
    : "Hands-free conversation · Speak again to interrupt · Stays on until you turn it off or say “thank you”";
  q("#mic").setAttribute("aria-pressed", String(activeMic && !talking));
  put("#mic span", mic[s.mic] || "Listen");
  put(
    "#privacy",
    (s.action
      ? "Desktop control"
      : s.whole
        ? "Display on"
        : s.area
          ? "Area on"
          : s.stage === "selecting"
            ? "Selecting"
            : "Screen off") +
      " · Mic " +
      (s.capturing ? "on" : "off"),
  );
  q("#privacy").classList.toggle("full", s.whole);
  if (s.review) {
    if (help.open) help.close();
    if (pendingId !== s.review.id) {
      pendingId = s.review.id;
      put("#command", s.review.command);
      const where = s.whole
        ? "in the last focused app"
        : "inside your selection";
      put(
        "#scope",
        s.review.regionClick
          ? "Opensky can see the active display. It will check this label " +
              where +
              ", then show the proposed click for a second review."
          : normalScope,
      );
      q("#confirm").disabled = false;
      if (!review.open) review.showModal();
      q("#cancel").focus();
      q("#command").scrollTop = 0;
    }
  } else {
    pendingId = null;
    put("#command", "");
    if (review.open) review.close();
  }
  showModels(s.review || s.cloud ? null : s.models);
  showConsult(s.cloud);
}
function send(action) {
  const text = goal.value.trim();
  if (
    (action === "ask" || action === "preview" || action === "label") &&
    !text
  ) {
    goal.focus();
    return;
  }
  if (action === "select" || action === "desktop") {
    selectingDraft = goal.value;
    control(action, text || state.goal || "");
  } else control(action, text);
  if (!["select", "desktop", "preview", "label"].includes(action))
    goal.value = "";
}
function stopAll() {
  goal.value = "";
  if (help.open) help.close();
  if (review.open) review.close();
  if (share.open) share.close();
  if (settings.open) settings.close();
  control("stop");
}
q("form").onsubmit = (event) => {
  event.preventDefault();
  send("ask");
};
goal.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send("ask");
  }
};
for (const btn of document.querySelectorAll("button[data-mode]"))
  btn.onclick = () => control("mode", btn.dataset.mode);
for (const [id, command] of [
  ["recent", "show task history"],
  ["gpu", "check GPU"],
  ["tools", "local tools"],
  ["browser", "browser tools"],
]) {
  q("#" + id).onclick = (event) => {
    if (!event.isTrusted || q("#quick").hidden) return;
    control("ask", command);
  };
}
q("#start").onclick = () => send("select");
q("#desktop").onclick = () => {
  if (q("#desktop").hidden || review.open || help.open) return;
  if (!state.asks) return send("desktop");
  share.showModal();
  q("#no-share").focus();
};
q("#no-share").onclick = () => share.close();
q("#share-screen").onclick = (e) => {
  if (
    !e.isTrusted ||
    !share.open ||
    q("#desktop").hidden ||
    !document.hasFocus()
  )
    return;
  share.close();
  send("desktop");
};
q("#resume").onclick = (event) => {
  if (event.isTrusted && !q("#resume").hidden) control("resume");
};
// A session can end while the pointer or Space key is still down.
// Require the same control and the same state at the end of a gesture.
// A stale "End talk" must never turn into an instruction to start it.
let micState = { on: false, talk: false },
  micPress = null;
for (const button of [q("#talk"), q("#mic")]) {
  const begin = (event) => {
    if (!event.isTrusted || button.hidden) return;
    if (
      event.type === "pointerdown"
        ? event.button !== 0
        : ![" ", "Enter"].includes(event.key) || event.repeat
    )
      return;
    micPress = { button, state: micState, shift: event.shiftKey };
  };
  button.addEventListener("pointerdown", begin);
  button.addEventListener("keydown", begin);
  button.onclick = (event) => {
    if (!event.isTrusted || button.hidden) return;
    const press = micPress;
    micPress = null;
    if (press && (press.button !== button || press.state !== micState)) return;
    if (!press && event.detail !== 0) return;
    if (button.getAttribute("aria-pressed") === "true")
      return control("mic-off");
    // Both listen until the person ends it.
    control("mic-continuous");
  };
}
q("#think").onclick = () => send("think");
q("#label").onclick = () => send("label");
q("#act").onclick = () => send("preview");
for (const btn of document.querySelectorAll("#stop,.stop-all"))
  btn.onclick = stopAll;
q("#quit").onclick = () => control("quit");
q("#collapse").onclick = () => control("collapse");
q("#help").onclick = () => help.showModal();
q("#close-help").onclick = () => help.close();
q("#cancel").onclick = () => control("cancel");
review.oncancel = (e) => {
  e.preventDefault();
  control("cancel");
};
q("#confirm").onclick = (e) => {
  if (!e.isTrusted || !pendingId || !review.open || !document.hasFocus())
    return;
  q("#confirm").disabled = true;
  control("confirm", pendingId);
};
for (const button of [q("#models"), q("#help-models")])
  button.onclick = (event) => {
    if (event.isTrusted && document.hasFocus() && !settings.open)
      control("models", "");
  };
provider.onchange = unlimited.onchange = cap.oninput = updateModels;
q("#models-cancel").onclick = settings.oncancel = (event) => {
  event.preventDefault();
  if (settings.open) control("models-close", settings.dataset.id);
};
saveModels.onclick = (event) => {
  const draft = state.models;
  if (
    !event.isTrusted ||
    !document.hasFocus() ||
    !settings.open ||
    !draft ||
    draft.id !== settings.dataset.id ||
    saveModels.disabled ||
    !draft.choices.some((c) => c.id === provider.value) ||
    (!unlimited.checked && !cap.reportValidity())
  )
    return;
  saveModels.disabled = true;
  control(
    "models-save:" + draft.id,
    JSON.stringify({
      id: provider.value,
      cap: unlimited.checked ? "unlimited" : cap.valueAsNumber,
    }),
  );
};
q("#cloud").onclick = (event) => {
  if (event.isTrusted && document.hasFocus() && !consult.open)
    control("cloud", goal.value);
};
question.oninput = updateSend;
cloudCancel.onclick = () => control("cloud-cancel", consult.dataset.id);
consult.oncancel = (event) => {
  event.preventDefault();
  control("cloud-cancel", consult.dataset.id);
};
cloudSend.onclick = (event) => {
  if (
    !event.isTrusted ||
    !document.hasFocus() ||
    !consult.open ||
    cloudSend.disabled ||
    !state.cloud ||
    state.cloud.id !== consult.dataset.id ||
    question.readOnly
  )
    return;
  cloudSend.disabled = true;
  control("cloud-send:" + state.cloud.id, question.value);
};
window.live.listen(render);
