"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spot } = require("../live/placement");
const area = { x: 0, y: 0, width: 1200, height: 800 };
const size = { width: 300, height: 200 };
const box = (x, y, width = 100, height = 40) => ({ x, y, width, height });
const covers = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
test("Opensky's bar moves to a corner that hides nothing the step needs", () => {
  const to = spot(area, size, [box(950, 60)], [box(20, 20)]);
  assert.ok(to && !covers(to, box(950, 60)) && !covers(to, box(20, 20)));
  assert.ok(to.x >= 0 && to.y >= 0 && to.x + 300 <= 1200 && to.y + 200 <= 800);
});
test("it prefers hiding the fewest other controls and stays put when no place is free", () => {
  const need = [box(1000, 20), box(20, 20)];
  const rather = [box(500, 20), box(1000, 700), box(20, 700)];
  const to = spot(area, size, need, rather);
  assert.ok(to && !need.some((n) => covers(to, n)) && !rather.some((n) => covers(to, n)));
  assert.equal(spot(area, size, [box(0, 0, 1200, 800)], []), null);
});
