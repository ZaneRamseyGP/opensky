"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const pace = require("../live/pace.js");
test("slower and faster are about how it works, not about what is on the screen", () => {
  for (const s of ["go slower", "slow down please", "Can you work a bit slower so I can follow?", "slower", "you're too fast for me", "move the mouse more slowly"]) assert.equal(pace.wants(s), "slower", s);
  for (const s of ["go faster", "normal speed", "speed up", "back to full speed please", "do it as fast as possible"]) assert.equal(pace.wants(s), "faster", s);
  for (const s of ["slow down the video", "play it slower", "make the animation faster", "why is my computer so slow?", "set the mouse speed to slow", "open the speed test"]) assert.equal(pace.wants(s), null, s);
});
test("the choice is kept, and the pointer then takes its way", async (t) => {
  const home = process.env.HOME, dir = fs.mkdtempSync(path.join(os.tmpdir(), "pace-"));
  process.env.HOME = dir;
  t.after(() => ((process.env.HOME = home), fs.rmSync(dir, { recursive: true })));
  assert.equal(pace.slow(performance.now() + 5000), false);
  pace.set(true);
  assert.equal(pace.slow(), true);
  assert.equal(pace.slow(performance.now() + 5000), true);
  pace.set(false);
  assert.equal(pace.slow(performance.now() + 5000), false);
  const way = pace.way({ x: 0, y: 0 }, { x: 100, y: 50 });
  assert.deepEqual(way.at(-1), { x: 100, y: 50 });
  assert.ok(way.every((p, i) => !i || p.x >= way[i - 1].x));
});
