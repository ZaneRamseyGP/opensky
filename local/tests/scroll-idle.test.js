"use strict";
// Local protocol simulations. Never launch a compositor or a real helper.
const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const { EventEmitter } = require("node:events");
const path = require("node:path");
const { observe } = require("../live/scroll");
process.env.XDG_RUNTIME_DIR = "/nonexistent/idle-test";
process.env.WAYLAND_DISPLAY = "test-only";

function setup(t) {
  const parent = new AbortController();
  const child = Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { writable: true }),
    stdout: new EventEmitter(),
    sent: [],
    pid: 123,
    kill(signal) {
      this.signalCode = signal;
      queueMicrotask(() => {
        this.emit("exit", null, signal);
        this.emit("close", null, signal);
      });
    },
  });
  child.stdin.write = (bytes, cb) => {
    child.sent.push(bytes);
    cb();
  };
  let time = 0;
  t.mock.method(performance, "now", () => time);
  const spawn = t.mock.method(cp, "spawn", (file, args, opts) => {
    assert.equal(file, path.join(__dirname, "../live/scroll/scroll-idle"));
    assert.deepEqual(args, []);
    assert.equal(opts.shell, false);
    assert.deepEqual(Object.keys(opts.env).sort(), [
      "WAYLAND_DISPLAY",
      "XDG_RUNTIME_DIR",
    ]);
    return child;
  });
  function data(bytes) {
    child.stdout.emit("data", Buffer.from(bytes));
  }
  function begin() {
    return observe(parent.signal);
  }
  async function ready() {
    const promise = begin();
    time += 161;
    data("R");
    const guard = await promise;
    assert(guard && !guard.signal.aborted);
    return guard;
  }
  t.after(() => parent.abort());
  return {
    child,
    parent,
    spawn,
    data,
    begin,
    ready,
    advance: (ms) => {
      time += ms;
    },
  };
}

test("already canceled never spawns", async (t) => {
  const f = setup(t);
  f.parent.abort();
  assert.equal(await f.begin(), null);
  assert.equal(f.spawn.mock.callCount(), 0);
});
for (const cmd of ["early", "duplicate", "exit", "abort", "startup timeout"]) {
  test("startup denied on " + cmd, async (t) => {
    const f = setup(t);
    const result = f.begin();
    if (cmd === "early") f.data("R");
    if (cmd === "duplicate") {
      f.advance(161);
      f.data("RR");
    }
    if (cmd === "abort") f.parent.abort();
    if (cmd === "exit") f.child.emit("exit", 0);
    if (cmd === "startup timeout") {
      f.advance(1401);
      f.data("R");
    }
    assert.equal(await result, null);
  });
}
test("requires one fresh reply each time, close is terminal", async (t) => {
  const f = setup(t);
  const g = await f.ready();
  for (let i = 0; i < 2; i++) {
    const pending = g.check();
    f.data("Y");
    assert.equal(await pending, true);
  }
  assert.deepEqual(f.child.sent, ["?", "?"]);
  await g.close();
  await g.close();
  assert(g.signal.aborted);
  assert.equal(await g.check(), false);
});
for (const cmd of ["exit", "eof", "pipe error", "unsolicited", "cap"]) {
  test("immediate loss on " + cmd, async (t) => {
    const f = setup(t);
    const g = await f.ready();
    if (cmd === "exit") f.child.emit("exit", 0);
    if (cmd === "eof") f.child.stdout.emit("end");
    if (cmd === "pipe error") f.child.stdin.emit("error", Error("closed"));
    if (cmd === "unsolicited") f.data("Y");
    if (cmd === "cap") {
      f.advance(45000);
      assert.equal(await g.check(), false);
    }
    assert(g.signal.aborted);
    assert.equal(await g.check(), false);
    await g.close();
  });
}
for (const cmd of [
  "abort",
  "pipeline",
  "timeout",
  "duplicate",
  "bad",
  "lost after ack",
]) {
  test("pending check fails on " + cmd, async (t) => {
    const f = setup(t);
    const g = await f.ready();
    const result = g.check();
    if (cmd === "abort") f.parent.abort();
    if (cmd === "pipeline") assert.equal(await g.check(), false);
    if (cmd === "timeout") {
      f.advance(301);
      f.data("Y");
    }
    if (cmd === "duplicate") f.data("YY");
    if (cmd === "bad") f.data("R");
    if (cmd === "lost after ack") {
      f.data("Y");
      f.child.stdout.emit("end");
    }
    assert.equal(await result, false);
    assert(g.signal.aborted);
    await g.close();
  });
}
