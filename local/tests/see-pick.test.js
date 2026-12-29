"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { matching, naming, added } = require("../live/see-pick");
const lines = (...all) => all.map((text) => ({ text, box: [0, 0, 10, 10] }));

test("an entry is found by its words, also where a letter is misread", () => {
  assert.deepEqual(matching(lines("Copy", "Move to Bin"), "Move to bin").map((l) => l.text), ["Move to Bin"]);
  assert.deepEqual(matching(lines("Copy", "De1ete a11"), "Delete all").map((l) => l.text), ["De1ete a11"]);
});
test("the word button behind the name does not hide it", () => {
  assert.deepEqual(matching(lines("Cancel", "Put on shift"), "Put on shift button").map((l) => l.text), ["Put on shift"]);
  assert.deepEqual(matching(lines("Tab", "Close tab"), "Close tab").map((l) => l.text), ["Close tab"]);
  assert.equal(matching(lines("Close"), "Close account").length, 0);
});
test("a name that is only alike is another entry", () => {
  assert.equal(matching(lines("Joe", "Joan"), "Jo").length, 0);
  assert.equal(matching(lines("Delete", "Delete all"), "Delete").length, 1);
  assert.equal(matching(lines("Open", "Open"), "Open").length, 2);
});
test("the kind of thing is no part of its name", () => {
  assert.equal(naming("the Save button"), "Save");
  assert.equal(naming("tick box of the Music"), "Music");
  assert.equal(naming("Reports folder in sidebar"), "Reports folder in sidebar");
});
test("a field took the text also when only its beginning was read", () => {
  const { partly } = require("../live/see-pick");
  assert.equal(partly("ph0ne01632", "01632960114"), true);
  assert.equal(partly("12", "1218"), false);
});

test("a letter that is misread is no reason to doubt a field, a figure is", () => {
  const { nearly } = require("../live/see-pick");
  assert.equal(nearly("pepped", "pepper"), true);
  assert.equal(nearly("namepear10sh0me", "pear10sb0me"), true);
  assert.equal(nearly("j0an", "j0hn"), false);
  assert.equal(nearly("81632960114", "01632960114"), false);
  assert.equal(nearly("pep", "pepper"), false);
});
// A field of 200 by 30 in the middle of a page, with this much drawn in it.
function field(bars, read) {
  const draw = ([X, Y, w, h]) => {
    const gray = new Uint8Array(w * h).fill(240);
    const put = (x, y, v) => x >= X && y >= Y && x < X + w && y < Y + h && (gray[(y - Y) * w + x - X] = v);
    for (let y = 200; y < 230; y++) for (let x = 200; x < 400; x++) put(x, y, y === 200 || y === 229 || x === 200 || x === 399 ? 90 : 255);
    for (let i = 0; i < bars; i++) for (let y = 208; y < 222; y++) for (const x of [0, 1, 4]) put(208 + i * 8 + x, y, 20);
    return { x: X, y: Y, w, h, scale: 1, gray, rgb: Uint8Array.from({ length: 3 * w * h }, (_, i) => gray[Math.floor(i / 3)]), time: 0 };
  };
  return { screen: async () => ({ box: [0, 0, 800, 600], scale: 1 }), shot: async (box) => draw(box), wait: async () => {}, text: read };
}
test("figures that are drawn but can't be read are no reason to look again, an empty field is", async () => {
  const { reads } = require("../live/see-pick");
  const none = async () => "";
  assert.equal(await reads(field(10, none), { x: 300, y: 215 }, "19/01/2027"), undefined);
  assert.equal(await reads(field(0, none), { x: 300, y: 215 }, "19/01/2027"), false);
  assert.equal(await reads(field(2, none), { x: 300, y: 215 }, "19/01/2027"), false);
  assert.equal(await reads(field(1, none), { x: 300, y: 215 }, "6"), undefined);
});

test("a list that lies over the page is told from one that pushes it down", () => {
  const { pushed } = require("../live/see-pick");
  // Bars of different widths at these heights stand for words.
  const page = (rows) => {
    const gray = new Uint8Array(400 * 400).fill(250);
    for (const [top, seed] of rows) for (let y = top; y < top + 12; y++) for (let x = 40; x < 200; x++) if ((x * seed) % 11 < 5) gray[y * 400 + x] = 30;
    return { x: 0, y: 0, w: 400, h: 400, scale: 1, gray };
  };
  const before = page([[50, 1], [100, 2], [150, 3]]);
  const p = { x: 120, y: 156 };
  assert.equal(pushed(before, page([[50, 1], [100, 7], [150, 8]]), p), false);
  assert.equal(pushed(before, page([[50, 1], [100, 7], [150, 2], [200, 3]]), p), true);
  assert.equal(pushed(before, page([[50, 1]]), p), true);
});
test("figures that are misread the first time are read once more as one line", async () => {
  const { reads } = require("../live/see-pick");
  // Words in the first way of reading, one line in the second.
  const tsv = (t) => ["5", "1", "1", "1", "1", "1", 30, 30, 60, 14, "95", t].join("\t");
  const two = (first, then) => async (_, __, how) => tsv(how?.mode === 7 ? then : first);
  assert.equal(await reads(field(2, two("14", "18")), { x: 300, y: 215 }, "18"), true);
  assert.equal(await reads(field(2, two("14", "14")), { x: 300, y: 215 }, "18"), false);
  assert.equal(await reads(field(10, two("19/01", "19/01/2027")), { x: 300, y: 215 }, "19/01/2027"), true);
});
test("what only got darker under a dialog is not what came up", () => {
  const { shaded } = require("../live/see-pick");
  const page = (seed, by) => ({ x: 0, y: 0, w: 200, h: 40, scale: 1, gray: Uint8Array.from({ length: 8000 }, (_, i) => ((((i % 200) * seed) % 11 < 5 && Math.floor(i / 200) > 9 && Math.floor(i / 200) < 24 ? 30 : 250) * by)) });
  assert.equal(shaded(page(3, 1), page(3, 0.8), [0, 0, 200, 40]), true);
  assert.equal(shaded(page(3, 1), page(3, 1), [0, 0, 200, 40]), false);
  // Other words stood there before, such as a menu. It lies under the veil all the same.
  assert.equal(shaded(page(3, 1), page(7, 0.8), [0, 0, 200, 40]), true);
  assert.equal(shaded(page(3, 0.8), page(7, 1), [0, 0, 200, 40]), false);
});
test("a table stands where it stood when only its cells say something else", () => {
  const { placed } = require("../live/see-pick");
  // Rows of 20 points with a number at the left and words in the column, moved up by "off" rows.
  const table = ({ off = 0, other = [], left = 0, tint = 0 } = {}) => {
    const p = { x: 0, y: 0, w: 600, h: 500, scale: 1, gray: new Uint8Array(300000).fill(250) };
    const word = (x, y, seed) => { for (let i = 0; i < 40; i++) if ((seed * 2654435761 >>> (i % 31)) & 1) for (let j = 0; j < 9; j++) p.gray[(y + j) * 600 + x + i] = 20; };
    for (let row = 0; row < 20; row++) {
      const y = 80 + row * 20;
      if (row === 9 && tint) for (let j = 0; j < 20; j++) p.gray.fill(250 - tint, (y - 5 + j) * 600, (y - 5 + j) * 600 + 62);
      word(12, y, row + off + 1);
      word(280 - left, y, other.includes(row) ? 900 + row : 100 + row + off);
    }
    return p;
  };
  const own = [0, 0, 600, 500], at = { x: 300, y: 265 };
  assert.equal(placed(table(), table(), own, at), true);
  // Something was written around it, and its row is marked now.
  assert.equal(placed(table(), table({ other: [7, 8, 9], tint: 60 }), own, at), true);
  // It was scrolled, down or to the side.
  assert.equal(placed(table(), table({ off: 3 }), own, at), false);
  assert.equal(placed(table(), table({ left: 45 }), own, at), false);
  assert.equal(placed(table(), null, own, at), false);
});
test("what the app itself shows is no new word in the window", async () => {
  const word = (n, x, y, text) => ["5", "1", "1", "1", n, "1", x, y, 60, 12, "95", text].join("\t");
  const pic = (shade) => ({ x: 0, y: 0, w: 200, h: 100 + 2 * shade, scale: 2, gray: new Uint8Array(200 * (100 + 2 * shade)) });
  const text = async (pgm) => (String(pgm.subarray(0, 12)).includes(" 100\n") ? word(1, 10, 10, "Note") : [word(1, 10, 10, "Note"), word(2, 10, 40, "Posted"), word(3, 100, 80, "Clicking")].join("\n"));
  assert.equal(await added({ text }, pic(0), pic(9), undefined), "Posted\nClicking");
  assert.equal(await added({ text }, pic(0), pic(9), undefined, [[45, 35, 40, 12]]), "Posted");
});

// A list of entries as bars, 27 high each; the lit one is dark with light letters. A bar for each
// letter, and the reader answers by how many there are.
function menu(rows, lit = -1, off = 0) {
  const w = 300, h = 140, gray = new Uint8Array(w * h).fill(240);
  rows.forEach((text, i) => {
    const top = 10 + 27 * i + off;
    for (let y = top; y < top + 27; y++) for (let x = 20; x < 280; x++) if (gray[y * w + x] !== undefined) gray[y * w + x] = i === lit ? 90 : 240;
    [...text].forEach((c, k) => c !== " " && [0, 1, 2].forEach((d) => { for (let y = top + 8; y < top + 20; y++) gray[y * w + 32 + k * 8 + d * 2] = i === lit ? 250 : 20; }));
  });
  for (let y = 0; y < h; y++) gray[y * w + 20] = 120;
  return { x: 0, y: 0, w, h, scale: 1, gray, rgb: Uint8Array.from({ length: 3 * w * h }, (_, i) => gray[Math.floor(i / 3)]), time: 0 };
}
// Every row that is all in the picture, by where its letters begin and end.
const reader = (names, sees = () => true) => async (pgm) => {
  const [head, W, H] = /^P5\n(\d+) (\d+)\n255\n/.exec(pgm.subarray(0, 40).toString("latin1")), at = (x, y) => pgm[head.length + y * W + x];
  const out = [];
  let from = -1;
  const dark = (y) => { let n = 0; for (let x = 0; x < W; x++) n += at(x, y) < 110; return n > 0 && n < W * 0.7; };
  for (let y = 0; y <= H; y++) {
    if (y < H && dark(y)) { if (from < 0) from = y; continue; }
    if (from >= 0 && y - from >= 11) {
      let a = W, b = -1;
      for (let x = 0; x < W; x++) if (at(x, from + 4) < 110) (a = Math.min(a, x)), (b = x);
      const zoom = (y - from) / 12, text = names.find((n) => Math.abs((n.length * 8 - 3) * zoom - (b - a + 1)) <= 3 * zoom);
      if (text && sees(text)) text.split(" ").reduce((k, word) => (out.push(["5", 1, out.length, 1, 1, 1, Math.round(a + k * 8 * zoom), from, Math.round((word.length * 8 - 3) * zoom), y - from, 95, word].join("\t")), k + word.length + 1), 0);
    }
    from = -1;
  }
  return out.join("\n");
};
test("the row under the pointer has to be the entry itself, not one that begins with its words", async () => {
  const { entry } = require("../live/see-pick"), names = ["Lent out", "Back", "Back, broken"], how = { read: reader(names) };
  const box = [32, 45, 29, 12], p = { x: 46, y: 51 };
  assert.equal(await entry(menu(names), p, box, "Back", how), true);
  assert.equal(await entry(menu(names, 1), p, box, "Back", how), true);
  // The list has moved on by one row, or by half of one.
  assert.equal(await entry(menu(names, 2, -27), p, box, "Back", how), false);
  assert.notEqual(await entry(menu(names, 1, 13), p, box, "Back", how), true);
  assert.equal(await entry(menu([]), p, box, "Back", how), null);
  // Only its first word is made out, and more is drawn behind it.
  const half = async (...a) => (await reader(names)(...a)).split("\n").filter((l) => !/broken/.test(l)).join("\n");
  assert.equal(await entry(menu(names, 2, -27), p, box, "Back", { read: half }), false);
});
test("a lit row that was not read is read by itself, and told when that fails too", async () => {
  const { missed } = require("../live/see-pick"), names = ["Lent out", "Back", "Back, broken"];
  const lines = [{ text: "Lent out", box: [32, 18, 61, 12] }, { text: "Back, broken", box: [32, 72, 93, 12] }];
  const room = [18, 8, 264, 86], column = [18, 200];
  const got = await missed(menu(names, 1), room, column, lines, { read: reader(names) });
  assert.deepEqual(got.lines.map((l) => l.text), ["Back"]);
  assert.equal(got.blank, false);
  assert.ok(Math.abs(got.lines[0].box[0] - 32) < 2 && Math.abs(got.lines[0].box[1] - 45) < 2);
  assert.equal((await missed(menu(names, 1), room, column, lines, { read: async () => "" })).blank, true);
  assert.deepEqual(await missed(menu(["Lent out", "", "Back, broken"]), room, column, lines, { read: reader(names) }), { lines: [], blank: false });
});
test("a list that shows another of its entries after the choice", async () => {
  const { shows } = require("../live/see-pick"), names = ["Rooms 2 to 4", "Room 1", "Room 11"], point = { text: reader([...names, "Lent out"]) };
  // The field stands in the second row, and shows this.
  const seen = (text) => shows(point, menu(["", text]), { x: 60, y: 51 }, "Room 1", names);
  assert.equal(await shows(point, menu(["", "Room 11"]), { x: 60, y: 51 }, "Room 1", names), "Room 11");
  assert.equal(await seen("Room 1"), "");
  assert.equal(await seen("Lent out"), "");
  assert.equal(await seen(""), "");
});
