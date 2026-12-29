"use strict";
// Another entry at the place of a press: "Yoga for two" where "Yoga" stood, and the other way round.
const test = require("node:test");
const assert = require("node:assert/strict");
const { sameName, renamed, says } = require("../live/see-pick");
const { mark, other } = require("../live/see-point-tap");

test("a line is the thing that is named, with no more words and no fewer", () => {
  for (const [line, name] of [["Yoga", "Yoga"], ["I Confirm l", "Confirm"], ["Delete", "Delete button of Ann"], ["Hall", "Hall room"], ["Starter:", "Starter line"]]) assert.equal(sameName(line, name), true, line);
  for (const [line, name] of [["Yoga for two", "Yoga"], ["Yoga", "Yoga for two"], ["Room 11", "Room 1"], ["Kayak", "Kayak 2"], ["Back, broken", "Back"], ["9:00 Yoga", "Yoga"]]) assert.equal(sameName(line, name), false, line);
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
const names = ["Choir", "Yoga", "Yoga for two", "Drums"], text = reader(names), p = { x: 46, y: 51 };
const page = (name) => menu(["Choir", name, "Drums"]);
test("more words at a place, or fewer, are another entry", async () => {
  assert.equal(await renamed({ text }, page("Yoga"), page("Yoga for two"), p), true);
  assert.equal(await renamed({ text }, page("Yoga for two"), page("Yoga"), p), true);
  assert.equal(await renamed({ text }, page("Yoga"), page("Yoga"), p), false);
  assert.equal(await renamed({ text: async () => "" }, page("Yoga"), page("Yoga for two"), p), false);
});
test("new words right beside the same letters hold a press back, a sign there doesn't", async () => {
  const one = page("Yoga"), at = { x: 34, y: 51 }, m = mark(one, at, [0, 0, 300, 140]), held = (two, read = text) => other(m, at, one, two, { read });
  assert.equal(await held(page("Yoga")), "");
  assert.equal(await held(page("Yoga for two")), "looks");
  // Something is drawn there and no word is read.
  assert.notEqual(await held(page("Yoga for two"), async () => ""), "looks");
});
test("a line that only begins with the name counts when it stood there in the model's picture", async () => {
  const point = (now) => ({ text, screen: async () => ({ box: [0, 0, 300, 140], scale: 1 }), shot: async () => now });
  const it = (was, now, name) => says(point(page(now)), p, name, undefined, { pic: page(now) }, null, was && page(was));
  assert.equal(await it("Yoga", "Yoga for two", "Yoga link"), false);
  assert.equal(await it("Yoga for two", "Yoga", "Yoga for two link"), false);
  assert.equal(await it("Yoga for two", "Yoga for two", "Yoga link"), true);
  assert.equal(await it("Choir", "Yoga", "Yoga link"), true);
  // Without that picture all is as before.
  assert.equal(await it(null, "Yoga for two", "Yoga link"), true);
});
