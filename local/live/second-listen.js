"use strict";
// A short second pass of the SAME local clip. Never record more audio,
// send it anywhere new, turn an unclear word into an action, or defer a
// clear Stop. Supply only a corrected local fact request or a stop.
const { query } = require("./voice-cues");
const stop =
  /^(?:stop(?: now| listening| all| everything)?|cancel(?: that)?|never ?mind)$/;
const fragment =
  /^(?:so|stahp|stope|stopp|shop|top|stap|stow|stopped|sto|sup|son now)$/;
const literal = /^stop(?: now| listening| it| that| stop)?$/;
const lead = /^(check|show|how much|what is|what's|which|what) /;
const exclude =
  /\b(?:no|not|never|stop|skip|cancel|avoid|except|unless|without|instead|actually|sorry|wait|pause|if|but|and|or|then|only|send|change|install|set|open|type|click|close|delete|remove|password|pin|email|inbox|file|code|key|address|token|account|bill|contact|history|appointment|mail|message|notes?|calendar|tasks?|clipboard|search|web|press|start|scroll|play|tell|post|report)\b|n['’]?t\b/;
const normalized = (t) =>
  typeof t === "string" && t.length <= 94 && /^[a-zA-Z ’']+[.?!]?$/.test(t)
    ? t
        .trim()
        .replace(/[.?!]$/, "")
        .replace(/’/g, "'")
        .toLowerCase()
        .replace(/ +/g, " ")
    : "";
// The recognizer is multilingual and can spell a clipped English "stop" in
// Cyrillic. Only a single word made of these letters is respelled.
const letters = { с: "s", т: "t", о: "o", п: "p", а: "a" };
const latin = (text) =>
  typeof text === "string" && /^[стопа]{2,5}[.!?]?$/iu.test(text)
    ? text.toLowerCase().replace(/[стопа]/gu, (c) => letters[c])
    : text;
// "Mail" sounds like "male". Only next to words that go with a mail, and never where it may
// really be about men and women.
const mail = (text) =>
  typeof text === "string" && /\b(?:inbox|unread|sent|send|write|reply|answer|forward|delete|open|read|new|drafts?|from)\b/i.test(text) && !/\b(?:females?|gender|sex|m[ae]n|wom[ae]n|patients?|players?|voices?|names?)\b/i.test(text)
    ? text.replace(/(?<=\b(?:the|an?|my|new|unread|which|what|these|those|any|last|latest|all|every|no) )(m)ale(s?)\b(?=\s+(?:from|to|is|are|in|that|about|and|with|of|by|do|did)\b|\W*$)/gi, "$1ail$2")
    : text;
function retryKind(text, hint) {
  const q = normalized(text);
  if (!q || query(q) || stop.test(q)) return;
  if (
    require("./diagnostics").parse(text) ||
    require("./machine").parse(text) ||
    /\b(?:default|shell|user|kernel|gpu|disk|wifi|bluetooth|network|services?|memory|storage|windows?|theme|browser|processes?|cpu|ram|brightness|volume|battery|charge|display|monitor|resolution|workspace|speakers?|sound|audio)\b/.test(
      q,
    )
  )
    return;
  if (fragment.test(q)) return "stop";
  if (q.split(" ").length <= 8 && !exclude.test(q)) {
    const first = lead.exec(q)?.[1];
    if (first) return first;
    // A clipped or blended word can lose its initial verb. The same
    // diagnostic verb must occur in this turn *and* the full new decode.
    const prior = normalized(hint);
    if (/^[a-z]{8,20}$/.test(q) && prior && !exclude.test(prior))
      return lead.exec(prior)?.[1];
  }
}
// Preserve quiet before an initial consonant. Normalize only an
// identifiable silent lead-in, never cut through audible speech.
function anchor(pcm) {
  const target = 360 * 32;
  let i = 0;
  for (; i < pcm.length && i <= 600 * 32; i += 2)
    if (Math.abs(pcm.readInt16LE(i)) > 100) break;
  if (i < 100 * 32 || i > 600 * 32 || i === pcm.length) return pcm;
  return i >= target
    ? pcm.subarray(i - target)
    : Buffer.concat([Buffer.alloc(target - i), pcm]);
}
function slow(pcm, factor = 0.92) {
  // Linear interpolation on the original clip. Both
  // transfers use the local engine's normal 16 kHz mono PCM format.
  const n = pcm.length >> 1;
  const out = Buffer.alloc(2 * Math.floor(n / factor));
  for (let j = 0; j < out.length / 2; j++) {
    const x = j * factor,
      i = Math.floor(x),
      dx = x - i;
    const left = pcm.readInt16LE(i * 2);
    const right = i + 1 < n ? pcm.readInt16LE(i * 2 + 2) : left;
    out.writeInt16LE(Math.round(left + dx * (right - left)), j * 2);
  }
  return out;
}
async function retry(text, pcm, again, signal, hint) {
  const kind = retryKind(text, hint);
  if (
    !kind ||
    signal.aborted ||
    !Buffer.isBuffer(pcm) ||
    pcm.length % 2 ||
    pcm.length < 6 * 640 ||
    pcm.length > 150 * 640
  )
    return text;
  try {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(160)]);
    const weak = !retryKind(text);
    const alternative = await again(
      kind === "stop" ? slow(pcm) : slow(anchor(pcm), weak ? 0.84 : 0.92),
      bounded,
    );
    if (bounded.aborted) return text;
    const value = normalized(alternative);
    if (!value) return text;
    if (kind === "stop") return stop.test(value) ? "Stop" : text;
    if (query(value) && lead.exec(value)?.[1] === kind) return alternative;
  } catch {}
  return text;
}
// For a sound too short to open a turn. Answers only whether it was a whole,
// literal Stop. An unclear fragment gets the same single second pass.
async function shortStop(pcm, decode, signal) {
  try {
    const text = await decode(pcm, signal);
    if (!text || signal.aborted) return false;
    if (literal.test(normalized(text))) return true;
    if (!fragment.test(normalized(text))) return false;
    return (await retry(text, pcm, decode, signal)) === "Stop";
  } catch {
    return false;
  }
}
module.exports = { retry, retryKind, fragment, latin, mail, shortStop };
