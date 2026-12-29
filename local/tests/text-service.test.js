"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { TextService } = require("../live/models");
const rows = [{ role: "user", content: "simple synthetic question" }];
function setup(t, free = 50, plugged = () => false, covered = () => false) {
  const calls = [];
  function launch(file, args, options) {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      exitCode: null,
      signalCode: null,
      kill(s) {
        this.signalCode = s;
        this.emit("exit");
        this.stdout.end();
      },
    });
    const writes = [];
    proc.stdin.on("data", (line) => writes.push(JSON.parse(line)));
    const emit = (data) => proc.stdout.write(JSON.stringify(data) + "\n");
    calls.push({ file, args, options, proc, writes, emit });
    return proc;
  }
  const model = new TextService({
    launch,
    free: typeof free === "function" ? free : () => free,
    plugged,
    covered,
  });
  const signal = new AbortController().signal;
  const ask = (progress, token = signal) =>
    model.ask(rows, token, 64, progress);
  t.after(() => model.stop());
  return { calls, model, ask, signal };
}
test("reader preparation reserves no text and never stops a worker that accepted a question", async (t) => {
  const f = setup(t);
  const release = f.model.prepareReader();
  assert.equal(typeof release, "function");
  assert.equal(f.model.timer._idleTimeout, 20000);
  assert.deepEqual(f.calls[0].writes, []);
  assert.equal(f.model.prepareReader(), undefined);
  release();
  assert.equal(f.model.running, null);
  const next = f.model.prepareReader();
  const asking = f.ask();
  const { emit } = f.calls[1];
  next();
  assert(f.model.running);
  emit({ ready: true });
  emit({ id: 1, delta: "Done" });
  emit({ id: 1, done: true });
  assert.equal(await asking, "Done");
  next();
  assert(f.model.running);
  const limited = setup(t, 26);
  assert.equal(limited.model.prepareReader(), undefined);
  assert.equal(limited.calls.length, 0);
});
test("MLX worker uses local private pipes and reuses one process without retaining text", async (t) => {
  const f = setup(t);
  const progress = [];
  const first = f.ask((x) => progress.push(x));
  const { emit, writes, options, file, args } = f.calls[0];
  assert.match(file, /\/reason\.sh$/);
  assert.deepEqual(args, ["--pipe"]);
  assert.equal(options.shell, false);
  assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
  assert.deepEqual(writes, [{ id: 1, messages: rows, limit: 64 }]);
  assert.ok(
    !Object.keys(options.env).some((k) => /KEY|TOKEN|DISPLAY|PROXY/.test(k)),
  );
  emit({ ready: true });
  emit({ id: 1, delta: "An " });
  emit({ id: 1, delta: "answer." });
  emit({ id: 1, done: true, prompt_tokens: 30, completion_tokens: 5 });
  assert.equal(await first, "An answer.");
  assert.deepEqual(progress, ["An ", "An answer."]);
  assert.deepEqual(f.model.lastUsage, {
    prompt_tokens: 30,
    completion_tokens: 5,
  });
  const second = f.ask();
  emit({ id: 2, delta: "Next answer." });
  emit({ id: 2, done: true });
  assert.equal(await second, "Next answer.");
  assert.equal(f.calls.length, 1);
  assert.equal(f.model.running.jobs.size, 0);
});
test("cancel one user question, ignore late deltas and leave the next job intact", async (t) => {
  const f = setup(t),
    job = new AbortController();
  const progress = [];
  const first = f.ask((x) => progress.push(x), job.signal),
    second = f.ask();
  const { emit, writes } = f.calls[0];
  emit({ ready: true });
  emit({ id: 1, delta: "First" });
  job.abort();
  assert.deepEqual(writes.at(-1), { cancel: 1 });
  emit({ id: 1, delta: "Late" });
  emit({ id: 1, cancelled: true });
  emit({ id: 2, delta: "Second" });
  emit({ id: 2, done: true });
  await assert.rejects(first, /abort/i);
  assert.equal(await second, "Second");
  assert.deepEqual(progress, ["First"]);
});
test("exiting, malformed or stopped workers reject waiters and allow restart", async (t) => {
  const f = setup(t);
  let first = f.ask();
  f.calls[0].proc.emit("error", Error("internal detail"));
  await assert.rejects(first, /Local model stopped/);
  first = f.ask();
  f.calls[1].proc.stdout.write("bad frame\n");
  await assert.rejects(first, /Local model stopped/);
  first = f.ask();
  f.model.stop();
  await assert.rejects(first, /Local model stopped/);
  assert.equal(f.model.running, null);
  assert.equal(f.calls.length, 3);
});
test("no worker starts with insufficient memory or invalid input", async (t) => {
  const f = setup(t, 18);
  await assert.rejects(f.ask(), /free memory/);
  await assert.rejects(
    f.model.ask([{ role: "tool", content: "invalid" }], f.signal, 24),
    /Invalid/,
  );
  await assert.rejects(f.model.ask(rows, f.signal, 40000), /Invalid/);
  await assert.rejects(
    f.model.ask([{ role: "user", content: "x".repeat(155000) }], f.signal, 1),
    /shorten/,
  );
  assert.equal(f.calls.length, 0);
});
test("a used worker stays longer on mains power and yields to memory pressure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = (ms) => {
    for (; ms > 0; ms -= 30000) t.mock.timers.tick(30000);
  };
  let room = 40;
  let mains = true;
  const f = setup(
    t,
    () => room,
    () => mains,
  );
  async function answer(call, id) {
    const reply = f.ask();
    const { emit } = f.calls[call];
    emit({ ready: true });
    emit({ id, delta: "Done" });
    emit({ id, done: true });
    assert.equal(await reply, "Done");
  }
  await answer(0, 1);
  pass(570000);
  assert(f.model.running);
  pass(30000);
  assert.equal(f.model.running, null);
  await answer(1, 1);
  room = 8;
  pass(30000);
  assert.equal(f.model.running, null);
  room = 40;
  await answer(2, 1);
  mains = false;
  pass(90000);
  assert.equal(f.model.running, null);
  await answer(3, 1);
  pass(60000);
  assert(f.model.running);
  pass(30000);
  assert.equal(f.model.running, null);
});
test("while the cloud can answer, the local model never preloads and unloads within seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let online = true;
  const f = setup(t, 50, () => true, () => online);
  assert.equal(f.model.prepareReader(), undefined);
  assert.equal(f.calls.length, 0);
  const asking = f.ask();
  f.calls[0].emit({ ready: true });
  f.calls[0].emit({ id: 1, delta: "Done" });
  f.calls[0].emit({ id: 1, done: true });
  assert.equal(await asking, "Done");
  t.mock.timers.tick(20000);
  assert.equal(f.model.running, null);
  online = false;
  assert.equal(typeof f.model.prepareReader(), "function");
});
