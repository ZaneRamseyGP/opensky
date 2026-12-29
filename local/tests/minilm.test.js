"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { EventEmitter, getEventListeners, once } = require("node:events");
const { PassThrough } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const { MiniLM } = require("../live/minilm");

const sentence = "A dog is asleep near the fireplace.";
const smoke = { skip: process.env.MINILM_SMOKE !== "1", timeout: 15000 };
const v = () => [3, 4, ...Array(382).fill(0)];
function stub(t) {
  const model = new MiniLM();
  const launches = [];
  model.launch = (bin, args, options) => {
    const proc = new EventEmitter();
    proc.stdin = new PassThrough();
    proc.stdout = new PassThrough();
    proc.kill = (signal) => (proc.signalCode = signal);
    proc.line = (data) => proc.stdout.write(JSON.stringify(data) + "\n");
    proc.ready = () => proc.line({ ready: true });
    proc.read = () => JSON.parse(proc.stdin.read().toString());
    launches.push({ proc, bin, args, options });
    return proc;
  };
  t.after(() => model.stop());
  return { model, launches };
}

test("invalid batches and cancelled requests never start a worker", async (t) => {
  const { model, launches } = stub(t);
  for (const input of [
    null, sentence, [], Array(1), [null], [{}], [0], [""], ["   "],
    ["one\nline"], ["\x00"], ["\u202e"], ["\ud800"], [sentence, "\r"],
    ["x".repeat(156)], Array(9).fill(sentence),
  ])
    assert.equal(await model.embed(input), null);
  assert.equal(await model.embed([sentence], AbortSignal.abort()), null);
  assert.equal(await model.embed([sentence], {}), null);
  assert.equal(launches.length, 0);
});

test("one private worker, one request at a time, bounded and normalized in input order", async (t) => {
  const { model, launches } = stub(t);
  const controller = new AbortController();
  const texts = [sentence, "x".repeat(155), ...Array(6).fill("A boat.")];
  const first = model.embed(texts, controller.signal);
  const { proc, bin, args, options } = launches[0];
  assert.equal(bin, "/usr/bin/bwrap");
  assert.equal(options.shell, false);
  assert.deepEqual(options.env, { PATH: "/usr/bin", LANG: "C.UTF-8" });
  assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
  for (const flag of ["--unshare-all", "--die-with-parent", "--new-session", "--clearenv"])
    assert.ok(args.includes(flag));
  assert.ok(!args.includes(sentence));
  const mount = args.indexOf("/model.gguf");
  assert.equal(args[mount - 2], "--ro-bind");
  assert.ok(args[mount - 1].endsWith("/decision-models/all-MiniLM-L6-v2-Q8_0.gguf"));
  assert.equal(args.at(-1), "--private-minilm");
  assert.equal(proc.stdin.read(), null);
  assert.equal(await model.embed([sentence]), null);
  proc.stdout.write('{"rea');
  proc.stdout.write('dy":true}\n');
  const { id, input } = proc.read();
  assert.deepEqual(input, texts);
  const vectors = texts.map(v);
  vectors[1][0] = -3;
  proc.line({ id, vectors });
  const result = await first;
  assert.equal(result.length, 8);
  assert.equal(result[0][0], 0.6);
  assert.equal(result[1][0], -0.6);
  assert.ok(result.every((vec) => vec.length === 384 && Math.hypot(...vec) === 1));
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  const next = model.embed([sentence]);
  controller.abort();
  const request = proc.read();
  assert.notEqual(request.id, id);
  proc.line({ id: request.id, vectors: [v()] });
  assert.equal((await next)[0][1], 0.8);
  assert.equal(launches.length, 1);
});

test("rejects bad frames, stale IDs, invalid shapes and non-finite vectors", async (t) => {
  const { model, launches } = stub(t);
  for (const reply of [
    (proc) => proc.stdout.write("garbage\n"),
    (proc) => proc.stdout.write("x".repeat(96 * 1024 + 1)),
    (proc) => proc.line({ ready: true }),
    (proc, id) => proc.line({ id: id + 1, vectors: [v()] }),
    (proc, id) => proc.line({ id, vectors: [v(), v()] }),
    (proc, id) => proc.line({ id, vectors: [v().slice(1)] }),
    (proc, id) => proc.line({ id, vectors: [Array(384).fill(0)] }),
    (proc, id) => proc.line({ id, vectors: [Array(384).fill("1")] }),
    (proc, id) => proc.line({ id, vectors: [[Infinity, ...v().slice(1)]] }),
    (proc, id) => proc.line({ id, vectors: [Array(384).fill(Number.MAX_VALUE)] }),
    (proc) => proc.emit("error", new Error("worker failed")),
    (proc) => proc.stdout.end(),
  ]) {
    const result = model.embed([sentence]);
    const { proc } = launches.at(-1);
    proc.ready();
    reply(proc, proc.read().id);
    assert.equal(await result, null);
    assert.equal(model.state, null);
    assert.equal(proc.signalCode, "SIGKILL");
  }
});

test("aborting startup or inference and repeated stop settle pending work", async (t) => {
  const { model, launches } = stub(t);
  for (const phase of ["startup", "embed", "stop"]) {
    const controller = new AbortController();
    const result = model.embed([sentence], controller.signal);
    const { proc } = launches.at(-1);
    if (phase !== "startup") proc.ready();
    if (phase === "stop") model.stop();
    else controller.abort();
    model.stop();
    assert.equal(await result, null);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.equal(proc.signalCode, "SIGKILL");
    assert.equal(model.state, null);
  }
});

test("only unused preparation can be released by its caller", async (t) => {
  const { model, launches } = stub(t);
  const release = model.prepare();
  model.prepare()();
  const first = launches[0].proc;
  assert.equal(model.state.proc, first);
  first.ready();
  release();
  assert.equal(model.state, null);
  const cancel = model.prepare();
  const result = model.embed([sentence]);
  const second = launches[1].proc;
  cancel();
  release();
  first.emit("exit", 0);
  second.ready();
  second.line({ id: second.read().id, vectors: [v()] });
  assert.equal((await result).length, 1);
});

test("launch failure and start, inference and idle deadlines all release the worker", async (t) => {
  const { model, launches } = stub(t);
  model.startMs = model.embedMs = model.idleMs = 10;
  assert.equal(await model.embed([sentence]), null);
  const request = model.embed([sentence]);
  launches[1].proc.ready();
  assert.equal(await request, null);
  const idle = model.embed([sentence]);
  const { proc } = launches[2];
  proc.ready();
  proc.line({ id: proc.read().id, vectors: [v()] });
  assert.ok(await idle);
  await delay(30);
  assert.equal(model.state, null);
  assert.equal(proc.signalCode, "SIGKILL");
  model.launch = () => {
    throw Error("unavailable");
  };
  assert.equal(await model.embed([sentence]), null);
  assert.doesNotThrow(() => model.prepare()());
});

// Opt in with MINILM_SMOKE=1. This uses only the fingerprint-checked GGUF
// in the worker's private bubblewrap namespace and synthetic inputs.
test("private CPU embeddings preserve semantic similarity and batch order", smoke, async (t) => {
  const model = new MiniLM();
  t.after(() => model.stop());
  const sentences = [
    sentence, "Her puppy naps by the fire.", "Wheat prices fell on Tuesday.",
    "Clouds floated past the hill.", "The chef is making lunch.",
    "The bicycle has red tires.", "The pilot reported a safe landing.", sentence,
  ];
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  const start = performance.now();
  const single = await model.embed([sentence]);
  const warm = performance.now();
  assert.equal(single?.length, 1);
  const batch = await model.embed(sentences);
  const done = performance.now();
  assert.equal(batch?.length, 8);
  for (const vec of batch) {
    assert.equal(vec.length, 384);
    assert.ok(Math.abs(1 - Math.hypot(...vec)) < 1e-10);
  }
  assert.ok(dot(single[0], batch[0]) > 0.999);
  assert.ok(dot(single[0], batch[7]) > 0.999);
  assert.ok(dot(batch[0], batch[1]) > dot(batch[0], batch[2]) + 0.2);
  t.diagnostic("Cold single " + (warm - start).toFixed(1) +
    " ms, warm batch of eight " + (done - warm).toFixed(1) + " ms");
  const child = model.state.proc;
  child.ref();
  const closed = once(child, "close");
  model.stop();
  await closed;
  assert.equal(model.state, null);
});

test("private startup rejects a mismatched model fingerprint", smoke, async (t) => {
  const model = new MiniLM();
  t.after(() => model.stop());
  const bridge = fs.readFileSync(require.resolve("../live/minilm"), "utf8");
  const pin = "263215c3cadd6e16740741a7624ab4cbb6c8e777688bd5331ecfbf5681c2f8ed";
  assert.ok(bridge.includes(pin));
  // Keep the real GGUF and bridge untouched. Pipe a read-only bridge copy to
  // the same sandbox, first with its normal digest and then with a wrong one.
  for (const expected of [pin, "0".repeat(64)]) {
    model.launch = (bin, args, options) => {
      const dest = args.indexOf("/bridge.js");
      assert.equal(args[dest - 2], "--ro-bind");
      args.splice(dest - 2, 2, "--ro-bind-data", "3");
      const child = spawn(bin, args, {
        ...options,
        stdio: [...options.stdio, "pipe"],
      });
      child.stdio[3].end(bridge.replace(pin, expected));
      return child;
    };
    const result = await model.embed([sentence]);
    if (expected === pin) assert.equal(result?.[0]?.length, 384);
    else {
      assert.equal(result, null);
      assert.equal(model.state, null);
    }
    model.stop();
  }
});
