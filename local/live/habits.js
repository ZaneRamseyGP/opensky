"use strict";
// What the person told it to keep: "remember that I sign mails with Robin", "from now on answer in
// German", "always use Firefox". One small file of their own, and beside it what they wrote under
// Preferences in the settings. Both go along with every new request, so that it doesn't have to be
// said twice. "What do you remember?" shows them, "forget about Firefox" or "forget everything"
// takes them out. The older notes of memory.js are read as well, until they are forgotten.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Memory } = require("./memory");
const LIMITS = { notes: 60, long: 400, sent: 4000 };
// A password is no habit. Notes go along to Claude, so it isn't kept, and that is said.
const secret = /\b(?:pass ?(?:word|phrase|code)|pin(?: code| number)?|cvv|cvc|(?:credit |debit |bank )?card number|iban|(?:api|secret|private) key|access token|recovery (?:code|phrase)|social security number)s?\b[^.]{0,40}(?:\bis\b|\bare\b|[:=]|\d{3})/i;
const clean = (text) => String(text ?? "").normalize("NFKC").replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
const words = (text) => new Set((clean(text).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !/^(?:the|that|this|and|you|for|with|from|about|what|said|told|always|never|now|have|when|want|should|are|was|were)$/.test(w)));

class Habits {
  constructor({ file = path.join(os.homedir(), ".local/share/opensky-local/about-me.json"), old = new Memory(), settings = saved } = {}) {
    Object.assign(this, { file, old, settings });
  }
  #mine() {
    try {
      const got = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return Array.isArray(got) ? got.filter((n) => typeof n === "string" && n.trim()).slice(-LIMITS.notes) : [];
    } catch {
      return [];
    }
  }
  #write(notes) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const next = this.file + "." + process.pid;
    fs.writeFileSync(next, JSON.stringify(notes, null, 1) + "\n", { mode: 0o600 });
    fs.renameSync(next, this.file);
  }
  list() {
    const mine = this.#mine();
    return [...this.old.list().filter((n) => !mine.includes(n)), ...mine];
  }
  add(text) {
    const note = clean(text).slice(0, LIMITS.long);
    if (note.length < 3) throw new Error("There was nothing to remember.");
    if (secret.test(note)) throw Object.assign(new Error("I don’t keep passwords, card numbers or codes. I saved nothing."), { code: "SECRET" });
    const mine = this.#mine();
    if (!this.list().some((n) => n.toLowerCase() === note.toLowerCase())) this.#write([...mine, note].slice(-LIMITS.notes));
    return note;
  }
  // "About Firefox": the notes that have those words. Without words all of them.
  remove(about) {
    const all = this.list(), asked = words(about ?? "");
    if (about && !asked.size) return [];
    const hits = all.map((n) => [n, [...asked].filter((w) => [...words(n)].some((v) => v === w || (w.length > 4 && v.startsWith(w.slice(0, -1))))).length]), best = Math.max(0, ...hits.map(([, n]) => n));
    const gone = about ? hits.filter(([, n]) => n && n === best && n >= asked.size / 2).map(([n]) => n) : all;
    if (gone.length) {
      this.old.clear();
      this.#write(all.filter((n) => !gone.includes(n)));
    }
    return gone;
  }
  clear() {
    return this.remove();
  }
  // For the start of a request to Claude: nothing at all when there is nothing.
  told() {
    let left = LIMITS.sent;
    const all = [clean(this.settings()).slice(0, 3000), ...this.list().reverse()].filter((n) => n && (left -= n.length) >= 0);
    return all.length ? { "the person's standing wishes, kept where they fit this request": all } : {};
  }
}
// What is written under Preferences in the settings.
let seen = {};
function saved() {
  try {
    const { app } = require("electron"), file = path.join(app.getPath("userData"), "preferences.json"), { mtimeMs } = fs.statSync(file);
    if (seen.mtimeMs !== mtimeMs) seen = { mtimeMs, text: JSON.parse(fs.readFileSync(file, "utf8")).preferences };
    return seen.text ?? "";
  } catch {
    return "";
  }
}
let one = null;
const shared = () => (one ??= new Habits());
const told = () => {
  try {
    return shared().told();
  } catch {
    return {};
  }
};

const please = "^\\W*(?:(?:hey|ok(?:ay)?|and|also|please|pls|(?:can|could|would|will) you)\\b\\W*)*";
const keep = new RegExp(please + "(?:(?:remember|keep in mind|don['’]?t forget|note for (?:the future|later))(?: that)?[\\s,:]+(?<that>.+)|(?<rule>(?:from now on|from here on|in (?:the )?future|going forward)\\b.+|always (?!on\\b).+|never (?!mind\\b).+))$", "iu");
const show = new RegExp(please + "(?:what (?:do|did) you (?:remember|know)(?: about me)?|what have you (?:learned|remembered)(?: about me)?|(?:show|list|read)(?: me)? (?:my |your |the )?(?:memory|memories|saved (?:notes|preferences)|preferences|standing wishes|what you remember))[\\s?.!]*$", "iu");
const drop = new RegExp(please + "(?:(?:forget|clear|reset|delete|erase|wipe) (?:(?:all |all of )?(?:my |your |the )?(?:memory|memories|saved notes|saved preferences|preferences)|everything(?: (?:you (?:know|remember)(?: about me)?|about me|i (?:told|said to) you))?|all(?: of it)? about me)|forget (?:about |that |what i said about )(?<about>.{2,200}))[\\s?.!]*$", "iu");
// { do: "keep" | "show" | "drop", text }, or null.
function wants(input) {
  if (typeof input !== "string" || input.length > 700) return null;
  const s = clean(input);
  if (show.test(s)) return { do: "show" };
  const gone = drop.exec(s);
  if (gone) return { do: "drop", ...(gone.groups.about && { text: gone.groups.about }) };
  const k = keep.exec(s)?.groups;
  // "Remember this path as Privacy", "remember to buy milk": the first has its own way, and the second is no habit.
  if (!k || /^(?:this|the|that) (?:path|page|place|way)\b|^(?:to|me|it|this|that)\b(?! i\b)/i.test(k.that ?? "") || (k.rule && k.rule.split(" ").length < 3)) return null;
  return { do: "keep", text: k.that ?? k.rule };
}
module.exports = { Habits, wants, told, shared };
