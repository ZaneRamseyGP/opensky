"use strict";
const { sensitive } = require("./brain");
const { manual } = require("./research");

// Only resolve a single typed fallback. A suggestion must still survive
// the normal router, the operator's current-window checks and fresh review.
const retry =
  /^(?:retry(?: (?:that|it|the last step))?|try(?: (?:that|it|this|the last step))? again|(?:resume|continue|carry on|keep going|pick up)(?: (?:the original task|the previous task|(?:from )?where (?:we|you) left off))?)(?: now)?$/i;
const restricted =
  /\b(?:gmail|mail|mailbox|outlook|outbox|payment|checkout|receipts?|orders?|login|sign in|cloud|online|internet|web|research|clipboard)\b/i;
function privateText(s) {
  return sensitive(s) || restricted.test(s);
}

function request(input) {
  if (
    typeof input !== "string" ||
    input.length > 150 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(input)
  )
    return;
  const text = input.trim().replace(/’/g, "'").replace(/ +/g, " ");
  if (
    text.endsWith("?") &&
    !/^(?:(?:can|could|would|will) you |how much (?:battery )?charge )/i.test(
      text,
    )
  )
    return;
  const s = text
    .replace(/^(?:(?:can|could|would|will) you )?(?:please,? )?/i, "")
    .replace(/[.!?]$/, "")
    .replace(/,? (?:please|for me)$/i, "");
  if (!privateText(s)) return s;
}

function pausedGoal(op, reroute) {
  const pending = op.state.suspended;
  const { target, step } = pending;
  if (
    !op.state.browser ||
    !target?.browser ||
    target.app ||
    !target.title ||
    privateText(target.title) ||
    step?.kind !== "plan" ||
    !step.goal ||
    step.original ||
    step.evidence?.length ||
    step.rest?.length ||
    step.researchTopic ||
    manual(step.goal) ||
    privateText(step.goal) ||
    !(op.now() < op.until)
  )
    return null;
  // Re-enter through resumeGoal, never repeat the last action or restore
  // its approval. The handler must focus and reread the suspended target.
  const next = reroute("continue");
  return op.state.suspended === pending &&
    next?.type === "operator" &&
    next.intent?.kind === "resumeGoal"
    ? next
    : null;
}

function launch(s, reroute) {
  const match =
    /^(?:(?:i'd like to|i would like to|i want to|let's) (?:open|launch|start)|fire up|start up|get|bring|switch over to) (?:(?:the|my) )?((?:(?:google )?chrome|firefox|chromium)(?: browser)?|calculator|spotify|terminal|(?:codex|claude|hermes)(?: desktop)?|text editor|settings)( running| going| up| back up)?$/i.exec(
      s,
    );
  if (!match) return null;
  const tail = match[2]?.trim().toLowerCase();
  if (
    /^get /i.test(s)
      ? !["up", "going", "running"].includes(tail)
      : /^bring /i.test(s)
        ? !["up", "back up"].includes(tail)
        : !!tail
  )
    return null;
  const id = match[1]
    .toLowerCase()
    .replace(/^google /, "")
    .replace(/ (?:browser|desktop)$/, "")
    .replace(/^text editor$/, "editor");
  const next = reroute("open " + id);
  return next?.type === "app" && next.id === id && !next.substitute
    ? next
    : null;
}

function setting(s, reroute) {
  const mute =
    /^(unmute|mute) (?:the |my )?(?:speakers?|sound|audio|volume)$/i.exec(s);
  if (mute) {
    const value = mute[1].toLowerCase() === "mute";
    const next = reroute(value ? "mute speakers" : "unmute speakers");
    return next?.type === "proposal" &&
      next.proposal?.kind === "mute" &&
      next.proposal.value === value
      ? next
      : null;
  }
  // Preserve delta semantics. The live device and baseline are read only by
  // the existing relative-settings handler, which issues a reviewed proposal.
  const delta =
    /^bring (?:my |the )?((?:screen |display )?brightness|(?:speaker |output )?volume) (up|down) by ([1-9]\d?|100) ?(?:%|percent)$/i.exec(
      s,
    );
  if (delta) {
    const kind = /brightness$/i.test(delta[1]) ? "brightness" : "volume";
    const text =
      "turn " + kind + " " + delta[2].toLowerCase() + " by " + delta[3] + "%";
    const next = reroute(text);
    return next?.type === "relative" && next.text === text ? next : null;
  }

  const match =
    /^(?:put|turn|bring|set|adjust|change) (?:my |the )?((?:screen |display )?brightness|(?:speaker |output )?volume|sound) (?:(?:up |down )?to|at) (0|[1-9]\d?|100) ?(?:%|percent)$/i.exec(
      s,
    );
  if (!match) return null;
  const kind = /brightness$/i.test(match[1]) ? "brightness" : "volume";
  const value = Number(match[2]);
  const next = reroute("set " + kind + " to " + value + "%");
  return next?.type === "proposal" &&
    next.proposal?.kind === kind &&
    next.proposal.value === value
    ? next
    : null;
}

function desktop(s, reroute, browser) {
  if (
    /^how much (?:battery )?charge (?:have i got|do i have|is) left$/i.test(s)
  ) {
    const next = reroute("battery status");
    return next?.type === "check" &&
      next.topics?.length === 1 &&
      next.topics[0] === "battery"
      ? next
      : null;
  }
  if (/^(?:show(?: me)?|open) the browser (?:tools|commands|help)$/i.test(s)) {
    const next = reroute("browser tools");
    return next?.type === "operator" && next.intent?.kind === "menu"
      ? next
      : null;
  }
  if (
    browser &&
    /^(?:bring back|reopen|restore) the tab i (?:just|last) closed$/i.test(s)
  ) {
    const next = reroute("reopen closed tab");
    return next?.type === "operator" &&
      next.intent?.kind === "navigate" &&
      next.intent.action === "reopenTab"
      ? next
      : null;
  }
  return null;
}

function venue(s, reroute) {
  // Preserve explicit scope. Never turn a conversational question into a
  // public search, a specific navigation command or a free-form action.
  const match =
    /^(?:figure out|tell me|help me find out|find out|check) ((?:when|what time|which days) (?:the )?(?:garden|cafe|gallery|shop|restaurant|school|museum|store|library|aquarium|venue|park|pool|center|centre|theater|theatre|zoo|office|campus|facility|hall|branch|market|stadium) (?:opens|closes)) (?:using|from|on) (?:this|the current) (?:site|website)$/i.exec(
      s,
    );
  if (!match) return null;
  const next = reroute("use this website to find " + match[1]);
  return next?.type === "operator" &&
    next.intent?.kind === "plan" &&
    next.intent.siteGoal === true &&
    next.intent.goal === "find " + match[1] &&
    !next.intent.rest &&
    !next.intent.original
    ? next
    : null;
}

function rephrase(task, input, options, original, reroute) {
  if (
    original?.type !== "reason" ||
    original.force ||
    typeof reroute !== "function" ||
    ["part", "saved", "point", "step", "visual", "voice", "speech"].some(
      (key) => options?.[key],
    )
  )
    return null;
  const s = request(input);
  if (!s) return null;
  const op = task?.operator,
    state = op?.state;
  if (
    !state ||
    op.review ||
    op.interrupted ||
    state.mail ||
    state.native ||
    state.publicKeywords ||
    task.plan ||
    task.work?.candidate ||
    task.work?.last ||
    task.follow ||
    [task.goal, task.recent].some((text) => text && privateText(text))
  )
    return null;

  if (state.suspended) return retry.test(s) ? pausedGoal(op, reroute) : null;
  if (task.paused || task.pending?.size) return null;
  return (
    launch(s, reroute) ||
    setting(s, reroute) ||
    desktop(s, reroute, state.browser && op.now?.() < op.until) ||
    venue(s, reroute)
  );
}
// Only guard action-shaped routes. An "or" within a literal label or a
// text-entry value is data. Never derive an alternative from UI content.
function ambiguous(input, route) {
  if (!/\bor\b/i.test(input)) return false;
  const outside = input.replace(
    /"[^"]*"|“[^”]*”|‘[^’]*’|(?<![\p{L}\p{N}])'[^']*'(?![\p{L}\p{N}])/gu,
    "_",
  );
  if (!/\bor\b/i.test(outside)) return false;
  if (route?.type === "app" || (route?.type === "lookup" && !route.info))
    return true;
  if (route?.type !== "operator") return false;
  let i = route.intent;
  if (i?.kind === "steer") i = i.intent;
  if (i?.kind === "native") i = i.request;
  return (
    i?.kind === "interact" && !["type", "fill", "paste"].includes(i.action)
  );
}

function refine(task, input, options, route, reroute) {
  if (
    typeof input !== "string" ||
    input.length > 2048 ||
    options?.saved ||
    options?.point ||
    options?.step
  )
    return null;
  if (ambiguous(input, route))
    return {
      type: "message",
      text: "Which one did you mean? Name one app or control, or quote its exact label.",
    };
  if (
    options?.part ||
    options?.visual ||
    route?.force ||
    (route && route.type !== "reason")
  )
    return null;
  // The only voice extension is an exact interruption. Never resume via a
  // paraphrased voice command or let an interrupted review authorize work.
  if (
    /^(?:please )?(?:hold on (?:a second|a moment)|wait a second|pause for (?:a second|a moment))(?:,? please)?[.!]?$/i.test(
      input.trim(),
    )
  ) {
    const next = reroute("pause");
    return next?.type === "pause" ? next : null;
  }
  if (!route) {
    // "pick" and "switch" are normally reserved for the screen controller.
    // Only consider these specific phrases, never an arbitrary visual fallback.
    const s = request(input);
    if (
      !s ||
      !(
        (/^pick up /i.test(s) &&
          task.operator?.state?.suspended &&
          retry.test(s)) ||
        /^switch over to /i.test(s)
      )
    )
      return null;
  }
  return rephrase(task, input, options, route || { type: "reason" }, reroute);
}

module.exports = { rephrase, refine };
