"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setTimeout: wait } = require("node:timers/promises");
const { FastCloud } = require("../live/fast-cloud");
const head = require("../live/head-start");
const answer = (result, more) => ({ type: "result", is_error: false, result, ...more });

function setup(t, { openai = false, answers = "from openai" } = {}) {
  const calls = [], turns = [];
  const state = { pages: true, text: true, open: true, openai, count: 0, links: 0, now: 0 };
  const policy = {
    shares: (s) => state[s] === true, sharesOpenAI: () => state.openai,
    fastAvailable: () => state.open, countFast: () => state.count++,
  };
  const launch = (file, args, options) => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), kill() { this.killed = true; },
    });
    const sent = [];
    proc.stdin.on("data", (d) => sent.push(JSON.parse(d).message.content.at(-1).text));
    calls.push({ proc, sent, args, options, emit: (m) => proc.stdout.write(JSON.stringify(m) + "\n") });
    return proc;
  };
  const connect = () => {
    state.links++;
    return {
      usable: true, start: async () => {}, account: async () => {},
      thread: async (system) => ({ id: 1, system }),
      turn: async (_thread, input, _signal, count) => {
        count();
        turns.push(input.at(-1).text);
        if (answers instanceof Error) throw answers;
        return { answer: answers };
      },
      close() { this.usable = false; },
    };
  };
  const fast = new FastCloud({ launch, policy, connect, find: () => "/usr/bin/claude", now: () => state.now });
  t.after(() => fast.stop());
  return { fast, calls, turns, state };
}
const tick = () => wait(5);

test("a fixed example is answered ahead, and the real question then starts a new task", async (t) => {
  const f = setup(t);
  f.fast.prime("Rules", head.example, "pages");
  f.fast.prime("Rules", head.example, "pages");
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].sent, [head.example]);
  assert.equal(f.state.count, 1);
  f.calls[0].emit(answer('{"do":"click","n":2}'));
  await tick();
  const s = f.fast.open({ scope: "pages", system: "Rules" });
  const asking = s.ask({ text: "Real one" });
  await tick();
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].sent[1], /^A new task starts here\..*\nReal one$/);
  f.calls[0].emit(answer("yes"));
  // The answer to the example never counts as the answer to a question.
  assert.equal(await asking, "yes");
  const next = s.ask({ text: "Second" });
  await tick();
  assert.equal(f.calls[0].sent[2], "Second");
  f.calls[0].emit(answer("ok"));
  assert.equal(await next, "ok");
});
test("no example is sent without permission or while Claude is paused", (t) => {
  const f = setup(t);
  f.state.pages = false;
  f.fast.prime("Rules", "example", "pages");
  assert.deepEqual(f.calls.flatMap((c) => c.sent), []);
  f.state.pages = true;
  f.fast.failed("claude", "RATE_LIMIT");
  f.fast.prime("Rules", "example", "pages");
  assert.deepEqual(f.calls.flatMap((c) => c.sent), []);
  assert.equal(f.state.count, 0);
});
test("a question never waits long for an example", async (t) => {
  const f = setup(t);
  // Only just sent. A new process is as quick.
  f.fast.prime("Rules", "example", "pages");
  const s = f.fast.open({ scope: "pages", system: "Rules" });
  const asking = s.ask({ text: "Real one" });
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].proc.killed, true);
  assert.deepEqual(f.calls[1].sent, ["Real one"]);
  f.calls[1].emit(answer("yes"));
  assert.equal(await asking, "yes");
  // Nearly out of time and still not answered.
  const g = setup(t);
  g.fast.prime("Rules", "example", "pages");
  g.state.now = 970;
  const late = g.fast.open({ scope: "pages", system: "Rules" }).ask({ text: "Real one" });
  await wait(80);
  assert.equal(g.calls[0].proc.killed, true);
  assert.deepEqual(g.calls[1].sent, ["Real one"]);
  g.calls[1].emit(answer("yes"));
  assert.equal(await late, "yes");
  assert.equal(g.fast.ready("pages"), true);
});
test("a used-up allowance, a refusal and a drop go to the backup at once, with the whole question", async (t) => {
  const problems = [
    { type: "system", subtype: "api_retry", attempt: 1, error: "rate_limit" },
    { type: "system", subtype: "api_retry", attempt: 1, error: "authentication_failed" },
    { type: "system", subtype: "api_retry", attempt: 2, error: "overloaded" },
    answer("I can't help with that.", { stop_reason: "refusal" }),
    null,
  ];
  for (const problem of problems) {
    const f = setup(t, { openai: true });
    const s = f.fast.open({ scope: "pages", system: "Rules" });
    const first = s.ask({ text: "one" });
    f.calls[0].emit(answer("a"));
    await first;
    const began = performance.now();
    const second = s.ask({ text: "two", whole: "one and two" });
    if (problem) f.calls[0].emit(problem);
    else f.calls[0].proc.emit("exit", 1);
    assert.equal(await second, "from openai");
    assert(performance.now() - began < 500);
    assert.deepEqual(f.turns, ["one and two"]);
    assert.equal(s.source, "ChatGPT");
  }
});
test("the backup hears nothing while Claude still has time, and one answer is used", async (t) => {
  // The setting says that OpenAI receives something if Claude can't answer. A
  // healthy reply after 2.6 s is an answer, so nothing may go there before.
  const g = setup(t, { openai: true });
  const slow = g.fast.open({ scope: "pages", system: "Rules" }).ask({ text: "one", ms: 4500 });
  await wait(2600);
  assert.deepEqual(g.turns, []);
  assert.equal(g.calls.length, 2); // A second Claude process was asked.
  g.calls[0].emit(answer("a"));
  assert.equal(await slow, "a");
  assert.deepEqual(g.turns, []);
  const f = setup(t, { openai: true });
  const s = f.fast.open({ scope: "pages", system: "Rules" });
  const began = performance.now();
  const asking = s.ask({ text: "one", ms: 4500 });
  assert.equal(await asking, "from openai");
  const took = performance.now() - began;
  assert(took > 4000 && took < 4900, String(took));
  assert.equal(f.calls[0].proc.killed, true);
  // A late answer changes nothing.
  f.calls[0].emit(answer("too late"));
  await tick();
  assert.equal(s.turns, 1);
  assert.equal(f.turns.length, 1);
});
test("one question that two processes leave unanswered does not pause Claude", async (t) => {
  const f = setup(t);
  await assert.rejects(f.fast.open({ scope: "pages", system: "Rules" }).ask({ text: "One", ms: 2600 }), { code: "TIMEOUT" });
  assert.equal(f.calls.filter((c) => c.sent.length).length, 2);
  assert.equal(f.fast.ready("pages"), true);
  // The next one that stays silent does.
  await assert.rejects(f.fast.open({ scope: "pages", system: "Rules" }).ask({ text: "Two", ms: 2600 }), { code: "TIMEOUT" });
  assert.equal(f.fast.ready("pages"), false);
});
test("a reply that has begun is not asked for again", async (t) => {
  const f = setup(t, { openai: true });
  const s = f.fast.open({ scope: "pages", system: "Rules" });
  const asking = s.ask({ text: "one", ms: 4500 });
  await tick();
  f.calls[0].emit({ type: "stream_event", event: { type: "message_start" } });
  await wait(2000);
  assert.deepEqual(f.turns, []);
  f.calls[0].emit(answer("a"));
  assert.equal(await asking, "a");
});
test("the backup failing does not spoil Claude's late answer", async (t) => {
  const f = setup(t, { openai: true, answers: Object.assign(Error("NO"), { code: "UNAVAILABLE" }) });
  const s = f.fast.open({ scope: "pages", system: "Rules" });
  const asking = s.ask({ text: "one", ms: 4500 });
  await wait(4400);
  assert.equal(f.turns.length, 1);
  f.calls[0].emit(answer("a"));
  assert.equal(await asking, "a");
  assert.equal(s.source, "Claude");
});
test("without a backup a dropped process is replaced once, one with tools never", async (t) => {
  const f = setup(t);
  const s = f.fast.open({ scope: "pages", system: "Rules" });
  const asking = s.ask({ text: "two", whole: "one and two" });
  f.calls[0].proc.emit("exit", 1);
  await tick();
  assert.deepEqual(f.calls[1].sent, ["one and two"]);
  f.calls[1].emit(answer("a"));
  assert.equal(await asking, "a");
  const g = setup(t);
  const both = g.fast.open({ scope: "pages", system: "Rules" }).ask({ text: "one" });
  g.calls[0].proc.emit("exit", 1);
  await tick();
  g.calls[1].proc.emit("exit", 1);
  await assert.rejects(both, { code: "UNAVAILABLE" });
  assert.equal(g.calls.length, 2);
  const h = setup(t);
  const tools = h.fast.open({ scope: "pages", system: "Rules" }).ask({ text: "one" });
  h.calls[0].emit({ type: "system", subtype: "init", tools: ["Bash"] });
  await assert.rejects(tools, { code: "UNAVAILABLE" });
  assert.equal(h.calls.length, 1);
});
test("Stop ends every process that was asked", async (t) => {
  const f = setup(t);
  const stop = new AbortController();
  const asking = f.fast.open({ scope: "pages", system: "Rules" }).ask({ text: "one", ms: 4500, signal: stop.signal });
  await wait(1900);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[1].sent, ["one"]);
  stop.abort();
  await assert.rejects(asking, /abort/i);
  assert(f.calls.every((c) => c.proc.killed));
});
test("the example holds only made-up words, and only a shared app window in front starts it", () => {
  const primed = [];
  const cloud = (ready) => ({ ready: (s) => ready && s === "text", prime: (...a) => primed.push(a) });
  head.begin(cloud(false), () => assert.fail("looked at the windows with sharing off"));
  head.begin(cloud(true), () => false);
  assert.equal(primed.length, 0);
  head.begin(cloud(true), () => true);
  assert.deepEqual(primed, [[require("../live/native-surface").rules, head.example, "text"]]);
  assert.match(JSON.parse(head.example).goal, /Sample/);
  assert.equal(head.atWindow(() => ({ front: { native: true } })), true);
  assert.equal(head.atWindow(() => ({ front: { native: false } })), false);
  assert.equal(head.atWindow(() => ({ front: null })), false);
  assert.equal(head.atWindow(() => null), false);
});
test("only the bar starts it, and not too often", async () => {
  const app = new EventEmitter();
  const started = [];
  let now = 0;
  head.install({ app, cloud: () => ({}), start: () => started.push(now), now: () => now });
  const win = (url) => ({ isDestroyed: () => false, webContents: Object.assign(new EventEmitter(), { getURL: () => url }) });
  const bar = win("file:///app/bar.html");
  app.emit("browser-window-focus", {}, win("file:///app/settings.html"));
  await tick();
  assert.equal(started.length, 0);
  app.emit("browser-window-focus", {}, bar);
  await tick();
  bar.webContents.emit("before-input-event", {}, { type: "keyDown", key: "a" });
  await tick();
  assert.deepEqual(started, [0]);
  now = 6000;
  bar.webContents.emit("before-input-event", {}, { type: "keyDown", key: "b" });
  await tick();
  assert.deepEqual(started, [0, 6000]);
});
