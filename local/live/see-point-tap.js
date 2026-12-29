"use strict";
// A press without a card. The model named a place in the picture it saw. The
// pointer goes there, the place and the row it is in are held against that
// picture, and the click goes out with the last look, in one breath. No words
// are read and no app is asked, unless something in the row did change.
const sight = require("./see-point-read");
const { grow, cross, holds, middle } = sight;

const FADE = 260; // How long after the picture it is looked at again.
const HOVER = 40; // What reacts to the pointer needs a moment until it shows.
const cut = (a, b) => {
  const x = Math.max(a[0], b[0]),
    y = Math.max(a[1], b[1]);
  return [x, y, Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x), Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y)];
};
const joined = (a, b) => {
  const x = Math.min(a[0], b[0]),
    y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};
const outer = ([x, y, w, h]) => [Math.floor(x), Math.floor(y), Math.ceil(x + w) - Math.floor(x), Math.ceil(y + h) - Math.floor(y)];
const area = ([, , w, h]) => w * h;
const closed = (f) => !!f && !f.open && !f.wide;

// What belongs to a place: "patch" is the thing itself, "beside" is cut into
// pieces that each have to stay as they are: its row, or the card it stands on,
// and what is written right above it.
function mark(pic, p, room) {
  const f = sight.face(pic, p, { wide: 420, high: 60 });
  const small = closed(f) && f.box[2] >= 8 && f.box[3] >= 8 && f.box[2] <= 420 && f.box[3] <= 64;
  // On the letters or the lines of a small sign the surface is only a speck.
  const sign = small ? null : sight.sign(pic, p, 24);
  const b = small ? f.box : sign && sign[2] < 46 && sign[3] < 46 ? grow(sign, 2) : [p.x - 36, p.y - 11, 72, 22];
  const patch = cut(small ? cut(grow(b, -2), [p.x - 130, p.y - 24, 260, 48]) : b, room);
  const y = middle(b).y;
  // A card or tile that ends on all sides: everything on it belongs to it.
  const pane = [{ x: b[0] - 5, y }, { x: middle(b).x, y: b[1] + b[3] + 4 }, { x: middle(b).x, y: b[1] - 5 }]
    .filter((q) => holds(room, q))
    .map((q) => sight.face(pic, q, { wide: 900 }))
    .find((g) => closed(g) && g.box[2] > b[2] + 4 && g.box[3] > b[3] + 4 && g.box[3] <= 215 && g.box[2] <= 760 && holds(g.box, middle(b)))?.box;
  const beside = [];
  const add = (box) => {
    const c = cut(box, room);
    if (c[2] >= 4 && c[3] >= 6 && sight.ink(pic, c)?.on.some((v) => v === 2)) beside.push(c);
    return beside.at(-1) === c;
  };
  if (pane) {
    const [l, t, w, h] = grow(pane, -3);
    for (let v = 0; v < h; v += 24) for (let u = 0; u < w; u += 64) add([l + u, t + v, Math.min(64, w - u), Math.min(24, h - v)]);
  }
  // Along the whole row: a button can stand far from what it belongs to. A low card may be no more
  // than the cell of a table with lines, and what tells its row from the others is in another cell.
  if (!pane || pane[3] <= 90) {
    const half = Math.max(9, Math.min(13, b[3] / 2)), from = pane ?? b;
    for (const way of [-1, 1])
      for (let n = 0; n < 40; n++) {
        const x = way < 0 ? from[0] - 3 - 64 * (n + 1) : from[0] + from[2] + 3 + 64 * n;
        if (x + 64 <= room[0] || x >= room[0] + room[2]) break;
        add([x, y - half, 64, 2 * half]);
      }
    if (!beside.length) add([b[0] - 30, b[1] - 24, Math.min(b[2], 260) + 60, 22]);
  }
  return { patch, beside, pane, box: b };
}

// A clock or a player that went on by the time that has passed.
const clock = (t) => {
  const m = /^\D{0,3}(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\D{0,3}$/.exec(t?.trim() ?? "");
  return m && +m[3] < 60 ? (+(m[1] ?? 0) * 60 + +m[2]) * 60 + +m[3] : null;
};
async function ticks(one, two, box, { signal, read }) {
  const at = grow(box, 14, 11);
  const [a, b] = await Promise.all([one, two].map((pic) => sight.line(pic, cut(at, [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale]), { signal, read }).catch(() => null)));
  const [was, is] = [clock(a?.text), clock(b?.text)];
  if (was === null || is === null) return false;
  const gone = Math.abs(is - was);
  // Shown in minutes it moves by one at most, in seconds by what has passed.
  return gone <= 1 || Math.abs(gone - (two.time - one.time) / 1000) <= 2 || gone === 60;
}

// A caret that blinks and is cut by the edge of the box: too short in it to be known as one. So it
// is followed past the edge. Nothing but this one thin bar may differ, it is as tall as it has to
// be in a whole box, and it is one line in the one picture and plain ground in the other.
function blinks(one, two, box) {
  const s = one.scale, frames = [one, two].map((pic) => [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale]);
  const room = cut(cut(grow(box, 4, 30), frames[0]), frames[1]);
  if (two.scale !== s || room[2] < 4 || room[3] < 15) return false;
  const [l, t, w, h] = sight.pixels(one, room), [u, v] = sight.pixels(two, room), [bl, bt, bw, bh] = sight.pixels(one, box);
  const a = (x, y) => one.gray[(t + y) * one.w + l + x], b = (x, y) => two.gray[(v + y) * two.w + u + x], off = (x, y) => Math.abs(a(x, y) - b(x, y)) > 24;
  let from = w, to = -1, at = -1, first = h;
  for (let y = Math.max(0, bt - t); y < Math.min(h, bt - t + bh); y++) for (let x = Math.max(0, bl - l); x < Math.min(w, bl - l + bw); x++) if (off(x, y)) (from = Math.min(from, x)), (to = Math.max(to, x)), (first = Math.min(first, y)), (at = y);
  if (to < 0 || to - from + 1 > 2.5 * s) return false;
  const bar = (y) => { for (let x = from; x <= to; x++) if (off(x, y)) return true; return false; };
  let top = at, low = at;
  while (top > 0 && bar(top - 1)) top--;
  while (low < h - 1 && bar(low + 1)) low++;
  if (low - top + 1 < 15 * s || low - top + 1 > 30 * s || first < top || !top || low === h - 1) return false;
  // All that differs in the box is in the bar. Past the edge nothing may differ right beside it.
  for (let y = top; y <= low; y++) for (let x = Math.max(0, from - 4 * s); x <= Math.min(w - 1, to + 4 * s); x++) if ((x < from || x > to) && off(x, y)) return false;
  let mid = from;
  for (let x = from; x <= to; x++) if (Math.abs(a(x, at) - b(x, at)) > Math.abs(a(mid, at) - b(mid, at))) mid = x;
  const even = (of) => {
    let least = 255, most = 0;
    for (let y = top + s; y <= low - s; y++) (least = Math.min(least, of(mid, y))), (most = Math.max(most, of(mid, y)));
    return most - least <= 24;
  };
  return even(a) && even(b);
}

// The same letters, also where the pointer lit up a part of it.
const fits = (one, two, box) =>
  sight.still(one, two, box, { caret: true, tall: 0.62, share: 0.05 }) ||
  sight.still(one, two, box, { caret: true, bar: 5, tall: 0.62, share: 0.05, part: 8 }) ||
  sight.still(one, two, box, { share: 0.025, few: 1.5, by: sight.outlines }) ||
  blinks(one, two, box);
// Why the place is not what it was in the first picture, or nothing.
async function other(m, p, one, two, { free = [], again = false, signal, read, touched = [] }) {
  // The row of a menu under the pointer is lit up, and may be lower than the box
  // that is compared. Its edge is no sign that something was drawn there.
  let lit;
  const fit = (b) => {
    if (fits(one, two, b)) return true;
    if (lit === undefined) {
      const f = sight.shade(sight.ground(one, p), sight.ground(two, p)) > 4 && sight.face(two, p, { wide: 900, high: 60 });
      lit = f && f.box[3] >= 14 && f.box[2] >= 24 ? grow(f.box, -1) : null;
    }
    if (!lit || !cross(lit, b)) return false;
    // The lit part and what is left of the box above and below it, each by itself.
    const [x, y, w, h] = b,
      [top, low] = [lit[1], lit[1] + lit[3]];
    const parts = [cut(b, lit), [x, y, w, top - 1 - y], [x, low + 1, w, y + h - low - 1]].filter((c) => c[2] >= 8 && c[3] >= 8);
    return parts.length > 0 && parts.reduce((n, c) => n + c[3], 0) >= h - 14 && parts.every((c) => fits(one, two, c));
  };
  if (!again && !fit(m.patch)) return "looks";
  // The same letters, and right beside them others that were not there: "Yoga" and "Yoga for two".
  if (!again) {
    const [x, y, w, h] = m.patch, room = [two.x, two.y, two.w / two.scale, two.h / two.scale];
    // Right beside the place itself, and where the letters end that go on from it.
    let [l, r] = [x, x + w];
    const next = m.beside.filter((b) => b[1] < y + h && b[1] + b[3] > y), ends = [[l, r]];
    for (let i = 0; i < next.length; i++) for (const b of next) (l = b[0] < l && b[0] + b[2] > l - 24 ? b[0] : l), (r = b[0] + b[2] > r && b[0] < r + 24 ? b[0] + b[2] : r);
    if (l < x || r > x + w) ends.push([l, r]);
    const more = ends.flatMap(([l, r]) => [[l - 24, y, 24, h], [r, y, 24, h]]).map((b) => cut(b, room)).some((b) => b[2] > 8 && b[3] > 8 && !free.some((f) => cross(f, b)) && drawn(one, b) !== drawn(two, b));
    if (more && (await require("./see-pick").renamed({ text: read }, one, two, p, signal))) return "looks";
  }
  const odd = [];
  for (const b of m.beside) {
    if (free.some((f) => cross(f, b)) || fit(b)) continue;
    if (!(await ticks(one, two, b, { signal, read }))) odd.push(b);
  }
  if (!odd.length) return "";
  // An earlier step of this answer may leave a mark in the row, such as a choice
  // that is off now. Had the list moved, the lines above and below would differ too.
  const mark = m.around && odd.length <= 2 && m.beside.length > odd.length && m.around.every((b) => free.some((f) => cross(f, b)) || fits(one, two, b));
  if (!mark) return "row";
  // Its own words tell whether it is still this row. Where none can be read, the lines above and
  // below do, if there is something in them: in a list with high rows there is nothing.
  const room = [two.x, two.y, two.w / two.scale, two.h / two.scale];
  const same = await require("./see-row").same({ text: read }, one, two, p, room, signal, touched.some((q) => Math.abs(q.y - p.y) < 14));
  return (same ?? m.around.some((b) => !free.some((f) => cross(f, b)) && drawn(one, b))) ? "" : "row";
}
// Whether anything stands out in this piece.
function drawn(pic, box) {
  const [l, t, w, h] = sight.pixels(pic, box);
  let low = 255, high = 0, n = 0;
  for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) (low = Math.min(low, pic.gray[y * pic.w + x])), (high = Math.max(high, pic.gray[y * pic.w + x]));
  if (high - low < 50) return false;
  // One level line, such as the edge between two rows, is not enough.
  for (let y = t; y < t + h; y++) {
    let a = 255, b = 0;
    for (let x = l; x < l + w; x++) (a = Math.min(a, pic.gray[y * pic.w + x])), (b = Math.max(b, pic.gray[y * pic.w + x]));
    if (b - a >= 50 && ++n >= 4) return true;
  }
  return false;
}
// The lines right above and below, cut into pieces.
function lines(pic, m, room) {
  const [x, y, w, h] = m.beside.reduce(joined, m.patch);
  const out = [];
  for (const top of [y - 30, y + h + 4])
    for (let u = x; u < x + w; u += 64) {
      const c = cut([u, top, Math.min(64, x + w - u), 26], room);
      if (c[2] >= 4 && c[3] >= 12 && sight.ink(pic, c)?.on.some((v) => v === 2)) out.push(c);
    }
  return out;
}

// The screen where the windows stand, taken when the model's picture was. It is
// what a press is held against, and it is taken while the model is thinking.
async function snap(point, windows, signal) {
  const { box: all, scale } = await point.screen(signal);
  const own = cut(windows.map((w) => w.rect).reduce(joined), all);
  const target = windows.at(-1);
  const box = cut(grow(own, 280), all);
  const [pic, on] = await Promise.all([point.shot(box, signal, scale), over(point, target, signal)]);
  // The bar gets narrower and wider with its words, also in this very moment.
  on.bars.push(...(await over(point, target, signal)).bars);
  // Once more a moment later, for what was still fading out, see calmer().
  const later = point.wait(FADE, undefined, { signal }).then(() => point.shot(box, signal, scale));
  later.catch(() => {});
  return { later, target, own, pic, bars: on.bars, mates: on.mates };
}
// A menu that closes fades away over the page, and its last faint traces are in the
// picture. Then the place is held against what was there a moment later. Letters
// that really changed are never that faint.
function calmer(one, two, box) {
  if (!two || two.w !== one.w || two.h !== one.h) return one;
  const [l, t, w, h] = sight.pixels(one, box);
  let odd = false;
  for (let y = t; y < t + h; y++)
    for (let x = l, i = y * one.w + l; x < l + w; x++, i++) {
      const d = Math.abs(one.gray[i] - two.gray[i]);
      if (d > 70) return one;
      if (d > 8) odd = true;
    }
  return odd ? two : one;
}
// Opensky's own bar lies over the windows, and it moves. That is no change.
// "mates": the windows of the app itself. A new one is a dialog that came up.
async function over(point, target, signal) {
  const all = (await point.desktop.query("clients", signal)).filter((c) => c.mapped && !c.hidden);
  return { bars: all.filter((c) => c.pid === process.pid).map((c) => grow([...c.at, ...c.size], 14)), mates: all.filter((c) => c.pid === target.pid).map((c) => c.address) };
}

// In the private test desktop: what was seen when a press was held back.
function dump(one, two, box) {
  if (process.env.OPENSKY_PRIVATE_LAB !== "yes" || !two) return;
  for (const pic of [one, two]) {
    const [l, t, w, h] = sight.pixels(pic, box);
    const out = Buffer.alloc(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = pic.gray[(t + y) * pic.w + l + x];
    console.error("TAPPIC", w, h, require("node:zlib").deflateSync(out).toString("base64"));
  }
}

// "touched": places this same answer has pressed or typed into already. That
// those look different is no surprise.
// "only": everything but the click.
// "fill": all of the text there is typed over, so that may have changed too.
// "easy": what stands beside it may have changed, only the place itself counts.
// "entry": reads the row at the place in a picture. For an entry of a list, which may still move
// or come up: what stands there in the very last look has to be it. Null: can't be read.
// "sure": the model was told that it looks different there, and wants it.
async function tap(point, seen, at, { button = "left", times = 1, hold = [], touched = [], popup = false, fill = false, easy = false, sure = false, failed = false, only = false, uncovered = false, entry, room, keep, signal } = {}) {
  const { desktop, hands, quick } = point;
  const p = { x: Math.round(at.x), y: Math.round(at.y) };
  const { own, target } = seen;
  let { pic } = seen;
  const all = [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
  const no = (why, more = "") => {
    if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("TAP no", why, JSON.stringify(p), more);
    return { ok: false, why, ...(came && { came }) };
  };
  // The dialog of the app itself that came up since the picture.
  let came;
  if (!holds(popup ? all : own, p)) return no("outside");
  const t0 = performance.now();
  // It lay there when the picture was taken: nothing to hold the place against.
  sure ||= seen.bars.some((b) => holds(b, p));
  // Its colour before the pointer lights it up: a seat that was taken meanwhile.
  // After an earlier step of the same answer a button may have come alive.
  const spot = outer(cut([p.x - 22, p.y - 14, 44, 28], all));
  const early = sure || touched.length ? null : point.shot(spot, signal, pic.scale);
  early?.catch(() => {});
  await hands.still(signal);
  const cold = await early;
  if ((await quick?.move(p, signal)) !== true) await desktop.move(p, signal);
  hands.at = p;
  const t1 = performance.now();
  // The pointer is there. While the window reacts to it, the rest is worked out.
  const checks = Promise.all([
    (popup || sure) && !keep ? null : point.shot(own, signal, pic.scale),
    // The helper gives the place along with the press, so the pointer may be pushed until then.
    desktop.pointCheck(target, p, signal, !quick, popup).then(() => "", (e) => {
      if (!["COVERED", "CHANGED"].includes(e.code)) throw e;
      return e.code === "COVERED" ? "covered" : "window";
    }),
    over(point, target, signal),
    point.wait(HOVER, undefined, { signal }),
  ]);
  checks.catch(() => {});
  const m = mark(pic, p, popup ? all : own);
  // Told that it looks different there: that may be the row of another entry with the same button.
  const row = failed && !fill && !popup ? m.beside : [];
  if (easy) m.beside = [];
  if (touched.length) m.around = lines(pic, m, popup ? all : own);
  const free = touched.map((q) => {
    const f = sight.face(pic, q, { wide: 420, high: 60 });
    return closed(f) && area(f.box) < 30000 ? grow(f.box, 6) : [q.x - 60, q.y - 14, 120, 28];
  });
  // Pressed a second time: that the first press shows there is right.
  const again = fill || touched.some((q) => holds(m.box, q));
  // What the pointer had lit up when the picture was taken is no longer lit.
  if (seen.pointer && !holds(grow(m.box, 4), seen.pointer)) free.push([seen.pointer.x - 16, seen.pointer.y - 12, 32, 24]);
  const near = outer(cut([...(entry ? [room] : []), ...row, m.patch, grow(m.patch, 90, 0), ...m.beside, ...(m.around ?? []), ...m.beside.map((b) => grow(b, 14, 11))].reduce(joined), all));
  if (!sure) pic = calmer(pic, await seen.later.catch(() => null), near);
  if (cold) {
    const lit = seen.pointer && holds(grow(m.box, 4), seen.pointer);
    if (!lit && sight.shade(sight.ground(pic, p), sight.ground(cold, p)) > 32) return no("looks", "shade " + JSON.stringify([sight.ground(pic, p), sight.ground(cold, p)]));
  }
  const [now, there, on] = await checks;
  free.push(...seen.bars, ...on.bars);
  came = on.mates.find((a) => !seen.mates.includes(a));
  if (there) return no(there);
  if (came) return no("window");
  if (now) keep?.(now);
  const shade = now && !popup && !sure && sight.dimmed(pic, now, own);
  // What was laid over it is gone again, and that was wanted.
  if (shade === "light" && uncovered) sure = true;
  // The window itself was still being blended in, over a lighter or darker one.
  else if (shade && !sight.appeared(pic, now, own, free)) return no("dimmed");
  // Only the look: for pointing at something, dragging or scrolling.
  if (only) {
    const why = sure ? "" : await other(m, p, pic, await point.shot(near, signal, pic.scale), { free, again, signal, read: point.text, touched });
    return why ? no(why) : { ok: true };
  }
  const held = point.held(hold, signal);
  if (held) await point.wait(110, undefined, { signal });
  const t2 = performance.now();
  let tries = 0,
    shown;
  const like = async (two) => {
    if (row.some((b) => !free.some((f) => cross(f, b)) && !fits(pic, two, b)) && !(await require("./see-row").rightful(point, pic, p, { room: own, signal }))) return (shown = two), "row";
    if (sure) return "";
    // Something that never comes to rest: nobody presses an entry of it by chance.
    if (entry && performance.now() - t2 > 900) return "unsettled";
    const told = entry ? await entry(two, p) : null;
    const why = told === null ? await other(m, p, pic, two, { free, again, signal, read: point.text, touched }) : told ? "" : "looks";
    shown = why && two;
    // Some buttons are only drawn, or grow, while the pointer arrives.
    if (why && ++tries < 3) {
      await point.wait(45, undefined, { signal });
      return "again";
    }
    return why;
  };
  let sent;
  do sent = await point.guarded(near, pic.scale, like, button, times, entry ? Infinity : held ? 200 : 400, signal);
  while (sent.why === "again");
  if (!sent.why && !sent.done) {
    // Without the helper, a look and then a click by itself.
    const last = sure ? null : await point.shot(near, signal, pic.scale), told = entry && last ? await entry(last, p) : null;
    const why = sure || told ? "" : told === false ? "looks" : await other(m, p, pic, last, { free, again, signal, read: point.text, touched });
    if (why) sent.why = why;
    else await point.click(button, times, signal);
  }
  await held?.done;
  if (sent.why) return dump(pic, shown, near), no(sent.why, JSON.stringify(m));
  const t3 = performance.now();
  await hands.own(signal, p);
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("TAP go", Math.round(t1 - t0), "check", Math.round(t2 - t1), "click", Math.round(t3 - t2), "tries", tries, "gap", sent.gap ?? "-", "own", Math.round(performance.now() - t3));
  return { ok: true, sent: true };
}
// Whether a field shows anything new after it was typed into. One that is greyed
// out doesn't, and the text went into the field that had the keyboard before.
// "before": a picture from right before the Enter behind the text, which may empty the field.
// "only" then: nothing else was different, so the text stood there and not somewhere else.
async function took(point, seen, at, signal, text = "", before = null) {
  const { pic, own } = seen;
  const p = { x: Math.round(at.x), y: Math.round(at.y) };
  if (!holds(own, p)) return true;
  const f = sight.face(pic, p, { wide: 900, high: 40 });
  if (!closed(f) || f.box[2] < 30 || f.box[3] < 14) return true;
  const box = outer(cut(grow(f.box, -2), own));
  if (before) {
    if (sight.same(pic, before, box, { caret: true, tall: 0.5 })) return false;
    const d = sight.difference(pic, before, 24, seen.bars ?? []), [x, y, w, h] = grow(f.box, 12);
    return d && d[0] >= x && d[1] >= y && d[0] + d[2] <= x + w && d[1] + d[3] <= y + h ? "only" : true;
  }
  for (const ms of [30, 90]) {
    await point.wait(ms, undefined, { signal });
    const now = await point.shot(box, signal, pic.scale);
    if (!sight.same(pic, now, box, { caret: true, tall: 0.5 })) return true;
    // One sign for another, such as 3 for 2, is hardly a change. A field that is switched
    // off stays as it is to the last point.
    if (text.length && text.length < 3 && !sight.identical(pic, now, box)) return true;
  }
  return false;
}
// Whether nothing but the pressed button itself is different since the press.
// "filled": the fields before it, which lose the caret and the frame around them.
async function quiet(point, one, two, at, bars, filled, signal) {
  const f = sight.face(one, at, { wide: 420, high: 64 });
  const button = closed(f) && f.box[2] <= 420 && f.box[3] <= 64 ? grow(f.box, 10) : [at.x - 90, at.y - 26, 180, 52];
  const fields = filled.map((q) => {
    const g = sight.face(one, q, { wide: 900, high: 300 });
    return closed(g) ? grow(g.box, 8) : [q.x - 60, q.y - 16, 120, 32];
  });
  const d = sight.difference(one, two, 24, [...bars, button, ...fields]);
  if (!d) return true;
  // A clock in the window, or a caret that blinks.
  if (d[2] <= 6 && d[3] <= 40) return true;
  if (d[2] > 90 || d[3] > 40) return false;
  // Of a clock often only the last figure is another one.
  for (const left of [0, 28, 56]) if (await ticks(one, two, [d[0] - left, d[1], d[2] + left, d[3]], { signal, read: point.text }).catch(() => false)) return true;
  return false;
}
// Whether something came up over the window, or went away, between two pictures
// taken right before and right after a press: a notice, a dialog, an open list.
// What the button itself does, a clock or a caret are none of that.
function risen(one, two, at, bars) {
  if (one.w !== two.w || one.h !== two.h) return true;
  const all = [one.x, one.y, one.w / one.scale, one.h / one.scale];
  if (sight.dimmed(one, two, all)) return true;
  const f = sight.face(one, at, { wide: 420, high: 64 });
  const button = closed(f) && f.box[2] <= 420 && f.box[3] <= 64 ? grow(f.box, 10) : [at.x - 90, at.y - 26, 180, 52];
  const d = sight.difference(one, two, 24, [...bars, button]);
  return !!d && d[2] >= 110 && d[3] >= 44;
}
// Whether something stands in the row of the pointer now that wasn't there: the buttons that
// some lists show only under it. A row that is lit up is none: where it begins and ends only
// its corners are new, and those are far from each other.
function emerged(one, two, at) {
  if (one.w !== two.w || one.h !== two.h || one.x !== two.x || one.y !== two.y || one.scale !== two.scale) return false;
  const s = Math.max(4, Math.round(16 * one.scale)), n = s * s, down = Math.round((at.y - one.y) * one.scale);
  const plain = (pic, x, y) => {
    let aa = 0, rows = 0;
    const cols = new Float64Array(s);
    for (let v = 0; v < s; v++) {
      let r = 0;
      for (let u = 0, k = (y + v) * pic.w + x; u < s; u++, k++) (r += pic.gray[k]), (cols[u] += pic.gray[k]), (aa += pic.gray[k] ** 2);
      rows += (r * r) / s;
    }
    return Math.min(aa - rows, aa - cols.reduce((t, c) => t + (c * c) / s, 0)) / n < 20;
  };
  for (let y = Math.max(0, down - 2 * s); y + s <= Math.min(one.h, down + 2 * s); y += s >> 1) {
    let run = 0;
    for (let x = 0; x + s <= one.w; x += s) if ((run = plain(one, x, y) && !plain(two, x, y) ? run + 1 : 0) > 1) return true;
  }
  return false;
}
// Whether something lies over a pressed button now: a dialog, or a notice right there. Not
// other words on the button itself, and not another page in its place.
function covers(one, two, at) {
  if (one.w !== two.w || one.h !== two.h) return true;
  const all = [one.x, one.y, one.w / one.scale, one.h / one.scale];
  if (sight.dimmed(one, two, all)) return true;
  if (!altered(one, two, at)) return false;
  const [was, is] = [one, two].map((pic) => sight.face(pic, at, { wide: 420, high: 64 }));
  if (closed(was) && closed(is) && Math.abs(was.box[1] - is.box[1]) <= 3 && Math.abs(was.box[3] - is.box[3]) <= 3 && is.box[0] < at.x && is.box[0] + is.box[2] > at.x) return false;
  const d = sight.difference(one, two, 24);
  return !!d && !(d[2] > all[2] * 0.8 && d[3] > all[3] * 0.7);
}
// Whether a field still has the frame that shows where the keyboard is: it got it between the
// first two pictures, and has it in the third one too.
function stayed(zero, one, two, at) {
  if ([zero, two].some((o) => o.scale !== one.scale)) return false;
  const f = sight.face(one, at, { wide: 900, high: 200 });
  if (!closed(f) || f.box[2] < 30 || f.box[3] < 12) return false;
  const pixels = (b) => sight.pixels(one, b);
  const [l, t, w, h] = pixels(grow(f.box, 5)), [m, u, v, i] = pixels(grow(f.box, -2));
  // The pictures may begin at other places of the screen.
  const shade = (pic, x, y) => {
    const u = x + Math.round((one.x - pic.x) * one.scale), n = y + Math.round((one.y - pic.y) * one.scale);
    return u < 0 || n < 0 || u >= pic.w || n >= pic.h ? -99 : pic.gray[n * pic.w + u];
  };
  const other = (a, b) => {
    let all = 0, off = 0;
    for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) {
      if (x >= m && x < m + v && y >= u && y < u + i) continue;
      all++;
      if (Math.abs(shade(a, x, y) - shade(b, x, y)) > 24) off++;
    }
    return all ? off / all : 0;
  };
  const [came, left] = [other(zero, one), other(one, two)];
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("STAYED", came.toFixed(3), left.toFixed(3), JSON.stringify(f.box));
  return came > 0.08 && left < 0.03;
}
// Whether at this place stands something else than in the earlier picture.
// "row": or anywhere beside it. Then it is the button of another entry.
function altered(one, two, p, row = false) {
  if (one.w !== two.w || one.h !== two.h || one.x !== two.x || one.y !== two.y) return true;
  const box = cut([p.x - 34, p.y - 12, 68, 24], [one.x, one.y, one.w / one.scale, one.h / one.scale]);
  if (box[2] < 8 || box[3] < 8) return true;
  if (!fits(one, two, box)) return true;
  return row && mark(one, p, [one.x, one.y, one.w / one.scale, one.h / one.scale]).beside.some((b) => !fits(one, two, b));
}
// Nothing but the plain ground around a place, and no button of one colour either.
function blank(pic, at) {
  const [l, t, w, h] = sight.pixels(pic, [at.x - 44, at.y - 14, 88, 28]);
  if (w < 40 || h < 12) return false;
  let low = 255, high = 0;
  for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) {
    const g = pic.gray[y * pic.w + x];
    if (g < low) low = g;
    if (g > high) high = g;
  }
  return high - low <= 8 && !closed(sight.face(pic, at, { wide: 900, high: 90 }));
}
// The box of a field of one line, with an edge on all sides. A page to write on has none.
function framed(pic, at) {
  const f = sight.face(pic, at, { wide: 900, high: 60 });
  return closed(f) && f.box[2] >= 30 && f.box[3] >= 14 ? f.box : null;
}
module.exports = { fits, blank, framed, quiet, risen, altered, snap, tap, took, mark, lines, other, calmer, clock, covers, stayed, emerged };
