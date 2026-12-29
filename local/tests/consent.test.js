"use strict";
// A request that says "keep this on this computer", on every way out.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const consent = require("../live/consent");
const { FastCloud } = require("../live/fast-cloud");
const { TextService, Models } = require("../live/models");
const { Brain } = require("../live/brain");
const { Task } = require("../live/task");
const { Work } = require("../live/work");
const { Session } = require("../live/session");
const pagePlan = require("../live/page-plan");
const pages = require("./page-lab");
const { desk, win, field, button, lab: windows, labels, click, put, done } = require("./fake-desktop");
const { both, site, card: receiving, order } = require("./both-lab");

const hint = ", and nobody upstairs should ever get wind of it";
const here = ", but keep this on this computer";
const signal = new AbortController().signal;
const tick = () => new Promise((ok) => setTimeout(ok, 5));

// ---- The last check, right before a process ----
function cloud(t, { openai = false } = {}) {
  const calls = [];
  const launch = (file, args) => {
    const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
    const sent = [];
    proc.stdin.on("data", (d) => sent.push(String(d)));
    calls.push({ file, args, sent, say: (result) => proc.stdout.write(JSON.stringify({ type: "result", is_error: false, result }) + "\n") });
    return proc;
  };
  const fast = new FastCloud({
    launch, find: () => "/usr/bin/claude", now: () => 0,
    policy: { shares: () => true, sharesOpenAI: () => openai, fastAvailable: () => true, countFast() {} },
  });
  t.after(() => fast.stop());
  return { fast, calls, sent: () => calls.flatMap((c) => c.sent).join("\n") };
}
const wish = "Set the title to Heron" + hint;
test("page text and labels never count as the person's wish", async (t) => {
  const { fast, calls } = cloud(t);
  const asking = fast.ask({ scope: "pages", system: "Help.", text: JSON.stringify({ goal: "Set the title to Heron", lines: ["Private and confidential. Nobody else may see it."] }) });
  calls[0].say("fine");
  assert.equal(await asking, "fine");
});
test("kept once, even plain words of that work stay", async (t) => {
  const { fast } = cloud(t);
  for (const answer of [consent.kept, consent.pressedKeep, consent.join(consent.granted([wish]), consent.kept)])
    await assert.rejects(consent.within(answer, () => fast.ask({ scope: "text", system: "Help.", text: "Set the title to Heron" })), { code: "KEPT" });
});
// ---- Every kind of work ----
const fields = () => win("Trail Book", [field("Title"), field("Note")]);
function chat(t, { ready = true, active = false } = {}) {
  const h = { asked: [], local: [], elsewhere: [], looked: [], now: 1000 };
  const fast = {
    ready: () => ready, asking: "Asking Claude…", prepare() {}, stop() {},
    ask: async (q) => (h.asked.push(q), h.reply ?? '{"say":"From the cloud"}'),
  };
  const reason = new TextService({ fast });
  reason.request = async (messages) => (h.local.push(messages), '{"say":"From here"}');
  t.after(() => reason.stop());
  const brain = new Brain({
    library: { search: () => [], references: () => [], apps: () => [], index: () => new Map() },
    machine: { topics: [], inspect: async () => "", parse() {} },
    launcher: { inventory: () => [], find: () => null },
    memory: { list: () => [] },
    models: { fast, reason, stop() {} },
    online: { ...(active && { active: { fingerprint: "a" } }), askAutomatic: async (q) => (h.elsewhere.push(q), "Remote"), automatic: () => true },
  });
  const work = new Work({ models: brain.models });
  work.files = { read: async () => "Kiln log: 1240 degrees", preview: async (p) => ({ ...p, before: "", after: p.text }) };
  h.task = new Task({ brain, now: () => h.now, work, files: {}, scheme: {} });
  h.task.operator.question = () => null;
  h.task.operator.glance = async () => null;
  h.run = (route, input = "") => h.task.handle(route, { input, signal, status() {} });
  h.say = (input) => h.run(h.task.route(input), input);
  h.reason = (text, more) => h.run({ type: "reason", text, allowCloud: true, ...more }, text);
  h.press = (r, label) => h.run(h.task.consume(r.buttons.find((b) => b.label === label).id));
  return h;
}
const question = "Explain how to ask for a raise, and I'd hate for my boss to hear about it";
test("the chat keeps to itself what an earlier turn kept", async (t) => {
  const h = chat(t);
  await h.task.brain.advise("And why?", [{ user: "Hello", reply: "Hi", kept: true }], signal, { followUp: true });
  assert.deepEqual([h.asked.length, h.local.length], [0, 1]);
});
test("a request that plainly says so stays here, in every kind of work, without a question", async (t) => {
  const { fast, sent } = cloud(t, { openai: true });
  await assert.rejects(fast.ask({ scope: "text", system: "Help.", text: JSON.stringify({ request: "Set the title to Heron" + here }) }), { code: "KEPT" });
  await assert.rejects(fast.ask({ scope: "screen", system: "Help.", text: JSON.stringify({ goal: "Set the title", corrections: ["Heron" + here] }) }), { code: "KEPT" });
  assert.equal(sent(), "");
  const h = chat(t);
  assert.equal((await h.reason("Explain how tides work, but keep it local")).text, "From here");
  const w = windows(desk(fields()), { free: true, replies: [done] });
  assert.match((await w.start("Tidy up the title" + here)).text, /didn’t send it to Claude/);
  const p = pages.lab({ free: true, replies: [done] });
  await p.run(p.operator.pageTask("Tidy up the note" + here), "Tidy up the note" + here);
  assert.deepEqual([h.asked, w.asked, p.asked], [[], [], []]);
});
test("private words, codes and numbers go without a question", async (t) => {
  for (const text of ["My password is hunter2, set it", "card 4111 1111 1111 1111", wish, question]) {
    const { fast, calls } = cloud(t);
    const asking = fast.ask({ scope: "text", system: "Help.", text: JSON.stringify({ request: text }) });
    calls[0].say("fine");
    assert.equal(await asking, "fine", text);
  }
});
test("with sharing off or local only nothing is asked and nothing changes", async (t) => {
  const h = chat(t, { ready: false });
  assert.equal((await h.reason(question)).text, "From here");
  assert.equal(await h.task.understand("Sort out the tiles as usual" + hint, signal), null);
  const w = windows(desk(fields()), { sharing: false });
  assert.doesNotMatch((await w.start("Tidy up the title and the note" + hint)).text, /Should this stay/);
  assert.deepEqual([h.asked, w.asked], [[], []]);
});
test("ordinary requests go as before, without a question", async (t) => {
  const h = chat(t);
  assert.equal((await h.reason("Explain how tides work")).text, "From the cloud");
  const w = windows(desk(fields()), { replies: [put({ Title: "Heron" })] });
  assert.match((await w.start("Give this a proper title, Heron would fit")).text, /Title · Heron/);
  assert.ok(w.asked.length > 0);
});
