"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const { EventEmitter } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { D1 } = require("../live/d1");

const example = {
  site: "Test page",
  goal: "Find train directions",
  previous: ["Visit"],
  links: ["Artists", "Getting here", "Hours"],
};
function lab(t) {
  const d = new D1({ root: "/mock-app" }),
    servers = [];
  t.after(() => d.stop());
  d.launch = (command, args, options) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      requests: [],
      command,
      args,
      options,
      send(o) {
        this.stdout.write(JSON.stringify(o) + "\n");
      },
      kill(sig) {
        this.signalCode = sig;
        this.emit("exit", null, sig);
      },
    });
    child.stdin.on("data", (chunk) => child.requests.push(JSON.parse(chunk)));
    servers.push(child);
    return child;
  };
  return { d, servers };
}
test("uses only the isolated worker and waits for readiness before posting the frozen schema", async (t) => {
  const { d, servers } = lab(t);
  const result = d.ask(example);
  const c = servers[0];
  assert.equal(c.command, "/usr/bin/bwrap");
  for (const f of [
    "--unshare-all",
    "--die-with-parent",
    "--clearenv",
    "--new-session",
    "/mock-app/decision-models/d1-2B-Q8_0.gguf",
    "--private-d1",
  ])
    assert.ok(c.args.includes(f), f);
  assert.equal(c.options.shell, false);
  assert.deepEqual(c.options.stdio, ["pipe", "pipe", "ignore"]);
  assert.deepEqual(Object.keys(c.options.env).sort(), ["LANG", "PATH"]);
  assert.ok(!c.args.includes("--dev-bind"));
  assert.ok(!c.args.some((s) => s.includes("/dev/dri")));
  assert.ok(!c.args.includes("/dev/input") && !c.args.includes("/run/user"));
  assert.ok(!c.args.join(" ").includes(example.goal));
  assert.equal(c.requests.length, 0);
  c.stdout.write('{"rea');
  c.stdout.write('dy":true}\n');
  const { id, payload } = c.requests[0];
  assert.deepEqual(payload.state, {
    site: example.site,
    goal: example.goal,
    previous: example.previous,
  });
  assert.equal(payload.questions.next.type, "choice");
  assert.match(payload.questions.next.instructions, /ambiguous, select X/);
  assert.deepEqual(payload.questions.next.criteria, {
    A: "Artists",
    B: "Getting here",
    C: "Hours",
    X: "No relevant link or ambiguous choice. Do not click.",
  });
  c.send({ id, choice: "B", confidence: 0.8323, extra: "ignored" });
  assert.deepEqual(await result, { choice: "B", confidence: 0.8323 });
  const other = d.ask({ ...example, links: { A: "North", B: "South" } });
  assert.equal(servers.length, 1);
  assert.notEqual(c.requests[1].id, id);
  c.send({ id: c.requests[1].id, choice: "X", confidence: 0 });
  assert.deepEqual(await other, { choice: "X", confidence: 0 });
});
test("invalid or oversized input and aborted starts never launch", async (t) => {
  const { d, servers } = lab(t);
  const cancelled = AbortSignal.abort();
  assert.equal(await d.ask(example, cancelled), null);
  for (const change of [
    { site: "" },
    { goal: "\x00" },
    { goal: "a".repeat(501) },
    { previous: Array(9).fill("prev") },
    { links: [] },
    { links: [, "second"] },
    { links: { X: "claimed" } },
    { links: ["yes", " Yes "] },
    { links: ["one", null] },
    { links: Array.from({ length: 17 }, (_, i) => String(i)) },
    { links: Array.from({ length: 16 }, (_, i) => "試".repeat(90) + i) },
  ]) {
    assert.equal(await d.ask({ ...example, ...change }), null);
  }
  assert.equal(servers.length, 0);
});
test("late results after cancellation cannot fulfill the next request", async (t) => {
  const { d, servers } = lab(t);
  const ac = new AbortController();
  const old = d.ask(example, ac.signal);
  servers[0].send({ ready: true });
  const oldID = servers[0].requests[0].id;
  assert.equal(await d.ask(example), null);
  ac.abort();
  assert.equal(await old, null);
  assert.equal(servers[0].signalCode, "SIGKILL");
  const current = d.ask(example);
  servers[1].send({ ready: true });
  servers[0].send({ id: oldID, choice: "A", confidence: 1 });
  servers[1].send({
    id: servers[1].requests[0].id,
    choice: "B",
    confidence: 0.75,
  });
  assert.deepEqual(await current, { choice: "B", confidence: 0.75 });
});
test("rejects fabricated options, stale IDs, corrupted output and invalid confidence", async (t) => {
  const { d, servers } = lab(t);
  for (const data of [
    { choice: "D" },
    { choice: "A, B" },
    { confidence: -1 },
    { confidence: "1" },
    { confidence: 1.1 },
    { id: 0 },
    null,
    "invalid",
  ]) {
    const job = d.ask(example);
    const c = servers.at(-1);
    c.send({ ready: true });
    if (data === null) c.stdout.write("a".repeat(513));
    else if (data === "invalid") c.stdout.write("not json\n");
    else
      c.send({ id: c.requests[0].id, choice: "A", confidence: 0.5, ...data });
    assert.equal(await job, null);
    assert.equal(c.signalCode, "SIGKILL");
  }
});
test("startup failure, abort during startup and explicit stop release jobs", async (t) => {
  const { d, servers } = lab(t);
  const missing = d.ask(example);
  servers[0].emit("error", new Error("unavailable"));
  assert.equal(await missing, null);
  const ac = new AbortController();
  const aborted = d.ask(example, ac.signal);
  ac.abort();
  assert.equal(await aborted, null);
  assert.equal(servers[1].requests.length, 0);
  const interrupted = d.ask(example);
  d.stop();
  d.stop();
  assert.equal(await interrupted, null);
  d.launch = () => {
    throw Error("No sandbox");
  };
  assert.equal(await d.ask(example), null);
});
test("startup deadline, request deadline and idle shutdown terminate the worker", async (t) => {
  const { d, servers } = lab(t);
  d.startMs = d.askMs = d.idleMs = 15;
  assert.equal(await d.ask(example), null);
  const late = d.ask(example);
  servers[1].send({ ready: true });
  assert.equal(await late, null);
  const good = d.ask(example);
  servers[2].send({ ready: true });
  servers[2].send({
    id: servers[2].requests[0].id,
    choice: "A",
    confidence: 1,
  });
  assert.deepEqual(await good, { choice: "A", confidence: 1 });
  await wait(40);
  assert.ok(servers.every((c) => c.signalCode === "SIGKILL"));
  assert.equal(d.state, null);
});

function preparation(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  return { ...lab(t), tick: (n) => t.mock.timers.tick(n) };
}
test("preparing an unused decision worker sends nothing and expires from launch", (t) => {
  const { d, servers, tick } = preparation(t);
  const release = d.prepare();
  const c = servers[0];
  assert.equal(typeof release, "function");
  assert.equal(c.command, "/usr/bin/bwrap");
  assert.ok(c.args.includes("--unshare-all"));
  assert.ok(!c.args.includes("--dev-bind"));
  assert.ok(!c.args.includes("/dev/dri"));
  tick(7500);
  c.send({ ready: true });
  d.prepare()();
  assert.equal(servers.length, 1);
  tick(12499);
  assert.equal(c.signalCode, undefined);
  tick(1);
  assert.equal(c.signalCode, "SIGKILL");
  assert.deepEqual(c.requests, []);
  assert.equal(d.state, null);
  release();
});
test("an early request adopts the warm-up without extending its startup deadline", async (t) => {
  const { d, servers, tick } = preparation(t);
  const release = d.prepare();
  tick(19000);
  const pending = d.ask(example);
  release();
  d.prepare()();
  assert.equal(await d.ask(example), null);
  tick(5999);
  assert.equal(servers.length, 1);
  assert.equal(servers[0].signalCode, undefined);
  assert.deepEqual(servers[0].requests, []);
  tick(1);
  assert.equal(servers[0].signalCode, "SIGKILL");
  assert.equal(await pending, null);
  assert.equal(d.state, null);
});
test("a request before or after readiness owns the worker until normal idle shutdown", async (t) => {
  const { d, servers, tick } = preparation(t);
  for (const early of [true, false]) {
    const release = d.prepare();
    const c = servers.at(-1);
    tick(18000);
    if (!early) c.send({ ready: true });
    const job = d.ask(example);
    release();
    if (early) {
      assert.deepEqual(c.requests, []);
      c.send({ ready: true });
    }
    assert.equal(servers.at(-1), c);
    assert.equal(c.requests.length, 1);
    tick(7500);
    c.send({ id: c.requests[0].id, choice: "B", confidence: 0.98 });
    assert.deepEqual(await job, { choice: "B", confidence: 0.98 });
    release();
    tick(1000);
    d.prepare()();
    tick(d.idleMs - 1001);
    assert.equal(c.signalCode, undefined);
    tick(1);
    assert.equal(c.signalCode, "SIGKILL");
  }
  assert.equal(servers.length, 2);
});
test("invalid or cancelled inputs leave an unused worker releasable", async (t) => {
  const { d, servers } = preparation(t);
  const release = d.prepare();
  const c = servers[0];
  c.send({ ready: true });
  assert.equal(await d.ask(example, AbortSignal.abort()), null);
  assert.equal(await d.ask({ ...example, links: [] }), null);
  assert.deepEqual(c.requests, []);
  release();
  release();
  assert.equal(c.signalCode, "SIGKILL");
  assert.equal(d.state, null);
});
test("unused startup, active requests and cancellation each keep their own deadline", async (t) => {
  const { d, servers, tick } = preparation(t);
  d.startMs = 9000;
  d.prepare();
  tick(d.startMs);
  assert.equal(servers[0].signalCode, "SIGKILL");
  d.prepare();
  tick(8000);
  const job = d.ask(example);
  servers[1].send({ ready: true });
  tick(d.askMs - 1);
  assert.equal(servers[1].signalCode, undefined);
  tick(1);
  assert.equal(servers[1].signalCode, "SIGKILL");
  assert.equal(await job, null);
  for (const ready of [true, false]) {
    d.prepare();
    const c = servers.at(-1);
    const controller = new AbortController();
    const pending = d.ask(example, controller.signal);
    if (ready) c.send({ ready: true });
    controller.abort();
    assert.equal(await pending, null);
    assert.equal(c.signalCode, "SIGKILL");
    assert.equal(d.state, null);
  }
});
test("release, Stop and delayed events cannot cancel a replacement worker", async (t) => {
  const { d, servers, tick } = preparation(t);
  const release = d.prepare();
  release();
  assert.equal(servers[0].signalCode, "SIGKILL");
  const other = d.prepare();
  d.stop();
  assert.equal(servers[1].signalCode, "SIGKILL");
  tick(18000);
  d.prepare();
  const job = d.ask(example);
  release();
  other();
  servers[0].send({ ready: true });
  servers[1].emit("error", Error("late"));
  tick(2500);
  const current = servers[2];
  assert.equal(current.signalCode, undefined);
  assert.equal(current.requests.length, 0);
  current.send({ ready: true });
  current.send({ id: current.requests[0].id, choice: "A", confidence: 1 });
  assert.deepEqual(await job, { choice: "A", confidence: 1 });
});
test("startup errors and malformed or duplicate readiness cannot leak a warm worker", async (t) => {
  const { d, servers } = preparation(t);
  const launch = d.launch;
  d.launch = () => {
    throw Error("sandbox missing");
  };
  d.prepare()();
  assert.equal(d.state, null);
  d.launch = launch;
  for (const fail of [
    (c) => c.emit("error", Error("launch")),
    (c) => c.stdout.write("not json\n"),
    (c) => c.send(null),
    (c) => c.send({ ready: "true" }),
    (c) => c.send({ ready: true, id: 1 }),
    (c) => {
      c.send({ ready: true });
      c.send({ ready: true });
    },
  ]) {
    d.prepare();
    const c = servers.at(-1);
    fail(c);
    assert.equal(c.signalCode, "SIGKILL");
    assert.equal(d.state, null);
    assert.deepEqual(c.requests, []);
  }
  d.prepare();
  const last = d.ask(example);
  servers.at(-1).send({ ready: false });
  assert.equal(await last, null);
  assert.equal(d.state, null);
});
