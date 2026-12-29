"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { center, exclusive, score } = require("./track-press");

test("require one exact foreground fullscreen native test client", () => {
  const win = {
    type: "con",
    pid: 21,
    name: "inert",
    focused: true,
    fullscreen_mode: 1,
    rect: { x: 0, y: 0, width: 1280, height: 800 },
  };
  const valid = (...nodes) =>
    exclusive(
      { nodes: [{ type: "output", nodes: [{ type: "workspace", nodes }] }] },
      21,
      "inert",
    );
  assert.ok(valid(win));
  assert.ok(!valid());
  assert.ok(!valid(win, { ...win, type: "floating_con" }));
  for (const patch of [
    { focused: false },
    { type: "floating_con" },
    { visible: false },
    { name: "changed" },
    { pid: 22 },
    { fullscreen_mode: 0 },
    { rect: { ...win.rect, width: 100 } },
  ])
    assert.ok(!valid({ ...win, ...patch }));
});

test("center uses raw tracking coordinates and rejects malformed or off-board observations", () => {
  assert.deepEqual(center([639, 401, 50, 50]), [664, 426]);
  for (const b of [
    null,
    [],
    [0, 0, 50, 50],
    [1040, 300, 50, 50],
    [1010, 780, 50, 50],
    [320, 220, 1, 1],
    [300, 0.5, 50, 50],
  ])
    assert.equal(center(b), null);
});
const scene = (at) => ({
  draw: at - 5,
  presented: at,
  observed: at + 9,
  sent: at + 12,
});
test("a miss never advances, and long unresolved time stays in the one-minute budget", () => {
  const result = score([
    { ...scene(100), pressed: 120, hit: true },
    { ...scene(150), pressed: 180, hit: false },
  ]);
  assert.equal(result.hits, 1);
  assert.equal(result.misses, 1);
  assert.equal(result.unresolved, 1);
  assert.equal(result.unresolvedTailMs, 59950);
  assert.equal(result.budgetMsPerHit, 60000);
  assert.equal(result.presentationToPressMs.p95, 30);
  assert.equal(result.presentationToHitMs.p95, 20);
  assert.equal(result.dispatchToGtkMs.p50, 8);
});
test("missed observations, late presses and an unpresented draw cannot earn a hit", () => {
  const silent = score([{ draw: 99, presented: 100 }]);
  assert.equal(silent.unresolvedTailMs, 60000);
  assert.equal(silent.noPressInBudget, 1);
  assert.equal(silent.presentationToHitMs, null);
  assert.equal(silent.budgetMsPerHit, null);
  const late = score([
    { ...scene(100), pressed: 60100, hit: true },
    { draw: 60101 },
  ]);
  assert.equal(late.targets, 1);
  assert.equal(late.hits, 0);
  assert.equal(late.latePresses, 1);
  assert.throws(() => score([]));
  assert.throws(() => score([{ ...scene(100), pressed: 105, hit: true }]));
});
