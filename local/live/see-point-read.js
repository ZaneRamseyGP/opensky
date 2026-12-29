"use strict";
// What a picture of a window says about one place in it: the words drawn
// there, the box they stand in, and whether two pictures show the same thing.
// Everything stays on this computer. Nothing here moves the pointer, and
// nothing here knows what a request is about.
//
// A picture is { w, h, scale, x, y, rgb, gray }: pixels, with the place of its
// corner on the desktop. Boxes and points are desktop places, never pixels.
const child = require("node:child_process");
const SIDE = 8192;

function picture(ppm, { x, y, scale }) {
  const head = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 40).toString("latin1"));
  if (!head) throw Error("Unavailable");
  const w = +head[1],
    h = +head[2];
  if (!(w > 0 && h > 0 && w <= SIDE && h <= SIDE) || ppm.length !== head[0].length + 3 * w * h) throw Error("Unavailable");
  const rgb = ppm.subarray(head[0].length);
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < gray.length; i += 3, j++) gray[j] = (rgb[i] * 77 + rgb[i + 1] * 150 + rgb[i + 2] * 29) >> 8;
  return { w, h, scale, x, y, rgb, gray };
}
// Every so-manieth pixel. Only to see whether something changed.
function smaller(pic, by) {
  if (by === 1) return pic;
  const w = Math.floor(pic.w / by),
    h = Math.floor(pic.h / by);
  const rgb = Buffer.alloc(3 * w * h),
    gray = new Uint8Array(w * h);
  for (let y = 0, j = 0; y < h; y++)
    for (let x = 0, k = Math.floor(y * by) * pic.w; x < w; x++, j++) {
      const i = k + Math.floor(x * by);
      gray[j] = pic.gray[i];
      for (let c = 0; c < 3; c++) rgb[3 * j + c] = pic.rgb[3 * i + c];
    }
  return { ...pic, w, h, rgb, gray, bytes: undefined };
}
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
// The pixels of a desktop box, cut to the picture.
function pixels(pic, [x, y, w, h]) {
  const l = clamp(Math.round((x - pic.x) * pic.scale), 0, pic.w),
    t = clamp(Math.round((y - pic.y) * pic.scale), 0, pic.h);
  return [l, t, clamp(Math.round((x + w - pic.x) * pic.scale), l, pic.w) - l, clamp(Math.round((y + h - pic.y) * pic.scale), t, pic.h) - t];
}

// ---- Words ---------------------------------------------------------------
// One that is running already, and where that can't be, the program itself.
async function tesseract(pgm, signal, { mode = 11, timeout = 6000 } = {}) {
  const warm = require("./see-point-words").shared();
  const [head, w, h] = /^P5\n(\d+) (\d+)\n255\n/.exec(pgm.subarray(0, 40).toString("latin1")) ?? [];
  const table = head && warm.usable ? await warm.read({ w: +w, h: +h, data: pgm.subarray(head.length) }, mode, { signal, ms: timeout }) : null;
  return table ?? started(pgm, signal, { mode, timeout });
}
function started(pgm, signal, { mode, timeout }) {
  return new Promise((done, fail) => {
    const job = child.execFile(
      "/usr/bin/tesseract",
      ["stdin", "stdout", "-l", "eng", "--psm", String(mode), "tsv"],
      { signal, timeout, killSignal: "SIGKILL", maxBuffer: 8 << 20, encoding: "utf8", env: { LANG: "C.UTF-8", OMP_THREAD_LIMIT: "1", HOME: "/nonexistent" } },
      (err, out) => (err ? fail(err) : done(out)),
    );
    job.stdin.on("error", () => {});
    job.stdin.end(pgm);
  });
}
const spoken = /[\p{L}\p{N}]/u;
// Words into the pieces a person sees as one: a label, a cell, a button's text.
function lines(tsv, { x, y, scale }) {
  const out = [];
  let last;
  for (const row of tsv.split("\n")) {
    const c = row.split("\t");
    if (c[0] !== "5" || c.length !== 12) continue;
    let text = c[11].trim();
    const sure = Number(c[10]);
    const [u, v, w, h] = c.slice(6, 10).map(Number);
    // A frame read as a letter is as tall as the frame.
    if (!text || text.length > 160 || /[\p{C}]/u.test(text) || h > 90 * scale) continue;
    const key = c.slice(1, 5).join(".");
    const word = spoken.test(text) && sure >= (text.length === 1 ? 70 : 45);
    if (!word) {
      // A sign between two words keeps them apart, unless it is only a dash.
      if (last?.key === key && !/^[-–—&·:]$/.test(text)) last = null;
      continue;
    }
    // The edge of a field or tab, read as part of its first or last word.
    text = text.replace(/^[|[\]{}¦]+(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}])[|[\]{}¦]+$/gu, "");
    const tall = last && Math.max(last.tall, h);
    if (last?.key === key && u - last.right <= tall * 0.95 && u >= last.right - 2 && last.text.length + text.length < 240) {
      last.text += " " + text;
      last.sure = Math.min(last.sure, sure);
      last.t = Math.min(last.t, v);
      last.b = Math.max(last.b, v + h);
      last.tall = tall;
      last.right = u + w;
    } else out.push((last = { key, text, sure, l: u, t: v, b: v + h, right: u + w, tall: h }));
  }
  return out.map((o) => ({ text: o.text, sure: o.sure, box: [x + o.l / scale, y + o.t / scale, (o.right - o.l) / scale, (o.b - o.t) / scale] }));
}
// The whole picture, or one part of it with more room for each letter.
async function words(pic, { box, zoom = 1, signal, read = tesseract } = {}) {
  if (typeof read !== "function") return [];
  const [l, t, w, h] = box ? pixels(pic, box) : [0, 0, pic.w, pic.h];
  if (w < 8 || h < 8) return [];
  const W = w * zoom,
    H = h * zoom;
  const head = Buffer.from(`P5\n${W} ${H}\n255\n`);
  const out = Buffer.allocUnsafe(head.length + W * H);
  head.copy(out);
  let j = head.length;
  for (let y = 0; y < H; y++) {
    const from = (t + Math.floor(y / zoom)) * pic.w + l;
    if (zoom === 1) out.set(pic.gray.subarray(from, from + w), j), (j += w);
    else for (let x = 0; x < W; x++) out[j++] = pic.gray[from + Math.floor(x / zoom)];
  }
  return lines(await read(out, signal), { x: pic.x + l / pic.scale, y: pic.y + t / pic.scale, scale: pic.scale * zoom });
}

// One line of words, cut out of all lines and frames around it.
async function line(pic, box, { signal, read = tesseract } = {}) {
  const g = ground(pic, middle(box), box[2] / 2 + 2, box[3] / 2 + 2);
  const [l, t, w, h] = pixels(pic, box);
  if (!g || w < 3 || h < 6) return null;
  const zoom = h < 44 ? 2 : 1,
    pad = 24;
  const W = w * zoom + 2 * pad,
    H = h * zoom + 2 * pad;
  const head = Buffer.from(`P5\n${W} ${H}\n255\n`);
  const back = (g.colour[0] * 77 + g.colour[1] * 150 + g.colour[2] * 29) >> 8;
  const out = Buffer.alloc(head.length + W * H, back);
  head.copy(out);
  for (let y = 0; y < h * zoom; y++)
    for (let x = 0; x < w * zoom; x++) out[head.length + (y + pad) * W + x + pad] = pic.gray[(t + Math.floor(y / zoom)) * pic.w + l + Math.floor(x / zoom)];
  // Dark letters on light are what it knows best.
  if (back < 128) for (let i = head.length; i < out.length; i++) out[i] = 255 - out[i];
  const s = pic.scale * zoom;
  const found = lines(await read(out, signal, { mode: 7 }), { x: pic.x + l / pic.scale - pad / s, y: pic.y + t / pic.scale - pad / s, scale: s });
  if (!found.length) return null;
  const x0 = Math.min(...found.map((f) => f.box[0])), y0 = Math.min(...found.map((f) => f.box[1]));
  return { text: found.map((f) => f.text).join(" "), sure: Math.min(...found.map((f) => f.sure)), box: [x0, y0, Math.max(...found.map((f) => f.box[0] + f.box[2])) - x0, Math.max(...found.map((f) => f.box[1] + f.box[3])) - y0] };
}
// How far the line of words at a place goes to both sides.
function extent(pic, piece) {
  const g = ground(pic, middle(piece), piece[2] / 2 + 4, piece[3] / 2 + 4);
  const s = pic.scale,
    [l, t, w, h] = pixels(pic, grow(piece, 0, 4)),
    [r0, g0, b0] = g.colour,
    most = Math.max(6 * s, h * 0.55);
  const on = (x) => {
    let n = 0;
    for (let y = t; y < t + h; y++) {
      const i = 3 * (y * pic.w + x);
      if (Math.max(Math.abs(pic.rgb[i] - r0), Math.abs(pic.rgb[i + 1] - g0), Math.abs(pic.rgb[i + 2] - b0)) > 40) n++;
    }
    return n;
  };
  const go = (x, by) => {
    let last = x;
    for (let u = x + by, gap = 0; u >= 0 && u < pic.w && gap <= most && Math.abs(u - x) < 500 * s; u += by) {
      const n = on(u);
      if (n > h * 0.9) break; // The frame, or another surface.
      if (n) (last = u), (gap = 0);
      else gap++;
    }
    return last;
  };
  const from = go(l, -1), to = go(l + w - 1, 1);
  return [pic.x + from / s - 2, pic.y + t / s, (to - from + 1) / s + 4, h / s];
}

// ---- Same words? ---------------------------------------------------------
const plain = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// Letters a picture reader takes for one another. Only to say "the same".
const loose = (s) => plain(s).replace(/[il|]/g, "1").replace(/o/g, "0").replace(/rn/g, "m");
function apart(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let was = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let j = 1; j <= b.length; j++) now[j] = Math.min(was[j] + 1, now[j - 1] + 1, was[j - 1] + (a[i - 1] !== b[j - 1]));
    was = now;
  }
  return was[b.length];
}
// Digits are never read generously: 2046 and 2047 are two invoices.
const digits = (s) => plain(s).replace(/\P{N}+/gu, " ").trim();
const near = (a, b) => {
  if (a === b) return true;
  if (/\p{N}/u.test(a + b) && digits(a) !== digits(b)) return loose(a) === loose(b);
  const [p, q] = [loose(a), loose(b)];
  const most = Math.floor(Math.min(p.length, q.length) / 5);
  return p === q || (most > 0 && apart(p, q, most) <= most);
};
const equal = (a, b) => !!plain(a) && near(plain(a), plain(b));
// Whether one of them is the other, or a whole part of it.
function alike(a, b) {
  if (equal(a, b)) return true;
  let [s, l] = [plain(a).split(" "), plain(b).split(" ")];
  if (!s[0] || !l[0]) return false;
  if (s.length > l.length) [s, l] = [l, s];
  if (s.join("").length < 3 && l.length > 3) return false;
  for (let i = 0; i + s.length <= l.length; i++) if (near(s.join(" "), l.slice(i, i + s.length).join(" "))) return true;
  // Words that were cut off by the edge of a column.
  const [p, q] = [loose(s.join(" ")), loose(l.join(" "))];
  return p.length >= 8 && q.startsWith(p);
}

// ---- Boxes ---------------------------------------------------------------
const holds = ([x, y, w, h], p, pad = 0) => p.x >= x - pad && p.x < x + w + pad && p.y >= y - pad && p.y < y + h + pad;
const middle = ([x, y, w, h]) => ({ x: x + w / 2, y: y + h / 2 });
const grow = ([x, y, w, h], by, up = by) => [x - by, y - up, w + 2 * by, h + 2 * up];
const cross = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
// Whether a line of words stands at this height.
const level = (line, y) => y >= line.box[1] - 3 && y < line.box[1] + line.box[3] + 3;

// The colour behind a place: the most common one close around it.
function ground(pic, p, rx = 14, ry = 9) {
  const [l, t, w, h] = pixels(pic, [p.x - rx, p.y - ry, 2 * rx, 2 * ry]);
  const seen = new Map();
  for (let y = t; y < t + h; y++)
    for (let x = l; x < l + w; x++) {
      const i = 3 * (y * pic.w + x);
      const k = ((pic.rgb[i] >> 2) << 12) | ((pic.rgb[i + 1] >> 2) << 6) | (pic.rgb[i + 2] >> 2);
      const s = seen.get(k);
      if (s) s.n++;
      else seen.set(k, { n: 1, c: [pic.rgb[i], pic.rgb[i + 1], pic.rgb[i + 2]] });
    }
  let best;
  for (const s of seen.values()) if (!best || s.n > best.n) best = s;
  return best && { colour: best.c, part: best.n / Math.max(1, w * h) };
}
// The surface a place belongs to: a button's face, a cell, a card. It ends at
// a line or another colour. "open" says it is too large to be one thing.
function face(pic, p, { wide = 700, high = 110 } = {}) {
  const g = ground(pic, p);
  if (!g) return null;
  const s = pic.scale;
  const [l, t, w, h] = pixels(pic, [p.x - wide, p.y - high, 2 * wide, 2 * high]).map((n) => Math.floor(n / s));
  if (w < 4 || h < 4) return null;
  const at = (x, y) => 3 * ((t + y) * s * pic.w + (l + x) * s);
  const [r0, g0, b0] = g.colour;
  const off = (i, r, q, b) => Math.max(Math.abs(pic.rgb[i] - r), Math.abs(pic.rgb[i + 1] - q), Math.abs(pic.rgb[i + 2] - b));
  const seen = new Uint8Array(w * h);
  const queue = [];
  const px = Math.floor((p.x - pic.x) - l),
    py = Math.floor((p.y - pic.y) - t);
  for (let y = Math.max(0, py - 9); y < Math.min(h, py + 9); y++)
    for (let x = Math.max(0, px - 14); x < Math.min(w, px + 14); x++)
      if (off(at(x, y), r0, g0, b0) <= 3) (seen[y * w + x] = 1), queue.push(y * w + x);
  let x0 = w, x1 = -1, y0 = h, y1 = -1, n = 0;
  while (queue.length) {
    const k = queue.pop(), x = k % w, y = (k - x) / w;
    n++;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    const i = at(x, y);
    for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (u < 0 || v < 0 || u >= w || v >= h || seen[v * w + u]) continue;
      const j = at(u, v);
      // A slow change of shade is still the same face, a line is not.
      if (off(j, r0, g0, b0) > 14 || off(j, pic.rgb[i], pic.rgb[i + 1], pic.rgb[i + 2]) > 3) continue;
      seen[v * w + u] = 1;
      queue.push(v * w + u);
    }
  }
  if (!n) return null;
  const box = [pic.x + l + x0, pic.y + t + y0, x1 - x0 + 1, y1 - y0 + 1];
  const edge = (left) => (left ? x0 <= 0 : x1 >= w - 1);
  return { box, colour: g.colour, open: y0 <= 0 || y1 >= h - 1, wide: edge(true) || edge(false), full: n / (box[2] * box[3]) };
}
// Whether nothing is drawn in a box: one colour from side to side.
function empty(pic, box, tolerance = 16) {
  const [l, t, w, h] = pixels(pic, box);
  if (w < 1 || h < 1) return true;
  let odd = 0,
    first = pic.gray[t * pic.w + l];
  for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) if (Math.abs(pic.gray[y * pic.w + x] - first) > tolerance) odd++;
  return odd <= (w * h) / 200;
}
// One ground from side to side, crossed by thin lines at most.
function steady(pic, box, colour) {
  const [l, t, w, h] = pixels(pic, box);
  let run = 0;
  for (let x = l; x < l + w; x++) {
    let odd = 0;
    for (let y = t; y < t + h; y++) {
      const i = 3 * (y * pic.w + x);
      if (Math.max(Math.abs(pic.rgb[i] - colour[0]), Math.abs(pic.rgb[i + 1] - colour[1]), Math.abs(pic.rgb[i + 2] - colour[2])) > 20) odd++;
    }
    run = odd > h * 0.8 ? run + 1 : 0;
    if (run > 3 * pic.scale) return false;
  }
  return true;
}
// What is drawn right at a place, as one piece: a cross, an arrow, three dots.
// "none" says that the place is blank.
function sign(pic, p, reach = 40) {
  const g = ground(pic, p, 20, 16);
  if (!g) return null;
  const [l, t, w, h] = pixels(pic, [p.x - reach, p.y - reach, reach * 2, reach * 2]);
  const s = pic.scale,
    [r0, g0, b0] = g.colour;
  const on = (x, y) => {
    const i = 3 * ((t + y) * pic.w + l + x);
    return Math.max(Math.abs(pic.rgb[i] - r0), Math.abs(pic.rgb[i + 1] - g0), Math.abs(pic.rgb[i + 2] - b0)) > 40;
  };
  const cx = (p.x - pic.x) * s - l,
    cy = (p.y - pic.y) * s - t,
    close = 7 * s,
    jump = Math.round(2.5 * s);
  const seen = new Uint8Array(w * h),
    queue = [];
  for (let y = Math.max(0, Math.floor(cy - close)); y < Math.min(h, cy + close); y++)
    for (let x = Math.max(0, Math.floor(cx - close)); x < Math.min(w, cx + close); x++) if (Math.hypot(x - cx, y - cy) <= close && on(x, y)) (seen[y * w + x] = 1), queue.push(y * w + x);
  if (queue.length < 6) return null;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  while (queue.length) {
    const k = queue.pop(), x = k % w, y = (k - x) / w;
    x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
    for (let v = Math.max(0, y - jump); v <= Math.min(h - 1, y + jump); v++)
      for (let u = Math.max(0, x - jump); u <= Math.min(w - 1, x + jump); u++) if (!seen[v * w + u] && on(u, v)) (seen[v * w + u] = 1), queue.push(v * w + u);
  }
  return [pic.x + (l + x0) / s, pic.y + (t + y0) / s, (x1 - x0 + 1) / s, (y1 - y0 + 1) / s];
}
const shade = (a, b) => (a && b ? Math.max(...a.colour.map((n, i) => Math.abs(n - b.colour[i]))) : 255);

// ---- Same picture? -------------------------------------------------------
// What is drawn in a box, without the shade it stands on. A row that is marked
// or under the pointer changes its shade, never its letters.
function ink(pic, box, part = 32) {
  const [l, t, w, h] = pixels(pic, box);
  if (w < 2 || h < 2) return null;
  // The ground can change along a row, so it is taken for each piece.
  const out = new Uint8Array(w * h);
  const piece = part * pic.scale;
  for (let u = 0; u < w; u += piece) {
    const count = new Uint32Array(64);
    const end = Math.min(w, u + piece);
    for (let y = 0; y < h; y++) for (let x = u; x < end; x++) count[pic.gray[(t + y) * pic.w + l + x] >> 2]++;
    // A ground that slowly changes its shade is still one ground.
    const about = (i) => [-2, -1, 0, 1, 2].reduce((n, k) => n + (count[i + k] ?? 0), 0);
    let near = 0;
    for (let i = 1; i < 64; i++) if (about(i) > about(near)) near = i;
    let g = near;
    for (let i = Math.max(0, near - 2); i <= Math.min(63, near + 2); i++) if (count[i] > count[g]) g = i;
    const at = g * 4 + 2;
    let most = 0;
    for (let i = 0; i < 64; i++) if (count[i] > 2) most = Math.max(most, Math.abs(i * 4 + 2 - at));
    // Faint letters count as much as strong ones. Noise doesn't.
    // 2 is surely drawn, 1 is a soft edge that another shade behind it may turn
    // into either.
    const cut = Math.max(14, most * 0.45);
    for (let y = 0; y < h; y++)
      for (let x = u; x < end; x++) {
        const d = Math.abs(pic.gray[(t + y) * pic.w + l + x] - at);
        out[y * w + x] = d > cut ? 2 : d > cut * 0.6 ? 1 : 0;
      }
  }
  return { w, h, on: out };
}
// The outlines of the letters and signs in a box. What goes on over more than
// a letter's size is left out: the edge of a row that is lit up, a frame, a line.
function outlines(pic, box) {
  const [l, t, w, h] = pixels(pic, box);
  if (w < 4 || h < 4) return null;
  const s = pic.scale,
    step = new Uint8Array(w * h),
    out = new Uint8Array(w * h);
  const at = (x, y) => pic.gray[(t + Math.min(h - 1, y)) * pic.w + l + Math.min(w - 1, x)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) step[y * w + x] = Math.max(Math.abs(at(x + 1, y) - at(x, y)), Math.abs(at(x, y + 1) - at(x, y)), Math.abs(at(x + 1, y + 1) - at(x, y)));
  // Faint letters count as much as strong ones, piece by piece.
  const side = 12 * s;
  for (let v = 0; v < h; v += side)
    for (let u = 0; u < w; u += side) {
      let most = 0;
      const [r, b] = [Math.min(w, u + side), Math.min(h, v + side)];
      for (let y = v; y < b; y++) for (let x = u; x < r; x++) most = Math.max(most, step[y * w + x]);
      const cut = Math.max(12, most * 0.4);
      for (let y = v; y < b; y++) for (let x = u; x < r; x++) out[y * w + x] = step[y * w + x] > cut ? 2 : step[y * w + x] > cut * 0.5 ? 1 : 0;
    }
  // Straight for longer than any stroke of a letter: 3 marks it.
  const straight = (count, length, k, least) => {
    for (let c = 0; c < count; c++)
      for (let n = 0, run = 0; n <= length; n++) {
        if (n < length && out[k(c, n)] >= 2) run++;
        else {
          if (run >= least * s) for (let m = n - run; m < n; m++) out[k(c, m)] = 3;
          run = 0;
        }
      }
  };
  straight(h, w, (y, x) => y * w + x, 20);
  straight(w, h, (x, y) => y * w + x, 15);
  // The round corners go with the edges they join.
  const seen = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) {
    if (seen[k] || out[k] !== 2) continue;
    const all = [k];
    let [x0, x1, y0, y1, joins] = [w, 0, h, 0, false];
    seen[k] = 1;
    for (let i = 0; i < all.length; i++) {
      const x = all[i] % w,
        y = (all[i] - x) / w;
      x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
          if (out[v * w + u] === 3) joins = true;
          else if (!seen[v * w + u] && out[v * w + u] === 2) (seen[v * w + u] = 1), all.push(v * w + u);
        }
    }
    if (joins && x1 - x0 < 9 * s && y1 - y0 < 9 * s) for (const i of all) out[i] = 1;
  }
  for (let k = 0; k < w * h; k++) if (out[k] === 3) out[k] = 1;
  return { w, h, on: out };
}
// Pixels of one that have nothing close by in the other, in the worst spot.
function stray(a, b, spot) {
  let x0 = 1e9,
    x1 = -1,
    y0 = 1e9,
    y1 = -1;
  let worst = 0,
    all = 0,
    total = 0;
  const { w, h } = a;
  const cols = Math.ceil(w / spot),
    tally = new Uint32Array(cols * Math.ceil(h / spot));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (a.on[y * w + x] !== 2) continue;
      total++;
      let found = false;
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1) && !found; v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++)
          if (b.on[v * w + u]) {
            found = true;
            break;
          }
      if (found) continue;
      all++;
      x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
      const k = Math.floor(y / spot) * cols + Math.floor(x / spot);
      if (++tally[k] > worst) worst = tally[k];
    }
  return { worst, all, total, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
// The same signs and letters in the same places. One other digit is enough
// to say no: at twice the size it leaves far more than a few stray pixels.
// "caret": one thin upright bar over the whole height may come and go. No
// letter is as tall as the box around it and its margin.
// "bar": how wide it may be, "tall": how much of the height it has.
// "share": how much of what is drawn may be somewhere else, all in all.
// "few": how many points of it in one spot are no difference. "part": the ground is taken for pieces of this
// width. Small ones fit a row that is lit up only between its rounded ends.
function same(one, two, box, { from = box, caret = false, bar = 2.5, tall = 0.7, share = 1, few = 2.5, part, by = ink } = {}) {
  const a = by(one, from, part),
    b = by(two, box, part);
  if (!a && !b) return true;
  if (!a || !b || a.w !== b.w || a.h !== b.h) return false;
  const spot = 8 * one.scale,
    most = few * one.scale * one.scale;
  for (const [p, q] of [[a, b], [b, a]]) {
    const s = stray(p, q, spot);
    // Small letters are so close that much of another word falls together with them.
    const much = s.all > most && s.all > share * s.total;
    if ((s.worst > most || much) && !(caret && s.w <= bar * one.scale && s.h >= b.h * tall)) return false;
  }
  return true;
}
// The same, or the same a hair beside it: menus settle and buttons go down by a
// pixel. The next row is never that close.
function still(one, two, box, more = {}) {
  if (same(one, two, box, more)) return true;
  const [x, y, w, h] = box;
  for (const by of [-0.5, 0.5, -1, 1]) if (same(one, two, [x, y + by, w, h], { ...more, from: box }) || same(one, two, [x + by, y, w, h], { ...more, from: box })) return true;
  return false;
}
const bytes = (p) => (p.bytes ??= Buffer.from(p.gray.buffer, p.gray.byteOffset, p.gray.length));
const sameRow = (a, i, b, j, w) => bytes(a).compare(bytes(b), j, j + w, i, i + w) === 0;
// Every pixel, for a place where nothing else tells two things apart.
function identical(one, two, box, { tolerance = 6, skip = [] } = {}) {
  const [l, t, w, h] = pixels(one, box),
    [m, u, a, b] = pixels(two, box);
  if (w !== a || h !== b) return false;
  const free = skip.map((b) => pixels(one, b));
  let odd = 0;
  for (let y = 0; y < h; y++) {
    if (sameRow(one, (t + y) * one.w + l, two, (u + y) * two.w + m, w)) continue;
    for (let x = 0; x < w; x++) {
      if (Math.abs(one.gray[(t + y) * one.w + l + x] - two.gray[(u + y) * two.w + m + x]) <= tolerance) continue;
      if (free.some(([c, r, a, b]) => l + x >= c && l + x < c + a && t + y >= r && t + y < r + b)) continue;
      if (++odd > 40) return false;
    }
  }
  return true;
}
// Whether letters came up right beside a word, or went away there: "Åse Lie" and
// "Åse Lien" are the same inside the box of the first. Only as far as the next
// letter of the same word or the word after it can stand. "within": how far to
// the left and right, so that a frame which lights up is not taken for one.
function grew(one, two, [x, y, w, h], [from, to] = [-Infinity, Infinity]) {
  const reach = Math.max(6, h * 0.8);
  const spot = 8 * one.scale,
    most = 2.5 * one.scale * one.scale;
  for (const [l, r] of [[Math.max(from, x - reach), x - 1], [x + w + 1, Math.min(to, x + w + reach)]]) {
    if (r - l < 3) continue;
    const a = ink(one, [l, y, r - l, h]),
      b = ink(two, [l, y, r - l, h]);
    if (!a || !b || a.w !== b.w || a.h !== b.h) continue;
    for (const [p, q] of [[a, b], [b, a]]) {
      const s = stray(p, q, spot);
      if (s.worst > most && !(s.w <= 2.5 * one.scale && s.h >= b.h * 0.7)) return true;
    }
  }
  return false;
}
// Whether most of a picture became darker, or lighter, at once: something was
// laid over the whole window. Letters below it still look the same.
function dimmed(one, two, [x, y, w, h]) {
  let n = 0, all = 0, dark = 0, light = 0;
  const at = (pic, u, v) => {
    const [i, j] = [Math.floor((u - pic.x) * pic.scale), Math.floor((v - pic.y) * pic.scale)];
    return i < 0 || j < 0 || i >= pic.w || j >= pic.h ? null : pic.gray[j * pic.w + i];
  };
  for (let v = y + 3; v < y + h; v += 6)
    for (let u = x + 3; u < x + w; u += 6) {
      const [a, b] = [at(one, u, v), at(two, u, v)];
      all++;
      if (a === null || b === null) continue;
      n++;
      if (b - a < -12) dark++;
      else if (b - a > 12) light++;
    }
  // A cut-out of one row says nothing about the window.
  return n > 100 && n > all * 0.8 && Math.max(dark, light) > n / 2 && (dark > light ? "dark" : "light");
}
// Whether a window was still being blended in when the first picture was taken: what lay
// behind it shone through. Then all that stands in it now stood there before, weaker by one
// and the same share, and the rest is no more than what was behind can have added. What is
// laid over a window makes its letters weaker, not stronger, or brings new ones.
function appeared(one, two, box, skip = []) {
  if (one.scale !== two.scale) return false;
  const [l, t, w, h] = pixels(two, box), near = Math.max(1, Math.round(2 * two.scale)), shares = [];
  const dx = Math.round((two.x - one.x) * two.scale), dy = Math.round((two.y - one.y) * two.scale);
  if (l + dx < 0 || t + dy < 0 || l + w + dx > one.w || t + h + dy > one.h) return false;
  const out = skip.map((b) => pixels(two, b));
  const each = (step, use) => {
    for (let y = t; y < t + h; y += step) {
      const off = out.filter(([, v, , j]) => y >= v && y < v + j);
      for (let x = l + near; x < l + w; x++) if (!off.some(([u, , i]) => x >= u && x < u + i + near)) use((y + dy) * one.w + x + dx, y * two.w + x);
    }
  };
  each(2, (i, k) => {
    const now = two.gray[k] - two.gray[k - near];
    if (Math.abs(now) >= 40) shares.push((one.gray[i] - one.gray[i - near]) / now);
  });
  if (shares.length < 40) return false;
  shares.sort((a, b) => a - b);
  const share = shares[shares.length >> 1];
  if (share < 0.5 || share > 0.97 || shares.filter((s) => Math.abs(s - share) > 0.1).length > shares.length * 0.02) return false;
  let n = 0, odd = 0;
  each(1, (i, k) => {
    const rest = one.gray[i] - share * two.gray[k];
    n++;
    if (rest < -8 || rest > (1 - share) * 255 + 8) odd++;
  });
  return odd <= n * 0.0005;
}
// The part that is different between two pictures of the same place, or null.
function difference(one, two, tolerance = 10, skip = []) {
  if (one.w !== two.w || one.h !== two.h || one.x !== two.x || one.y !== two.y) return [two.x, two.y, two.w / two.scale, two.h / two.scale];
  const s = 4 * one.scale,
    cols = Math.ceil(one.w / s),
    rows = Math.ceil(one.h / s);
  const cells = new Uint16Array(cols * rows);
  for (let y = 0; y < one.h; y++)
    if (!sameRow(one, y * one.w, two, y * one.w, one.w)) for (let x = 0, k = y * one.w; x < one.w; x++, k++) if (Math.abs(one.gray[k] - two.gray[k]) > tolerance) cells[Math.floor(y / s) * cols + Math.floor(x / s)]++;
  for (const b of skip) {
    const [c0, r0] = [Math.floor((b[0] - one.x) / 4), Math.floor((b[1] - one.y) / 4)];
    for (let r = Math.max(0, r0); r < Math.min(rows, r0 + Math.ceil(b[3] / 4) + 1); r++) for (let c = Math.max(0, c0); c < Math.min(cols, c0 + Math.ceil(b[2] / 4) + 1); c++) cells[r * cols + c] = 0;
  }
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      if (cells[r * cols + c] > 2) (x0 = Math.min(x0, c)), (x1 = Math.max(x1, c)), (y0 = Math.min(y0, r)), (y1 = Math.max(y1, r));
  if (x1 < 0) return null;
  const box = [one.x + x0 * 4, one.y + y0 * 4, (x1 - x0 + 1) * 4, (y1 - y0 + 1) * 4];
  box.at = (p) => {
    // Changed close around this place, not only somewhere in the box.
    const c = Math.floor((p.x - one.x) / 4), r = Math.floor((p.y - one.y) / 4);
    let n = 0, all = 0;
    for (let v = r - 4; v <= r + 4; v++) for (let u = c - 8; u <= c + 8; u++) if (u >= 0 && v >= 0 && u < cols && v < rows) all++, (n += cells[v * cols + u] > 2);
    return all ? n / all : 0;
  };
  // Each part of the change by itself: what stands within a few points of each other,
  // such as the words of one message.
  box.parts = () => {
    const out = [], seen = new Uint8Array(cols * rows);
    for (let k = 0; k < cells.length; k++) {
      if (seen[k] || cells[k] <= 2) continue;
      const some = [k];
      let [l, t, r, b] = [cols, rows, 0, 0];
      seen[k] = 1;
      while (some.length) {
        const n = some.pop(), y = Math.floor(n / cols), x = n - y * cols;
        (l = Math.min(l, x)), (r = Math.max(r, x)), (t = Math.min(t, y)), (b = Math.max(b, y));
        for (let v = Math.max(0, y - 1); v <= Math.min(rows - 1, y + 1); v++)
          for (let u = Math.max(0, x - 3); u <= Math.min(cols - 1, x + 3); u++) if (!seen[v * cols + u] && cells[v * cols + u] > 2) (seen[v * cols + u] = 1), some.push(v * cols + u);
      }
      out.push([one.x + l * 4, one.y + t * 4, (r - l + 1) * 4, (b - t + 1) * 4]);
    }
    return out;
  };
  return box;
}

module.exports = { apart, ink, outlines, line, extent, picture, smaller, pixels, words, lines, tesseract, plain, equal, alike, holds, middle, grow, cross, level, ground, face, empty, steady, sign, shade, same, still, grew, identical, dimmed, appeared, difference };
