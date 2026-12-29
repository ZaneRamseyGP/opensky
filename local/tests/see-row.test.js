"use strict";
// Equal buttons in the rows of a list, and the words that tell the rows apart (see-row.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { mark, lines, other } = require("../live/see-point-tap");
const { same, shared, rightful, moved, followed } = require("../live/see-row");

const W = 640, H = 500, scale = 2, room = [0, 0, W, H];
// Letters as upright and level strokes, and a reader that knows these texts by their strokes.
const known = ["Switch on", "Delete", "Is on", "North valve", "Tower pump", "Garden valve", "Roof valve", "Yard pump", "on the roof", "in the yard", "Attic tap", "Reset all", "All pages", "Odd pages", "O", "0", "A", "B", "12", "O 12"];
const text = (t, x, y) =>
  [...t].flatMap((l, i) => {
    const k = l.charCodeAt(0), u = x + i * 9, c = 30;
    return [[u, y, 1.5, 11, c], ...(k & 1 ? [[u, y, 7, 1.5, c]] : []), ...(k & 2 ? [[u, y + 5, 7, 1.5, c]] : []), ...(k & 4 ? [[u, y + 9.5, 7, 1.5, c]] : []), ...(k & 8 ? [[u + 5.5, y, 1.5, 11, c]] : []), ...(k & 16 ? [[u + 3, y, 1.5, 11, c]] : [])];
  });
function draw(boxes) {
  const w = W * scale, h = H * scale, rgb = Buffer.alloc(w * h * 3, 250), gray = new Uint8Array(w * h).fill(250);
  for (const [x, y, u, v, c] of boxes)
    for (let j = Math.round(y * scale); j < (y + v) * scale; j++) for (let i = Math.round(x * scale); i < (x + u) * scale; i++) (gray[j * w + i] = c), rgb.fill(c, 3 * (j * w + i), 3 * (j * w + i) + 3);
  return { w, h, rgb, gray, scale, x: 0, y: 0, time: 0 };
}
const shapes = known.map((t) => {
  const w = t.length * 18, ink = new Uint8Array(w * 22);
  for (const [x, y, u, v] of text(t, 0, 0)) for (let j = Math.round(y * 2); j < (y + v) * 2; j++) for (let i = Math.round(x * 2); i < (x + u) * 2; i++) ink[j * w + i] = 1;
  return { t, w, ink };
});
async function read(pgm) {
  const [, w, h] = /^P5\n(\d+) (\d+)\n255\n/.exec(pgm.subarray(0, 30).toString("latin1")).map(Number);
  const from = pgm.length - w * h, ink = (x, y) => x >= 0 && y >= 0 && x < w && y < h && pgm[from + y * w + x] < 130;
  const out = [];
  for (let y = 0; y <= h - 22; y++)
    for (let x = 0; x < w; x++) {
      if (!ink(x, y) || ink(x, y - 1) || ink(x - 1, y) || !ink(x, y + 21)) continue;
      const hit = shapes.find((s) => x + s.w <= w + 4 && s.ink.every((v, i) => !!v === ink(x + (i % s.w), y + Math.floor(i / s.w))));
      if (hit) out.push(["5", "1", out.length + 1, "1", "1", "1", x, y, hit.w, 22, "95", hit.t].join("\t"));
    }
  return out.join("\n");
}
const button = (t, y) => [[540, y - 14, 90, 28, 235], ...text(t, 545, y - 6)];
const p = { x: 612, y: 212 }, step = 60;
// Rows of 60 points, the name in the middle of each or two lines around it.
const list = (names, { label = "Switch on", under } = {}) => draw(names.flatMap((t, i) => [...text(t, 20, 26 + i * step + (under ? -12 : 0)), ...(under?.[i] ? text(under[i], 20, 38 + i * step) : []), ...button(Array.isArray(label) ? label[i] : label, 32 + i * step)]));
const names = ["North valve", "Tower pump", "Garden valve", "Roof valve", "Yard pump"];
const gone = ["North valve", "Garden valve", "Roof valve", "Yard pump"];
const point = (now) => ({ shot: async () => now, text: read });

test("in a list with high rows another row at the same place is noticed after an earlier press", async () => {
  const was = list(names), held = (now, touched = [{ x: 612, y: 32 }]) => {
    const m = mark(was, p, room);
    m.around = lines(was, m, room);
    return other(m, p, was, now, { read, touched });
  };
  assert.equal(await held(list(names)), "");
  assert.equal(await held(list(gone)), "row");
  assert.equal(await held(list(["Attic tap", ...names])), "row");
  assert.equal(await held(list(["North valve", "Tower pump", "Garden valve", "Yard pump", "Roof valve"])), "row");
});
test("a row is told by its own words", async () => {
  const it = (a, b, ...more) => same({ text: read }, a, b, p, room, undefined, ...more);
  assert.equal(await it(list(names), list(names)), true);
  assert.equal(await it(list(names), list(gone)), false);
  // Its name above the middle of the button and something small below it.
  const under = ["", "", "", "on the roof", "in the yard"];
  assert.equal(await it(list(names, { under }), list(names, { under })), true);
  assert.equal(await it(list(names, { under }), list(gone, { under: ["", "", "on the roof", "in the yard"] })), false);
  // This answer did something in the row: a word may have come, its name stays.
  const more = draw([...text("Roof valve", 20, 206), ...text("Is on", 300, 206), ...button("Switch on", 212)]);
  assert.equal(await it(list(names), more), false);
  assert.equal(await it(list(names), more, true), true);
  assert.equal(await it(list(names), draw([...text("Yard pump", 20, 206), ...text("Is on", 300, 206)]), true), false);
  // Nothing is written in it.
  assert.equal(await it(draw(button("Switch on", 212)), list(names)), null);
});
test("a ring left of the words that is read as a letter one time makes no other row", async () => {
  // The reader takes the ring for an "O" only in the picture in which it has nothing in it.
  const ring = (full) => [[20, 206, 11, 1.5, 30], [20, 215.5, 11, 1.5, 30], [20, 206, 1.5, 11, 30], [29.5, 206, 1.5, 11, 30], ...(full ? [[23, 209, 5, 5, 30]] : [])];
  const row = (t, mark = [], x = 40) => draw([...mark, ...text(t, x, 206), ...button("Switch on", 212)]);
  const seen = (sees) => async (pgm) => {
    const out = await read(pgm), head = /^P5\n(\d+) (\d+)/.exec(pgm.subarray(0, 30).toString("latin1"));
    if (!sees(pgm)) return out;
    return out.split("\n").map((l) => {
      const c = l.split("\t");
      if (+c[6] !== 80 || !head) return l;
      return [...c.slice(0, 6), 40, c[7], +c[8] + 40, c[9], c[10], "O " + c[11]].join("\t");
    }).join("\n");
  };
  const it = (a, b, ringed, ...more) => {
    let n = 0;
    const order = [a, b], first = new Map();
    const text = async (pgm) => {
      const key = pgm.toString("latin1");
      if (!first.has(key)) first.set(key, n++);
      return seen(() => order[first.get(key)] === ringed)(pgm);
    };
    return same({ text }, a, b, p, room, undefined, ...more);
  };
  const open = row("All pages", ring()), full = row("All pages", ring(true));
  assert.equal(await it(open, full, open), true);
  assert.equal(await it(full, open, open), true);
  assert.equal(await it(open, full, open, true), true);
  // Other words are another row, with the ring or without it.
  const odd = row("Odd pages", ring(true));
  assert.equal(await it(open, odd, open), false);
  assert.equal(await it(open, odd, open, true), false);
  // No ring is drawn there any more: something else happened to the row.
  const none = row("All pages");
  assert.equal(await it(open, none, open), false);
});
test("rows whose names are a single letter stay different", async () => {
  const row = (t, x = 20) => draw([...text(t, x, 206), ...button("Switch on", 212)]);
  const it = (a, b) => same({ text: read }, row(a), row(b), p, room);
  for (const [a, b] of [["A", "B"], ["O", "0"], ["0", "O"], ["O", "A"], ["O 12", "12"], ["12", "O 12"], ["O", "12"]]) assert.equal(await it(a, b), false, a + " and " + b);
  for (const a of ["A", "O", "0", "O 12"]) assert.equal(await it(a, a), true, a);
  // An "O" far from the next words is a name, also where the other row's name can't be read.
  const far = (name) => draw([...name, ...text("12", 300, 206), ...button("Switch on", 212)]);
  assert.equal(await same({ text: read }, far(text("O", 20, 206)), far([[20, 206, 9, 11, 30]]), p, room), false);
  // Written to the right edge the numbers begin at different places, and no ring is left.
  assert.equal(await same({ text: read }, row("O 12", 20), row("12", 38), p, room), false);
});
test("the words on a button decide only where no other button has them", async () => {
  const it = (now, told) => shared(point(now), now, p, room, told);
  assert.equal(await it(list(names)), true);
  assert.equal(await it(list(names, { label: ["Switch on", "Switch on", "Switch on", "Reset all", "Switch on"] })), false);
  // The app knows of one that can't be read here, or nothing can be read at the place.
  const alone = list(names, { label: ["Is on", "Is on", "Is on", "Switch on", "Is on"] }), told = { controls: [{ name: "Switch on", box: [540, 198, 90, 28] }, { name: "Switch on", box: [540, 318, 90, 28] }] };
  assert.equal(await it(alone), false);
  assert.equal(await it(alone, told), true);
  assert.equal(await it(draw(text("Roof valve", 20, 206))), true);

  const go = (was, now) => rightful(point(now), was, p, { room });
  assert.equal(await go(list(names), list(names)), true);
  assert.equal(await go(list(names), list(gone)), false);
  // The only one of its kind may have got other words beside it.
  const only = (t) => draw([...text(t, 20, 206), ...button("Reset all", 212)]);
  assert.equal(await go(only("Roof valve"), only("Yard pump")), true);
});
test("an entry of an open list that hangs over the edge of its window is read too", async () => {
  const small = [0, 0, W, 215], asked = [];
  const now = draw([...text("Delete", 580, 176), ...text("Is on", 580, 206)]), was = draw([...text("Attic tap", 20, 206), ...button("Switch on", 152)]);
  const at = (screen) => ({ shot: async (b) => (asked.push(b), now), text: read, screen: async () => ({ box: screen, scale }) });
  assert.equal(await rightful(at([0, 0, W, H]), was, p, { room: small }), true);
  // Never past the edge of the screen.
  assert.deepEqual(asked, [[0, 0, W, 362]]);
  // Two that are the same in it: its words don't decide.
  const twice = draw([...text("Is on", 580, 146), ...text("Is on", 580, 206)]);
  assert.equal(await rightful({ ...at([0, 0, W, H]), shot: async () => twice }, was, p, { room: small }), false);
});
// What the model saw, as see-window.js answers it. "by": it can be smaller than the screen.
const viewOf = (was, by = 1) => ({
  cut: ([x, y, w, h]) => {
    const width = (w * scale) / by, height = (h * scale) / by, px = new Uint32Array(width * height);
    for (let v = 0; v < height; v++)
      for (let u = 0; u < width; u++) {
        let sum = 0;
        for (let b = 0; b < by; b++) for (let a = 0; a < by; a++) sum += was.gray[(y * scale + v * by + b) * was.w + x * scale + u * by + a];
        px[v * width + u] = Math.round(sum / by ** 2) * 0x010101;
      }
    return { px, width, height };
  },
});
test("a list that went on right after the picture of the model is noticed", async () => {
  const it = async (was, pic, at = p) => !!(await moved({ text: read }, viewOf(was), pic, at, { room }));
  assert.equal(await it(list(names), list(names)), false);
  assert.equal(await it(list(names), list(gone)), true);
  assert.equal(await it(list(names), list(["Attic tap", ...names])), true);
  // Another row has gone, below it: this one is the same.
  assert.equal(await it(list(names), list(names.slice(0, 4))), false);
  // Without a second button of that name the place itself decides.
  assert.equal(await it(list(names), draw([...text("Attic tap", 20, 206), ...button("Switch on", 212)])), false);
  // In the size of the points: the row is compared by the same letters all the same.
  const small = async (was, pic) => !!(await moved({ text: async (pgm) => (sizes.push(/^P5\n(\d+) (\d+)/.exec(pgm.subarray(0, 30).toString("latin1"))[1]), "") }, viewOf(was, 2), pic, p, { room })), sizes = [];
  assert.equal(await small(list(names), list(names)), false);
  assert.deepEqual(sizes, []);
  await small(list(names), list(gone));
  assert.ok(sizes.length > 1);
  // Another window lies over the names on the screen, and not in the model's own picture of the window.
  const under = draw([...names.flatMap((t, i) => button("Switch on", 32 + i * step)), [0, 150, 300, 200, 200], ...text("Attic tap", 20, 206)]);
  assert.equal(await it(list(names), under), true);
  assert.equal(!!(await moved({ text: read }, viewOf(list(names)), under, p, { room, bars: [[0, 150, 300, 200]] })), false);
  // No picture of the model to compare with.
  assert.equal(await moved({ text: read }, {}, list(gone), p, { room }), null);
});
test("a row that moved is found again with its button, when it is the only one with its words", async () => {
  const it = (now, was = list(names), view) => followed({ text: read }, was, now, p, { room, view });
  // "Roof valve" stood at the place.
  assert.deepEqual(await it(list(["Attic tap", ...names])), { x: 612, y: 272 });
  assert.deepEqual(await it(list(gone)), { x: 612, y: 152 });
  assert.equal(await it(list(["North valve", "Tower pump", "Garden valve", "Yard pump"])), null);
  // It is there, but with another button.
  assert.equal(await it(draw([...text("Roof valve", 20, 86), ...button("Is on", 92)])), null);
});
test("two rows with the same words: nothing tells which one was meant, so none is found", async () => {
  const it = (now, was = list(names), view) => followed({ text: read }, was, now, p, { room, view });
  assert.equal(await it(list(["Roof valve", "Tower pump", "Roof valve"])), null);
  // The other one has another button by now.
  assert.equal(await it(draw([...text("Roof valve", 20, 86), ...button("Is on", 92), ...text("Roof valve", 20, 266), ...button("Switch on", 272)])), null);
  // There were two when the model chose, and one of them is gone: it may be the one that was meant.
  const two = list(["Roof valve", "Tower pump", "Garden valve", "Roof valve"]), left = list(["Roof valve", "Tower pump", "Garden valve"]);
  assert.equal(await it(left, two), null);
  // The same where only the model's own picture shows both of them.
  assert.deepEqual(await it(left), { x: 612, y: 32 });
  assert.equal(await it(left, list(names), viewOf(two)), null);
});
