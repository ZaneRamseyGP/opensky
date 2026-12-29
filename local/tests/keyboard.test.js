"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
test("only our own active window gets the keyboard, and only when nothing has it", () => {
  const code = `import sys; sys.path.insert(0, ${JSON.stringify(path.join(__dirname, "../live"))}); from keyboard import due
print([due(*a) for a in [(7, 1, 42, 42), (7, 0, 42, 42), (7, 7, 42, 42), (7, 9, 42, 42), (7, 1, 43, 42), (0, 1, 0, 42)]])`;
  assert.equal(execFileSync("/usr/bin/python3", ["-I", "-B", "-c", code], { encoding: "utf8" }).trim(), "[True, True, False, False, False, False]");
});
test("a letter typed at the bar goes into its field, also right after a finished request", () => {
  const { page } = require("../live/keyboard");
  const run = (o = {}, key = {}) => {
    let hear;
    const did = [], body = {}, input = { focus: () => did.push("focus") };
    const world = { mode: "idle", busy: false, voice: false, at: body, ...o };
    new Function("addEventListener", "document", "mode", "busy", "voice", "show", "input", `(${page})()`)((_, f) => (hear = f), { body, activeElement: world.at }, world.mode, world.busy, world.voice, (m) => did.push(m), input);
    hear({ isTrusted: true, key: "o", ...key });
    return did.join();
  };
  assert.equal(run(), "focus");
  assert.equal(run({ mode: "done" }), "idle,focus");
  for (const o of [{ at: {} }, { mode: "paused" }, { mode: "listening" }, { busy: true }, { voice: true }]) assert.equal(run(o), "");
  for (const k of [{ key: "Enter" }, { ctrlKey: true }, { isTrusted: false }]) assert.equal(run({}, k), "");
});
test("the watcher starts with the app, for the app's own windows", async () => {
  const { install } = require("../live/keyboard"), started = [];
  const on = () => {}, app = { on, whenReady: async () => {} };
  const launch = (...a) => (started.push(a), { on, stdin: { on } });
  install(app, { launch, env: { DISPLAY: ":0" }, platform: "linux" });
  install(app, { launch, env: {}, platform: "linux" });
  await new Promise((r) => setImmediate(r));
  assert.equal(started.length, 1);
  assert.equal(started[0][1].at(-1), String(process.pid));
});
