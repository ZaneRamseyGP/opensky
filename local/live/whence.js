"use strict";
// Where a value on a card was read. A card names every page and window that
// showed it, and says "this page" only when that page alone did.
const flat = (s) => String(s).normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const edge = (c) => !c || !/[\p{L}\p{N}]/u.test(c);
// The words as they are, not as a part of longer ones.
function holds(text, value) {
  const wanted = flat(value);
  const s = flat(text);
  if (!wanted) return false;
  for (let i = s.indexOf(wanted); i >= 0; i = s.indexOf(wanted, i + 1))
    if ((edge(wanted[0]) || edge(s[i - 1])) && (edge(wanted.at(-1)) || edge(s[i + wanted.length]))) return true;
  return false;
}
// A line that was read in a place.
function note(loop, line, place) {
  loop.where ??= new Map();
  if (!loop.where.has(line)) loop.where.set(line, new Set());
  loop.where.get(line).add(place);
}
// What one side of the task shows now: [{ name, lines }].
const now = (loop, side, places) => ((loop.sight ??= {})[side] = places);
function from(loop, value, { here, words } = {}) {
  const current = new Set(Object.values(loop.sight ?? {}).flat().filter((p) => p.lines.some((l) => holds(l, value))).map((p) => p.name));
  const all = new Set(current);
  for (const [line, places] of loop.where ?? []) if (holds(line, value)) for (const p of places) all.add(p);
  if (!all.size) return "from text read for this request";
  if (words && all.size === 1 && current.has(here)) return words;
  const names = [...all].map((n) => "“" + n + "”");
  const list = names.length > 3 ? names.slice(0, 3).join(", ") + " and " + (names.length - 3) + " more" : names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0];
  return "from " + list + (current.size ? "" : ", seen earlier");
}
module.exports = { holds, note, now, from };
