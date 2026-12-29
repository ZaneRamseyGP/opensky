"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FastCloud } = require("../live/fast-cloud");
const { Router } = require("../live/providers");
const { propose } = require("../live/page-plan");
const delta = (text) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
function setup(t, allow = { pages: true, screen: false }) {
  const calls = [];
  const state = { ...allow, open: true, count: 0, now: 0 };
  const policy = {
    shares: (s) => state[s],
    fastAvailable: () => state.open,
    countFast: () => state.count++,
  };
  const launch = (file, args, options) => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill() {
        this.killed = true;
      },
    });
    const sent = [];
    proc.stdin.on("data", (d) => sent.push(JSON.parse(d)));
    calls.push({
      file, args, options, proc, sent,
      emit: (m) => proc.stdout.write(JSON.stringify(m) + "\n"),
    });
    return proc;
  };
  const fast = new FastCloud({
    launch, policy, find: () => "/usr/bin/claude", now: () => state.now,
  });
  t.after(() => fast.stop());
  return { fast, calls, state };
}
const q = { scope: "pages", system: "Pick one.", text: "A question" };
const answer = (result) => ({ type: "result", is_error: false, result });
test("nothing starts or leaves without permission, a connection and room in the limit", async (t) => {
  const f = setup(t, { pages: false, screen: false });
  await assert.rejects(f.fast.ask(q), { code: "LOCAL_ONLY" });
  f.state.pages = true;
  f.state.open = false;
  await assert.rejects(f.fast.ask(q), { code: "LOCAL_ONLY" });
  await assert.rejects(f.fast.ask({ ...q, scope: "mail" }), { code: "LOCAL_ONLY" });
  f.state.open = true;
  await assert.rejects(
    f.fast.ask({ ...q, image: Buffer.from([0xff, 0xd8, 1]) }),
    { code: "INVALID_QUESTION" },
  );
  assert.equal(f.calls.length, 0);
  assert.equal(f.state.count, 0);
});
test("each question gets its own process without tools or a saved session", async (t) => {
  const f = setup(t);
  const first = f.fast.ask(q);
  const [a] = f.calls;
  for (const flag of ["--safe-mode", "--strict-mcp-config", "--no-session-persistence"])
    assert(a.args.includes(flag));
  assert.equal(a.args[a.args.indexOf("--tools") + 1], "");
  assert(!Object.keys(a.options.env).some((k) => /KEY|TOKEN$|DISPLAY/.test(k)));
  a.emit(answer('```json\n{"index":1}\n```'));
  assert.equal(await first, '{"index":1}');
  assert(a.proc.killed);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[1].sent, []);
  const second = f.fast.ask({ ...q, text: "Another" });
  f.calls[1].emit(answer("ok"));
  assert.equal(await second, "ok");
  assert.equal(f.calls[1].sent.length, 1);
  assert(!JSON.stringify(f.calls[1].sent).includes("A question"));
  assert.equal(f.state.count, 2);
});
test("a process with tools, a failure or a timeout pauses the fast path", async (t) => {
  const f = setup(t);
  const asking = f.fast.ask(q);
  f.calls[0].emit({ type: "system", subtype: "init", tools: ["Bash"] });
  await assert.rejects(asking, { code: "UNAVAILABLE" });
  assert.equal(f.fast.ready("pages"), true);
  await assert.rejects(f.fast.ask({ ...q, ms: 5 }), { code: "TIMEOUT" });
  assert.equal(f.fast.ready("pages"), false);
  f.state.now = 30001;
  assert.equal(f.fast.ready("pages"), true);
  await assert.rejects(f.fast.ask({ ...q, ms: 5 }), { code: "TIMEOUT" });
  f.state.now += 59000;
  assert.equal(f.fast.ready("pages"), false);
  f.state.now += 1500;
  const stop = new AbortController();
  const last = f.fast.ask({ ...q, signal: stop.signal });
  stop.abort();
  await assert.rejects(last, /abort/i);
  assert.equal(f.fast.ready("pages"), true);
});
test("site planning uses the fast reply under the same checks and falls back locally", async () => {
  const snapshot = {
    title: "City Museum", source: "atspi", content: "Welcome",
    controls: ["Plan your visit", "Collections"].map((name, i) => ({
      name, role: "link", box: [30, 50 + i * 32, 90, 24],
    })),
  };
  const data = { goal: "When does the museum open?", snapshot, siteGoal: true };
  let local = 0, reply;
  const models = {
    reason: { ask: async () => (local++, '{"kind":"choose","index":1}') },
    fast: {
      ready: (s) => s === "pages",
      ask: async () => {
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  };
  reply = '{"kind":"choose","index":0}';
  assert.equal((await propose(models, data)).index, 0);
  assert.equal(local, 0);
  models.reason.running = { ready: true };
  assert.equal((await propose(models, data)).index, 0);
  assert.equal(local, 0);
  reply = '{"kind":"choose","index":7}';
  assert.equal((await propose(models, data)).kind, "stuck");
  reply = Error("offline");
  assert.equal((await propose(models, data)).index, 1);
  assert.equal(local, 1);
});
test("sharing starts off, survives a restart and never outranks local-only mode", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-share-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = () => new Router({ dir, models: () => [], reachable: () => true });
  const r = make();
  assert.equal(r.shares("pages"), false);
  r.setShares({ pages: true, screen: false });
  assert.equal(make().shares("pages"), true);
  assert.equal(make().shares("screen"), false);
  // A file saved before text sharing existed means text is off.
  fs.writeFileSync(
    path.join(dir, "cloud-sharing.json"),
    '{"pages":true,"screen":true}',
    { mode: 0o600 },
  );
  assert.equal(make().shares("screen"), true);
  assert.equal(make().shares("text"), false);
  r.setShares({ text: true });
  assert.deepEqual(
    ["pages", "screen", "text"].map((s) => make().shares(s)),
    [true, true, true],
  );
  assert.equal(r.fastAvailable(), true);
  const { used } = r.list();
  r.countFast();
  assert.equal(r.list().used, used + 1);
  r.setAutomatic(false);
  assert.equal(r.fastAvailable(), false);
  assert.throws(() => r.countFast(), { code: "LOCAL_ONLY" });
});
test("only a typed command can allow sharing, and either form can stop it", async (t) => {
  const { Task } = require("../live/task");
  const set = [];
  const now = { pages: false, screen: false, text: false };
  const task = new Task();
  t.after(() => task.clear());
  task.brain.online = {
    shares: (s) => now[s],
    setShares: (v) => (set.push(v), Object.assign(now, v)),
    automatic: () => true,
  };
  const signal = new AbortController().signal;
  const type = (input, voice = false) =>
    task.handle(task.route(input, { voice }), { input, voice, signal });
  await type("cloud screen on", true);
  assert.deepEqual(set, []);
  const reply = await type("cloud screen on");
  assert.deepEqual(set, [{ pages: false, screen: true, text: false }]);
  assert.match(JSON.stringify(reply), /Claude Haiku/);
  await type("cloud screen off", true);
  assert.deepEqual(now, { pages: false, screen: false, text: false });
  await type("cloud all on", true);
  assert.deepEqual(now, { pages: false, screen: false, text: false });
  await type("cloud mail on");
  assert.deepEqual(now, { pages: false, screen: false, text: true });
  await type("cloud all on");
  assert.deepEqual(now, { pages: true, screen: true, text: true });
  await type("cloud all off");
  assert.deepEqual(now, { pages: false, screen: false, text: false });
});
test("the real scope list keeps every kind of content the settings offer", () => {
  assert.deepEqual(require("../live/fast-cloud").scopes, [
    "pages",
    "screen",
    "text",
  ]);
  const fast = new FastCloud({
    launch: () => assert.fail("nothing should start"),
    find: () => "/usr/bin/claude",
    policy: {
      shares: (s) => s === "text",
      fastAvailable: () => true,
      countFast() {},
    },
  });
  assert.equal(fast.ready("text"), true);
  assert.equal(fast.ready("pages"), false);
  fast.stop();
});
test("asking before every step is a saved choice, and a damaged one always asks", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-steps-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = () => new Router({ dir, models: () => [], reachable: () => true });
  const file = path.join(dir, "step-policy.json");
  assert.equal(make().asksEveryStep(), false);
  make().setAskEveryStep(true);
  assert.equal(make().asksEveryStep(), true);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  make().setAskEveryStep(false);
  assert.equal(make().asksEveryStep(), false);
  for (const bad of ["{", '{"every":"no"}', '{"every":false,"x":1}', "null"]) {
    fs.writeFileSync(file, bad, { mode: 0o600 });
    assert.equal(make().asksEveryStep(), true, bad);
  }
});

test("the status text names whoever gets the next question", () => {
  let found = "/usr/bin/claude",
    backup = false;
  const fast = new FastCloud({
    launch: () => assert.fail("nothing should start"),
    find: () => found,
    policy: { shares: () => true, sharesOpenAI: () => backup, fastAvailable: () => true, countFast() {} },
  });
  assert.equal(fast.asking, "Asking Claude…");
  found = null;
  assert.equal(fast.asking, "Asking Claude…");
  backup = true;
  assert.equal(fast.asking, "Asking ChatGPT…");
  fast.stop();
});
test("OpenAI as the backup is a typed choice that voice can only turn off", async () => {
  const { Task } = require("../live/task");
  const saved = [];
  const task = new Task({
    brain: { models: {}, online: { setSharesOpenAI: (v) => saved.push(v) }, launcher: { inventory: () => [] }, machine: { parse() {} }, stop() {} },
    work: { clear() {}, parse() {} },
  });
  const signal = new AbortController().signal;
  const say = async (input, voice = false) =>
    (await task.handle(task.route(input, { voice }), { input, signal, voice, status() {} })).text;
  assert.match(await say("cloud openai on", true), /^Nothing changed/);
  assert.deepEqual(saved, []);
  assert.match(await say("cloud openai on"), /OpenAI can now receive/);
  assert.match(await say("cloud openai off", true), /^Off/);
  assert.deepEqual(saved, [true, false]);
});

// ---- Findings of the review on 22 December ----
test("sharing that can't be saved as off says it is off until a restart", async (t) => {
  const { Task } = require("../live/task");
  const task = new Task();
  t.after(() => task.clear());
  const fail = () => {
    throw Error("disk full");
  };
  task.brain.online = {
    shares: () => true, automatic: () => true, sharesOpenAI: () => true,
    setShares: fail, setSharesOpenAI: fail,
  };
  const signal = new AbortController().signal;
  const type = async (input) =>
    JSON.stringify(await task.handle(task.route(input), { input, signal }));
  for (const off of ["cloud screen off", "cloud openai off"])
    assert.match(await type(off), /Off until Opensky restarts/, off);
  assert.match(await type("cloud screen on"), /Nothing changed/);
});

test("what is heard of an answer grows, and is the beginning of the one that counts", async (t) => {
  const f = setup(t, { pages: true, screen: true });
  f.fast.prepare("Look.", { both: true });
  assert.equal(f.calls.length, 2);
  const s = f.fast.open({ scope: "screen", system: "Look.", patient: true });
  const heard = [];
  const got = s.ask({ text: "one", heard: (said) => heard.push(said), twice: true });
  await new Promise((r) => setTimeout(r, 10));
  const asked = f.calls.filter((c) => c.sent.length);
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[0].sent[0].message.content, asked[1].sent[0].message.content);
  const [a, b] = asked;
  b.emit(delta("press "));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(a.proc.killed, true);
  a.emit(delta("other"));
  a.emit(answer("other"));
  b.emit(delta("it"));
  b.emit(answer("press it"));
  assert.equal(await got, "press it");
  assert.deepEqual(heard, ["press ", "press it"]);
  const next = s.ask({ text: "two" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(b.sent.length, 2);
  b.emit(answer("done"));
  assert.equal(await next, "done");
});
test("a question goes out twice only when a second process waits already", async (t) => {
  const f = setup(t, { pages: true, screen: true });
  const s = f.fast.open({ scope: "screen", system: "Look.", patient: true });
  const got = s.ask({ text: "one", twice: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(f.calls.filter((c) => c.sent.length).length, 1);
  f.calls[0].emit(answer("ok"));
  assert.equal(await got, "ok");
});
test("early questions about two windows don't end each other", async (t) => {
  const f = setup(t, { pages: true, screen: true });
  const one = f.fast.open({ scope: "screen", system: "Look.", patient: true, beside: true });
  const two = f.fast.open({ scope: "screen", system: "Look.", patient: true, beside: true });
  assert.equal(one.closed, false);
  const got = [one.ask({ text: "one" }), two.ask({ text: "two" })];
  await new Promise((r) => setTimeout(r, 10));
  const asked = f.calls.filter((c) => c.sent.length);
  assert.equal(asked.length, 2);
  for (const c of asked) c.emit(answer(c.sent[0].message.content.at(-1).text));
  assert.deepEqual(await Promise.all(got), ["one", "two"]);
  // An ordinary one still takes the place of the ones before.
  f.fast.open({ scope: "screen", system: "Look.", patient: true });
  assert.equal(one.closed && two.closed, true);
});
test("the better model doesn't pay for an hour of keeping: a single check keeps nothing, a conversation five minutes", async (t) => {
  const f = setup(t, { pages: true, screen: true });
  const kept = (i) => [f.calls[i].options.env.DISABLE_PROMPT_CACHING, f.calls[i].options.env.FORCE_PROMPT_CACHING_5M];
  const one = async (go, n) => {
    const asked = go();
    await new Promise((r) => setImmediate(r));
    f.calls[n].emit(answer("done"));
    await asked;
  };
  await one(() => f.fast.ask({ scope: "screen", system: "Look it over.", strong: true, text: "x" }), 0);
  const talk = f.fast.open({ scope: "screen", system: "Take over.", strong: true });
  await one(() => talk.ask({ text: "x" }), 1);
  await one(() => f.fast.ask({ ...q, system: "As ever." }), 2);
  assert.deepEqual([kept(0), kept(1), kept(2)], [["1", undefined], [undefined, "1"], [undefined, undefined]]);
  assert.deepEqual([0, 1, 2].map((i) => f.calls[i].args[f.calls[i].args.indexOf("--model") + 1].split("-")[1]), ["sonnet", "sonnet", "haiku"]);
});
test("signed out or without internet it says so in plain words, and asking again tries again", async (t) => {
  const f = setup(t, { pages: true, screen: true });
  assert.equal(f.fast.trouble("screen"), "");
  f.fast.failed("claude", "SIGN_IN_REQUIRED");
  assert.equal(f.fast.ready("screen"), false);
  assert.match(f.fast.trouble("screen"), /signed out of Claude.*run claude/);
  assert.equal(f.fast.unreachable("screen"), "");
  // The person signed in and asks again, long before the pause is over.
  f.fast.again();
  assert.equal(f.fast.ready("screen"), true);
  f.fast.worked("claude");
  assert.equal(f.fast.trouble("screen"), "");
  f.fast.failed("claude", "RATE_LIMIT");
  assert.match(f.fast.trouble("screen"), /limit is used up/);
  f.fast.policy.reachable = () => false;
  assert.match(f.fast.unreachable("screen"), /no internet connection/);
  // With ChatGPT as the backup the question goes there, and there is nothing to tell. It stays
  // so when the person asks again: Claude isn't tried first each time.
  f.fast.policy.reachable = () => true;
  f.fast.policy.sharesOpenAI = () => true;
  f.fast.failed("claude", "SIGN_IN_REQUIRED");
  f.fast.again();
  assert.equal(f.fast.next("screen"), "openai");
  assert.equal(f.fast.trouble("screen"), "");
  // Neither can be asked.
  f.fast.failed("openai", "SIGN_IN_REQUIRED");
  assert.match(f.fast.trouble("screen"), /signed out of Claude/);
  // What the person doesn't share is no trouble with the connection.
  f.state.screen = false;
  assert.equal(f.fast.trouble("screen"), "");
});
