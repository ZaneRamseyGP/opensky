"use strict";
// Equal buttons in the rows of a list: "Delete", "Delete", "Delete". When a row goes, comes or
// moves, another one's button stands at the same place and looks the same. What tells the rows
// apart are their own words, so those are held against the picture that the step was written for.
const sight = require("./see-point-read");
const { grow, holds, middle, plain } = sight;

const cut = (a, b) => {
  const x = Math.max(a[0], b[0]), y = Math.max(a[1], b[1]);
  return [x, y, Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x), Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y)];
};
const frame = (pic) => [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
const wide = ([x, y, w, h]) => [Math.floor(x), Math.floor(y), Math.ceil(x + w) - Math.floor(x), Math.ceil(y + h) - Math.floor(y)];

// What is written in the row of a place, from left to right, without the words at the place itself.
// The name of an entry can stand a little above the middle of its button.
async function words(point, pic, p, room, signal) {
  const { read } = require("./see-pick");
  for (const half of [17, 32]) {
    const box = cut(wide(cut([room[0], p.y - half, room[2], 2 * half], room)), frame(pic));
    if (box[2] < 20 || box[3] < 12) return [];
    const all = (await read(pic, box, { signal, read: point.text })).filter((l) => Math.abs(middle(l.box).y - p.y) < half - 3 && !holds(grow(l.box, 12, 7), p) && /[\p{L}\p{N}]/u.test(plain(l.text)));
    if (all.length) return all.sort((a, b) => a.box[0] - b.box[0]);
  }
  return [];
}
// The ring or box left of an entry's words is read as a letter one time and not the next: "O All
// pages", "All pages". Returns "a" without it where "b" has the other words alone, further right,
// and the ring is still drawn in the picture of "b". An entry "O" or "O 12" next to "12" is not that.
const ring = /^\s*[O0oQC©®@°](?:\s+|$)/;
function bare(a, b, pic) {
  if (!a.length || !b.length || !ring.test(a[0].text) || ring.test(b[0].text)) return null;
  const [x, y, , h] = a[0].box, by = b[0].box[0] - x, text = a[0].text.replace(ring, "");
  if (by < 8 || by > 40 || sight.empty(pic, [x - 1, y, by - 3, h])) return null;
  return text ? [{ ...a[0], text }, ...a.slice(1)] : a.slice(1);
}
// Whether it is still the same row: true, false, or null when nothing is written in it.
// "worked": this answer did something in this very row. Then a part of it may be new, but not what
// it begins with, nor its longest words.
async function same(point, was, now, p, room, signal, worked = false) {
  const { loose } = require("./see-pick");
  let [a, b] = await Promise.all([was, now].map((pic) => words(point, pic, p, room, signal)));
  const lab = process.env.OPENSKY_PRIVATE_LAB === "yes";
  const out = (v) => (lab && console.error("ROW", v, worked ? "worked" : "", JSON.stringify([p.x, p.y]), JSON.stringify(a.map((l) => l.text)), JSON.stringify(b.map((l) => l.text))), v);
  if (!a.length) return out(null);
  const all = (row, by = loose) => row.map((l) => by(l.text)).join("");
  // Rows named "O" and "0" are two rows.
  if (all(a) === all(b)) return out(all(a).length > 1 || all(a, plain) === all(b, plain));
  a = bare(a, b, now) ?? a;
  b = bare(b, a, was) ?? b;
  const two = all(b);
  if (all(a) === two) return out(true);
  if (!worked) return out(false);
  const long = a.reduce((x, y) => (loose(y.text).length > loose(x.text).length ? y : x));
  return out([a[0], long].every((l) => two.includes(loose(l.text))));
}
// Whether what is written on the button stands at other heights of the window too. The step may
// call it by more ("Delete button of Ann"), so what is on it counts. "told": what the app itself
// said of its buttons. With nothing to read there, it can be any.
async function shared(point, now, p, room, told, signal) {
  const { loose, read } = require("./see-pick");
  const off = (c) => Math.abs(middle(c.box).y - p.y) > 14;
  const known = (told?.controls ?? []).filter((c) => c.box && c.name), here = known.find((c) => holds(c.box, p));
  if (here && known.some((c) => c.name === here.name && off(c))) return true;
  const box = cut(wide(cut([p.x - 150, room[1], 300, room[3]], room)), frame(now));
  if (box[2] < 20 || box[3] < 12) return true;
  const all = (await read(now, box, { signal, read: point.text })).map((l) => ({ box: l.box, is: loose(l.text) })).filter((l) => l.is);
  const mine = all.find((l) => holds(grow(l.box, 12, 7), p));
  // The edge of a button is read as one more letter now and then.
  const equal = (a, b) => a === b || (Math.min(a.length, b.length) > 2 && Math.abs(a.length - b.length) < 3 && (a.includes(b) || b.includes(a)));
  return !mine || all.some((l) => off(l) && equal(l.is, mine.is));
}
// Whether the words on a button may decide at this place: its row is the one of the earlier
// picture, or no other button has these words. "seen": a picture of now that is there already.
async function rightful(point, was, p, { room, told, worked, seen, signal }) {
  // An open list can hang over the edge of its window.
  const l = Math.min(room[0], p.x - 150), t = Math.min(room[1], p.y - 150), screen = (await point.screen?.(signal))?.box;
  const over = [l, t, Math.max(room[0] + room[2], p.x + 150) - l, Math.max(room[1] + room[3], p.y + 150) - t], all = screen ? cut(over, screen) : over;
  const now = seen ?? (await point.shot(wide(all), signal, was.scale));
  const row = await same(point, was, now, p, room, signal, worked);
  return row === true || !(await shared(point, now, p, all, await told, signal));
}
// A part of a picture in the size of another one.
function resized(pic, box, w, h) {
  const l = (box[0] - pic.x) * pic.scale, t = (box[1] - pic.y) * pic.scale, u = (box[2] * pic.scale) / w, v = (box[3] * pic.scale) / h;
  const rgb = Buffer.alloc(3 * w * h), gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0];
      let n = 0;
      for (let b = Math.round(t + y * v), low = Math.min(pic.h, Math.max(b + 1, Math.round(t + (y + 1) * v))); b < low; b++)
        for (let a = Math.round(l + x * u), end = Math.min(pic.w, Math.max(a + 1, Math.round(l + (x + 1) * u))); a < end; a++, n++) for (let c = 0; c < 3; c++) sum[c] += pic.rgb[3 * (b * pic.w + a) + c];
      const [r, g, b] = sum.map((c) => Math.round(c / (n || 1))), i = y * w + x;
      (rgb[3 * i] = r), (rgb[3 * i + 1] = g), (rgb[3 * i + 2] = b), (gray[i] = (r * 77 + g * 150 + b * 29) >> 8);
    }
  return { w, h, x: box[0], y: box[1], scale: w / box[2], time: pic.time, rgb, gray };
}
// A part of the model's own picture, in the form that is read here. It can be smaller than the screen.
function given(view, box, time) {
  const raw = view?.cut?.(box, true);
  if (!raw?.px) return null;
  const { px, width: w, height: h } = raw, rgb = Buffer.alloc(3 * w * h), gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < px.length; i++) {
    const [r, g, b] = [px[i] & 255, (px[i] >> 8) & 255, (px[i] >> 16) & 255];
    (rgb[j++] = r), (rgb[j++] = g), (rgb[j++] = b), (gray[i] = (r * 77 + g * 150 + b * 29) >> 8);
  }
  return { w, h, x: box[0], y: box[1], scale: w / box[2], time, rgb, gray };
}
// Whether the list went on between the picture that the model has and the one that a press is held
// against, which is taken a moment later: then another row stands at the place, with an equal button.
// Answers what the model saw there, or nothing. "bars": the places where something else lies over it.
async function moved(point, view, pic, p, { room, bars = [], told, signal }) {
  const t0 = performance.now(), { loose } = require("./see-pick");
  const box = cut(wide(cut([room[0], p.y - 32, room[2], 64], room)), frame(pic)), raw = pic.rgb && box[2] >= 40 && box[3] >= 20 ? view?.cut?.(box, true) : null;
  if (!raw?.px) return null;
  // The two are drawn differently at the edges of the letters, so small squares of the row are
  // compared. The model's picture shows the window by itself: what lies over it on the screen is
  // left out, and the button too, which may be lit up in one of the two.
  const { px, width: w, height: h } = raw, s = w / box[2], size = Math.max(3, Math.round(3 * s)), k = pic.scale / s, n = Math.max(1, Math.round(size * k));
  const skip = [...bars, [p.x - 60, p.y - 20, 120, 40]].map(([x, y, u, v]) => [(x - box[0]) * s, (y - box[1]) * s, (x + u - box[0]) * s, (y + v - box[1]) * s]);
  let odd = 0;
  for (let y = Math.max(0, Math.round((p.y - 13 - box[1]) * s)), end = Math.min(h - size, y + 26 * s); y < end && odd < 3; y += size) {
    const t = Math.round((box[1] - pic.y) * pic.scale + y * k);
    if (t < 0 || t + n > pic.h) continue;
    for (let x = 0; x + size <= w; x += size) {
      const l = Math.round((box[0] - pic.x) * pic.scale + x * k);
      if (l < 0 || l + n > pic.w) continue;
      let one = 0, two = 0;
      for (let b = 0; b < size; b++) for (let i = (y + b) * w + x, e = i + size; i < e; i++) one += (px[i] & 255) * 77 + ((px[i] >> 8) & 255) * 150 + ((px[i] >> 16) & 255) * 29;
      for (let b = 0; b < n; b++) for (let i = (t + b) * pic.w + l, e = i + n; i < e; i++) two += pic.gray[i];
      if (Math.abs(one / 256 / size ** 2 - two / n ** 2) > 45 && !skip.some((b) => x + size > b[0] && x < b[2] && y + size > b[1] && y < b[3])) odd++;
    }
  }
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("MOVED", odd, Math.round(performance.now() - t0), JSON.stringify([p.x, p.y, w, h]));
  if (odd < 3) return null;
  const was = given(view, box, pic.time), now = resized(pic, box, w, h);
  for (const b of bars) {
    const [l, t, u, v] = cut(b, box).map((c, i) => Math.round((i < 2 ? c - box[i] : c) * s));
    for (const one of [was, now]) for (let c = t; c < Math.min(h, t + v) && u > 0; c++) one.gray.fill(250, c * w + l, c * w + l + u), one.rgb.fill(250, 3 * (c * w + l), 3 * (c * w + l + u));
  }
  const [a, b] = await Promise.all([was, now].map((one) => words(point, one, p, box, signal))), all = (row) => row.map((l) => loose(l.text)).join("");
  // A line that is read as one more letter is no other row.
  const other = a.length > 0 && b.length > 0 && all(a) !== all(b) && !a.every((l) => b.some((m) => loose(m.text) === loose(l.text)));
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("MOVED row", other, JSON.stringify([a, b].map((row) => row.map((l) => l.text))));
  return other && (await shared(point, pic, p, room, await told, signal)) ? was : null;
}
// Where the row of a place stands by now, in a list that moved: the place of the same button there.
// All the words of the row have to be the same, and no other row may have them, neither now nor in
// the picture that the model chose from: with two of them nothing tells which one was meant.
async function followed(point, was, now, p, { room, view, signal }) {
  const { loose, read } = require("./see-pick"), at = (l) => middle(l.box), on = (l, q) => holds(grow(l.box, 12, 7), q), one = (all) => all.sort((a, b) => a.box[0] - b.box[0]).map((l) => loose(l.text)).join("");
  const part = (box, pic) => cut(wide(cut(box, room)), frame(pic)), text = (box, pic) => read(pic, part(box, pic), { signal, read: point.text });
  const spot = part([p.x - 150, p.y - 15, 300, 30], was), first = (view && given(view, wide(room), was.time)) || was;
  if (spot[2] < 20 || spot[3] < 12) return null;
  const [row, here, lines] = await Promise.all([words(point, was, p, room, signal), text(spot, was), text(room, now)]);
  const its = one(row), name = one(here.filter((l) => on(l, p)));
  if (its.length < 4 || !name) return null;
  // "any": with something else beside its words too.
  const rows = (all, any = false) => {
    const found = [];
    for (const l of all) {
      if (Math.abs(l.box[0] - row[0].box[0]) > 8) continue;
      const q = { x: p.x, y: Math.round(at(l).y + p.y - at(row[0]).y) }, line = all.filter((m) => Math.abs(at(m).y - q.y) < 14);
      const same = one(line.filter((m) => !on(m, q))) === its;
      if ((any ? same || row.every((r) => line.some((m) => loose(m.text) === loose(r.text))) : same && one(line.filter((m) => on(m, q))) === name) && !found.some((f) => Math.abs(f.y - q.y) < 14)) found.push(q);
    }
    return found;
  };
  const found = rows(lines);
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("FOLLOWED", JSON.stringify([its, name, p.y, found.map((f) => f.y)]));
  return found.length === 1 && rows(lines, true).length === 1 && rows(await text(room, first), true).length < 2 ? found[0] : null;
}
module.exports = { words, same, shared, rightful, moved, followed };
