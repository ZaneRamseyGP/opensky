"use strict";
// Finds an entry by its words in what has just come up: a list, a menu or a
// dialog that the step before opened. So opening something and choosing in it
// is one answer of the model and not two. Everything is read on this computer.
const sight = require("./see-point-read");
const bare = require("./see-point-tap");
const { grow, cross, holds, middle, plain } = sight;

const WAIT = 900; // How long something may take to come up.
const BAND = 420; // Pixels. Larger places are read in pieces, side by side.
const LAP = 44;

// Letters that a reader of pictures takes for one another. Two names that differ
// in anything else are two names: Jo is not Joe.
const loose = (s) => plain(s).replace(/[il|1!]/g, "1").replace(/[o0]/g, "0").replace(/rn/g, "m").replace(/\s+/g, "");
const cut = (a, b) => {
  const x = Math.max(a[0], b[0]),
    y = Math.max(a[1], b[1]);
  return [x, y, Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x), Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y)];
};
const outer = ([x, y, w, h]) => [Math.floor(x), Math.floor(y), Math.ceil(x + w) - Math.floor(x), Math.ceil(y + h) - Math.floor(y)];

// Dark letters on light are what the reader knows best. A menu can be dark, and a
// button on a light page too: each small piece is held against its own ground.
function light(pic, box) {
  const [l, t, w, h] = sight.pixels(pic, box);
  const gray = new Uint8Array(w * h);
  const side = Math.round(18 * pic.scale);
  const count = new Uint32Array(32);
  for (let v = 0; v < h; v += side)
    for (let u = 0; u < w; u += side) {
      const [r, b] = [Math.min(w, u + side), Math.min(h, v + side)];
      count.fill(0);
      for (let y = v; y < b; y += 2) for (let x = u, i = (t + y) * pic.w + l + u; x < r; x += 2, i += 2) count[pic.gray[i] >> 3]++;
      const ground = count.indexOf(Math.max(...count)) * 8 + 4;
      const dark = ground < 140;
      for (let y = v; y < b; y++)
        for (let x = u, i = (t + y) * pic.w + l + u, j = y * w + u; x < r; x++, i++, j++) {
          const ink = dark ? pic.gray[i] - ground : ground - pic.gray[i];
          gray[j] = ink <= 4 ? 255 : Math.max(0, 255 - Math.round((ink * 255) / Math.max(90, dark ? 255 - ground : ground)));
        }
    }
  return { w, h, scale: pic.scale, x: pic.x + l / pic.scale, y: pic.y + t / pic.scale, gray, rgb: null };
}
async function read(pic, box, { signal, read }) {
  const clear = light(pic, box);
  const zoom = pic.scale >= 1.75 ? 1 : 2;
  const high = BAND / pic.scale / zoom, lap = Math.min(LAP, high / 4);
  const bands = [];
  for (let y = box[1]; ; y += high - lap) {
    const h = Math.min(high, box[1] + box[3] - y);
    bands.push([box[0], y, box[2], h]);
    if (y + h >= box[1] + box[3] - 1) break;
  }
  const all = (await Promise.all(bands.map((b) => sight.words(clear, { box: b, zoom, signal, read })))).flat();
  return all.filter((l, i) => !all.slice(0, i).some((k) => cross(k.box, l.box) && plain(k.text) === plain(l.text)));
}
// "Zone C – Mill Lane" is read as two pieces that stand side by side.
function whole(lines, gap = 2.2) {
  const out = [...lines];
  for (const first of lines)
    for (let one = first, i = 0; i < 4; i++) {
      const next = lines.filter((l) => Math.abs(middle(l.box).y - middle(one.box).y) < 6 && l.box[0] > one.box[0] + one.box[2] - 2 && l.box[0] < one.box[0] + one.box[2] + gap * one.box[3]).sort((a, b) => a.box[0] - b.box[0])[0];
      if (!next) break;
      const y = Math.min(one.box[1], next.box[1]);
      one = { text: one.text + " " + next.text, box: [one.box[0], y, next.box[0] + next.box[2] - one.box[0], Math.max(one.box[1] + one.box[3], next.box[1] + next.box[3]) - y] };
      out.push(one);
    }
  return out;
}
// What the app itself says is there. Very short words are hard to read in a picture.
async function told(reader, windows, signal) {
  const list = windows.map((w, i, { length }) => ({ address: w.address, pid: w.pid, title: w.title, rect: w.rect, front: i === length - 1 })).reverse();
  const state = await Promise.race([reader.read(list, { signal }).catch(() => null), new Promise((r) => setTimeout(r, 400, null).unref?.())]);
  const all = [...(state?.controls ?? []), ...(state?.unnamed ?? []), ...(state?.plain ?? [])];
  return all.flatMap((c) => [...(c.options ?? []), ...(["textbox", "heading"].includes(c.role) ? [] : [c])]).filter((c) => c.box && c.name && c.box[2] > 3 && c.box[3] > 3).map((c) => ({ text: String(c.name), box: c.box }));
}
// Darker ground than there was at this place: it lies under what dims the window. What
// was there may have been something else, such as the menu that opened the dialog.
function shaded(one, two, box) {
  const [l, t, w, h] = sight.pixels(one, box), [m, u, v, i] = sight.pixels(two, box);
  if (w !== v || h !== i || w < 4 || h < 4) return false;
  const ground = (pic, x0, y0) => {
    const n = new Uint32Array(256);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) n[pic.gray[(y0 + y) * pic.w + x0 + x]]++;
    return n.indexOf(Math.max(...n));
  };
  return ground(one, l, t) - ground(two, m, u) > 6;
}
// The lines with these words: exactly, or else with letters that look alike.
function matching(lines, words) {
  const want = plain(words);
  const exact = lines.filter((l) => plain(l.text) === want);
  const found = exact.length ? exact : lines.filter((l) => loose(l.text) === loose(words));
  // "Save button" where only "Save" is written.
  const bare = naming(words);
  if (found.length) return found;
  if (plain(bare).length > 1 && plain(bare) !== want) return matching(lines, bare);
  // The ring of a radio button is read as a letter.
  return lines.filter((l) => /^\s*[O0oQC©®@°]\s+\S/.test(l.text) && loose(l.text.replace(/^\s*\S\s+/, "")) === loose(words));
}

// The rows of points around a place that have the same ground as it: a lit row by itself.
function band(pic, [x, y, w, h], at) {
  const [l, t, W, H] = sight.pixels(pic, [x, y, w, h]), count = new Uint32Array(256);
  if (W < 4 || H < 4) return null;
  const ground = (v) => {
    count.fill(0);
    for (let i = (t + v) * pic.w + l, end = i + W; i < end; i++) count[pic.gray[i]]++;
    return count.indexOf(Math.max(...count));
  };
  const from = Math.max(0, Math.min(H - 1, Math.round((at - pic.y) * pic.scale) - t)), g = ground(from), like = (v) => Math.abs(ground(v) - g) <= 14;
  let top = from, low = from;
  while (top > 0 && like(top - 1)) top--;
  while (low < H - 1 && like(low + 1)) low++;
  // The frame of the list at its sides would be read as a letter.
  const side = (u) => {
    let n = 0;
    for (let v = top; v <= low; v++) n += Math.abs(pic.gray[(t + v) * pic.w + l + u] - g) > 14;
    return n > 0.9 * (low - top + 1);
  };
  let left = 0, right = W;
  for (let u = 0, far = Math.min(W / 3, 24 * pic.scale); u < far; u++) (side(u) && (left = u + 1)), (side(W - 1 - u) && (right = W - 1 - u));
  return [pic.x + (l + left) / pic.scale, pic.y + (t + top) / pic.scale, (right - left) / pic.scale, (low - top + 1) / pic.scale];
}
// Whether this may be these very words, misread.
function close(text, words) {
  const [a, b] = [loose(text), loose(words)], rest = [...b];
  if (Math.abs(a.length - b.length) > 2) return false;
  return [...a].filter((c) => { const i = rest.indexOf(c); return i >= 0 && rest.splice(i, 1); }).length >= b.length / 2;
}
// The rows of a list that were not read, each by itself now: the lit one often isn't, half of
// each piece has another ground. "column": from where to where its entries go. "blank": something
// is drawn in one of them and it still can't be read.
async function missed(pic, room, column, lines, how) {
  const on = lines.filter((l) => l.box[0] < column[0] + column[1] && l.box[0] + l.box[2] > column[0]).sort((a, b) => a.box[1] - b.box[1]);
  const rows = [];
  let from = room[1];
  for (const [y, end] of [...on.map((l) => [l.box[1], l.box[1] + l.box[3]]), [room[1] + room[3], 0]]) {
    if (y - from >= 14 && y - from < 120)
      for (let at = from + 1; at < y - 1 && rows.length < 8; ) {
        const b = band(pic, [column[0], from, column[1], y - from], at + 1);
        if (!b) break;
        if (b[3] >= 12 && drawn(pic, grow(b, 0, -1)) >= 4) rows.push(b);
        at = Math.max(at + 2, b[1] + b[3]);
      }
    from = Math.max(from, end);
  }
  const read = await Promise.all(rows.map((b) => sight.line(pic, b, how)));
  return { lines: read.filter(Boolean), blank: read.some((l) => !l) };
}
// Whether the row at a place is the entry that was found there, and not a longer one that begins
// with the same words. Null: nothing can be read there.
async function entry(pic, p, box, words, how) {
  const [x, , w, h] = box, frame = [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
  const room = cut([x - 20, p.y - h / 2 - 8, w + 20 + Math.max(40, 2 * h), h + 16], frame);
  const row = band(pic, room, Math.min(room[1] + room[3] - 1, p.y - h / 2 - 1)) ?? room;
  const area = row[3] >= h && holds(row, p) ? row : room;
  // Letters right beside it belong to its name, also when they could not be read.
  const bare = (x, w, l) => drawn(pic, cut([x, l.box[1], w, l.box[3]], frame)) < 3;
  const alone = (l) => bare(l.box[0] + l.box[2] + 1.5, l.box[3], l) && bare(l.box[0] - 0.7 * l.box[3], 0.7 * l.box[3] - 1.5, l);
  const right = (l) => matching([l], words).length > 0 && alone(l);
  const one = await sight.line(pic, area, how);
  if (one && right(one)) return true;
  const near = (await read(pic, outer(area), how)).filter((l) => holds(grow(l.box, 12, 7), p)).sort((a, b) => Math.abs(middle(a.box).y - p.y) - Math.abs(middle(b.box).y - p.y))[0];
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("PICK reads", JSON.stringify([words, one?.text, near?.text]));
  return near && right(near) ? true : one || near || !alone({ box: [x, p.y - h / 2, w, h] }) ? false : null;
}

// What a list shows after a choice, when that is another of its entries: a list that jumps in the
// very moment of the click takes the one that has come under the pointer. "names": all that was in it.
async function shows(point, pic, p, words, names, signal) {
  const frame = [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
  if (!holds(frame, p)) return "";
  const f = sight.face(pic, p, { wide: 900, high: 60 }), box = cut(f && !f.open && !f.wide ? f.box : [p.x - 200, p.y - 17, 400, 34], frame);
  const lines = whole(await read(pic, outer(box), { signal, read: point.text })).filter((l) => Math.abs(middle(l.box).y - p.y) < 12);
  const is = (a, b) => loose(a) === loose(b);
  if (lines.some((l) => matching([l], words).length || starts(words, l.text))) return "";
  return lines.find((l) => names.some((n) => is(n, l.text)))?.text ?? "";
}

// "seen": the screen as it was in the model's picture, see snap().
// "exact": the entry was read here a moment ago, so a longer one is another one.
// "fresh": answers a window that opened since then, or null.
async function pick(point, seen, words, { target, others = [], fresh, touched = [], all = false, exact = false, inside, reader, signal }) {
  const t0 = performance.now();
  const lab = process.env.OPENSKY_PRIVATE_LAB === "yes";
  const { box: screen, scale } = await point.screen(signal);
  let why = "nothing";
  for (let i = 0; performance.now() - t0 < WAIT || i < 2; i++) {
    if (i) await point.wait(60, undefined, { signal });
    const window = await fresh();
    const now = window ?? target;
    const box = [seen.pic.x, seen.pic.y, seen.pic.w / seen.pic.scale, seen.pic.h / seen.pic.scale];
    await point.settle(outer(cut(window ? window.rect : box, screen)), { quiet: 60, first: i ? 0 : 60, most: 350, skip: seen.bars, signal });
    // A dialog that is only just coming up: what it dims is not what is new.
    if (!window && (await fresh())) continue;
    const next = await bare.snap(point, window ? [window] : [...others, target], signal);
    next.pointer = point.hands.at ?? null;
    // It has just come to rest, so nothing in it still fades. No second look is waited for.
    next.later = Promise.resolve(null);
    // What is new since the model's picture. All of a new window is.
    const skip = [...seen.bars, ...next.bars];
    const diff = window ? null : sight.difference(seen.pic, next.pic, 24, skip);
    // "all": it may also stand anywhere in the window.
    const room = window ? cut(window.rect, screen) : all ? next.own : diff && cut(grow(diff, 4), cut(box, screen));
    if (!room || room[2] < 12 || room[3] < 10) continue;
    const t1 = performance.now();
    let lines = whole(await read(next.pic, outer(room), { signal, read: point.text })).filter((l) => !skip.some((b) => holds(b, middle(l.box))));
    // Over a dimmed window, what stands on darker ground than before is not what came up,
    // also when it has the same words.
    if (diff && sight.dimmed(seen.pic, next.pic, cut(next.own, box)) === "dark") {
      const lit = lines.filter((l) => !shaded(seen.pic, next.pic, l.box));
      if (lit.length) lines = lit;
    }
    // In an open dialog, when it stands there: the page under it can have the same words.
    const own = inside && !window ? lines.filter((l) => holds(inside, middle(l.box))) : [];
    if (matching(own, words).length) lines = own;
    const risen = diff?.at ? lines.filter((l) => diff.at(middle(l.box)) > 0.03) : diff || window ? lines : [];
    let found = matching(risen, words), byApp = false, more = false;
    if (!found.length && all) found = matching(lines, words);
    // "Iceland" where "Iceland in Trips" is written.
    // Only when every row of the list was read: the entry itself may be the lit one.
    if (!found.length) {
      const longer = exact ? [] : risen.filter((l) => plain(l.text).startsWith(plain(words) + " ") && /^\s*(?:(?:in|on|from|under|at)\b|[(–—·,-])/i.test(l.text.slice(String(words).trim().length)));
      const at = next.pointer, one = longer[0]?.box;
      if (one || (at && holds(room, at))) {
        const column = one ? [Math.max(room[0], one[0] - 24), Math.min(one[2] + 48, room[0] + room[2] - Math.max(room[0], one[0] - 24))] : [room[0] + 2, Math.min(420, room[2] - 4)];
        const rows = await missed(next.pic, one ? room : cut(room, [room[0], at.y - 60, room[2], 120]), column, lines, { signal, read: point.text });
        found = matching(rows.lines, words);
        if (!found.length && !rows.blank && !rows.lines.some((l) => close(l.text, words))) (found = longer), (more = true);
        if (lab) console.error("PICK rows", JSON.stringify(rows.lines.map((l) => l.text)), rows.blank, longer.length);
      }
    }
    if (!found.length && reader && i) {
      // The app also names what lies under something else.
      const under = (l) => lines.some((o) => plain(o.text).length > 2 && cross(o.box, l.box) && Math.abs(middle(o.box).y - middle(l.box).y) < l.box[3] / 2 + 6 && !loose(l.text).includes(loose(o.text)) && !loose(o.text).includes(loose(l.text)));
      const spots = (await told(reader, window ? [window] : [...others, target], signal)).filter((l) => holds(room, middle(l.box)) && !under(l));
      byApp = true;
      found = matching(spots, words).filter((l, k, own) => !own.slice(0, k).some((o) => holds(o.box, middle(l.box)) || holds(l.box, middle(o.box))));
      if (lab) console.error("PICK told", spots.length, found.length);
    }
    // What was pressed to open it often shows the same words.
    if (found.length > 1) {
      // So does the field that was typed into to find it.
      const rest = found.filter((l) => !touched.some((q) => holds(grow(l.box, 30, 6), q) || (q.text && Math.abs(middle(l.box).y - q.y) < 12)));
      if (rest.length) found = rest;
    }
    if (lab) console.error("PICK", JSON.stringify(words), "wait", Math.round(t1 - t0), "read", Math.round(performance.now() - t1), "room", room.map(Math.round).join(), window ? "window" : "", "found", found.length, found.length === 1 ? "" : JSON.stringify(lines.map((l) => l.text)).slice(0, 600));
    if (found.length === 1) {
      const m = middle(found[0].box);
      return { ok: true, at: { x: Math.round(m.x), y: Math.round(m.y), address: now.address, menu: !window }, box: found[0].box, seen: next, text: byApp ? "" : found[0].text, more, names: window || all ? [] : lines.map((l) => l.text) };
    }
    why = found.length ? "several" : "missing";
    // It was all there and read. Only a list that is still filling gets a second look.
    if (i >= 1) break;
  }
  return { ok: false, why };
}
// Whether these words stand at a place: now, or in the picture "seen". The model
// says "Save button" where only "Save" is written.
const things = "tick ?box|check ?box|on\\/off switch|radio button|radio|drop ?down list|drop ?down|combo ?box|text ?box|button|tab|field|box|tick|list|menu entry|menu|icon|option|entry|link|row|item|toggle|switch|slider|arrow|file|folder|page|contact|conversation|message|chip|cell|event|channel";
const kind = new RegExp("^(?:(?:the|a)\\s+)+|\\s+(?:" + things + ")$", "i");
const of = new RegExp("^(?:" + things + ")\\s+(?:of|for)\\s+(?:the\\s+)?(?=\\S)", "i");
const naming = (words) => {
  let s = String(words ?? "").trim().replace(of, "");
  for (let t; (t = s.replace(kind, "").trim()) && t !== s; ) s = t;
  return s;
};
// A line beside the letters is read as one more letter.
const parts = (s) => {
  const all = plain(s).split(" ");
  return (all.length > 1 && all[0].length === 1 ? all.slice(1) : all).map(loose);
};
const starts = (a, b) => {
  const [p, q] = [a, b].map(parts);
  return p[0] !== "" && p.length <= q.length && p.every((t, i) => t === q[i]);
};
// Whether an open list has pushed what is at a place further down, or up: then the
// same stood elsewhere before the list came. A list that lies over the page has its
// own entries there. Where nothing is drawn, nobody can tell, and that counts too.
function pushed(before, seen, p) {
  const { scale } = seen;
  if (!before || before.scale !== scale) return true;
  const px = (pic, x, y) => [Math.round((x - pic.x) * scale), Math.round((y - pic.y) * scale)];
  const w = Math.round(180 * scale), h = Math.round(34 * scale);
  const [l, t] = px(seen, p.x - 90, p.y - 17), [bl, bt] = px(before, p.x - 90, p.y - 17);
  if (l < 0 || t < 0 || l + w > seen.w || t + h > seen.h || bl < 0 || bl + w > before.w) return true;
  const count = new Uint32Array(256);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) count[seen.gray[(t + y) * seen.w + l + x]]++;
  const ground = count.indexOf(Math.max(...count));
  const drawn = count.reduce((n, c, v) => n + (Math.abs(v - ground) > 24 ? c : 0), 0);
  if (drawn < 25 * scale * scale) return true;
  const most = 0.15 * drawn;
  for (let top = 0; top + h <= before.h; top++) {
    if (Math.abs(top - bt) < 4 * scale) continue;
    let off = 0;
    for (let y = 0; y < h && off <= most; y++)
      for (let x = 0; x < w; x++) if (Math.abs(seen.gray[(t + y) * seen.w + l + x] - before.gray[(top + y) * before.w + bl + x]) > 24) off++;
    if (off <= most) return true;
  }
  return false;
}
// "row": all of this window beside the place. A tick box or a list has its words
// next to it, on the left or on the right.
// "before": the model's picture. With it a line that only begins with the name, or is only its
// beginning, has to be the one that stood there.
async function says(point, p, words, signal, seen, row = null, before = null) {
  const want = naming(words);
  if (plain(want).length < 2 || !p) return false;
  const { box: screen, scale } = await point.screen(signal);
  const box = outer(cut(row ? [row[0], p.y - 17, row[2], 34] : [p.x - 150, p.y - 15, 300, 30], screen));
  if (box[2] < 20 || box[3] < 12) return false;
  const pic = seen?.pic ?? (await point.shot(box, signal, scale));
  let lines = await read(pic, box, { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), []));
  // Pieces that stand right beside each other are one name.
  if (before) lines = longest(lines);
  const on = (l) => holds(grow(l.box, 12, 7), p);
  if (row) {
    lines = whole(lines).filter((l) => Math.abs(middle(l.box).y - p.y) < 14);
    const left = Math.max(...lines.filter((l) => !on(l) && l.box[0] + l.box[2] <= p.x).map((l) => l.box[0] + l.box[2]));
    const right = Math.min(...lines.filter((l) => !on(l) && l.box[0] >= p.x).map((l) => l.box[0]));
    lines = lines.filter((l) => on(l) || l.box[0] + l.box[2] === left || l.box[0] === right);
  } else {
    // In a close list the lines above and below reach the place too: the nearest one counts.
    lines = lines.filter(on);
    const off = (l) => Math.abs(middle(l.box).y - p.y);
    const near = Math.min(...lines.map(off));
    lines = lines.filter((l) => off(l) < near + 5);
  }
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("SAYS", row ? "row" : "", JSON.stringify(want), JSON.stringify([p.x, p.y]), JSON.stringify(lines.map((l) => l.text)));
  const fit = lines.filter((l) => loose(l.text) === loose(want) || starts(l.text, want) || starts(want, l.text));
  if (!before || !fit.length || fit.some((l) => sameName(l.text, want))) return fit.length > 0;
  const was = worded(await written(point, before, p, signal)).map(loose).join(" "), same = fit.some((l) => worded(l.text).map(loose).join(" ") === was);
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("SAYS before", same, JSON.stringify(was));
  return same;
}
// What is written at a place now, or nothing.
async function stands(point, p, signal) {
  const { box: screen, scale } = await point.screen(signal);
  const box = outer(cut([p.x - 150, p.y - 15, 300, 30], screen));
  if (box[2] < 20 || box[3] < 12) return "";
  const lines = await read(await point.shot(box, signal, scale), box, { signal, read: point.text });
  return lines.filter((l) => holds(grow(l.box, 12, 7), p)).sort((a, b) => Math.abs(middle(a.box).y - p.y) - Math.abs(middle(b.box).y - p.y))[0]?.text ?? "";
}
// What is written in the later of two pictures and wasn't in the earlier one, as one text.
// "own": where the app itself stands.
async function added(point, one, two, signal, own = []) {
  const [was, is] = await Promise.all([one, two].map((pic) => (pic ? read(pic, [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale], { signal, read: point.text }) : [])));
  return is.filter((l) => !was.some((k) => loose(k.text) === loose(l.text) && Math.abs(middle(k.box).y - middle(l.box).y) < 8) && !own.some((b) => holds(b, middle(l.box)))).map((l) => l.text).join("\n");
}
// Whether a line has the ending of a file name twice in a row. "typing": the caret may stand
// between the two, which is read as a letter, and small dots are lost.
function doubled(line, name, typing = false) {
  const end = /\.(\w{1,5})$/.exec(name.trim().toLowerCase())?.[1];
  if (!end || new RegExp(`\\.${end}\\.${end}`, "i").test(name)) return false;
  return new RegExp(typing ? `[.,\\s]${end}[\\s.,|lij1!\\[\\]:]{0,4}${end}(?![\\p{L}\\p{N}])` : `\\.\\s?${end}\\s?\\.\\s?${end}(?![\\p{L}\\p{N}])`, "iu").test(line);
}
// The same for what is new in the later of two pictures. Nothing when the name isn't drawn yet.
async function twofold(point, one, two, name, signal) {
  const all = (await added(point, one, two, signal)).split("\n");
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("ENDING", JSON.stringify(name), JSON.stringify(all.slice(0, 12)));
  if (all.some((l) => doubled(l, name, true))) return true;
  return all.some((l) => loose(l).includes(loose(name))) ? false : undefined;
}
// The same by the drawing alone, whatever shade it has now: where it stands, null when it is
// still there or one of several, and nothing when the pictures don't tell.
function slid(one, two, p) {
  const s = one.scale, w = Math.round(72 * s), h = Math.round(18 * s);
  if (two.scale !== s) return undefined;
  const left = Math.round((p.x - one.x) * s - w / 2), top = Math.round((p.y - one.y) * s - h / 2);
  if (left < 0 || top < 0 || left + w > one.w || top + h > one.h) return undefined;
  const cut = (pic, x, y) => {
    if (x < 0 || y < 0 || x + w > pic.w || y + h > pic.h) return null;
    const v = new Float32Array(w * h);
    let sum = 0, far = 0;
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) sum += v[k] = pic.gray[(y + j) * pic.w + x + i];
    sum /= v.length;
    for (let k = 0; k < v.length; k++) (v[k] -= sum), (far += v[k] * v[k]);
    return { v, far: Math.sqrt(far) };
  };
  const was = cut(one, left, top);
  if (!was || was.far < 14 * Math.sqrt(was.v.length)) return undefined;
  const alike = (pic, y) => {
    const is = cut(pic, Math.round((one.x - pic.x) * s) + left, y);
    if (!is || is.far < 1) return 0;
    let sum = 0;
    for (let k = 0; k < is.v.length; k++) sum += is.v[k] * was.v[k];
    return Math.abs(sum) / (is.far * was.far);
  };
  // Every place above and below where it is drawn, the best row of each.
  const places = (pic) => {
    const got = [];
    for (let d = -260 * s; d <= 260 * s; d++) {
      const y = Math.round((one.y - pic.y) * s) + top + Math.round(d), how = alike(pic, y);
      if (how < 0.9) continue;
      const last = got.at(-1);
      if (last && d - last.d < 10 * s) how > last.how && Object.assign(last, { d, how });
      else got.push({ d, how });
    }
    return got;
  };
  const now = places(two);
  if (!now.length) return undefined;
  if (now.length > 1 || Math.abs(now[0].d) < 10 * s || places(one).length > 1) return null;
  return { x: p.x, y: p.y + now[0].d / s };
}
// Whether a button stands higher or lower than in the earlier picture, and no longer where it was:
// the page made room for something, or something in it went away.
// Whether a table still stands where it stood, with other things written or marked in it: the
// left edge around this row, such as the numbers of the rows, fits best without moving it, and
// most of what stands above the place is there still.
function placed(one, two, own, p) {
  const s = one?.scale;
  if (!two || two.scale !== s) return false;
  // How much alike the strokes there are, whatever the colours. null: nothing is drawn there.
  const strokes = (pic, x, y, wide, high) => {
    const w = Math.round(wide * s), h = Math.round(high * s), l = Math.round((x - pic.x) * s), t = Math.round((y - pic.y) * s);
    if (l < 1 || t < 0 || l + w >= pic.w || t + h > pic.h) return null;
    const v = new Float32Array(w * h);
    let sum = 0, far = 0;
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) {
      const at = (t + j) * pic.w + l + i;
      sum += v[k] = Math.min(40, Math.abs(pic.gray[at + 1] - pic.gray[at - 1]));
    }
    sum /= v.length;
    for (let k = 0; k < v.length; k++) (v[k] -= sum), (far += v[k] * v[k]);
    return { v, far: Math.sqrt(far), empty: far < 4 * v.length };
  };
  const like = (a, b) => {
    if (!a || !b || a.empty !== b.empty) return 0;
    if (a.empty) return null;
    let sum = 0;
    for (let k = 0; k < a.v.length; k++) sum += a.v[k] * b.v[k];
    return sum / (a.far * b.far);
  };
  const edge = [own[0] + 2, 45, 100], top = Math.max(own[1], Math.min(p.y - 50, own[1] + own[3] - 100));
  const rows = strokes(one, edge[0], top, edge[1], edge[2]);
  const here = like(rows, strokes(two, edge[0], top, edge[1], edge[2]));
  if (!(here > 0.6)) return false;
  for (let d = 4; d <= 60; d++) for (const y of [top - d, top + d]) if (like(rows, strokes(two, edge[0], y, edge[1], edge[2])) >= here) return false;
  const above = [];
  for (let y = p.y - 34; y > own[1] + 60 && above.length < 14; y -= 20) {
    const [a, b] = [one, two].map((pic) => strokes(pic, Math.max(own[0], p.x - 60), y - 10, 120, 20));
    const is = like(a, b);
    if (is !== null) above.push(is > 0.5);
  }
  return above.filter(Boolean).length * 2 >= above.length;
}
async function shifted(point, one, p, words, signal) {
  const want = naming(words), all = [one.x, one.y, one.w / one.scale, one.h / one.scale];
  const box = outer(cut([p.x - 160, p.y - 260, 320, 520], all));
  const now = await point.shot(box, signal, one.scale);
  const seen = slid(one, now, p);
  if (seen !== undefined) return seen;
  if (plain(want).length < 3) return null;
  const find = async (pic, part) => (await read(pic, part, { signal, read: point.text })).filter((l) => loose(l.text) === loose(want)).map((l) => middle(l.box));
  const [was, is] = await Promise.all([find(one, outer(cut([p.x - 160, p.y - 20, 320, 40], all))), find(now, box)]);
  const [old] = was.sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x));
  // One of several with that name, such as one in each row: another row may have moved up.
  if (!old || is.length !== 1 || (await find(one, outer(cut([p.x - 160, p.y - 260, 320, 520], all)))).length !== 1) return null;
  return Math.abs(is[0].x - old.x) <= 12 && Math.abs(is[0].y - old.y) >= 10 ? is[0] : null;
}
async function reads(point, p, text, signal, was) {
  const first = await once(point, p, text, signal, was);
  if (first !== false) return first;
  // The last letters may not be drawn yet.
  await point.wait(90, undefined, { signal });
  return once(point, p, text, signal, was);
}
// What is drawn in a part of a picture, on whatever ground, or null when nothing is.
function shape(p, left, top, [x0, y0, x1, y1]) {
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const count = new Uint32Array(32), all = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) all.push(p.gray[(top + y) * p.w + left + x]), count[all.at(-1) >> 3]++;
  const ground = count.indexOf(Math.max(...count)) * 8 + 4;
  const far = all.map((g) => Math.abs(g - ground));
  const most = far.reduce((a, b) => Math.max(a, b), 0);
  return most < 24 ? null : far.map((d) => d > most / 2);
}
// Whether a field still shows what stood in it, seen by the picture alone. Its right end
// is left out: a box for a number shows its arrows there while the pointer is on it.
function kept(was, pic, field) {
  if (!was || was.scale !== pic.scale) return false;
  const box = cut([field[0] + 3, field[1] + 3, field[2] - (field[2] > 60 ? 24 : 6), field[3] - 6], [was.x, was.y, was.w / was.scale, was.h / was.scale]);
  const [l, t, w, h] = sight.pixels(was, box), [m, u, v, i] = sight.pixels(pic, box);
  if (w !== v || h !== i || w < 6 || h < 6 || drawn(was, box) < 2) return false;
  // The place of the old text, and its shape on whatever ground: what stays selected in a
  // field that takes nothing gets another one.
  const on = sight.ink(was, box).on;
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on[y * w + x] === 2) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  // A solid block is an old selection. The text is what is drawn in it.
  let some = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) some += on[y * w + x] === 2;
  if (some > 0.6 * (x1 - x0 + 1) * (y1 - y0 + 1)) {
    const e = 2 * Math.ceil(pic.scale), seen = shape(was, l, t, [x0 + e, y0 + e, x1 - e, y1 - e]);
    const wide = x1 - x0 + 1 - 2 * e;
    if (!seen) return false;
    let [a0, b0, a1, b1] = [w, h, -1, -1];
    seen.forEach((d, k) => d && ((a0 = Math.min(a0, k % wide)), (a1 = Math.max(a1, k % wide)), (b0 = Math.min(b0, Math.floor(k / wide))), (b1 = Math.max(b1, Math.floor(k / wide)))));
    [x0, y0, x1, y1] = [x0 + e + a0, y0 + e + b0, x0 + e + a1, y0 + e + b1];
  }
  const by = Math.ceil(pic.scale / 2);
  (x0 = Math.max(0, x0 - by)), (x1 = Math.min(w - 1, x1 + by)), (y0 = Math.max(0, y0 - by)), (y1 = Math.min(h - 1, y1 + by));
  const [one, two] = [shape(was, l, t, [x0, y0, x1, y1]), shape(pic, m, u, [x0, y0, x1, y1])];
  if (!one || !two) return false;
  let odd = 0;
  some = 0;
  one.forEach((d, k) => ((some += d || two[k]), (odd += d !== two[k])));
  return odd <= some * 0.2;
}
async function once(point, p, text, signal, was) {
  const want = loose(text);
  if (/\n/.test(text) || text.length > 60 || !want) return;
  const { box: screen, scale } = await point.screen(signal);
  const box = outer(cut([p.x - 260, p.y - 60, 520, 90], screen));
  const pic = await point.shot(box, signal, scale);
  const f = sight.face(pic, p, { wide: 900, high: 60 });
  // Nothing of it is seen where a password goes, and a large field has its text elsewhere.
  if (!f || f.open || f.wide || f.box[3] > 56) return;
  const lines = await read(pic, outer(cut(f.box, box)), { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), null));
  if (!lines) return;
  const got = loose(lines.sort((a, b) => a.box[0] - b.box[0]).map((l) => l.text).join(""));
  if (/^[•●*·.]+$/.test(lines.map((l) => l.text).join("").trim())) return;
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("READS", JSON.stringify(text), JSON.stringify(got));
  // Figures alone, such as a date or "6", are often not read at all. When as much is
  // drawn there as the text takes, nobody can say that it is missing.
  if (!got && kept(was, pic, f.box)) return false;
  const fits = (got) => got.includes(want.slice(0, 10)) || got.includes(want.slice(-10)) || nearly(got, want) || partly(got, want);
  if (got ? fits(got) : drawn(pic, cut(grow(f.box, -3), box)) >= Math.max(3, 2.5 * want.length)) return got ? true : undefined;
  // Figures and dates are misread now and then, and that costs a whole answer. Larger,
  // and as one line, the field is read once more.
  const again = await sight.line(pic, cut(grow(f.box, -3), box), { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), null));
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("READS again", JSON.stringify(again && loose(again.text)));
  // Short codes such as "B4" are often taken for other signs. As many of them as were typed is all that can be said.
  if (want.length < 4 && /\p{L}/u.test(text) && /\d/.test(text) && got.length === want.length && !(again?.text && fits(loose(again.text)))) return undefined;
  return !!again?.text && fits(loose(again.text));
}
// Its beginning is the last that was made out: the reader stopped at a gap.
function partly(got, want) {
  for (let k = Math.min(want.length, got.length); k >= 4; k--) if (got.endsWith(want.slice(0, k))) return true;
  return false;
}
// How many points along a line have something drawn on them. A caret is one or two.
function drawn(pic, box) {
  const on = box[2] > 4 && box[3] > 4 && sight.ink(pic, box)?.on;
  if (!on) return 0;
  const [, , w, h] = sight.pixels(pic, box);
  let n = 0;
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (on[y * w + x] === 2) { n++; break; }
  return n / pic.scale;
}
// One letter in five or more is misread now and then: "Pepped" for "Pepper". That
// is the reader, not the field. A figure has to be right.
function nearly(got, want) {
  const allowed = Math.min(2, Math.floor(want.length / 5));
  if (!allowed) return false;
  for (let i = 0; i + want.length <= got.length; i++) {
    let odd = 0;
    for (let j = 0; j < want.length && odd <= allowed; j++)
      if (got[i + j] !== want[j]) odd += /\d/.test(got[i + j] + want[j]) ? 9 : 1;
    if (odd <= allowed) return true;
  }
  return false;
}
// Where the things with these words stand now, within a box. Rows that are put in
// another order one after the other move with every step.
async function where(point, names, area, signal) {
  const { box: screen, scale } = await point.screen(signal);
  const box = outer(cut(area, screen));
  if (box[2] < 20 || box[3] < 12) return names.map(() => []);
  const pic = await point.settle(box, { quiet: 60, first: 60, most: 400, signal }).then(() => point.shot(box, signal, scale));
  const lines = await read(pic, box, { signal, read: point.text });
  const all = whole(lines);
  const found = names.map((name) => {
    const want = naming(name);
    if (plain(want).length < 2) return [];
    const same = matching(all, name);
    const some = same.length ? same : all.filter((l) => starts(l.text, want) || starts(want, l.text));
    // The same line, once whole and once in pieces.
    return some.filter((l, i) => !some.slice(0, i).some((o) => cross(o.box, l.box))).map((l) => ({ ...middle(l.box), box: l.box }));
  });
  return Object.assign(found, { pic });
}
// Where a row can be held: what is drawn at "x" or right beside it, such as a handle.
// "words": of the row. Then the places after that one, if that one doesn't hold.
function grips(pic, x, { y, box: words }) {
  const all = [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
  // The whole row: a handle may stand at its far end.
  const [l, t, w, h] = sight.pixels(pic, cut([all[0], y - 7, all[2], 14], all));
  const count = new Uint32Array(256);
  for (let v = t; v < t + h; v++) for (let u = l; u < l + w; u++) count[pic.gray[v * pic.w + u]]++;
  const ground = count.indexOf(Math.max(...count));
  // Pieces of what is drawn, a few points apart.
  const parts = [];
  for (let u = l; u < l + w; u++) {
    let on = false;
    for (let v = t; v < t + h && !on; v++) on = Math.abs(pic.gray[v * pic.w + u] - ground) > 24;
    if (!on) continue;
    const at = pic.x + u / pic.scale, last = parts.at(-1);
    if (last && at - last[1] < 5) last[1] = at;
    else parts.push([at, at]);
  }
  const small = parts.filter(([a, b]) => b - a >= 3 && b - a <= 26 && (b < words[0] || a > words[0] + words[2]));
  const near = small.filter(([a, b]) => x >= a - 16 && x <= b + 16).sort((p, q) => Math.abs((p[0] + p[1]) / 2 - x) - Math.abs((q[0] + q[1]) / 2 - x));
  const on = x >= words[0] && x <= words[0] + words[2];
  const list = [...(on ? [x] : near.map(([a, b]) => (a + b) / 2)), x, ...small.map(([a, b]) => (a + b) / 2).sort((p, q) => Math.abs(p - x) - Math.abs(q - x)), words[0] + Math.min(20, words[2] / 2)].map(Math.round);
  return list.filter((n, i) => !list.slice(0, i).some((m) => Math.abs(m - n) < 4));
}
// The words of a line, without the edge of a button that is read as one more letter.
const worded = (s) => {
  const all = plain(s).split(" ");
  if (all.length > 1 && /^\p{L}$/u.test(all[0])) all.shift();
  if (all.length > 1 && /^[il]$/.test(all.at(-1))) all.pop();
  return all;
};
const sort = new RegExp("^(?:" + things + "|room|line|subject|calendar|bookings?|loans?|bills?|invoices?|orders?|events?|appointments?|numbers?|parcels?|shifts?|persons?|guests?|tasks?|notes?)\\b", "i");
// Whether a line is the thing that a step names: no more words and no fewer. It may call a thing
// by its kind, "Delete button of Ann" on "Delete". A line with other words beside the name counts
// only when it stood there in the model's picture as well.
function sameName(line, want) {
  const a = worded(line), b = worded(want), all = (l) => l.map(loose).join(" ");
  return all(a) === all(b) || (a.length < b.length && all(a) === all(b.slice(0, a.length)) && sort.test(b.slice(a.length).join(" ")));
}
// Pieces that stand right beside each other are one line, and no longer lines of their own.
function longest(lines) {
  const all = whole(lines, 1), within = ([x, y, w, h], [a, b, c, d]) => a >= x && b >= y && a + c <= x + w && b + d <= y + h;
  return all.filter((l) => !all.some((k) => k !== l && k.text.length > l.text.length && within(k.box, l.box)));
}
// What is written at a place in a picture, as one line.
async function written(point, pic, p, signal) {
  const box = outer(cut([p.x - 450, p.y - 17, 900, 34], [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale]));
  if (box[2] < 20 || box[3] < 12) return "";
  const off = (l) => Math.abs(middle(l.box).y - p.y);
  const lines = longest(await read(pic, box, { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), []))).filter((l) => holds(grow(l.box, 12, 7), p));
  const near = Math.min(...lines.map(off));
  return lines.filter((l) => off(l) < near + 5).sort((x, y) => y.text.length - x.text.length)[0]?.text ?? "";
}
// Whether more words stand at a place now, or fewer: "Yoga" and "Yoga for two".
async function renamed(point, one, two, p, signal) {
  const [a, b] = await Promise.all([one, two].map((pic) => written(point, pic, p, signal))), [short, long] = [a, b].map((t) => worded(t).map(loose)).sort((x, y) => x.length - y.length);
  const is = !!a && !!b && short.length < long.length && (" " + long.join(" ") + " ").includes(" " + short.join(" ") + " ");
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("RENAMED", is, JSON.stringify([a, b]));
  return is;
}
module.exports = { sameName, longest, renamed, shows, band, missed, entry, grips, shaded, loose, read, whole, kept, added, partly, reads, nearly, pick, placed, pushed, says, where, matching, naming, shifted, slid, stands, doubled, twofold };
