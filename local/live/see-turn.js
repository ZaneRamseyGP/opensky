"use strict";
// The same few steps for several entries: a button in a row brings up a dialog, it is
// filled in, and the page is back. The model writes them all in one answer, with places
// from the pictures it has. Here it is worked out, from fresh pictures only, whether the
// dialog that came up is the one it knows, whether the page is back, and where a row went.
const sight = require("./see-point-read");
const bare = require("./see-point-tap");
const { part, trouble } = require("./see-proof");
const { read, whole } = require("./see-pick");
const { grow, cross, holds, middle, plain } = sight;

const frame = (pic) => [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
const alike = (a, b) => !!a && !!b && a.w === b.w && a.h === b.h && a.x === b.x && a.y === b.y && a.scale === b.scale;
const words = (s) => plain(s ?? "").split(" ").filter(Boolean);
const CELL = 8;

// How much of its light a window has left that is dimmed. 1 when it isn't.
function light(page, now, own) {
  if (sight.dimmed(page, now, own) !== "dark") return 1;
  const all = [];
  const [l, t, w, h] = sight.pixels(page, own);
  for (let y = t + 3; y < t + h; y += 12) for (let x = l + 3; x < l + w; x += 12) if (page.gray[y * page.w + x] > 60) all.push(now.gray[y * now.w + x] / page.gray[y * page.w + x]);
  all.sort((a, b) => a - b);
  // The dialog itself is not darker, and the shadow around it is the darkest.
  return all[Math.floor(all.length * 0.3)] ?? 1;
}
// What lies over the page in "now" and didn't in "page": its box, without its shadow.
function overlay(page, now, own, bars = []) {
  if (!alike(page, now)) return null;
  const k = light(page, now, own);
  // An open list or a hint dims nothing, and is none of this.
  if (k === 1) return null;
  const { scale } = page;
  const [l, t, w, h] = sight.pixels(page, own);
  const s = CELL * scale, cols = Math.floor(w / s), rows = Math.floor(h / s);
  if (cols < 8 || rows < 8) return null;
  const on = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const at = [own[0] + c * CELL, own[1] + r * CELL, CELL, CELL];
      if (bars.some((b) => cross(b, at))) continue;
      let n = 0;
      for (let y = 1; y < s; y += 3) for (let x = 1; x < s; x += 3) {
        const i = (t + r * s + y) * page.w + l + c * s + x;
        if (Math.abs(now.gray[i] - k * page.gray[i]) > 12) n++;
      }
      on[r * cols + c] = n >= 2 ? 1 : 0;
    }
  // The largest piece of it.
  let best = null;
  const seen = new Uint8Array(cols * rows);
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || seen[i]) continue;
    const some = [i], b = [cols, rows, 0, 0];
    let n = 0;
    seen[i] = 1;
    while (some.length) {
      const j = some.pop(), y = Math.floor(j / cols), x = j - y * cols;
      n++;
      (b[0] = Math.min(b[0], x)), (b[1] = Math.min(b[1], y)), (b[2] = Math.max(b[2], x)), (b[3] = Math.max(b[3], y));
      for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (u >= 0 && v >= 0 && u < cols && v < rows && on[v * cols + u] && !seen[v * cols + u]) (seen[v * cols + u] = 1), some.push(v * cols + u);
    }
    if (!best || n > best.n) best = { n, b };
  }
  if (!best || best.n * CELL * CELL < 9000) return null;
  // Its ground is one colour. Where that ends, it ends.
  const [x0, y0, x1, y1] = [l + best.b[0] * s, t + best.b[1] * s, l + (best.b[2] + 1) * s, t + (best.b[3] + 1) * s];
  const count = new Uint32Array(256);
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) count[now.gray[y * now.w + x]]++;
  const ground = count.indexOf(Math.max(...count));
  const plainOnes = (from, to, all, at) => {
    const ok = [];
    for (let i = from; i < to; i++) {
      let n = 0;
      for (let j = all[0]; j < all[1]; j += 2) if (Math.abs(at(i, j) - ground) <= 3) n++;
      ok.push(n > ((all[1] - all[0]) / 2) * 0.35);
    }
    return [from + ok.indexOf(true), from + ok.lastIndexOf(true) + 1];
  };
  const [cx, cy] = [[x0, x1], [y0, y1]];
  const [left, right] = plainOnes(x0, x1, cy, (x, y) => now.gray[y * now.w + x]);
  const [top, low] = plainOnes(y0, y1, cx, (y, x) => now.gray[y * now.w + x]);
  if (right - left < 120 * scale || low - top < 60 * scale) return null;
  return { box: [now.x + left / scale, now.y + top / scale, (right - left) / scale, (low - top) / scale] };
}
// The share of places in this box that look the same in both pictures.
function share(one, two, box) {
  const [l, t, w, h] = sight.pixels(one, box);
  let n = 0, all = 0;
  for (let y = t + 2; y < t + h; y += 5) for (let x = l + 2; x < l + w; x += 5, all++) if (Math.abs(one.gray[y * one.w + x] - two.gray[y * two.w + x]) <= 12) n++;
  return all ? n / all : 0;
}
// Whether the page is what is to be seen again, and nothing dims it.
const back = (page, now, own) => alike(page, now) && !sight.dimmed(page, now, own) && share(page, now, own) > 0.8;

// Whether the dialog in "now" is the one from "was", for another entry. Only the name of
// that entry may stand there instead, and other contents in the fields. Answers "" or
// what is different. "loose": a line that gives details of the entry may name others.
async function other(point, was, now, one, two, entry, signal, loose = false) {
  if (!alike(was, now)) return "size";
  if (one.some((n, i) => Math.abs(n - two[i]) > 2)) return "box";
  const box = one.map(Math.round);
  const [a, b] = [part(was, box), part(now, box)];
  const d = sight.difference(a, b, 24);
  if (!d) return "";
  const [old, new_] = await Promise.all([a, b].map((pic) => read(pic, frame(pic), { signal, read: point.text }).then(whole)));
  const named = new Set(words(entry));
  const field = (p) => {
    const f = sight.face(b, p, { wide: 900, high: 44 });
    return !!f && !f.open && f.box[2] > 40 && f.box[3] >= 16 && f.box[2] < box[2] - 8;
  };
  for (const p of d.parts()) {
    // A caret.
    if (p[2] <= 8 && p[3] <= 40) continue;
    const near = (l) => cross(grow(l.box, 3), p);
    const [then, is] = [old.filter(near), new_.filter(near)];
    const text = (l) => l.map((x) => plain(x.text)).join(" ");
    if (then.length && text(then) === text(is)) continue;
    if (field(middle(p))) continue;
    if (!then.length || !is.length) return "more " + JSON.stringify([text(then), text(is)]);
    const had = new Set(then.flatMap((l) => words(l.text)));
    const more = is.flatMap((l) => words(l.text)).filter((w) => !had.has(w));
    // "Lent to Ida Holm on 3 May" for "Lent to Noor Said on 11 May": names, days and figures.
    const detail = () => {
      const all = is.flatMap((l) => l.text.split(/\s+/)).filter((w) => plain(w));
      const kept = all.filter((w) => words(w).every((x) => had.has(x)));
      return kept.length >= 2 && kept.length >= all.length * 0.4 && plain(all[0]) === plain(then[0].text.trim().split(/\s+/)[0]) && all.filter((w) => !kept.includes(w)).every((w) => /^[^\p{L}\p{N}]*(?:\p{Lu}|\d)/u.test(w)) && !is.some((l) => trouble.test(l.text));
    };
    if ((!more.length || more.some((w) => !named.has(w))) && !(loose && detail())) return "words " + JSON.stringify([text(then), text(is)]);
  }
  return "";
}
// Where the thing at "p" and its whole row stand now: the same place, or further up or down.
// Nothing when it isn't there, or when more than one row looks like it.
function moved(was, now, p, room) {
  if (!was || !now || was.w !== now.w || was.h !== now.h || was.scale !== now.scale) return null;
  const m = bare.mark(was, p, room);
  const all = [m.patch, ...m.beside];
  const fits = (dy, b) => {
    const [x, y, w, h] = b;
    return y + dy >= room[1] - 1 && y + dy + h <= room[1] + room[3] + 1 && bare.fits(was, { ...now, y: now.y - dy }, [x, y, w, h]);
  };
  if (all.every((b) => fits(0, b))) return { ...p };
  // Only a row with words of its own can be told from the others.
  if (!m.beside.length || m.pane) return null;
  // Most places are far off, which a few points tell.
  const { scale } = was;
  const dots = [];
  for (const b of all) {
    const [l, t, w, h] = sight.pixels(was, b);
    const count = new Uint32Array(256);
    for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) count[was.gray[y * was.w + x]]++;
    const ground = count.indexOf(Math.max(...count));
    for (let y = t; y < t + h; y += 2) for (let x = l; x < l + w; x += 2) if (Math.abs(was.gray[y * was.w + x] - ground) > 60) dots.push(y * was.w + x);
  }
  const step = Math.max(1, Math.floor(dots.length / 200));
  const near = (dy) => {
    const by = Math.round((dy + was.y - now.y) * scale) * was.w;
    let n = 0, off = 0;
    for (let i = 0; i < dots.length; i += step) {
      const j = dots[i] + by;
      n++;
      if (j < 0 || j >= now.gray.length || Math.abs(now.gray[j] - was.gray[dots[i]]) > 60) off++;
    }
    return off <= 0.4 * n;
  };
  const found = [];
  for (let i = -2 * Math.ceil(room[3]); i <= 2 * Math.ceil(room[3]); i++) {
    const dy = i / 2;
    if (Math.abs(dy) < 6 || !Number.isInteger(dy * scale) || !near(dy) || !fits(dy, m.patch) || !m.beside.every((b) => fits(dy, b))) continue;
    // A hair further up or down it fits as well: the middle of these is the place.
    const last = found.at(-1);
    if (last && dy - last[1] < 6) last[1] = dy;
    else found.push([dy, dy]);
  }
  return found.length === 1 ? { ...p, y: Math.round(p.y + (found[0][0] + found[0][1]) / 2) } : null;
}
// Whether the button at "p" is one like that at "q": in the same column and of the same size.
function sister(was, q, now, p) {
  if (Math.abs(p.x - q.x) > 24) return false;
  const [f, g] = [sight.face(was, q, { wide: 420, high: 64 }), sight.face(now, p, { wide: 420, high: 64 })];
  if (!f || !g || f.open || g.open) return !f === !g && Math.abs(p.x - q.x) < 12;
  return Math.abs(f.box[0] - g.box[0]) < 4 && Math.abs(f.box[2] - g.box[2]) < 4 && Math.abs(f.box[3] - g.box[3]) < 4;
}
// The same, and where it went up or down its words have to be the same too.
async function row(point, was, now, p, room, signal) {
  const q = moved(was, now, p, room);
  if (!q || q.y === p.y) return q;
  const strip = (pic, y) => sight.line(pic, [room[0], y - 13, room[2], 26], { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), null));
  const [a, b] = await Promise.all([strip(was, p.y), strip(now, q.y)]);
  return a?.text && b?.text && plain(a.text) === plain(b.text) ? q : null;
}
module.exports = { part, row, overlay, back, other, moved, sister, share };
