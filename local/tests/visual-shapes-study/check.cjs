"use strict";
const { locate, request } = require("../../live/visual-shapes");
let hits = 0,
  absent = 0,
  misses = 0,
  wrong = 0,
  count = 0;
const times = [];
for (const c of require("./cases.cjs")()) {
  const t = performance.now();
  const p = locate(c, request(c.prompt));
  const ms = performance.now() - t;
  times.push(ms);
  count++;
  if (!c.expected && !p) absent++;
  else if (
    !!c.expected &&
    p &&
    Math.abs(p.x - c.expected[0]) <= 2 &&
    Math.abs(p.y - c.expected[1]) <= 2
  )
    hits++;
  else {
    if (p) wrong++;
    else misses++;
    console.log(
      c.id,
      c.prompt,
      c.width,
      c.height,
      "target",
      c.expected,
      "returned",
      p,
    );
  }
}
console.log({
  count,
  hits,
  absent,
  misses,
  wrong,
  ms: times.sort((a, b) => a - b)[Math.floor(count * 0.5)],
  p95: times[Math.floor(count * 0.95)],
});
if (wrong || misses) process.exitCode = 1;
