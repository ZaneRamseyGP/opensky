"use strict";
// A press without a card: what counts as "still the same place" (see-point-tap.js).
const test = require("node:test");
const assert = require("node:assert");
const { mark, lines, other, calmer, clock, took, framed, fits } = require("../live/see-point-tap");

const W = 640,
  H = 200;
// A window drawn from boxes: [x, y, w, h, grey].
function draw(boxes, scale = 2) {
  const w = W * scale,
    h = H * scale;
  const rgb = Buffer.alloc(w * h * 3, 250),
    gray = new Uint8Array(w * h).fill(250);
  for (const [x, y, u, v, c] of boxes)
    for (let j = Math.round(y * scale); j < (y + v) * scale; j++)
      for (let i = Math.round(x * scale); i < (x + u) * scale; i++) (gray[j * w + i] = c), rgb.fill(c, 3 * (j * w + i), 3 * (j * w + i) + 3);
  return { w, h, rgb, gray, scale, x: 0, y: 0, time: 0 };
}
// Words as upright and level strokes, another pattern for each letter.
const word = (text, x, y, c = 30) =>
  [...text].flatMap((l, i) => {
    const k = l.charCodeAt(0),
      u = x + i * 9;
    return [[u, y, 1.5, 11, c], ...(k & 1 ? [[u, y, 7, 1.5, c]] : []), ...(k & 2 ? [[u, y + 5, 7, 1.5, c]] : []), ...(k & 4 ? [[u, y + 9.5, 7, 1.5, c]] : []), ...(k & 8 ? [[u + 5.5, y, 1.5, 11, c]] : [])];
  });
const row = (name, y, c) => [...word(name, 20, y, c), [560, y - 6, 60, 24, 210], ...word("Book", 570, y)];
const room = [0, 0, W, H];
const p = { x: 612, y: 72 };
const list = (names) => names.flatMap((n, i) => row(n, 26 + 40 * i));
const held = (one, two, more = {}) => {
  const m = mark(one, p, room);
  if (more.around) m.around = lines(one, m, room);
  return other(m, p, one, two, { read: async () => "", ...more });
};

test("the same list is the same", async () => {
  assert.equal(await held(draw(list(["Anna", "Bert", "Carl"])), draw(list(["Anna", "Bert", "Carl"]))), "");
});
test("another name far to the left of the same button is noticed", async () => {
  assert.equal(await held(draw(list(["Anna", "Bert", "Carl"])), draw(list(["Anna", "Carl", "Bert"]))), "row");
});
// A table with lines between its cells. The button stands in one cell, the name in another.
const ruled = (names, x = 520) => draw([
  ...names.flatMap((n, i) => [...row(n, 26 + 40 * i), ...word("Soup", 420, 26 + 40 * i)]),
  ...[0, 1, 2, 3].map((i) => [10, 12 + 40 * i, 620, 1, 150]), ...[10, 300, x, 629].map((x) => [x, 12, 1, 121, 150]),
]);
test("in a table with lines the whole row of a button counts", async () => {
  // The button by itself in its cell, and in one with a word that other rows have too.
  for (const x of [520, 400]) {
    assert.equal(await held(ruled(["Anna", "Bert", "Carl"], x), ruled(["Anna", "Bert", "Carl"], x)), "");
    assert.equal(await held(ruled(["Anna", "Bert", "Carl"], x), ruled(["Bert", "Carl", "Anna"], x)), "row");
    // Only another row is new.
    assert.equal(await held(ruled(["Anna", "Bert", "Carl"], x), ruled(["Emma", "Bert", "Carl"], x)), "");
  }
});
test("what stands beside a high card doesn't count", async () => {
  const card = (left) => draw([[440, 20, 190, 1, 150], [440, 130, 190, 1, 150], [440, 20, 1, 111, 150], [629, 20, 1, 111, 150], ...word("Tea", 450, 30), [560, 60, 60, 24, 210], ...word("Book", 570, 66), ...word(left, 20, 66)]);
  assert.equal(await held(card("Anna"), card("Bert")), "");
});
test("another word on the button is noticed", async () => {
  const one = draw([[540, 60, 90, 24, 210], ...word("Hold", 550, 66)]);
  const two = draw([[540, 60, 90, 24, 210], ...word("Drop", 550, 66)]);
  assert.equal(await other(mark(one, { x: 600, y: 72 }, room), { x: 600, y: 72 }, one, two, { read: async () => "" }), "looks");
});
test("a menu row that is lit up under the pointer is still the same", async () => {
  const at = { x: 40, y: 72 };
  const menu = (lit) => [...(lit ? [[0, 60, 200, 22, 110]] : []), ...word("Print", 20, 66, lit ? 250 : 30), ...word("Quit", 20, 92)];
  const one = draw(menu(false)),
    two = draw(menu(true));
  assert.equal(await other(mark(one, at, room), at, one, two, { read: async () => "" }), "");
  const three = draw([[0, 60, 200, 22, 110], ...word("Purge", 20, 66, 250), ...word("Quit", 20, 92)]);
  assert.notEqual(await other(mark(one, at, room), at, one, three, { read: async () => "" }), "");
});
test("a menu whose light went from one row to another is still the same", async () => {
  const at = { x: 150, y: 72 };
  const names = ["Black", "Green", "White"];
  const menu = (lit, list = names) => [[10, 28, 240, 90, 60], [12, 30, 236, 86, 245], [14, 32 + 28 * lit, 232, 24, 110], ...list.flatMap((n, i) => word(n, 24, 38 + 28 * i, i === lit ? 250 : 30))];
  const ask = (one, two) => other(mark(one, at, room), at, one, two, { read: async () => "" });
  assert.equal(await ask(draw(menu(0)), draw(menu(1))), "");
  assert.notEqual(await ask(draw(menu(0)), draw(menu(1, ["Black", "Khaki", "White"]))), "");
});
test("a mark that an earlier step left in the row is allowed, a list that moved is not", async () => {
  const names = ["Anna", "Bert", "Carl"];
  const one = draw([...list(names), [300, 68, 8, 8, 30]]);
  assert.equal(await held(one, draw(list(names))), "row");
  assert.equal(await held(one, draw(list(names)), { around: true }), "");
  assert.equal(await held(draw(list(["Anna1", "Anna2", "Anna3"])), draw(list(["Anna2", "Anna3", "Anna4"])), { around: true }), "row");
});
test("faint traces of a menu that fades are left out, real letters never", () => {
  const box = [0, 0, W, H];
  const clean = draw(list(["Anna"]));
  assert.equal(calmer(draw([...list(["Anna"]), ...word("Menu", 300, 90, 225)]), clean, box), clean);
  const one = draw([...list(["Anna"]), ...word("Menu", 300, 90, 30)]);
  assert.equal(calmer(one, clean, box), one);
});
test("a field that took nothing is told from one that shows the new text", async () => {
  const field = (text) => draw([[98, 58, 304, 28, 120], [100, 60, 300, 24, 255], ...word(text, 106, 66)]);
  const seen = { pic: field("4000"), own: room };
  const point = (two) => ({ wait: async () => {}, shot: async () => two });
  assert.equal(await took(point(field("4000")), seen, { x: 300, y: 72 }), false);
  assert.equal(await took(point(field("2000")), seen, { x: 300, y: 72 }), true);
  // A picture from right before the Enter: "only" when nothing but the field was different.
  const right = async (text, ...more) => took(point(field("4000")), seen, { x: 300, y: 72 }, undefined, "2000", draw([[98, 58, 304, 28, 120], [100, 60, 300, 24, 255], ...word(text, 106, 66), ...more]));
  assert.equal(await right("4000"), false);
  assert.equal(await right("2000"), "only");
  assert.equal(await right("2000", [10, 5, 60, 12, 90]), true);
});
test("a caret that the edge of a box cuts blinks as well, anything else is noticed", async () => {
  // A small window whose field has the caret from 92 to 112: its pieces are cut at 99.
  const at = { x: 330, y: 102 }, frame = [[100, 0, 400, 190, 60], [102, 2, 396, 186, 250], [120, 88, 260, 30, 120], [122, 90, 256, 26, 250]];
  const dialog = (name, value, ...more) => draw([...frame, ...word(name, 120, 30), ...word("Price", 120, 70), ...word(value, 130, 97), ...more]);
  const caret = [150, 92, 1, 20, 30], ask = (one, two) => other(mark(one, at, room), at, one, two, { again: true, read: async () => "" });
  const off = dialog("Bagel", "17"), on = dialog("Bagel", "17", caret);
  assert.equal(await ask(off, on), "");
  assert.equal(await ask(on, off), "");
  assert.equal(await ask(on, on), "");
  // Another name, another value, with the caret or without it.
  for (const two of [dialog("Scone", "17"), dialog("Scone", "17", caret), dialog("Bagel", "19", caret), dialog("Bagel", "1", caret)]) assert.equal(await ask(off, two), "row");
  // However the box cuts it.
  for (const y of [70, 76, 80, 84, 88, 92, 96, 100, 104]) assert.equal(fits(off, on, [122, y, 64, 24]), true, "cut at " + y);
  // One letter more, a line across, a bar that is broad or too short, two bars, one with something at its side.
  const one = [122, 100, 64, 24];
  for (const more of [word("l", 150, 97), [[140, 103, 30, 3, 30]], [[150, 92, 4, 20, 30]], [[150, 97, 1, 14, 30]], [caret, [158, 92, 1, 20, 30]], [caret, [152, 108, 3, 3, 30]], [[150, 92, 1, 9, 30], [150, 103, 1, 9, 30]], [caret, [153, 93, 3, 3, 30]], [[150, 92, 1, 7, 30], [150, 99, 1, 7, 90], [150, 106, 1, 6, 150]]])
    assert.equal(fits(off, dialog("Bagel", "17", ...more), one), false, JSON.stringify(more));
  // Something more above it in the same narrow column.
  assert.equal(fits(off, dialog("Bagel", "17", [150, 98, 1, 16, 30]), [122, 80, 64, 24]), true);
  assert.equal(fits(off, dialog("Bagel", "17", [150, 93, 1, 2, 30], [150, 98, 1, 16, 30]), [122, 80, 64, 24]), false);
});
test("a clock", () => {
  assert.equal(clock("1:05"), 65);
  assert.equal(clock("10:20:30"), 37230);
  assert.equal(clock("Room 12"), null);
});
test("on plain ground nothing is there to press, on a button there is", () => {
  const { blank } = require("../live/see-point-tap");
  const page = draw([...word("Name", 20, 20), [300, 60, 160, 30, 200], ...word("Save", 350, 70), [300, 120, 300, 40, 90]]);
  assert.equal(blank(page, { x: 100, y: 150 }), true);
  assert.equal(blank(page, { x: 380, y: 75 }), false);
  assert.equal(blank(page, { x: 450, y: 140 }), false); // One colour, and an edge around it.
});
test("a field that shows what stood in it before took nothing", () => {
  const { kept } = require("../live/see-pick");
  const field = [100, 60, 160, 30], frame = [[100, 60, 160, 30, 120], [101, 61, 158, 28, 250]];
  const old = draw([...frame, ...word("1", 110, 68)]);
  assert.equal(kept(old, draw([...frame, ...word("1", 110, 68), [122, 66, 1, 16, 30], [240, 64, 14, 20, 100]]), field), true); // A caret, and the arrows.
  assert.equal(kept(old, draw([...frame, [108, 64, 11, 20, 90], ...word("1", 110, 68, 250)]), field), true); // Still selected.
  const again = (end) => draw([...frame, [104, 64, end, 20, 90], ...word("1", 110, 68, 250)]);
  assert.equal(kept(again(15), again(24), field), true); // Selected before, too.
  assert.equal(kept(old, draw([...frame, ...word("4", 110, 68)]), field), false);
  assert.equal(kept(again(15), draw([...frame, ...word("4", 110, 68)]), field), false);
  assert.equal(kept(draw(frame), draw(frame), field), false);
});

test("buttons that show only under the pointer are new there, a row that is lit up isn't", () => {
  const { emerged } = require("../live/see-point-tap");
  const draw = (...boxes) => {
    const gray = new Uint8Array(400 * 200).fill(250);
    for (const [x, y, w, h, v, round = 0] of boxes)
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
        const [u, t] = [Math.min(i - x, x + w - 1 - i), Math.min(j - y, y + h - 1 - j)];
        if (u + t >= round) gray[j * 400 + i] = v;
      }
    return { x: 0, y: 0, w: 400, h: 200, scale: 1, gray };
  };
  const words = [20, 95, 60, 9, 40], icon = [[340, 90, 3, 20, 60], [348, 90, 3, 20, 60], [356, 90, 3, 20, 60]], at = { x: 60, y: 100 };
  assert.equal(emerged(draw(words), draw(words, ...icon), at), true);
  assert.equal(emerged(draw(words), draw([10, 84, 380, 32, 215, 6], words), at), false);
  assert.equal(emerged(draw(words), draw(words), at), false);
  // Far below it, such as a clock.
  assert.equal(emerged(draw(words), draw(words, ...icon), { x: 60, y: 20 }), false);
});
test("a field has an edge on all sides, the page behind it has none", () => {
  const at = { x: 300, y: 100 };
  const field = (w) => draw([[200, 86, w, 28, 120], [201, 87, w - 2, 26, 255], ...word("Ann", 210, 94)]);
  assert.deepEqual(framed(field(240), at).map(Math.round), [201, 87, 238, 26]);
  assert.equal(framed(draw(word("Some words of a letter", 210, 94)), at), null);
  // Nor is the ground of a dialog a field.
  assert.equal(framed(draw([[100, 10, 400, 180, 120], [101, 11, 398, 178, 235]]), at), null);
});

test("a window that was still being blended in is no window with something laid over it", () => {
  const { dimmed, appeared } = require("../live/see-point-read"), box = [0, 0, W, H];
  const note = (more = []) => [[0, 0, W, H, 22], [30, 20, 600, 16, 33], ...word("Shopping", 60, 22, 220), ...word("milk", 60, 60, 200), ...word("bread", 60, 80, 200), ...more];
  // What lay behind: another window over the lower part, with words and lines of its own.
  const behind = [[0, 0, W, H, 20], [0, 90, W, 110, 215], [40, 100, 2, 90, 90], ...word("Dishes", 200, 130, 40)];
  const mix = (a, b, share) => ({ ...a, gray: a.gray.map((v, i) => Math.round(share * v + (1 - share) * b.gray[i])) });
  const now = draw(note()), back = draw(behind), first = mix(now, back, 0.85);
  assert.equal(dimmed(first, now, box), "dark");
  assert.equal(appeared(first, now, box), true);
  assert.equal(appeared(mix(now, back, 0.7), mix(now, back, 0.98), box), true);
  // A light window over a dark one.
  const page = draw(list(["Anna", "Bert", "Carl"])), dark = draw([[0, 0, W, H, 20]]);
  assert.equal(dimmed(mix(page, dark, 0.8), page, box), "light");
  assert.equal(appeared(mix(page, dark, 0.8), page, box), true);
  // Only the window itself was taken the second time.
  const part = { ...draw([]), w: 400 * 2, h: 100 * 2, x: 20, y: 10, gray: new Uint8Array(800 * 200) };
  for (let y = 0; y < 200; y++) for (let x = 0; x < 800; x++) part.gray[y * 800 + x] = now.gray[(y + 20) * W * 2 + x + 40];
  assert.equal(appeared(first, part, [20, 10, 400, 100]), true);
  // Something laid over it: a veil, a veil with a dialog, a dialog that was there first.
  const veil = (a, by) => ({ ...a, gray: a.gray.map((v) => Math.round(v * by)) });
  const over = (a, boxes) => { const d = draw([[0, 0, W, H, 1], ...boxes]); return { ...a, gray: a.gray.map((v, i) => (d.gray[i] === 1 ? v : d.gray[i])) }; };
  const dialog = [[200, 50, 240, 100, 235], ...word("Delete", 240, 80, 30)];
  assert.equal(dimmed(page, veil(page, 0.6), box), "dark");
  assert.equal(appeared(page, veil(page, 0.6), box), false);
  assert.equal(appeared(page, over(veil(page, 0.6), dialog), box), false);
  assert.equal(appeared(first, over(now, dialog), box), false);
  assert.equal(appeared(first, over(veil(now, 0.8), dialog), box), false);
  assert.equal(appeared(over(veil(page, 0.6), dialog), page, box), false);
  // Another text stands there by now, or a line more.
  assert.equal(appeared(first, draw(note(word("eggs", 60, 100, 200))), box), false);
  assert.equal(appeared(mix(draw([...note(), [0, 40, W, 160, 22], ...word("salt", 60, 60, 200)]), back, 0.85), now, box), false);
});

// Kept from a run: a text window that had just been brought to the front, every fourth
// point of the screen. The table behind it shone through its lower part.
test("the kept picture of a window that was brought to the front a moment ago", () => {
  const { dimmed, appeared } = require("../live/see-point-read"), box = [0, 0, 640, 520];
  const [first, later, now] = [
    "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",
  ].map((s) => ({ w: 160, h: 130, x: 0, y: 0, scale: 0.25, gray: require("node:zlib").inflateSync(Buffer.from(s, "base64")) }));
  assert.equal(dimmed(first, now, box), "dark");
  assert.equal(dimmed(later, now, box), false);
  assert.equal(appeared(first, now, box), true);
  assert.equal(appeared(now, first, box), false);
});
