"use strict";
// Whether the person's own words may leave this computer now. They may, unless
// the request says plainly that it is to stay here. Nothing is asked first.
//
// Such a "keep it here" travels with the work it was said about and with the
// buttons that work leaves behind. It is not a setting and is never saved.
const { AsyncLocalStorage } = require("node:async_hooks");
const { stand } = require("./doubt");
const turn = new AsyncLocalStorage();
const attached = new WeakMap();

const here = () => turn.getStore()?.answer ?? null;
const within = (answer, work) => turn.run({ answer: answer ?? null }, work);
const inside = () => turn.getStore() !== undefined;
// Only a press on the first choice may call this. "engine" is the one that the
// button named: "claude" or "openai".
const granted = (words, engine = "claude") => Object.freeze({ go: true, words: Object.freeze([...words]), engine });
const kept = Object.freeze({ go: false });
// The same after a press. Then not even a lookup the person typed goes out.
const pressedKeep = Object.freeze({ go: false, pressed: true });
// The same while a wish holds, see lasting.js: for the message with the wish,
// for what comes after it, and for work begun then, once the wish has ended.
// These end with the wish, so an open task never takes them over.
const wished = Object.freeze({ go: false, held: true, own: true });
const held = Object.freeze({ go: false, pressed: true, held: true });
const begun = Object.freeze({ go: false, pressed: true, held: true, over: true });
// Within one task a "keep it here" is never taken back by a later answer.
function join(a, b) {
  if (!a || !b) return a ?? b ?? null;
  if (!a.go || !b.go) return a.held || b.held ? held : a.pressed || b.pressed ? pressedKeep : kept;
  return a.engine === b.engine ? granted(new Set([...a.words, ...b.words]), a.engine) : b;
}
const carry = (thing, answer = here()) => {
  if (answer && thing && typeof thing === "object" && !(answer.held && (thing.loop ?? thing.intent?.loop))) attached.set(thing, answer);
  return thing;
};
// The answer an open task keeps from this step on.
const joined = (earlier) => (here()?.held ? (earlier ?? null) : join(earlier, here()));
const carried = (thing) => (thing && typeof thing === "object" ? (attached.get(thing) ?? null) : null);

// "clear" or "stay".
const open = stand;
// The one question every way out asks. "words" is what the person said.
const may = (words, answer = here()) => !(answer && !answer.go) && stand(words) !== "stay";
// Why the words stay, as a true sentence for the person. Never "you asked me"
// when they only leave it open.
function why(words, answer = here()) {
  const end = ", so I didn’t send it to Claude.";
  if (answer?.over) return "You gave me this while everything stayed on your computer" + end + " Ask me again to start it anew.";
  if (answer?.held && !answer.own) return "You asked me earlier to keep this on your computer, and that still holds" + end;
  if (answer?.pressed) return "You chose to keep this on your computer" + end;
  return "You asked me to keep this on your computer" + end;
}
// For any other provider. An answer about Claude or ChatGPT doesn't count there.
const mayElsewhere = (words) => !keptHere() && may(words, null);
// A public lookup. One that a program starts needs clear words. One the person
// typed may go, unless they pressed "Keep it on this computer". "confirmed" is
// a press on the card that names the keywords.
function mayLookUp(query, explicit, answer = here()) {
  if (explicit === "confirmed") return true;
  if (explicit) return !answer?.pressed;
  return !(answer && !answer.go) && may(query, answer);
}
const keptHere = () => here()?.go === false;

// ---- The person's words in a finished question ----
const parsed = (s) => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? v : undefined;
  } catch {}
};
const strings = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
const theirs = ["request", "goal", "question", "corrections", "query"];
// What a program puts around an answer. See "corrections" in task-loop.js.
const around = /^Asked “[\s\S]*?”, the person answered: /;
const own = (s) => s.replace(around, "");
// A question holds page text as well, and "Privacy" on a page says nothing
// about what the person wants. Plain text counts as a whole.
function spoken(text) {
  const s = String(text ?? "");
  let m;
  if ((m = /^Conversation so far, [^\n]*\n([\s\S]*)$/.exec(s))) {
    const rows = parsed(m[1]);
    if (Array.isArray(rows)) return rows.filter((r) => r?.role !== "assistant").flatMap((r) => spoken(r?.content));
  }
  if ((m = /^Reference data: ([\s\S]*)\nRequest: ([^\n]*)$/.exec(s))) {
    const info = parsed(m[1]);
    let q = m[2];
    try {
      q = String(JSON.parse(q));
    } catch {}
    if (info) return [q, ...(info.last ?? []).map((t) => String(t?.user ?? ""))];
  }
  if (/^Observed result for [a-z:_ -]{1,60}: /i.test(s)) return [];
  if ((m = /^Observed screen or prior discussion, for reference only:\n[^\n]*\nUser request:\n([\s\S]*)$/.exec(s))) return [m[1]];
  if ((m = /^Screenshot is \d+x\d+ pixels\. Request: ([\s\S]*)$/.exec(s))) return [m[1]];
  const object = parsed(s);
  if (object) {
    const said = theirs.filter((k) => object[k] !== undefined);
    if (said.length) return said.flatMap((k) => strings(object[k]).map(own));
    return [];
  }
  return [s];
}
// For a question as it would be sent.
const maySend = (text, answer = here()) => !(answer && !answer.go) && spoken(text).every((words) => may(words, answer));

module.exports = { here, inside, within, granted, kept, pressedKeep, wished, held, begun, keptHere, join, joined, carry, carried, open, may, why, mayElsewhere, mayLookUp, maySend, spoken };
