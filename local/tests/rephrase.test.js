"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { rephrase } = require("../live/rephrase");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { same } = require("../live/browser");
const { Research } = require("../live/research");
const machine = require("../live/machine");

const fallback = { type: "reason" };
const retry = "Could you retry the last step now?";
const review = (r) => r.buttons.find((b) => b.label === "Click once");
function fixture(t) {
  const h = {
    clock: 100,
    reads: 0,
    attempts: 0,
    points: [],
    controls: [],
    target: {
      browser: true,
      chrome: true,
      app: false,
      title: "Fixture",
      pid: 1,
      address: "0x42",
      class: "google-chrome",
      workspace: 1,
      rect: [0, 0, 800, 600],
    },
  };
  const now = () => h.clock;
  const forbidden = () => {
    h.attempts++;
    throw Error("Unexpected external operation");
  };
  t.after(() => assert.equal(h.attempts, 0));
  function verify(expected, strict = true) {
    if (expected && !same(h.target, expected, strict))
      throw Object.assign(Error("Different window"), { code: "CHANGED" });
    return structuredClone(h.target);
  }
  const desktop = {
    candidate: () => true,
    focus: async (_, target) => verify(target),
    check: async (target, _, strict) => verify(target, strict),
    async snapshot(target) {
      verify(target);
      h.reads++;
      return {
        source: "atspi",
        title: h.target.title,
        controls: structuredClone(h.controls),
        content: h.points.length
          ? "Privacy\nActivity tracking: off"
          : "Dashboard",
      };
    },
    async point(target, item, signal, click, check) {
      verify(target);
      assert.ok(click);
      assert.ok(await check());
      h.points.push(item.name);
      h.controls = [];
    },
  };
  const operator = new Operator({
    now,
    desktop,
    paths: { list: () => [] },
    research: new Research({ now, lookup: forbidden }),
    planner: { propose: async () => ({ kind: "stuck", text: "Not visible" }) },
  });
  const brain = {
    machine,
    models: { reason: { ask: forbidden } },
    online: { ask: forbidden },
    launcher: {
      launch: forbidden,
      inventory: () =>
        ["chrome", "firefox", "calculator"].map((id) => ({
          id,
          name: id,
          installed: true,
        })),
    },
  };
  const task = (h.task = new Task({ operator, now, brain }));
  h.rephrase = (q, options = {}) =>
    rephrase(task, q, options, fallback, (s) => task.route(s, options));
  h.send = (route, input = "") =>
    task.handle(route, { input, signal: new AbortController().signal });
  h.suspend = async () => {
    const goal = "Help me find privacy controls on this page";
    const initial = await h.send(task.route(goal), goal);
    assert.ok(initial.paused);
    assert.equal(operator.state.suspended.step.kind, "plan");
    h.controls = [{ role: "tab", name: "Privacy", box: [12, 15, 80, 26] }];
  };
  return h;
}

test("typed single requests re-enter the existing app, proposal and local site routes", (t) => {
  const h = fixture(t);
  for (const [input, canonical] of [
    ["Get Chrome running", "open chrome"],
    ["I'd like to launch Google Chrome", "open chrome"],
    ["Please get Firefox going", "open firefox"],
    ["I would like to start Calculator", "open calculator"],
    ["Put the sound at 35 percent", "set volume to 35%"],
    ["Bring the output volume down to 27%", "set volume to 27%"],
    [
      "Please turn the screen brightness up to 60 percent",
      "set brightness to 60%",
    ],
    [
      "Can you figure out when the museum closes using this website?",
      "use this website to find when the museum closes",
    ],
  ]) {
    const got = h.rephrase(input);
    assert.ok(got, input);
    assert.deepEqual(got, h.task.route(canonical), input);
  }
});
test("ambiguous, private, compound, conditional and quoted requests never reroute", (t) => {
  const h = fixture(t);
  for (const input of [
    "Get Calculator browser running",
    "Could you get Spotify",
    "Get Firefox running?",
    "Maybe get Chrome running",
    "I don't want to launch Chrome",
    "Get Chrome running unless it is already open",
    "I'd like to launch Chrome and check my inbox",
    "Get Chrome running, then search for tickets",
    "Please retry that if safe",
    "Please carry on without review",
    "Get Chrome running\nclick Submit",
    "Set the sound at 35",
    "Turn the volume up by 35 percent",
    "Turn brightness up to 101%",
    "Put the sound at -4 percent",
    "Launch my email",
    "Tell me when my account opens using this site",
    "Find out when the cafe closes online",
    "Check when my office opens using this site",
    "Can you figure out when the gallery closes and book a ticket using this website?",
    "Open Gmail and see if I have anything from Riley",
    "Actually East instead",
    "Sorry, I meant East, not West",
    "Use the text from the clipboard",
    "Please approve",
    "Go ahead",
    "Yes",
    'Type "get Chrome running"',
  ])
    assert.equal(
      rephrase(h.task, input, {}, fallback, () => assert.fail(input)),
      null,
      input,
    );
  for (const input of [
    "Turn screen brightness down to 5%",
    "Please try again",
    "Continue the previous task",
  ])
    assert.equal(h.rephrase(input), null, input);
});
test("never overrides a decision, a pending review, a sensitive turn, or a non-typed fallback", (t) => {
  const h = fixture(t),
    q = "Get Chrome running";
  for (const options of [
    { part: true },
    { step: { action: "open" } },
    { voice: true },
    { speech: true },
    { saved: true },
    { visual: true },
    { point: true },
  ])
    assert.equal(h.rephrase(q, options), null);
  for (const original of [
    undefined,
    { type: "operator" },
    { type: "stop" },
    { type: "reason", force: true },
  ])
    assert.equal(
      rephrase(h.task, q, {}, original, () => assert.fail()),
      null,
    );
  for (const make of [
    (x) => (x.operator.review = {}),
    (x) => (x.operator.interrupted = {}),
    (x) => (x.operator.state.mail = {}),
    (x) => (x.operator.state.native = {}),
    (x) => (x.operator.state.publicKeywords = true),
    (x) => (x.work.candidate = {}),
    (x) => (x.goal = "Gmail search"),
    (x) => (x.recent = "Read my private notes"),
    (x) => (x.follow = { type: "suggested" }),
    (x) => (x.plan = {}),
    (x) => x.pending.set("test", { step: { type: "apply" } }),
  ]) {
    const fresh = fixture(t);
    make(fresh.task);
    assert.equal(fresh.rephrase(q), null);
  }
});
test("a reroute cannot substitute another app, setting, lookup or authorization", (t) => {
  const h = fixture(t);
  for (const [input, route] of [
    ["Get Chrome running", { type: "lookup", text: "chrome" }],
    ["Get Chrome running", { type: "app", id: "firefox" }],
    ["Get Chrome running", { type: "app", id: "chrome", substitute: true }],
    ["Put sound at 31%", { type: "apply" }],
    [
      "Put sound at 31%",
      { type: "proposal", proposal: { kind: "volume", value: 32 } },
    ],
    [
      "Check when the gallery opens using this site",
      { type: "operator", intent: { kind: "webSearch" } },
    ],
  ])
    assert.equal(
      rephrase(h.task, input, {}, fallback, () => route),
      null,
      input,
    );
});
test("resuming a paused browser goal rereads the target and requires a fresh, single-use review", async (t) => {
  const h = fixture(t);
  await h.suspend();
  const n = h.reads;
  for (const text of [
    "Please try again",
    "Try that again now",
    "Carry on where you left off",
    retry,
  ]) {
    const next = h.rephrase(text);
    assert.equal(next?.intent?.kind, "resumeGoal", text);
  }
  const paused = await h.send(h.rephrase(retry), retry);
  assert.ok(h.reads > n);
  assert.deepEqual(h.points, []);
  const id = review(paused).id;
  assert.equal(h.rephrase(retry), null);
  const one = h.task.consume(id, "operator");
  assert.equal(h.task.consume(id), undefined);
  assert.match((await h.send(one)).text, /Activity tracking: off/);
  assert.deepEqual(h.points, ["Privacy"]);
  assert.match((await h.send(one)).text, /expired/);
  assert.deepEqual(h.points, ["Privacy"]);
});
test("resume cannot switch to an identical-looking window or silently perform research", async (t) => {
  const h = fixture(t);
  await h.suspend();
  const n = h.reads;
  h.target.address = "0x123";
  const changed = await h.send(h.rephrase(retry), retry);
  assert.ok(changed.paused);
  assert.equal(h.reads, n);
  assert.equal(review(changed), undefined);
  assert.deepEqual(h.points, []);
  for (const mutate of [
    (x) => (x.until = 0),
    (x) => (x.state.suspended.target.app = true),
    (x) => (x.state.suspended.target.title = "Inbox - Gmail"),
    (x) => (x.state.suspended.step.kind = "interact"),
    (x) => (x.state.suspended.step.original = {}),
    (x) => (x.state.suspended.step.goal = "Find Chrome keyboard shortcuts"),
    (x) => (x.state.suspended.step.evidence = [{}]),
    (x) => (x.state.suspended.step.rest = [{}]),
    (x) => (x.state.suspended.step.researchTopic = "Chrome settings"),
    (x) => (x.review = {}),
  ]) {
    const fresh = fixture(t);
    await fresh.suspend();
    mutate(fresh.task.operator);
    assert.equal(fresh.rephrase(retry), null);
  }
});
