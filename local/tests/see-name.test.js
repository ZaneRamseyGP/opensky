"use strict";
// The row that a step names, and the row that its place is in (see-name.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { elsewhere, rowOf } = require("../live/see-name");

const W = 640, H = 400, scale = 2, room = [0, 0, W, H];
// Words are drawn as upright and level strokes, and read back by where they were drawn.
function window(items) {
  const w = W * scale, h = H * scale, rgb = Buffer.alloc(w * h * 3, 250), gray = new Uint8Array(w * h).fill(250);
  const fill = ([x, y, u, v], c) => { for (let j = Math.round(y * scale); j < (y + v) * scale; j++) for (let i = Math.round(x * scale); i < (x + u) * scale; i++) (gray[j * w + i] = c), rgb.fill(c, 3 * (j * w + i), 3 * (j * w + i) + 3); };
  const words = [];
  for (const [kind, t, x, y] of items) {
    if (kind === "button") { fill([x - 9, y - 13, t.length * 8 + 18, 26], 120); fill([x - 8, y - 12, t.length * 8 + 16, 24], 235); }
    if (kind === "bin") { fill([x - 6, y - 5, 12, 2], 30); fill([x - 4, y - 2, 2, 8], 30); fill([x + 2, y - 2, 2, 8], 30); fill([x - 4, y + 6, 8, 2], 30); continue; }
    [...t].forEach((l, i) => l !== " " && (fill([x + i * 8, y - 5, 1.5, 10], 30), l.charCodeAt(0) & 1 && fill([x + i * 8, y + 3.5, 6, 1.5], 30)));
    words.push({ t, box: [x, y - 5, t.length * 8, 10] });
  }
  return { pic: { w, h, rgb, gray, scale, x: 0, y: 0, time: 0 }, words, items };
}
const S = require("../live/see-point-read"), P = require("../live/see-pick");
// What the reader would say of a part of the picture: the words that are drawn in it.
async function ask({ pic, words }, what, p, misread = {}, bars) {
  const crop = S.words, text = async () => "";
  S.words = async (_, { box: [x, y, w, h] }) => words.filter(({ box: b }) => b[0] >= x - 2 && b[1] >= y - 2 && b[0] + b[2] <= x + w + 2 && b[1] + b[3] <= y + h + 2).map(({ t, box }) => ({ text: misread[t] ?? t, box }));
  const line = S.line;
  S.line = async (_, box, o) => (await S.words(_, { box, ...o }))[0] ?? null;
  try { return await elsewhere({ text }, pic, p, what, { room, bars }); } finally { (S.words = crop), (S.line = line); }
}
const names = ["North valve", "Roof valve", "Yard pump", "Barn pump"], Y = (i) => 60 + 62 * i;
const list = (rows = names, { label = "Switch on", two, head = [] } = {}) => window([...head, ...rows.flatMap((n, i) => [["text", n, 20, Y(i) - (two ? 11 : 0)], ...(two ? [["text", "by the wall", 20, Y(i) + 11]] : []), label === "bin" ? ["bin", "", 560, Y(i)] : ["button", label, 540, Y(i)]])]);
const at = (i) => ({ x: 560, y: Y(i) });

test("the row that a step names", () => {
  for (const [what, name] of [["Switch on of Roof valve", "roof valve"], ["Switch on button of the Roof valve row", "roof valve"], ["Delete button in the Roof valve row", "roof valve"], ["Choose button for Thursday", "thursday"], ["Edit button of row Ann", "ann"], ["Edit button of Ann, second one", "ann"], ["Save", ""], ["Book in button", ""], ["Archive in sidebar", ""], ["Switch on of A", ""], ["15:20 Dentist entry on 14 January", ""]]) assert.equal(rowOf(what), name, what);
});
test("the place of another row is noticed when the named one is there with the same button", async () => {
  for (const two of [false, true]) {
    assert.match((await ask(list(names, { two }), "Switch on of Roof valve", at(2)))?.text ?? "", /^Yard pump/);
    for (const i of [0, 1, 2, 3]) assert.equal(await ask(list(names, { two }), `Switch on of ${names[i]}`, at(i)), null, names[i]);
  }
  // A sign without words: the same drawing stands in the other row.
  assert.match((await ask(list(names, { label: "bin" }), "Bin button of Roof valve", at(2)))?.text ?? "", /^Yard pump/);
  assert.equal(await ask(list(names, { label: "bin" }), "Bin button of Roof valve", at(1)), null);
  // The named one is on already, and its button says so.
  const done = window([["text", "Roof valve", 20, Y(1)], ["button", "Is on", 548, Y(1)], ["text", "Yard pump", 20, Y(2)], ["button", "Switch on", 540, Y(2)]]);
  assert.match((await ask(done, "Switch on of Roof valve", at(2)))?.text ?? "", /^Yard pump/);
  // A number with another digit is another one.
  const rooms = ["Room 1201", "Room 1202", "Room 1203"];
  assert.match((await ask(list(rooms), "Switch on of Room 1202", at(0)))?.text ?? "", /^Room 1201/);
});
test("the name in our own bar over the window is no second place", async () => {
  const bar = [["text", "Clicking Switch on of Roof valve", 200, 14]], what = "Switch on of Roof valve";
  assert.match((await ask(list(names, { head: bar }), what, at(2), {}, [[180, 0, 300, 28]]))?.text ?? "", /^Yard pump/);
  // A heading of the window itself counts.
  assert.equal(await ask(list(names, { head: bar }), what, at(2)), null);
  // Nor does it make the place of another row the right one.
  assert.match((await ask(window([...list().items, ["text", "Clicking Switch on of Roof valve", 200, Y(2)]]), what, at(2), {}, [[190, Y(2) - 12, 280, 24]]))?.text ?? "", /^Yard pump/);
});
test("where it isn't clear the place counts, as before", async () => {
  const what = "Switch on of Roof valve";
  // Read wrong at its own place, or nowhere to be read.
  assert.equal(await ask(list(), what, at(1), { "Roof valve": "Roof va1ue" }), null);
  assert.equal(await ask(list(), what, at(1), { "Roof valve": "Ruuf uaiva" }), null);
  assert.equal(await ask(list(), what, at(1), { "Roof valve": "" }), null);
  // The model has it shorter, longer or in other words.
  assert.equal(await ask(list(), "Switch on of Roof", at(1)), null);
  assert.equal(await ask(list(), "Switch on of the valve", at(1)), null);
  assert.equal(await ask(list(), "Switch on of Roof valve at the top", at(1)), null);
  assert.equal(await ask(list(), "Switch on of the water", at(2)), null);
  // Only in a heading, or in a heading and in a row.
  const head = [["text", "Roof valve", 20, 14]];
  assert.equal(await ask(list(["North valve", "Tower pump", "Yard pump"], { head }), what, at(2)), null);
  assert.equal(await ask(list(names, { head }), what, at(2)), null);
  // Twice, or where no button stands.
  assert.equal(await ask(list(["Roof valve", "Roof valve", "Yard pump"]), what, at(2)), null);
  const bare = window([["text", "Roof valve", 20, Y(1)], ["text", "Closed today", 540, Y(1)], ["text", "Yard pump", 20, Y(2)], ["button", "Switch on", 540, Y(2)]]);
  assert.equal(await ask(bare, what, at(2)), null);
  // No row is named.
  assert.equal(await ask(list(), "Switch on", at(2)), null);
});
