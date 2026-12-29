"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Numbered } = require("../live/numbered");
const { Numbers } = require("../../app/controls/numbers");
const raw = { pid: 4242, address: "0xabc", at: [100, 50], size: [800, 600], class: "org.gnome.Notes", title: "Notes", mapped: true };
const button = (name, x, y, more) => ({ name, role: "button", box: [x, y, 100, 40], ...more });
function make({ controls = [button("Save", 200, 100), button("Send", 400, 100)], win = () => raw } = {}) {
  const at = { controls };
  const here = new Numbered({ monitor: async () => ({ x: 0, y: 0, width: 1000, height: 1000 }), query: async () => win(), snapshot: async () => ({ controls: at.controls }) });
  return { here, at };
}
const { signal } = new AbortController();

test("numbers list what can be pressed in the window in front", async () => {
  const { here } = make({ controls: [button("Save", 200, 100), button("Under", 400, 100, { covered: true }), button("Away", 990, 100)] });
  const items = await here.map(signal);
  assert.deepEqual(items.map((i) => [i.name, i.x, i.y]), [["Save", 250, 120]]);
});
test("Opensky's own window is never numbered", async () => {
  const { here } = make({ win: () => ({ ...raw, pid: process.pid }) });
  assert.deepEqual(await here.map(signal), []);
});
test("a control that moved, went or changed its name is never pressed", async () => {
  for (const later of [[button("Save", 230, 100)], [], [button("Delete", 200, 100)], [button("Save", 200, 100), button("Save", 200, 100)], [button("Save", 200, 100, { covered: true })]]) {
    const { here, at } = make();
    const [save] = await here.map(signal);
    at.controls = later;
    await assert.rejects(here.select(save, signal), /target changed/);
  }
});
test("another window in front stops the press", async () => {
  let now = raw;
  const { here } = make({ win: () => now });
  const [save] = await here.map(signal);
  now = { ...raw, address: "0xdef" };
  await assert.rejects(here.select(save, signal), /target changed/);
});
test("a button named in full is found, and two alike are not", async () => {
  const { here, at } = make();
  assert.deepEqual(await here.find({ label: "send" }, signal), { x: 450, y: 120 });
  assert.deepEqual(await here.find({ label: "Save button" }, signal), { x: 250, y: 120 });
  assert.equal(await here.find({ label: "Print" }, signal), null);
  at.controls = [button("Save", 200, 100), button("Save", 400, 100)];
  assert.equal(await here.find({ label: "Save" }, signal), null);
});
test("show numbers, then click 2 presses the second one once", async () => {
  const { here } = make();
  const clicks = [], shown = [];
  const numbers = new Numbers({
    guard: { signal, access: { close() {} }, map: () => here.map(signal), select: (item) => here.select(item, signal) },
    size: () => ({ width: 1000, height: 1000 }),
    show: (points) => shown.push(points.length),
    hide() {},
    click: async (step) => clicks.push(step),
  });
  assert.match(await numbers.run("show"), /click 1/);
  assert.deepEqual(shown, [2]);
  assert.equal(await numbers.run(2), "Done");
  assert.deepEqual(clicks, [{ action: "click", x: 450, y: 120 }]);
  assert.match(await numbers.run(1), /No matching number/);
  assert.equal(clicks.length, 1);
});
