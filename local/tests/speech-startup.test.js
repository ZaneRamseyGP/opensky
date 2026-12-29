"use strict";
// Only injected fetch functions. No microphone, model, or network required.
const test = require("node:test");
const assert = require("node:assert/strict");
const { startup, Voice } = require("../live/voice");
const origin = "http://127.0.0.1:8178";
const health = origin + "/health";
const inference = origin + "/inference";
const ok = () => ({ ok: true, json: async () => ({ status: "ok" }) });
const calls = [];
const api = { usePackagedWhisper: (value) => calls.push(value) };
function use(port) {
  process.env.OPENSKY_WHISPER_PORT = port;
  process.env.OPENSKY_STARTING_SPEECH = "1";
  startup(api);
  assert.equal(process.env.OPENSKY_STARTING_SPEECH, undefined);
}
function client(request) {
  return new Voice(() => {}, {
    request,
    spawnProcess() { throw Error("Do not start a microphone in this test."); },
  });
}
function session() {
  return { url: inference, abort: new AbortController() };
}

test("only the supervised speech port installs the cold-load gate", () => {
  delete process.env.OPENSKY_STARTING_SPEECH;
  process.env.OPENSKY_WHISPER_PORT = "8178";
  startup(api);
  use("18178");
  assert.deepEqual(calls, []);
});

test("a late healthy response cannot revive a stopped cold clip", async () => {
  calls.length = 0;
  use("8178");
  assert.equal(calls.length, 1);
  const worker = calls[0];
  let release;
  const stages = [];
  const voice = client((url, opts) => {
    stages.push(url);
    assert.equal(opts.redirect, "error");
    assert.equal(opts.body, undefined);
    return new Promise((resolve) => {release = () => resolve(ok());});
  });
  const s = session();
  const result = voice.decode(s, Buffer.alloc(32));
  s.abort.abort();
  release();
  assert.equal(await result, null);
  assert.deepEqual(stages, [health]);
  assert.deepEqual(calls, [worker]);

  const early = new AbortController();
  const next = voice.decode(session(), Buffer.alloc(32), early.signal);
  early.abort();
  release();
  assert.equal(await next, null);
  assert.deepEqual(stages, [health, health]);
  assert.deepEqual(calls, [worker]);
  // Failed probes never release an audio body or silently install a server.
  for (const response of [
    { ok: false },
    { ok: true, json: async () => ({ status: "loading" }) },
    { ok: true, json: async () => { throw Error(); } },
  ]) {
    const v = client(async (url) => { stages.push(url); return response; });
    assert.equal(await v.decode(session(), Buffer.alloc(32)), null);
    assert.equal(stages.at(-1), health);
    assert.deepEqual(calls, [worker]);
  }
  assert.ok(stages.every(url => url === health));

  const active = client(async (url, options) => {
    stages.push(url);
    if (url === health) return ok();
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    return { ok: true, json: async () => ({ text: "sample" }) };
  });
  assert.equal(await active.decode(session(), Buffer.alloc(32)), "sample");
  assert.deepEqual(stages.slice(-2), [health, inference]);
  assert.deepEqual(calls, [worker, null]);
  assert.equal(await active.decode(session(), Buffer.alloc(32)), "sample");
  assert.deepEqual(stages.slice(-2), [inference, inference]);
});

test("the stock voice hook returns only a healthy fixed local endpoint", async (t) => {
  calls.length = 0;
  use("8178");
  const worker = calls[0];
  const req = t.mock.method(globalThis, "fetch", async () => ({ ok: false }));
  await assert.rejects(worker.start());
  assert.deepEqual(calls, [worker]);
  req.mock.mockImplementation(async () => ok());
  assert.equal(await worker.start(), origin);
  assert.deepEqual(calls, [worker, null]);
  for (const call of req.mock.calls) {
    const [url, options] = call.arguments;
    assert.equal(url, health);
    assert.equal(options.redirect, "error");
    assert.equal(options.body, undefined);
  }
});
