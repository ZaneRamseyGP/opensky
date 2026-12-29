"use strict";
// Compare fresh reads with hyprctl inside a closed, inert session only.
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const fs = require("node:fs");
const { read, endpoint } = require("../live/hypr-info");
assert.equal(process.env.HOME, "/sandbox");
assert.equal(process.env.XDG_RUNTIME_DIR, "/run/w");
assert.ok(
  fs.existsSync("/check/inner.sh") &&
    !fs.existsSync("/run/user") &&
    !fs.existsSync("/home"),
);
assert.ok(endpoint(process.env));
(async () => {
  const results = {};
  const median = (s) =>
    +s.sort((a, b) => a - b)[Math.floor(s.length / 2)].toFixed(3);
  for (const field of [
    "monitors",
    "workspaces",
    "activewindow",
    "clients",
    "layers",
    "cursorpos",
  ]) {
    const a = [],
      b = [];
    for (let i = 0; i < 15; i++) {
      const start = performance.now();
      const reference = JSON.parse(
        (await run("/usr/bin/hyprctl", ["-j", field], { timeout: 1200 }))
          .stdout,
      );
      const mid = performance.now();
      const actual = await read(field);
      const done = performance.now();
      // Current hardware metadata (e.g. monitor render time) may vary.
      if (field === "monitors") {
        for (const prop of [
          "id",
          "name",
          "scale",
          "x",
          "y",
          "width",
          "height",
          "transform",
          "focused",
        ])
          assert.deepEqual(
            actual.map((row) => row[prop]),
            reference.map((row) => row[prop]),
          );
      } else assert.deepEqual(actual, reference);
      a.push(mid - start);
      b.push(done - mid);
    }
    results[field] = { cli: median(a), ipc: median(b) };
  }
  console.log("FRAME_INFO", JSON.stringify(results));
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
