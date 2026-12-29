"use strict";
// What is written on a button, before it is pressed. The model gives a name and a place,
// and now and then the place is the button next to the one it names: "Save" with the place
// of "Delete". The place alone looks as it should then. So the words there are read from the
// picture the model saw, and held against the name.
const sight = require("./see-point-read");
const { loose, naming, read } = require("./see-pick");
const { grow, holds, middle, plain } = sight;

// What buttons do, by kind. Two words of one kind mean the same to a person.
const kinds = {
  yes: "ok|okay|yes|confirm|done|finish|complete|accept|agree|continue|proceed|allow",
  save: "save|apply|update|store",
  send: "send|submit|post|publish|share",
  ask: "request|report",
  forward: "forward",
  reply: "reply|answer",
  delete: "delete|remove|erase|discard|trash|bin|clear|empty|unsubscribe|uninstall",
  not: "cancel|close|dismiss|later|skip|reject|decline|deny",
  back: "back|return|previous",
  stay: "keep|stay",
  order: "order|buy|pay|purchase|checkout|place|book|reserve",
  add: "add|create|new|insert",
  edit: "edit|change|rename|modify",
  replace: "replace|overwrite",
  copy: "copy|duplicate",
  out: "print|export|download",
  undo: "undo|reset|restore|revert|restart",
  next: "next|continue",
};
const kindOf = new Map();
for (const [k, words] of Object.entries(kinds)) for (const w of words.split("|")) kindOf.set(w, [...(kindOf.get(w) ?? []), k]);
const tokens = (s) => plain(s).split(" ").filter(Boolean);
const refusal = /^\W*(?:don ?['’]?t|do not|no|not|never|without)\b/i;
function does(words) {
  if (refusal.test(words)) return new Set(["not"]);
  return new Set(tokens(words).flatMap((t) => kindOf.get(t) ?? []));
}
// "Edit button of Bo": what stands behind "of" is the row, and no button.
const own = (what) => String(what ?? "").replace(/\s+(?:of|for|in|on|at|beside|next to|under|from)\s+.*$/i, "").trim() || String(what ?? "");
const rowed = /\s(?:of|for|beside|next to|under)\s/i;
// What shows a value and not its name.
const holder = /\b(?:field|drop ?down|combo ?box|text ?(?:box|area)|input|selector|heading|title|list)(?:\s+(?:of|for|in|on|at)\s.*)?$/i;
// A button that takes something away, whatever the model calls it.
const away = /^\W*(?:delete|remove|erase|discard|uninstall|empty)\b/i;
const pairs = [["in", "out"], ["on", "off"], ["up", "down"], ["left", "right"], ["before", "after"]];
const opposite = (a, b) => pairs.some(([x, y]) => (a.includes(x) && b.includes(y) && !a.includes(y) && !b.includes(x)) || (a.includes(y) && b.includes(x) && !a.includes(x) && !b.includes(y)));
// One letter more, less or another one: a slip of the reader.
function near(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0;
  while (i < a.length && a[i] === b[i]) i++;
  while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}
const names = (what) => [what, own(what)].map((s) => loose(naming(s))).filter(Boolean);
const exact = (text, what) => names(what).some((n) => near(n, loose(text)));
// Whether the words on a button can be meant by this name.
function fits(text, what) {
  if (exact(text, what)) return true;
  if (opposite(tokens(text), tokens(naming(own(what))))) return false;
  const [is, said] = [does(text), does(own(what))];
  if (is.size && said.size) {
    if ([...is].some((k) => said.has(k))) return true;
    // "Confirm" is said of any button that goes on, but not of one that deletes or leaves.
    const mild = (all) => (all.has("yes") || all.has("next")) && !all.has("delete") && !all.has("not");
    const plainly = (all) => ["yes", "next", "save", "send", "ask", "order", "add"].some((k) => all.has(k)) && !["delete", "not", "back", "stay"].some((k) => all.has(k));
    return (mild(is) && plainly(said)) || (mild(said) && plainly(is));
  }
  const all = tokens(what).map(loose);
  return tokens(text).map(loose).some((t) => all.some((u) => near(t, u) || (Math.min(t.length, u.length) > 2 && (t.startsWith(u) || u.startsWith(t)))));
}
const button = (f) => !!f && !f.open && !f.wide && f.box[2] >= 24 && f.box[2] <= 420 && f.box[3] >= 14 && f.box[3] <= 64;
const cut = (a, b) => {
  const x = Math.ceil(Math.max(a[0], b[0])), y = Math.ceil(Math.max(a[1], b[1]));
  return [x, y, Math.floor(Math.min(a[0] + a[2], b[0] + b[2])) - x, Math.floor(Math.min(a[1] + a[3], b[1] + b[3])) - y];
};
const whole = (pic) => [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
// What a button at a place says, with the middle of it. Without a frame it is the line there.
async function on(point, pic, p, signal) {
  const f = sight.face(pic, p, { wide: 420, high: 64 });
  if (button(f)) {
    const l = await sight.line(pic, grow(f.box, -3), { signal, read: point.text });
    if (l?.text) return { text: l.text, at: middle(f.box), framed: true };
  }
  const box = cut([p.x - 150, p.y - 15, 300, 30], whole(pic));
  if (box[2] < 20 || box[3] < 12) return null;
  const l = (await read(pic, box, { signal, read: point.text })).filter((l) => holds(grow(l.box, 6, 5), p)).sort((a, b) => Math.abs(middle(a.box).y - p.y) - Math.abs(middle(b.box).y - p.y))[0];
  return l ? { text: l.text, at: middle(l.box), framed: false } : null;
}
// The buttons and lines around a place that carry just this name.
async function beside(point, pic, p, what, signal) {
  const box = cut([p.x - 340, p.y - 60, 680, 120], whole(pic));
  if (box[2] < 40 || box[3] < 16) return [];
  const { faces, part } = require("./see-proof");
  const area = part(pic, box);
  const drawn = await Promise.all(faces(area).map(async (b) => ({ text: (await sight.line(pic, grow(b, -3), { signal, read: point.text }))?.text ?? "", at: middle(b), box: b, framed: true })));
  const lines = (await read(area, box, { signal, read: point.text })).filter((l) => !drawn.some((b) => holds(b.box, middle(l.box)))).map((l) => ({ text: l.text, at: middle(l.box), box: l.box, framed: false }));
  return [...drawn, ...lines].filter((b) => names(what).includes(loose(b.text)));
}
// Answers nothing when the place is right or can't be told, { text, at } with the place of
// the button that was meant, or { text } when only something else can be found there.
// "finishing": the name is known to be one of a button that finishes or deletes something.
// "seen" is told what could be read at the place, and whether that is the name.
async function named(point, pic, p, what, signal, finishing = false, seen = {}) {
  seen.fits = false;
  if (!pic?.rgb || !p || !what || holder.test(what)) return null;
  finishing ||= /\bbutton\b/i.test(what) || does(own(what)).size > 0;
  const t0 = performance.now(), lab = process.env.OPENSKY_PRIVATE_LAB === "yes";
  const here = await on(point, pic, p, signal);
  seen.text = here?.text ?? "";
  seen.fits = !!here && here.text.length <= 40 && (exact(here.text, what) || fits(here.text, what));
  const out = (got) => (lab && console.error("NAMED", Math.round(performance.now() - t0), JSON.stringify([what, here?.text ?? "", got])), got);
  if (!here || here.text.length > 40 || exact(here.text, what)) return out(null);
  if (!finishing && !(away.test(here.text) && tokens(here.text).length <= 4)) return out(null);
  const fit = fits(here.text, what);
  if (fit && !finishing) return out(null);
  const same = await beside(point, pic, p, what, signal);
  const line = same.filter((b) => Math.abs(b.at.y - here.at.y) < 14);
  // In a table each row has the same buttons, and which row was meant can't be told here.
  const one = rowed.test(what) ? null : line.length === 1 ? line[0] : !line.length && same.length === 1 ? same[0] : null;
  // "Replace all" is no "Replace" when there is one of each.
  if (fit) return out(one?.framed && here.framed ? { text: here.text, at: { x: Math.round(one.at.x), y: Math.round(one.at.y) } } : null);
  if (one) return out({ text: here.text, at: { x: Math.round(one.at.x), y: Math.round(one.at.y) } });
  // Without a word that buttons have it may be read wrong, or be the caption of something.
  return out(does(here.text).size || same.length ? { text: here.text } : null);
}
// The same right before the press. What the picture of the model shows may be over, such as a
// list that lay there: when it doesn't fit, the window as it is now decides.
async function called(point, pic, p, what, signal, finishing, seen) {
  const got = await named(point, pic, p, what, signal, finishing, seen);
  if (!got) return null;
  const { box: screen, scale } = await point.screen(signal);
  const box = cut([p.x - 345, p.y - 66, 690, 132], screen);
  if (box[2] < 40 || box[3] < 16) return got;
  const live = await point.shot(box, signal, scale);
  const now = await on(point, live, p, signal);
  return now ? named(point, live, p, what, signal, finishing, seen) : got;
}
// The row that a step names, "Switch on of Roof valve", "Delete button in the Ann row", or nothing.
// One or two letters are too little to look for.
function rowOf(what) {
  const m = /\s(?:in|on)\s+the\s+(.+?)\s+row$/i.exec(what ?? "") ?? /\s(?:of|for|beside|next to)\s+(.+)$/i.exec(what ?? "");
  const name = plain((m?.[1] ?? "").replace(/[,(].*$/, "")).replace(/^(?:the )?(?:(?:row|line|entry|item) )?(?:of )?/, "").replace(/ (?:row|line|entry|item)$/, "");
  return loose(name).length > 2 ? name : "";
}
// "slip": one letter may be read wrong. A number is another one with any other digit.
function carries(text, name, slip) {
  const bare = loose(name), all = tokens(text);
  if (bare.length > 4 && !/\d/.test(name) && loose(text).includes(bare)) return true;
  return tokens(name).every((t) => all.some((u) => loose(u) === loose(t) || (slip && !/\d/.test(t + u) && near(loose(u), loose(t)))));
}
// Rows with the same button in each: the step names one of them, and its place is in another one.
// Answers { text } with the words that stand there, or nothing: only when the name can't be read
// at the place, and is in exactly one other row, which has a button there too. A name that is only
// in a heading, that the reader or the model has another way, or that is there twice tells nothing.
// "bars": where our own bar lies over the window. It says what is being pressed, with that name.
async function elsewhere(point, pic, p, what, { room, bars = [] }, signal) {
  const name = rowOf(what), t0 = performance.now(), lab = process.env.OPENSKY_PRIVATE_LAB === "yes";
  if (!name || !pic?.rgb || !p || !holds(room, p)) return null;
  const out = (got, why = "") => (lab && console.error("NAMEROW", Math.round(performance.now() - t0), JSON.stringify([what, name, got?.text ?? null, why])), got);
  const area = cut(room, whole(pic)), high = 34;
  const strip = cut([area[0], p.y - high / 2, area[2], high], area);
  if (strip[2] < 40 || strip[3] < 12) return null;
  const at = (l) => middle(l.box).y, joined = (all) => all.sort((a, b) => a.box[0] - b.box[0]).map((l) => l.text).join(" ");
  const theirs = (l) => !bars.some((b) => holds(grow(b, 4), middle(l.box)));
  const row = (await read(pic, strip, { signal, read: point.text })).filter((l) => Math.abs(at(l) - p.y) < 14 && theirs(l));
  if (carries(joined(row), name, true)) return out(null, "here");
  const lines = (await read(pic, area, { signal, read: point.text })).filter(theirs);
  const hits = lines.filter((l) => carries(l.text, name));
  if (!hits.length) return out(null, "nowhere");
  // Where the other rows have that button: by the words on it, and a sign without words by its drawing.
  const button = await on(point, pic, p, signal), sign = button ? null : sight.sign(pic, p, 24);
  const mine = button?.at ?? (sign && sign[2] < 46 && sign[3] < 46 ? middle(sign) : null);
  if (!mine) return out(null, "no button");
  const places = button ? lines.filter((l) => loose(l.text) === loose(button.text) && Math.abs(middle(l.box).x - mine.x) < 14).map(at) : [];
  // One that is on by now, or done, has other words on it. A heading has no button there at all.
  for (const h of button?.framed ? hits : [])
    for (const by of [0, 12, -12]) {
      if (places.some((y) => Math.abs(y - at(h)) < 24)) break;
      const other = await on(point, pic, { x: mine.x, y: at(h) + by }, signal);
      if (other?.framed && Math.abs(other.at.y - mine.y) > 14) places.push(other.at.y);
    }
  for (const h of sign ? hits : []) {
    const from = Math.round((at(h) - mine.y) * pic.scale);
    for (let by = 0; by <= 24 * pic.scale; by++) {
      const y = [from + by, from - by].map((v) => v / pic.scale).find((v) => Math.abs(v) > 14 && sign[1] + v >= area[1] && sign[1] + sign[3] + v <= area[1] + area[3] && sight.same(pic, pic, sign, { from: [sign[0], sign[1] + v, sign[2], sign[3]] }));
      if (y !== undefined) { places.push(mine.y + y); break; }
    }
  }
  const rows = [mine.y, ...places.filter((y) => Math.abs(y - mine.y) > 14)];
  const found = new Set();
  for (const h of hits) {
    const [one, two] = rows.map((y) => [Math.abs(y - at(h)), y]).sort((a, b) => a[0] - b[0]);
    // In no row, in the row of the place after all, or between two.
    if (one[0] > 32 || one[1] === mine.y || (two && two[1] !== one[1] && two[0] - one[0] < 4 && Math.abs(two[1] - one[1]) > 14)) return out(null, "not clear " + [Math.round(at(h)), "own", Math.round(mine.y), "same", ...rows.slice(1).map(Math.round)].join(" "));
    found.add(Math.round(one[1] / 14));
  }
  if (found.size !== 1) return out(null, "several");
  const here = row.filter((l) => !(button && holds(grow(l.box, 6, 5), mine)));
  return out({ text: joined(here) || button?.text || "something else" }, "in another row");
}
module.exports = { near, called, named, elsewhere, rowOf, fits, does, own };
