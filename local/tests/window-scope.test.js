"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { current, same } = require("../live/window-scope");
const client = (o = {}) => ({
  address: "0x1", pid: 50, at: [10, 42], size: [800, 1000], mapped: true,
  hidden: false, floating: false, pinned: false, fullscreen: 0,
  workspace: { id: 1 }, title: "private title", ...o,
});
function desk({ active = client(), others = [], monitor = {}, layers = [], count = 0 } = {}) {
  const info = {
    activewindow: active,
    clients: [active, ...others],
    layers: { "eDP-1": { levels: { 0: [], 1: [], 2: [], 3: layers } } },
    monitors: [{ x: 0, y: 0, width: 3456, height: 2234, scale: 2, transform: 0, activeWorkspace: { id: 1 }, ...monitor }],
  };
  return current(undefined, async (k) => info[k], async () => count);
}
const float = (o) => client({ address: "0x2", pid: 60, floating: true, ...o });
const toast = { namespace: "omarchy-notifications", x: 600, y: 0, w: 579, h: 1117 };
test("a tiled window is sent alone, without its title", async () => {
  const s = await desk({ others: [client({ address: "0x3", at: [820, 42] })] });
  assert.deepEqual(s.rect, { x: 10, y: 42, width: 800, height: 1000 });
  assert.deepEqual(s.covers, []);
  assert(!JSON.stringify(s).includes("private"));
  assert(same(s, await desk({ others: [client({ address: "0x3", at: [820, 42] })] })));
});
test("floating windows, menus and visible notifications over it are covered", async () => {
  const s = await desk({ others: [float({ at: [100, 100], size: [200, 200] })], layers: [toast], count: 1 });
  assert.equal(s.covers.length, 2);
  assert.equal((await desk({ layers: [toast] })).covers.length, 0);
  assert.equal((await desk({ layers: [toast], count: -1 })).covers.length, 1);
  assert.equal((await desk({ layers: [{ ...toast, namespace: "launcher" }] })).covers.length, 1);
});
test("an uncertain window order, display or window is refused", async () => {
  const over = float({ at: [100, 100], size: [200, 200] });
  for (const options of [
    { active: client({ floating: true }), others: [over] },
    { active: client({ fullscreen: 2 }), others: [over] },
    { others: [client({ address: "0x4" })] },
    { monitor: { transform: 1 } },
    { monitor: { specialWorkspace: { id: -98 } } },
    { active: client({ pid: process.pid }) },
    { active: client({ hidden: true }) },
    { active: client({ workspace: { id: 2 } }) },
    { active: {} },
    { others: [float({ at: [1] })] },
  ])
    assert.equal(await desk(options), null, JSON.stringify(options));
  assert.equal(same(null, null), false);
});
