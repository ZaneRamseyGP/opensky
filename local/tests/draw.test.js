"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const draw = require("../live/draw");

test("words that ask for a mark on the screen, and words that only sound like it", () => {
  for (const q of ["circle the send button", "Can you draw an arrow to the search field?", "put a note next to Save that says press here", "point out the settings icon", "draw a box around the total", "highlight the total on my screen", "add a note on the screen"]) assert.deepEqual(draw.wants(q), { do: "draw" }, q);
  for (const q of ["show me how to turn on dark mode", "where do I change the font?", "where is the settings button?", "how do I use a layer mask in GIMP?"]) assert.deepEqual(draw.wants(q), { do: "draw", lesson: true }, q);
  for (const q of ["highlight the header row", "mark all as read", "draw a cat", "draw a circle in the document", "put a line under the title in my document", "circle back to Ann about the budget", "make a note to call Ann", "add a note to my shopping list", "show me my mail", "clear the screen", "make it red", ""]) assert.equal(draw.wants(q), null, q);
  // In a drawing program such words are work in there, except around its buttons.
  const front = { class: "gimp", title: "house.xcf" };
  assert.equal(draw.wants("draw a circle next to the house", { front }), null);
  assert.deepEqual(draw.wants("circle the brush icon", { front }), { do: "draw" });
});
test("what is drawn can be changed and cleared, and nothing else is", () => {
  const on = (q) => draw.wants(q, { shown: true });
  for (const q of ["clear the screen", "clear it", "Please remove the circle.", "take that away", "get rid of the arrows", "delete it"]) assert.deepEqual(on(q), { do: "clear" }, q);
  assert.deepEqual(on("make it red"), { do: "color", color: "red" });
  assert.deepEqual(on("change the note to say Press here first"), { do: "text", text: "Press here first" });
  for (const q of ["delete the mail from Sam", "clear my inbox", "remove the second row"]) assert.equal(on(q), null, q);
});
test("an answer is read line by line, and only whole shapes on the screen count", () => {
  const got = draw.read('say Press Settings, then turn on Dark mode.\n1 circle 100 50 200 40 "Open Settings" red\narrow 500 250 0 0\ncircle 5000 10 20 20\ncircle 10 10\nscript 1 2 3 4 "x"\nnote 10 20 30 40 "He said \\"hi\\""\nline 0 0 1000 500', 1000, 500);
  assert.equal(got.say, "Press Settings, then turn on Dark mode.");
  assert.deepEqual(got.shapes, [
    { kind: "circle", x: 0.1, y: 0.1, w: 0.2, h: 0.08, text: "Open Settings", n: 1, color: "red" }, { kind: "arrow", x: 0.5, y: 0.5, w: 0, h: 0 },
    { kind: "note", x: 0.01, y: 0.04, w: 0.03, h: 0.08, text: 'He said "hi"' }, { kind: "line", x: 0, y: 0, x2: 1, y2: 1 },
  ]);
  // A thing that is listed is named by its number, and then its place is exact.
  const things = [{ name: "Send", role: "button", box: [0.25, 0.5, 0.1, 0.04] }];
  assert.deepEqual(draw.read('circle #1 "Send" red\ncircle #9 "x"', 1000, 500, things).shapes, [{ kind: "circle", x: 0.25, y: 0.5, w: 0.1, h: 0.04, color: "red" }]);
  assert.equal(draw.read('note #1 "Send"', 1000, 500, things).shapes[0].text, "Send");
  assert.deepEqual(draw.read("highlight 1 1 1 1", 1000, 500).shapes, []);
  assert.deepEqual(draw.read("I can't see that.", 1000, 500), { say: "", shapes: [] });
  assert.ok(draw.read(Array(40).fill("circle 1 1 10 10").join("\n"), 1000, 500).shapes.length <= 12);
});
function rig(reply) {
  const drawn = [], layer = new draw.Layer(async () => ({ draw: async (s) => drawn.push(s), hide: () => drawn.push("hidden") }));
  const task = { turns: [], say: (text, more) => ({ text, ...more }) }, asked = [];
  // A picture that says how large it is: 1568 x 1013.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 1013 >> 8, 1013 & 255, 1568 >> 8, 1568 & 255, 1, 0, 0, 0, 0]);
  const tools = {
    layer, exec: async (file) => ({ stdout: file.endsWith("grim") ? jpeg : JSON.stringify([{ name: "eDP-1", focused: true, width: 3456, height: 2234, scale: 2 }]) }),
    cloud: { ready: () => reply !== null, ask: async (q) => (asked.push(q), reply) },
  };
  const act = (input, shown = layer.shown) => draw.act(task, draw.wants(input, { shown }), { input, signal: new AbortController().signal }, async () => ({ text: "other" }), tools);
  return { drawn, layer, asked, act };
}
test("one picture is looked at, the shape is drawn, recoloured and cleared", async () => {
  const r = rig('say There it is.\ncircle 784 506 100 40');
  assert.equal((await r.act("circle the send button")).text, "There it is.");
  assert.equal(r.asked.length, 1);
  assert.equal(r.asked[0].scope, "screen");
  assert.ok(Math.abs(r.drawn[0][0].x - 0.5) < 1e-9);
  assert.ok(r.layer.shown);
  await r.act("make it red");
  assert.equal(r.drawn[1][0].color, "red");
  await r.act("clear the screen");
  assert.equal(r.drawn.at(-1), "hidden");
  assert.equal(r.layer.shown, false);
  assert.equal(r.asked.length, 1);
});
test("what isn't there is only said, and without Claude the request goes on as before", async () => {
  const r = rig("say Open Layer, then Mask, then Add Layer Masks.");
  assert.match((await r.act("how do I use a layer mask in GIMP?")).text, /Add Layer Masks/);
  assert.equal(r.layer.shown, false);
  assert.equal((await rig(null).act("circle the send button")).text, "other");
  assert.equal((await rig("no idea").act("circle the send button")).text, "other");
});
test("a cell is as large as its words, a button as large as itself", () => {
  const out = require("node:child_process").execFileSync("/usr/bin/python3", ["-c", `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("p", sys.argv[1]); p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)
print(json.dumps([p.once([["Nora Lind", "table-cell", 100, 100, 300, 40], ["Nora Lind", "static", 110, 110, 60, 18], ["Send", "button", 10, 10, 80, 30], ["Send", "static", 30, 16, 40, 18], ["Send", "button", 400, 10, 80, 30]]), p.factor((20, 200, 1600, 1800), (10, 0, 800, 1000))]))`, require("node:path").join(__dirname, "../live/draw-places.py")], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), [[["Nora Lind", "table-cell", 110, 110, 60, 18], ["Send", "button", 10, 10, 80, 30], ["Send", "button", 400, 10, 80, 30]], 2]);
});
