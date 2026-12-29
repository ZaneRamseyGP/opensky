"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FastCloud } = require("../live/fast-cloud");
const { Connection, ask } = require("../live/cloud");
const { Router } = require("../live/providers");
const jpeg = (n) => Buffer.from([0xff, 0xd8, n]);
const tick = () => new Promise((r) => setImmediate(r));

function setup(t, { openai = false } = {}) {
  const calls = [];
  const turns = [];
  let changed;
  const state = {
    pages: true, screen: true, open: true, openai, count: 0, now: 0, links: 0,
  };
  const policy = {
    shares: (s) => state[s] === true,
    sharesOpenAI: () => state.openai,
    fastAvailable: () => state.open,
    countFast: () => state.count++,
    watch: (f) => (changed = f),
  };
  const launch = () => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(),
      kill() { this.killed = true; },
    });
    const sent = [];
    proc.stdin.on("data", (d) => sent.push(JSON.parse(d).message.content));
    const emit = (m) => proc.stdout.write(JSON.stringify(m) + "\n");
    calls.push({
      proc, sent, emit,
      reply: (result) => emit({ type: "result", is_error: false, result }),
      fail: (result) => emit({ type: "result", is_error: true, result }),
    });
    return proc;
  };
  const connect = () => {
    state.links++;
    return {
      usable: true,
      start: async () => {},
      account: async () => {},
      thread: async (system) => ((state.told = system), { id: ++state.threads || (state.threads = 1), system }),
      turn: async (thread, input, signal, count) => {
        count();
        turns.push({ thread: thread.id, input });
        return { answer: "from openai" };
      },
      close() { this.usable = false; this.closed = true; },
    };
  };
  const fast = new FastCloud({
    launch, policy, connect, find: () => "/usr/bin/claude", now: () => state.now,
  });
  t.after(() => fast.stop());
  return { fast, calls, state, turns, change: () => changed() };
}
const kinds = (content) => content.map((c) => c.type).join();

test("one session keeps one process, sends a picture once and counts every question", async (t) => {
  const f = setup(t);
  f.fast.prepare("Find it.");
  const s = f.fast.open({ scope: "screen", system: "Find it." });
  assert.equal(f.calls.length, 0 + 1);
  const answer = async (q, text) => {
    const reply = s.ask(q);
    await tick();
    f.calls[0].reply(text);
    return reply;
  };
  assert.equal(await answer({ text: "one", image: jpeg(1) }, "a"), "a");
  assert.equal(await answer({ text: "two" }, "b"), "b");
  assert.equal(await answer({ text: "three", image: jpeg(1) }, "c"), "c");
  assert.equal(await answer({ text: "four", image: jpeg(2) }, "d"), "d");
  assert.deepEqual(f.calls[0].sent.map(kinds), [
    "image,text", "text", "text", "image,text",
  ]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.state.count, 4);
  assert.equal(s.source, "Claude");
  s.close();
  assert(f.calls[0].proc.killed);
  await assert.rejects(s.ask({ text: "five" }), { code: "ENDED" });
  assert.equal(f.state.count, 4);
});
test("scopes never mix and a new task replaces the session for the same scope", async (t) => {
  const f = setup(t);
  const screen = f.fast.open({ scope: "screen", system: "A" });
  const pages = f.fast.open({ scope: "pages", system: "A" });
  await assert.rejects(pages.ask({ text: "x", image: jpeg(1) }), {
    code: "INVALID_QUESTION",
  });
  assert.equal(screen.closed, false);
  const next = f.fast.open({ scope: "screen", system: "A" });
  assert.equal(screen.closed, true);
  assert.equal(next.closed, false);
  const asking = next.ask({ text: "mine" });
  await assert.rejects(next.ask({ text: "overlap" }), { code: "BUSY" });
  f.calls.at(-1).reply("ok");
  assert.equal(await asking, "ok");
  assert.throws(() => f.fast.open({ scope: "mail", system: "A" }), {
    code: "LOCAL_ONLY",
  });
});
test("Stop, a cancelled question, lost permission, idle time and the turn limit all end a session", async (t) => {
  const f = setup(t);
  const open = () => f.fast.open({ scope: "screen", system: "A" });
  const warm = async (s) => {
    const reply = s.ask({ text: "q" });
    f.calls.at(-1).reply("ok");
    await reply;
    return s;
  };
  let s = await warm(open());
  const late = s.ask({ text: "waiting" });
  f.fast.stop();
  await assert.rejects(late, { code: "ENDED" });
  assert(s.closed && f.calls.at(-1).proc.killed);
  assert.equal(f.fast.pause.claude.missed, 0);
  assert.equal(f.fast.spare.size, 0);

  s = await warm(open());
  const c = new AbortController();
  const asking = s.ask({ text: "waiting", signal: c.signal });
  c.abort();
  await assert.rejects(asking, { name: "AbortError" });
  assert(s.closed);

  s = await warm(open());
  f.state.screen = false;
  f.change();
  assert(s.closed && f.calls.at(-1).proc.killed);
  f.state.screen = true;

  // Even without the notice, the next question checks again.
  s = await warm(open());
  f.state.open = false;
  const before = f.state.count;
  await assert.rejects(s.ask({ text: "q" }), { code: "LOCAL_ONLY" });
  assert.equal(f.state.count, before);
  assert(s.closed);
  f.state.open = true;

  s = open();
  for (let i = 0; i < 20; i++) await warm(s);
  await assert.rejects(s.ask({ text: "q" }), { code: "ENDED" });

  t.mock.timers.enable({ apis: ["setTimeout"] });
  s = await warm(open());
  t.mock.timers.tick(119000);
  assert.equal(s.closed, false);
  t.mock.timers.tick(1001);
  assert.equal(s.closed, true);
});
test("Stop during a single question starts no spare process afterwards", async (t) => {
  const f = setup(t);
  const asking = f.fast.ask({ scope: "pages", system: "A", text: "q" });
  f.fast.stop();
  await assert.rejects(asking, { code: "ENDED" });
  assert.equal(f.calls.length, 1);
});
test("ChatGPT is told what day it is, Claude is left as it was", async (t) => {
  const f = setup(t, { openai: true });
  const s = f.fast.open({ scope: "screen", system: "Find it." });
  const asking = s.ask({ text: "one" });
  assert.doesNotMatch(JSON.stringify(f.calls[0].sent), /date/i);
  f.calls[0].fail("Not logged in");
  assert.equal(await asking, "from openai");
  const now = new Date(), day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  assert.equal(f.state.told, `Find it.\n\nToday's date is ${day}.`);
});
test("OpenAI is never used without its own permission", async (t) => {
  const f = setup(t);
  const s = f.fast.open({ scope: "screen", system: "A" });
  const asking = s.ask({ text: "q", image: jpeg(1) });
  f.calls[0].fail("Not logged in · Please run /login");
  await assert.rejects(asking, { code: "SIGN_IN_REQUIRED" });
  assert.equal(f.state.links, 0);
  assert.equal(f.fast.ready("screen"), false);
  f.fast.prepare("A");
  assert.equal(f.state.links, 0);
});
test("with permission OpenAI takes over, gets the picture once and keeps the session", async (t) => {
  const f = setup(t, { openai: true });
  const s = f.fast.open({ scope: "screen", system: "A" });
  const first = s.ask({ text: "one", image: jpeg(1) });
  f.calls[0].reply("a");
  await first;
  assert.equal(f.state.links, 0);
  const second = s.ask({ text: "two" });
  f.calls[0].fail("Not logged in");
  assert.equal(await second, "from openai");
  assert.equal(s.source, "ChatGPT");
  assert.equal(await s.ask({ text: "three" }), "from openai");
  assert.deepEqual(f.turns.map((x) => kinds(x.input)), ["image,text", "text"]);
  assert.equal(new Set(f.turns.map((x) => x.thread)).size, 1);
  assert.equal(f.state.count, 4);
  assert.equal(f.state.links, 1);
  // Emails and files are not part of this permission.
  assert.equal(f.fast.permits("text", "openai"), false);
  f.state.openai = false;
  f.change();
  assert(s.closed);
});

function codex(t, { servers = {}, account = "chatgpt", answer = "Done" } = {}) {
  const sent = [];
  const box = { stamp: 1, sent, launches: [] };
  const launch = (file, args, opts) => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null,
      kill() {
        if (this.exitCode != null) return;
        this.exitCode = 0;
        setImmediate(() => this.emit("exit"));
      },
    });
    box.launches.push({ file, args, opts, proc });
    box.emit = (m) => proc.stdout.write(JSON.stringify(m) + "\n");
    let threads = 0;
    proc.stdin.on("data", (d) => {
      for (const row of String(d).trim().split("\n")) {
        const m = JSON.parse(row);
        sent.push(m);
        if (m.id == null) continue;
        const result = {
          "account/read": { account: { type: account } },
          "model/list": {
            data: [
              { id: "main", isDefault: true,
                serviceTiers: [{ id: "priority", description: "2x speed, increased usage" }] },
              { id: "quick",
                serviceTiers: [{ id: "priority", description: "1.5x speed" }] },
            ],
          },
          "config/read": { config: { mcp_servers: servers } },
          "thread/start": { thread: { id: "t" + ++threads } },
          "turn/start": { turn: { id: "u" } },
        }[m.method] || {};
        box.emit({ id: m.id, result });
        if (m.method !== "turn/start" || answer === null) continue;
        const { threadId } = m.params;
        box.emit({ method: "item/completed", params: { threadId, item: { type: "agentMessage", text: answer } } });
        box.emit({ method: "thread/tokenUsage/updated", params: { threadId, tokenUsage: { last: { inputTokens: 9, cachedInputTokens: 2, outputTokens: 1 } } } });
        box.emit({ method: "turn/completed", params: { threadId, turn: { status: "completed" } } });
      }
    });
    return proc;
  };
  const line = (box.line = new Connection({ launch, signedIn: () => box.stamp }));
  t.after(() => line.close());
  return box;
}
const sent = (box, method) => box.sent.filter((m) => m.method === method);

test("typed questions share one process but never a conversation, and MCP servers are off", async (t) => {
  const box = codex(t, { servers: { "desk.driver": { command: "x" }, repl: {} } });
  const connect = () => box.line;
  let reserved = 0, usage;
  const opts = { connect, beforeSend: () => reserved++, onUsage: (u) => (usage = u) };
  assert.equal(await ask("First", opts), "Done");
  assert.equal(await ask("Second", { ...opts, modelId: "quick" }), "Done");
  assert.equal(box.launches.length, 1);
  assert.equal(reserved, 2);
  assert.deepEqual(usage, { input: 9, cached: 2, output: 1 });
  assert.equal(sent(box, "account/read").length, 3);
  const [a, b] = sent(box, "thread/start").map((m) => m.params);
  for (const p of [a, b]) {
    assert.deepEqual(p.config.mcp_servers, {
      "desk.driver": { enabled: false }, repl: { enabled: false },
    });
    assert.deepEqual(p.dynamicTools, []);
    assert.equal(p.ephemeral, true);
    assert.equal(p.sandbox, "read-only");
  }
  assert.equal(a.model, "main");
  const [x, y] = sent(box, "turn/start").map((m) => m.params);
  assert.notEqual(x.threadId, y.threadId);
  assert.equal(y.input[0].text, "Second");
  // A faster tier that uses more of the allowance is never chosen.
  assert.equal(x.serviceTierForTurn, undefined);
  assert.equal(y.serviceTierForTurn, "priority");
  const { env, shell } = box.launches[0].opts;
  assert.equal(shell, false);
  assert(!Object.keys(env).some((k) => /KEY|TOKEN|DISPLAY/.test(k)));
  box.stamp = 2;
  assert.equal(box.line.usable, false);
});
test("another sign-in, a veto or a cancelled question sends nothing more", async (t) => {
  const other = codex(t, { account: "apiKey" });
  await assert.rejects(ask("Q", { connect: () => other.line }), {
    code: "SIGN_IN_REQUIRED",
  });
  assert.equal(sent(other, "thread/start").length, 0);
  const box = codex(t);
  const beforeSend = () => {
    throw Object.assign(Error(), { code: "LIMIT" });
  };
  await assert.rejects(ask("Q", { connect: () => box.line, beforeSend }), {
    code: "LIMIT",
  });
  assert.equal(sent(box, "turn/start").length, 0);
  const slow = codex(t, { answer: null });
  const c = new AbortController();
  const asking = ask("Q", {
    connect: () => slow.line, signal: c.signal,
    beforeSend: () => setTimeout(() => c.abort(), 20),
  });
  await assert.rejects(asking, { code: "CANCELLED" });
  await tick();
  assert.equal(sent(slow, "turn/interrupt").length, 1);
  assert.equal(slow.line.closed, undefined);
});
test("any sign of a tool ends the connection", async (t) => {
  for (const bad of [
    { method: "mcpServer/startupStatus/updated", params: { name: "x" } },
    { method: "item/started", params: { threadId: "t1", item: { type: "customToolCall" } } },
    { id: 7, method: "item/tool/call", params: { threadId: "t1" } },
  ]) {
    const box = codex(t, { answer: null });
    const asking = ask("Q", {
      connect: () => box.line,
      beforeSend: () => setTimeout(() => box.emit(bad), 10),
    });
    await assert.rejects(asking, { code: "UNAVAILABLE" });
    assert.equal(box.line.closed, true);
    assert.equal(sent(box, "turn/start").length, 1);
  }
});
test("a connection that cannot start falls back to one normal CLI run", async () => {
  const line = new Connection({
    launch: () => {
      throw Error("missing");
    },
    signedIn: () => 1,
  });
  let ran = 0;
  const exec = (file, args) => {
    ran++;
    const task = Promise.resolve(
      args[0] === "login"
        ? { stdout: "Logged in using ChatGPT", stderr: "" }
        : { stdout: "Advice", stderr: "" },
    );
    task.child = { stdin: { on() {}, end() {} } };
    return task;
  };
  assert.equal(await ask("Q", { exec, connect: () => line }), "Advice");
  assert.equal(ran, 2);
});
test("OpenAI permission is separate and local only applies even if it cannot be saved", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-openai-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = new Router({ dir, models: () => [], reachable: () => true });
  let changes = 0;
  r.watch(() => changes++);
  r.setShares({ pages: true, screen: true });
  assert.equal(r.sharesOpenAI(), false);
  r.setSharesOpenAI(true);
  assert.equal(r.sharesOpenAI(), true);
  assert.equal(changes, 2);
  const file = path.join(dir, "model-policy.json");
  fs.mkdirSync(file);
  assert.throws(() => r.setAutomatic(false));
  assert.equal(r.automatic(), false);
  assert.equal(changes, 3);
});

test("no large local model loads while the cloud is ready", async (t) => {
  const { Models } = require("../live/models");
  const { selectLink, selectEvidence } = require("../live/decision");
  const { propose } = require("../live/page-plan");
  const models = new Models();
  t.after(() => models.stop());
  let online = true, large = 0;
  models.fast = {
    ready: (scope) => online && ["pages", "screen"].includes(scope),
    ask: async () => '{"kind":"choose","index":1}',
    stop() {},
  };
  models.videoPace.thermal = () => 22;
  models.semantic = { state: null, prepare: () => () => {}, stop() {} };
  models.decision = {
    state: null, stop() {}, prepare: () => (large++, () => {}),
    ask: async () => (large++, null),
  };
  models.video.start = async () => void large++;
  models.reason.plugged = () => true;
  models.reason.free = () => 60;
  models.reason.start = () => (large++, { jobs: new Map() });
  models.reason.request = async () => (large++, "X");
  models.prepare();
  assert.equal(models.reason.prepareReader(), undefined);
  models.prepareDecision("navigation", () => 60, 0);
  models.prepareDecision(true, () => 60, 30000);
  const target = { browser: true, title: "City Museum" };
  const links = ["Plan your visit", "Collections"];
  const p = {
    goal: "find opening hours", previous: [],
    options: links.map((label, index) => ({ index, label })),
  };
  const signal = new AbortController().signal;
  const hints = { get() {} };
  assert.equal(await selectLink(models, target, p, hints, signal), null);
  const facts = { ...p, options: [], lines: [{ line: 0, text: "Open 9 to 5" }] };
  assert.equal(await selectEvidence(models, target, facts, signal), null);
  const snapshot = {
    title: "City Museum", source: "atspi", content: "Welcome",
    controls: links.map((name, i) => ({
      name, role: "link", box: [30, 50 + i * 32, 90, 24],
    })),
  };
  const choice = await propose(models, {
    goal: p.goal, snapshot, siteGoal: true,
    chooseLink: (q) => selectLink(models, target, q, hints, signal),
  });
  assert.equal(choice.index, 1);
  assert.equal(large, 0);
  // Offline, the same calls use the local models again.
  online = false;
  models.prepare();
  models.reason.prepareReader();
  models.prepareDecision("navigation", () => 60, 60000);
  await selectLink(models, target, p, hints, signal);
  assert(large >= 4);
});
test("a request to stay local never uses the cloud", async () => {
  const { explain, propose } = require("../live/page-plan");
  const seen = [];
  const models = {
    fast: { ready: () => true, ask: async () => (seen.push("cloud"), "Cloud text.") },
    reason: {
      ask: async (m, s, n, p, options) => (seen.push(options.local), "Local text."),
    },
  };
  const snapshot = (title) => ({ title, content: "Open daily", controls: [] });
  const read = (title, question, scope) =>
    explain(models, { question, snapshot: snapshot(title), scope });
  assert.equal(await read("City Museum", "When is it open", "pages"), "Cloud text.");
  assert.equal(await read("My Bank", "When is it open", "pages"), "Cloud text.");
  await read("City Museum", "When is it open, local only", "pages");
  // A caller that never checked the page gives no scope. It is not sent here.
  await read("City Museum", "When is it open");
  await propose(models, {
    goal: "when is it open", siteGoal: true,
    snapshot: { ...snapshot("Private chat"), source: "atspi" },
  });
  assert.deepEqual(seen, ["cloud", "cloud", true, false, "cloud"]);
});

// ---- Findings of the review on 22 December ----
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test("Stop in Live leaves a question from the bar alone, and the other way round", async (t) => {
  const f = setup(t);
  const live = f.fast.client();
  const bar = f.fast.client();
  const kept = bar.open({ scope: "pages", system: "B" });
  const answer = kept.ask({ text: "from the bar" });
  const single = bar.ask({ scope: "screen", system: "C", text: "one" });
  live.open({ scope: "pages", system: "A" }); // Used to end the bar's session.
  const ended = live.ask({ scope: "pages", system: "L", text: "from Live" });
  live.stop();
  await assert.rejects(ended, { code: "ENDED" });
  assert(!kept.closed);
  const to = (text) => f.calls.find((c) => c.sent.some((m) => JSON.stringify(m).includes(text)));
  to("from the bar").reply("still here");
  to('"one"').reply("and here");
  assert.equal(await answer, "still here");
  assert.equal(await single, "and here");
  // "Stop everything", such as sharing turned off, still means everything.
  const last = kept.ask({ text: "again" });
  live.stopAll();
  await assert.rejects(last, { code: "ENDED" });
  assert(f.calls.every((c) => c.proc.killed));
});
test("a session with a picture also ends when sharing pages is turned off", async (t) => {
  const f = setup(t);
  const s = f.fast.open({ scope: "screen", system: "A", also: ["pages"] });
  const asking = s.ask({ text: "page text", image: jpeg(1) });
  f.state.pages = false;
  f.change();
  await assert.rejects(asking, { code: "ENDED" });
  assert(f.calls[0].proc.killed);
  assert.throws(() => f.fast.open({ scope: "screen", system: "A", also: ["pages"] }), { code: "LOCAL_ONLY" });
});
test("a picture of an earlier screen is never sent to the other engine", async (t) => {
  const f = setup(t, { openai: true });
  const s = f.fast.open({ scope: "screen", system: "A" });
  const first = s.ask({ text: "one", image: jpeg(1), state: "page one" });
  f.calls[0].reply("a");
  await first;
  const second = s.ask({ text: "two", state: "page two" });
  f.calls[0].fail("Not logged in");
  await second;
  assert.deepEqual(f.turns.map((x) => kinds(x.input)), ["text"]);
  // On the same screen the picture still goes along to a new engine.
  const g = setup(t, { openai: true });
  const o = g.fast.open({ scope: "screen", system: "A" });
  const one = o.ask({ text: "one", image: jpeg(1), state: "same" });
  g.calls[0].reply("a");
  await one;
  const two = o.ask({ text: "two", state: "same" });
  g.calls[0].fail("Not logged in");
  await two;
  assert.deepEqual(g.turns.map((x) => kinds(x.input)), ["image,text"]);
});
test("both engines share one time limit, and a late one is asked last", async (t) => {
  const f = setup(t, { openai: true });
  assert.equal(f.fast.patience(["claude", "openai"], 4500), 7000);
  assert.equal(f.fast.patience(["claude", "openai"], 25000), 8000);
  const s = f.fast.open({ scope: "pages", system: "A" });
  const began = performance.now();
  assert.equal(await s.ask({ text: "one", ms: 150 }), "from openai");
  assert(performance.now() - began < 1500);
  // The backup was started early, while Claude was still being waited for.
  assert.equal(f.state.links, 1);
  f.state.now += 200;
  f.fast.pause.claude.until = 0;
  assert.deepEqual(f.fast.usable("pages"), ["openai", "claude"]);
  assert.equal(f.fast.asking, "Asking ChatGPT…");
  assert.equal(f.fast.patience(["openai", "claude"], 4500), 4000);
  f.state.now += 10000;
  assert.deepEqual(f.fast.usable("pages"), ["claude", "openai"]);
});
test("when nobody answers, the error says who was asked", async (t) => {
  const f = setup(t, { openai: true });
  f.fast.warm();
  f.fast.codex.turn = async () => {
    throw Object.assign(Error("UNAVAILABLE"), { code: "UNAVAILABLE" });
  };
  const s = f.fast.open({ scope: "pages", system: "A" });
  const asking = s.ask({ text: "one", ms: 100 });
  await assert.rejects(asking, (e) => {
    assert.deepEqual(e.tried, ["claude", "openai"]);
    return true;
  });
});
test("a Codex process that never answers is closed, also when it is replaced", async (t) => {
  let killed = 0;
  const launch = () =>
    Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null,
      kill() { killed++; this.exitCode = 0; },
    });
  const line = new Connection({ launch, signedIn: () => 1, startMs: 30 });
  await assert.rejects(line.start());
  assert.equal(killed, 1);
  assert.equal(line.usable, false);

  const f = setup(t, { openai: true });
  f.fast.warm();
  const old = f.fast.codex;
  old.usable = false;
  f.fast.warm();
  assert.notEqual(f.fast.codex, old);
  assert.equal(old.closed, true);
  await wait(1);
});
