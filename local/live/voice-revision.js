"use strict";
// Reconcile a correction spoken in one breath. Return a *proposal* only.
// Never split quoted text, chain instructions, approve work, supply a
// missing value from history, or promote another utterance to a command.
const split =
  /^(.{2,94}?)[,!.?]? +(?:no,? actually|no|actually|sorry|wait|i mean|i meant|instead)[,!.?]? +(.{1,94})$/i;
const app =
  /^(?:open|launch|start|focus|switch to) (?:the |my )?((?:google )?chrome|(?:mozilla )?firefox|chromium|(?:default |web )?browser|terminal|calculator|file manager|files|text editor|settings|system settings|codex|claude|spotify)$/i;
const click = /^(?:click|tap)(?: on)? (?:the )?([a-z][a-z0-9 -]{0,44})$/i;
const level =
  /^(?:set|change) (?:the |my )?(?:screen |display |speaker |output )?(brightness|volume) to (100|[1-9]?[0-9])(?: ?%| percent)$/i;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
function replacement(input) {
  if (
    typeof input !== "string" ||
    input.length > 200 ||
    !/^[a-zA-Z0-9 ,.!?%-]+$/.test(input)
  )
    return;
  const p = split.exec(
    input
      .trim()
      .replace(/ +/g, " ")
      .replace(/^(?:open ?sky[, ]+)?(?:please,? )?/i, "")
      .replace(/[.!?]$/, ""),
  );
  if (!p) return;
  const left = p[1],
    right = p[2].replace(/^please /i, "").replace(/(?: instead| please)$/i, "");
  const l = level.exec(left);
  if (l) {
    const r = level.exec(right) || level.exec("set " + l[1] + " to " + right);
    if (!r || !same(l[1], r[1]) || l[2] === r[2]) return;
    const command = "Set " + r[1].toLowerCase() + " to " + r[2] + "%";
    const proposal = require("./machine").parse(command);
    if (proposal?.kind === l[1].toLowerCase())
      return { kind: "level", command };
    return;
  }
  const from = app.exec(left);
  if (from) {
    const next = app.exec(right) || app.exec("Open " + right);
    if (next && !same(next[1], from[1]))
      return { kind: "app", command: "Open " + next[1] };
    return;
  }
  // Use the same named-control grammar and high-impact exclusions as a
  // normal correction. A bare label inherits only the click verb.
  if (!click.test(left)) return;
  const next = click.test(right) ? right : "Click " + right;
  if (!click.test(next)) return;
  const old = require("./browser-goal").parse(left, {
    browser: true,
    part: true,
  });
  const step = require("./steer").correction("No, " + next, old, {
    browser: true,
  });
  if (
    step?.kind !== "interact" ||
    step.action !== "click" ||
    same(old.label, step.label)
  )
    return;
  return {
    kind: "click",
    command: "Click " + next.replace(/^(?:click|tap)(?: on)? /i, ""),
    label: step.label,
  };
}
// A bare retraction has already vetoed the first clause. Give the
// user time to say the replacement, even in the middle of one utterance.
function waiting(text) {
  if (
    typeof text !== "string" ||
    text.length > 180 ||
    /[\p{C}\u2028\u2029]/u.test(text)
  )
    return false;
  if (
    /\b(?:no|actually|sorry|i mean|i meant|instead)[,.!?]?$/i.test(
      text.trim(),
    ) &&
    sequenceVeto(text) === "Pause"
  )
    return true;
  return (
    /^(?:(?:please )?(?:click|tap|press|select|choose|open|launch|start|switch to|focus|set|adjust|change|turn|check|show|read|scroll|go) [a-z0-9 %’-]{1,102}[.!?,]? +)?(?:no(?:,? actually)?|actually|sorry|i mean|i meant)[,.!?]?$/i.test(
      text.trim(),
    ) || /^instead[,.!?]?$/i.test(text.trim())
  );
}
function after(previous, input) {
  if (
    typeof previous !== "string" ||
    typeof input !== "string" ||
    previous.length > 94 ||
    input.length > 94 ||
    !/^(?:no|actually|sorry|i mean|i meant|instead)[,.!?]? +/i.test(input)
  )
    return;
  return replacement(previous.replace(/[.!?]$/, "") + ", " + input);
}
function levelAfter(follow, text, now) {
  if (
    follow?.type !== "suggested" ||
    !(follow.until > now && follow.correctUntil > now) ||
    follow.draft?.type !== "proposal"
  )
    return;
  const p = follow.draft.proposal;
  if (!["volume", "brightness"].includes(p?.kind) || !Number.isInteger(p.value))
    return;
  const step = after("Set " + p.kind + " to " + p.value + "%", text);
  return step?.kind === "level" ? step : undefined;
}
// Test the whole spoken turn before splitting it into steps. Otherwise
// “check battery, no” looks like a valid diagnostic and the earlier
// launch can run despite the retraction. Never parse a dictation as a
// command or turn a suffix into a new executable instruction.
function sequenceVeto(input) {
  if (
    typeof input !== "string" ||
    input.length > 2048 ||
    /[\p{C}\u2028\u2029]/u.test(input)
  )
    return;
  const q = input
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.!?]+$/, "")
    .replace(/ +/g, " ")
    .replace(
      /^(?:(?:hey,? )?open ?sky[ ,]+)?(?:(?:okay|ok),? )?(?:(?:can|could|would|will) you,? )?(?:please,? )?(?:go ahead and )?/,
      "",
    )
    .replace(/,? please$/, "");
  if (
    !/^(?:open|launch|bring up|pull up|start|switch|focus|go|click|tap|press|scroll|check|show|lookup|list|read|select|set|mute|unmute|change|turn|move|tell me|what|which|how much|how many)\b/.test(
      q,
    )
  )
    return;
  // A comma following “actually” or “no” separates a correction,
  // not another step. Only count true independent clauses.
  const chain = q.replace(
    /\b(no|actually|sorry|wait|instead|i mean|i meant)[,.!?]+/g,
    "$1",
  );
  if (
    !/(?:[,!?.] *| (?:and then|and|then|next) )(?:please )?(?:open|launch|start|switch|focus|go|click|tap|press|scroll|check|show|lookup|list|read|select|set|mute|unmute|change|turn|move|tell me|what|which|how much|how many)\b/.test(
      chain,
    )
  )
    return;
  if (
    /(?:[,!?.] *| +(?:no|actually|wait|sorry|then|and)[,.!?]? +)(?:(?:no|actually|wait|sorry)[,.!?]? +)?(?:stop(?: now| all| that| listening| everything)?|never ?mind|cancel(?: that)?|forget (?:it|that)|scratch that)$/.test(
      q,
    )
  )
    return "Stop";
  if (
    /\b(?:not|no|never|unless|until|if|when|whenever|provided|only|but|don'?t|do not|skip|without|avoid|except|cancel|stop|wait|pause|hold (?:on|up|off)|instead|actually|i mean|i meant|sorry|nevermind|scratch that|forget (?:that|it)|ask me first)\b/.test(
      q,
    )
  )
    return "Pause";
}
// Keep both directions explicit in a single breath. An abbreviated
// reversal is valid only against a live, unexecuted page review.
function page(input, previous) {
  if (
    typeof input !== "string" ||
    input.length > 112 ||
    !/^[a-z ,.?!]+$/i.test(input)
  )
    return;
  const words = input
    .trim()
    .toLowerCase()
    .replace(/ +/g, " ")
    .replace(/[.!?]+$/, "");
  const m =
    /^(?:(?:please )?scroll (down|up)[.!?,]? +)?(?:no(?:,? actually)?|actually|sorry|wait|i mean|i meant|instead)[,.!?]? +(?:please )?(?:scroll )?(down|up)(?: instead)?$/.exec(
      words,
    );
  if (!m) return;
  const old =
    m[1] === "up" ? "pageUp" : m[1] === "down" ? "pageDown" : previous;
  if (old !== "pageUp" && old !== "pageDown") return;
  const action = m[2] === "up" ? "pageUp" : "pageDown";
  return old === action ? undefined : action;
}
module.exports = {
  replacement,
  after,
  levelAfter,
  waiting,
  sequenceVeto,
  page,
};
