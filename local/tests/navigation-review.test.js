"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { same } = require("../live/browser");

const topic = "Use this website to find the telescope size";
const opinion = "Second opinion…";
const send = "Send once";
const click = "Click once";
const has = (r, label) => r.buttons.some((b) => b.label === label);
const link = (name, x) => ({ role: "link", name, box: [x, 150, 90, 30] });
function lab() {
  const h = {
    now: 1000,
    local: "A",
    reply: '{"index":2}',
    sent: [],
    clicks: [],
    info: { model: "Mock adviser", fingerprint: "demo", cap: 1, used: 0 },
    target: {
      browser: true,
      app: false,
      chrome: true,
      title: "Ridge Observatory - Google Chrome",
      pid: process.pid + 1,
      address: "0x123",
      workspace: 1,
      rect: [20, 30, 800, 600],
      class: "google-chrome",
    },
    page: {
      source: "atspi",
      content: "Explore\nTours\nEquipment",
      controls: [link("Tours", 60), link("Equipment", 200)],
    },
  };
  function current(target, signal, strict = true) {
    signal.throwIfAborted();
    if (target && !same(target, h.target, strict))
      throw Object.assign(new Error("Window changed"), { code: "CHANGED" });
    return structuredClone(h.target);
  }
  const desktop = {
    candidate: () => true,
    focus: async (s, t) => current(t, s),
    check: async (t, s, strict) => current(t, s, strict),
    async snapshot(t, s) {
      current(t, s);
      if (h.unavailable)
        throw Object.assign(Error("Not ready"), { code: "READ" });
      return { ...structuredClone(h.page), title: t.title };
    },
    async point(t, item, s, action, verify) {
      current(t, s);
      if (!action || !(await verify()))
        throw Object.assign(new Error("Control changed"), { code: "CHANGED" });
      h.clicks.push(item.name);
      h.page = {
        source: "atspi",
        content: "The telescope is six metres wide.",
        controls: [],
      };
    },
  };
  const brain = {
    models: {
      reason: {
        async ask(messages, s, limit) {
          s.throwIfAborted();
          return limit === 1 ? h.local : '{"kind":"answer","line":0}';
        },
      },
    },
    online: {
      describe: () => h.info,
      async ask(text, options) {
        h.sent.push({ text, options });
        await h.during?.();
        return h.reply;
      },
    },
    stop() {},
  };
  const now = () => h.now;
  const operator = new Operator({
    desktop,
    now,
    paths: { list: () => [] },
    native: {},
    themes: {},
    research: {},
    tabReader: async () => [],
  });
  const task = (h.task = new Task({
    operator,
    brain,
    work: { clear() {} },
    now,
  }));
  h.run = (route, opts = {}) =>
    task.handle(route, {
      input: "",
      signal: new AbortController().signal,
      ...opts,
    });
  h.start = (opts = {}) =>
    h.run(task.route(topic, opts), { input: topic, ...opts });
  h.take = (r, label) => {
    const b = r.buttons.find((b) => b.label === label);
    assert.ok(
      b,
      "Missing " + label + " among " + r.buttons.map((x) => x.label).join(", "),
    );
    const step = task.consume(b.id);
    assert.ok(step);
    assert.equal(task.consume(b.id), undefined);
    return step;
  };
  h.press = (r, label, opts) => h.run(h.take(r, label), opts);
  h.preview = async () => h.press(await h.start(), opinion);
  return h;
}
function movingMenu(positions) {
  const h = lab();
  const desktop = h.task.operator.desktop;
  const snapshot = desktop.snapshot.bind(desktop);
  const point = desktop.point.bind(desktop);
  h.keys = [];
  h.locations = [];
  desktop.tree = { canScroll: async () => true };
  desktop.key = async (t, name, signal, guard) => {
    assert.equal(await guard(), true);
    h.keys.push(name);
  };
  desktop.snapshot = async (...args) => {
    if (h.keys.length && positions.length) {
      const x = positions.shift();
      h.page = {
        source: "atspi",
        content: "Directions",
        controls: x ? [link("Directions", x)] : [],
      };
    }
    return snapshot(...args);
  };
  desktop.point = async (t, item, ...args) => {
    h.locations.push(item.box[0]);
    return point(t, item, ...args);
  };
  const input = "Scroll down until you find the Directions link and click it";
  h.scan = () => h.run(h.task.route(input), { input });
  return h;
}
test("scrolling waits for the target to settle before offering one reviewed click", async () => {
  const h = movingMenu([190, 150, 120, 120]);
  const r = await h.scan();
  assert.ok(has(r, click));
  assert.deepEqual(h.keys, ["pageDown"]);
  assert.deepEqual(h.locations, []);
  await h.press(r, click);
  assert.deepEqual(h.locations, [120]);
  assert.deepEqual(h.clicks, ["Directions"]);
  assert.deepEqual(h.sent, []);
});
test("a moving or vanished scan target pauses without more keys or clicks", async () => {
  for (const positions of [
    [185, 176, 120, 94, 72],
    [194, null],
  ]) {
    const h = movingMenu(positions);
    const r = await h.scan();
    assert.ok(r.paused);
    assert.equal(has(r, click), false);
    assert.ok(has(r, "Keep looking"));
    assert.deepEqual(h.keys, ["pageDown"]);
    assert.deepEqual(h.locations, []);
    assert.deepEqual(h.sent, []);
  }
});
test("a target that moves after the scroll review still invalidates approval", async () => {
  const h = movingMenu([145]);
  const review = await h.scan();
  assert.ok(has(review, click));
  h.page.controls[0].box[0] = 185;
  const r = await h.press(review, click);
  assert.match(r.text, /changed during review/);
  assert.deepEqual(h.keys, ["pageDown"]);
  assert.deepEqual(h.locations, []);
  assert.deepEqual(h.sent, []);
});
test("site advice requires distinct preview, send and click reviews before local readback", async () => {
  const h = lab();
  const first = await h.start();
  assert.ok(has(first, click));
  assert.ok(has(first, opinion));
  assert.ok(!has(first, send));
  const preview = await h.press(first, opinion);
  assert.equal(
    h.task.consume(first.buttons.find((b) => b.label === click).id),
    undefined,
  );
  assert.ok(has(preview, send));
  assert.ok(!has(preview, click));
  assert.match(preview.text, /Mock adviser/);
  assert.doesNotMatch(preview.text, /Explore|Ridge|Chrome/);
  assert.equal(h.sent.length, 0);
  const proposed = await h.press(preview, send);
  assert.equal(h.sent.length, 1);
  const { text, options } = h.sent[0];
  assert.equal(options.expected, "demo");
  assert.equal(options.purpose, "navigation");
  const question = JSON.parse(text);
  assert.deepEqual(question, {
    goal: "find telescope size",
    options: [
      { index: 1, label: "Tours" },
      { index: 2, label: "Equipment" },
    ],
  });
  for (const s of [
    question.goal,
    ...question.options.map((o) => o.index + ". " + o.label),
  ])
    assert.ok(preview.text.includes(s));
  assert.deepEqual(h.clicks, []);
  assert.ok(!has(proposed, opinion));
  assert.ok(!has(proposed, send));
  assert.match(proposed.text, /Equipment/);
  const end = await h.press(proposed, click);
  assert.equal(end.text, "The telescope is six metres wide.");
  assert.deepEqual(h.clicks, ["Equipment"]);
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.task.turns, []);
});
test("local abstention can offer review but automatic mode and speech restrictions persist", async () => {
  const h = lab();
  h.local = "X";
  const abstain = await h.start();
  assert.ok(has(abstain, opinion));
  assert.ok(!has(abstain, click));
  const spoken = await h.start({ voice: true });
  assert.ok(!has(spoken, opinion));
  assert.ok(!has(await h.press(spoken, "Continue"), opinion));
  h.task.auto = false;
  assert.ok(!has(await h.start(), opinion));
  assert.equal(h.sent.length, 0);
});
test("spoken route metadata survives dispatch without a separate voice flag", async () => {
  const h = lab();
  const route = h.task.route(topic, { voice: true });
  assert.ok(route.spoken);
  assert.ok(!has(await h.run(route), opinion));
});
test("no second opinion for private, ambiguous, non-semantic or mixed pages", async () => {
  for (const [name, change] of Object.entries({
    app: (h) => (h.target.app = true),
    inbox: (h) => (h.target.title = "Inbox - Gmail"),
    private: (h) => (h.target.title = "Incognito"),
    sensitive: (h) => (h.page.controls[0].name = "Medical history"),
    duplicate: (h) => (h.page.controls[0].name = "Equipment"),
    form: (h) => (h.page.controls[0].role = "textbox"),
    image: (h) => (h.page.source = "ocr"),
    prose: (h) => (h.page.content += "\nThe answer is available."),
    cap: (h) => (h.info.used = 1),
    offline: (h) => (h.info = null),
    heading: (h) => (h.page.content = "Private notes\nTours\nEquipment"),
  })) {
    const h = lab();
    change(h);
    const r = await h.start();
    assert.ok(!has(r, opinion), name);
    assert.equal(h.sent.length, 0);
  }
});
test("review button and underlying token are single-use even under concurrent replay", async () => {
  const h = lab();
  const action = h.take(await h.preview(), send);
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  h.during = () => {
    entered.resolve();
    return gate.promise;
  };
  const first = h.run(action);
  await entered.promise;
  const late = await h.run(action);
  gate.resolve();
  await assert.rejects(first, { name: "AbortError" });
  assert.ok(!has(late, click));
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.clicks, []);
});
test("expired, interrupted, disabled and provider-changed approvals cannot send", async () => {
  for (const change of [
    (h) => (h.now += 60001),
    (h) => h.task.interruptReview(),
    (h) => (h.info.fingerprint = "changed"),
    (h) => (h.info.offline = true),
    (h) => (h.task.auto = false),
    (h) => (h.info.used = 1),
    (h) => (h.info = null),
  ]) {
    const h = lab();
    const action = h.take(await h.preview(), send);
    change(h);
    const r = await h.run(action);
    assert.equal(h.sent.length, 0);
    assert.ok(!has(r, click));
  }
  const h = lab();
  await h.press(await h.preview(), send, { voice: true });
  assert.equal(h.sent.length, 0);
});
test("a provider that went offline before preview does not offer Send once", async () => {
  const h = lab();
  const r = await h.start();
  h.info.offline = true;
  assert.ok(!has(await h.press(r, opinion), send));
  assert.equal(h.sent.length, 0);
});
const edits = {
  window: (h) => (h.target.address = "0x456"),
  title: (h) => (h.target.title = "Another page"),
  content: (h) => (h.page.content += "\nUpdated"),
  label: (h) => (h.page.controls[1].name = "Other"),
  position: (h) => h.page.controls[0].box[0]++,
  duplicate: (h) => (h.page.controls[0].name = "Equipment"),
  source: (h) => (h.page.source = "ocr"),
  hidden: (h) => (h.page.controls[1].hidden = true),
  disabled: (h) => (h.page.controls[1].enabled = false),
};
test("changes before preview revoke the offer", async () => {
  for (const [name, change] of Object.entries(edits)) {
    const h = lab();
    const r = await h.start();
    change(h);
    assert.ok(!has(await h.press(r, opinion), send), name);
    assert.equal(h.sent.length, 0);
  }
});
test("rechecking after approval prevents sending changed content or labels", async () => {
  for (const [name, change] of Object.entries(edits)) {
    const h = lab();
    const preview = await h.preview();
    change(h);
    const r = await h.press(preview, send);
    assert.equal(h.sent.length, 0, name);
    assert.ok(!has(r, click));
  }
});
test("changed controls or target during the request cannot produce click authority", async () => {
  for (const [name, change] of Object.entries({
    ...edits,
    policy: (h) => (h.task.auto = false),
  })) {
    const h = lab();
    h.during = () => change(h);
    const r = await h.press(await h.preview(), send);
    assert.equal(h.sent.length, 1);
    assert.ok(!has(r, click), name);
    assert.ok(!has(r, opinion));
    assert.deepEqual(h.clicks, []);
  }
});
test("after a model suggestion, the click still requires identical controls", async () => {
  const h = lab();
  const r = await h.press(await h.preview(), send);
  h.page.controls.reverse();
  await h.press(r, click);
  assert.deepEqual(h.clicks, []);
  assert.equal(h.sent.length, 1);
});
test("invalid replies and provider failures permit local recovery only", async () => {
  for (const reply of [
    "A",
    '{"index":-1}',
    '{"index":3}',
    '{"index":1,"index":2}',
    '{"index":2,"action":"click"}',
    null,
  ]) {
    const h = lab();
    h.reply = reply;
    if (reply === null)
      h.during = () => {
        throw Error("mock failure");
      };
    const r = await h.press(await h.preview(), send);
    assert.ok(!has(r, click));
    assert.ok(!has(r, opinion));
    const retry = await h.press(r, "Try again");
    assert.ok(!has(retry, opinion));
    assert.equal(h.sent.length, 1);
    assert.deepEqual(h.clicks, []);
  }
});
test("cancellation rejects a late reply and revokes the send token", async () => {
  const h = lab();
  const c = new AbortController();
  h.during = () => c.abort();
  const action = h.take(await h.preview(), send);
  await assert.rejects(h.run(action, { signal: c.signal }), {
    name: "AbortError",
  });
  const retry = await h.run(action);
  assert.ok(!has(retry, click));
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.clicks, []);
});

test("a failed first read preserves voice origin across a typed retry", async () => {
  const h = lab();
  h.unavailable = true;
  const r = await h.start({ voice: true });
  h.unavailable = false;
  const retry = await h.press(r, "Retry");
  assert.ok(!has(retry, opinion));
  assert.equal(h.sent.length, 0);
});
test("canceling preview invalidates its send button and never contacts the provider", async () => {
  const h = lab();
  const preview = await h.preview();
  const id = preview.buttons.find((b) => b.label === send).id;
  await h.press(preview, "Cancel");
  assert.equal(h.task.consume(id), undefined);
  assert.equal(h.sent.length, 0);
  assert.deepEqual(h.clicks, []);
});

test("an unchanged approved click is never repeated by Continue", async () => {
  const h = lab();
  const original = h.page;
  const point = h.task.operator.desktop.point;
  h.task.operator.desktop.point = async (...args) => {
    await point(...args);
    h.page = original;
  };
  const approval = await h.start();
  const result = await h.press(approval, click);
  assert.match(result.text, /repeat the click/);
  assert.equal(h.clicks.length, 1);
  assert.ok(!has(result, click));
  const again = await h.press(result, "Continue");
  assert.ok(!has(again, click));
  h.page = {
    source: "atspi",
    content: "The telescope is six metres wide.",
    controls: [],
  };
  const answer = await h.press(again, "Continue");
  assert.match(answer.text, /six metres/);
  assert.deepEqual(h.clicks, ["Tours"]);
});

test("an action-like membership link is never substituted for another destination or sent out", async () => {
  const h = lab();
  h.page.controls[0].name = "Join the choir";
  h.page.content = "Explore\nJoin the choir\nEquipment";
  h.task.brain.models.reason.ask = async () =>
    JSON.stringify({ kind: "choose", index: 0, why: "Auditions" });
  const r = await h.start();
  assert.match(r.text, /left it alone/);
  assert.ok(!has(r, click) && !has(r, opinion));
  assert.equal(h.sent.length, 0);
  assert.equal(h.clicks.length, 0);
});

test("a pointer detour revokes old approval and resumes on the exact tab with a fresh review", async () => {
  const h = lab();
  const counts = [];
  h.task.operator.inspectPointer = async ({ countdown }) => {
    counts.push(countdown);
    return { text: "Tours link." };
  };
  const initial = await h.start();
  const id = initial.buttons.find((b) => b.label === click).id;
  const input = "What am I pointing at?";
  const point = await h.run(h.task.route(input), { input });
  assert.equal(h.task.consume(id), undefined);
  assert.equal(h.task.operator.review, null);
  assert.equal(h.task.operator.offer, null);
  assert.equal(point.text, "Tours link.");
  assert.ok(has(point, "Continue"));
  const second = await h.press(point, "Check pointer");
  assert.deepEqual(counts, [false, true]);
  assert.ok(has(second, "Continue"));
  assert.ok(!has(second, click));
  const again = await h.press(second, "Continue");
  assert.ok(has(again, click));
  assert.ok(!has(again, opinion));
  assert.notEqual(again.buttons.find((b) => b.label === click).id, id);
  assert.deepEqual(h.clicks, []);
  assert.deepEqual(h.sent, []);
});
test("a pointer detour never resumes a suspended question on a different tab", async () => {
  const h = lab();
  h.task.operator.inspectPointer = async () => ({
    text: "Look again",
    paused: true,
  });
  h.local = "X";
  const original = await h.start();
  assert.ok(has(original, "Continue"));
  const input = "What am I pointing at?";
  const point = await h.run(h.task.route(input), { input });
  h.target.title = "Something else - Google Chrome";
  const r = await h.press(point, "Continue");
  assert.ok(r.paused);
  assert.ok(!has(r, click) && !has(r, opinion));
  assert.deepEqual(h.clicks, []);
  assert.deepEqual(h.sent, []);
});
test("a manually opened link can be read but no activation or auto escalation survives", async () => {
  const h = lab();
  const label = "Join the tour";
  h.page = {
    source: "atspi",
    content: label + "\nOur location",
    controls: [link(label, 30), link("Our location", 180)],
  };
  h.task.brain.models.reason.ask = async () =>
    JSON.stringify({
      kind: "choose",
      index: 0,
      why: "This is about the tour.",
    });
  const input = "Use this website to find out when the walking tour starts";
  const first = await h.run(h.task.route(input), { input });
  assert.match(first.text, /left it alone/);
  const waiting = await h.press(first, "Continue");
  assert.ok(!has(waiting, click));
  h.page = {
    source: "atspi",
    content: "Visitors can join the tour at noon.",
    controls: [],
  };
  h.task.brain.models.reason.ask = async () =>
    JSON.stringify({ kind: "answer", line: 0 });
  const answer = await h.press(waiting, "Continue");
  assert.match(answer.text, /at noon/);
  assert.equal(h.sent.length, 0);
  assert.deepEqual(h.clicks, []);
});

function withheldSection(label) {
  const h = lab();
  h.page.controls.push(link(label, 355));
  h.page.content += "\n" + label;
  h.task.brain.models.reason.ask = async () =>
    JSON.stringify({ kind: "choose", index: 0, why: "Relevant section." });
  h.redirect = async (first) => {
    const input = "try " + label + " instead";
    const route = h.task.route(input);
    assert.equal(route?.intent?.kind, "redirectLink");
    const reply = await h.run(route, { input });
    assert.equal(
      h.task.consume(first.buttons.find((b) => b.label === click).id),
      undefined,
    );
    return reply;
  };
  return h;
}
test("an exact withheld correction keeps the question for a manual visit and offers no action", async () => {
  for (const label of [
    "Order of speakers",
    "Print editions",
    "Join the tour",
  ]) {
    const h = withheldSection(label);
    const first = await h.start();
    const visit = await h.redirect(first);
    assert.ok(visit.paused && has(visit, "Continue"));
    assert.ok(!has(visit, click) && !has(visit, opinion));
    assert.ok(!visit.text.includes(label));
    const unchanged = await h.press(visit, "Continue");
    assert.ok(unchanged.paused && has(unchanged, "Continue"));
    assert.ok(!has(unchanged, click) && !has(unchanged, opinion));
    h.page = {
      source: "atspi",
      content: "The telescope is six metres wide.",
      controls: [],
    };
    h.task.brain.models.reason.ask = async () =>
      JSON.stringify({ kind: "answer", line: 0 });
    const answer = await h.press(unchanged, "Continue");
    assert.equal(answer.text, h.page.content);
    assert.deepEqual(h.sent, []);
    assert.deepEqual(h.clicks, []);
    assert.equal(h.task.operator.review, null);
  }
});
test("a withheld correction cannot turn into an action on another page or an ambiguous item", async () => {
  for (const mode of [
    "duplicate",
    "hidden",
    "disabled",
    "sensitive",
    "editable",
    "protected",
    "mailRow",
    "button",
    "changed",
    "title",
  ]) {
    const h = withheldSection("Print editions");
    const item = h.page.controls[2];
    if (mode === "duplicate") h.page.controls.push(link(item.name, 490));
    else if (mode === "button") item.role = mode;
    else if (!["changed", "title"].includes(mode)) item[mode] = true;
    const first = await h.start();
    if (mode === "changed") h.page.content += "\nChanged";
    const r = await h.redirect(first);
    if (mode === "title") {
      h.target.title = "Different page - Google Chrome";
      const stopped = await h.press(r, "Continue");
      assert.ok(stopped.paused);
      assert.ok(!has(stopped, click) && !has(stopped, opinion));
    } else assert.ok(!has(r, "Continue"));
    assert.ok(!has(r, click) && !has(r, opinion));
    assert.deepEqual(h.sent, []);
    assert.deepEqual(h.clicks, []);
  }
});
test("an order of events can be named for a manual visit but never clicked", async () => {
  for (const [label, visible] of [
    ["Order of speakers", true],
    ["Order of the day", true],
    ["Order of the sessions", true],
    ["Order now", false],
    ["Order of payment", false],
    ["Order of delete", false],
    ["Order of service then pay", false],
  ]) {
    const h = withheldSection(label);
    let seen;
    h.task.brain.models.reason.ask = async (msgs) => {
      seen = JSON.parse(msgs[1].content).options.some((o) => o.label === label);
      return JSON.stringify({ kind: "choose", index: 2, why: "This section." });
    };
    const r = await h.start();
    assert.equal(seen, visible, label);
    assert.equal(r.text.includes("left it alone"), visible, label);
    assert.ok(!has(r, click) && !has(r, opinion));
    assert.deepEqual(h.sent, []);
    assert.deepEqual(h.clicks, []);
  }
});
test("a typed or spoken redirect replaces a link review and preserves the original local question", async () => {
  for (const [input, voice] of [
    ["No, try Equipment instead", false],
    ["try Equipment", true],
    ["Actually, click on Equipment instead.", false],
  ]) {
    const h = lab(),
      first = await h.start();
    assert.match(first.text, /Click “Tours”/);
    if (voice) h.task.interruptReview();
    const correction = h.task.route(input, { voice });
    assert.equal(correction?.intent?.kind, "redirectLink", input);
    const review = await h.run(correction, { input, voice });
    assert.match(review.text, /Click “Equipment”/);
    assert.ok(has(review, click) && !has(review, opinion));
    assert.equal(
      h.task.consume(first.buttons.find((b) => b.label === click).id),
      undefined,
    );
    assert.deepEqual(h.clicks, []);
    const result = await h.press(review, click);
    assert.match(result.text, /six metres/);
    assert.deepEqual(h.clicks, ["Equipment"]);
    assert.deepEqual(h.sent, []);
  }
});
test("a redirect cannot click on changed, withheld or inexact targets, or outlive its review", async () => {
  for (const reason of [
    "expired",
    "changed",
    "removed",
    "duplicate",
    "other",
    "hidden",
    "sensitive",
    "disabled",
    "partial",
    "effect",
    "ocr",
    "stale",
  ]) {
    const h = lab();
    if (reason === "effect") {
      h.page.controls.push(link("Join the club", 370));
      h.page.content += "\nJoin the club";
      h.task.brain.models.reason.ask = async () =>
        JSON.stringify({ kind: "choose", index: 0, why: "Relevant section." });
    }
    const first = await h.start();
    assert.ok(has(first, click), first.text);
    const input =
      "try " +
      (reason === "partial"
        ? "Equip"
        : reason === "effect"
          ? "Join the club"
          : "Equipment");
    const correction = h.task.route(input);
    assert.equal(correction?.intent?.kind, "redirectLink", reason);
    if (reason === "expired") h.now += 61000;
    if (reason === "changed") h.page.content += "\nChanged";
    if (reason === "removed") h.page.controls.pop();
    if (reason === "duplicate") h.page.controls.push(link("Equipment", 370));
    if (reason === "other") h.target.address = "0x999";
    if (reason === "ocr") h.page.source = "ocr";
    if (reason === "stale") h.task.interruptReview();
    if (["hidden", "disabled", "sensitive"].includes(reason))
      h.page.controls[1][reason] = true;
    const result = await h.run(correction, { input });
    assert.ok(!has(result, click) && !has(result, opinion), reason);
    assert.deepEqual(h.clicks, []);
    assert.deepEqual(h.sent, []);
  }
});

test("page-only questions may offer a reviewed detour on a pure public menu, never on a page with facts", async () => {
  const question =
    "Does the venue on this page have an exhibit about the telescope?";
  for (const force of ["menu", "visible", "limit", "app"]) {
    const h = lab();
    if (force === "visible")
      h.page.content += "\nThe public exhibit is open on Wednesday.";
    if (force === "app") h.target.app = true;
    const input =
      force === "limit"
        ? question.slice(0, -1) + " without leaving this page?"
        : question;
    const q = h.task.route(input);
    assert.equal(q.intent.kind, "readPage");
    const result = await h.run(q, { input });
    if (force === "menu") {
      assert.ok(has(result, click), result.text);
      assert.match(result.text, /look beyond it/);
    } else assert.ok(!has(result, click), force);
    assert.ok(!has(result, opinion));
    assert.deepEqual(h.clicks, []);
    assert.deepEqual(h.sent, []);
  }
});

async function missedSection(extra = []) {
  const h = lab();
  h.page.controls.push(...extra);
  if (extra.length)
    h.page.content += "\n" + extra.map((x) => x.name).join("\n");
  const original = structuredClone(h.page);
  const first = await h.start();
  assert.ok(has(first, click), first.text);
  const goals = [];
  h.task.brain.models.reason.ask = async (messages) => {
    const request = JSON.parse(messages.at(-1).content);
    goals.push(request.goal);
    return JSON.stringify(
      h.clicks.length === 1 ? { kind: "stuck" } : { kind: "answer", line: 0 },
    );
  };
  const missing = await h.press(first, click);
  assert.deepEqual(h.clicks, ["Tours"]);
  assert.ok(has(missing, "Check previous links"), missing.text);
  assert.ok(!has(missing, click) && !has(missing, opinion));
  return { h, original, missing, goals };
}
test("after a dead end, checking the original menu keeps the question and requires a new click", async () => {
  const { h, original, missing, goals } = await missedSection();
  h.page = original;
  const review = await h.press(missing, "Check previous links");
  assert.match(review.text, /Click “Equipment”/);
  assert.ok(!has(review, opinion));
  assert.deepEqual(h.clicks, ["Tours"]);
  const final = await h.press(review, click);
  assert.match(final.text, /six metres/);
  assert.deepEqual(h.clicks, ["Tours", "Equipment"]);
  assert.deepEqual(h.sent, []);
  assert.equal(goals.length, 2);
  assert.equal(goals[0], goals[1]);
  assert.match(goals[0], /telescope size/);
});
test("a previous menu with multiple links only offers safe unvisited labels, then rechecks", async () => {
  for (const change of [false, true]) {
    const { h, original, missing } = await missedSection([
      link("History", 375),
    ]);
    h.page = original;
    const pick = await h.press(missing, "Check previous links");
    assert.ok(
      has(pick, "Review Equipment") &&
        !has(pick, "Review Tours") &&
        has(pick, "Review History"),
    );
    assert.ok(!has(pick, click));
    if (change) h.page.controls[1].disabled = true;
    const review = await h.press(pick, "Review Equipment");
    assert.equal(has(review, click), !change);
    assert.deepEqual(h.clicks, ["Tours"]);
    assert.deepEqual(h.sent, []);
  }
});
test("a return is single use and bound to the same visible menu with no automatic navigation", async () => {
  for (const change of [
    "expired",
    "interrupt",
    "still there",
    "changed",
    "window",
    "workspace",
    "protected",
    "duplicate",
    "disabled",
    "ocr",
    "voice",
  ]) {
    const { h, original, missing } = await missedSection();
    const route = h.take(missing, "Check previous links");
    if (change !== "still there") h.page = original;
    if (change === "expired") h.now += 91000;
    if (change === "interrupt") h.task.interruptReview();
    if (change === "changed") h.page.content += "\nPrice changed";
    if (change === "window") h.target.pid++;
    if (change === "workspace") h.target.workspace++;
    if (change === "protected") h.page.controls[1].protected = true;
    if (change === "duplicate") h.page.controls.push(link("Equipment", 375));
    if (change === "disabled") h.page.controls[1].disabled = true;
    if (change === "ocr") h.page.source = "ocr";
    const result = await h.run(route, { voice: change === "voice" });
    assert.ok(!has(result, click) && !has(result, opinion), change);
    assert.ok(!has(await h.run(route), click));
    assert.deepEqual(h.clicks, ["Tours"]);
    assert.deepEqual(h.sent, []);
  }
});

async function previousMenu(extra = []) {
  const setup = await missedSection([link("History", 375), ...extra]);
  const { h, original, missing } = setup;
  h.page = original;
  const menu = await h.press(missing, "Check previous links");
  assert.ok(has(menu, "Review Equipment"), menu.text);
  return { ...setup, menu };
}
function resumeMenu(h, voice = true) {
  const input = "continue";
  const route = h.task.route(input, { voice });
  assert.equal(route.intent?.kind, "resumeLinks");
  return h.run(route, { input, voice });
}

test("speech revokes the old menu and continue restores safe choices without approval or inference", async () => {
  const { h, menu, goals } = await previousMenu();
  h.task.interruptReview();
  for (const b of menu.buttons) assert.equal(h.task.consume(b.id), undefined);
  const fresh = await resumeMenu(h);
  assert.ok(has(fresh, "Review Equipment") && has(fresh, "Review History"));
  assert.ok(
    !has(fresh, "Review Tours") && !has(fresh, click) && !has(fresh, opinion),
  );
  for (const b of menu.buttons) assert.equal(h.task.consume(b.id), undefined);
  const review = await h.press(fresh, "Review Equipment");
  assert.ok(has(review, click) && !has(review, opinion));
  assert.deepEqual(h.clicks, ["Tours"]);
  assert.deepEqual(h.sent, []);
  assert.equal(goals.length, 1);
  const final = await h.press(review, click);
  assert.match(final.text, /six metres/);
  assert.deepEqual(h.clicks, ["Tours", "Equipment"]);
  assert.deepEqual(goals, [goals[0], goals[0]]);
  assert.deepEqual(h.sent, []);
});

test("continue restores the menu offset without refreshing the original checkpoint", async () => {
  const { h, menu, goals } = await previousMenu([
    link("Archives", 475),
    link("Exhibits", 575),
  ]);
  const more = await h.press(menu, "More links");
  h.now += 89999;
  h.task.interruptReview();
  const resumed = await resumeMenu(h, false);
  assert.deepEqual(
    resumed.buttons.map((b) => b.label),
    more.buttons.map((b) => b.label),
  );
  h.now++;
  h.task.interruptReview();
  const expired = await resumeMenu(h);
  assert.match(expired.text, /couldn’t verify/);
  assert.ok(!has(expired, click) && !has(expired, "Review Archives"));
  assert.deepEqual(h.clicks, ["Tours"]);
  assert.deepEqual(h.sent, []);
  assert.equal(goals.length, 1);
});

test("a changed or cancelled previous menu cannot be restored even by replaying continue", async () => {
  for (const change of [
    "cancel",
    "task",
    "title",
    "page",
    "address",
    "private",
    "protected",
    "ocr",
    "unavailable",
  ]) {
    const { h, menu, goals } = await previousMenu();
    const stale = h.task.route("continue");
    const original = structuredClone({ target: h.target, page: h.page });
    if (change === "cancel") await h.press(menu, "Cancel");
    if (change === "task") await h.run(h.task.route("browser help"));
    h.task.interruptReview();
    if (change === "title") h.target.title += " updated";
    if (change === "page") h.page.content += "\nChanged";
    if (change === "address") h.target.address = "0x456";
    if (change === "private") h.target.private = true;
    if (change === "protected") h.page.controls[1].protected = true;
    if (change === "ocr") h.page.source = "ocr";
    if (change === "unavailable") h.unavailable = true;
    const result = await h.run(stale);
    Object.assign(h, original, { unavailable: false });
    for (const r of [result, await h.run(stale)]) {
      assert.ok(
        !r.buttons.some((b) =>
          /^Review |^Click once$|^Second opinion|^Check previous links/.test(
            b.label,
          ),
        ),
        change,
      );
      assert.doesNotMatch(r.text, /Equipment|History|telescope/, change);
    }
    assert.deepEqual(h.clicks, ["Tours"]);
    assert.deepEqual(h.sent, []);
    assert.equal(goals.length, 1);
  }
});

test("a restored menu rejects pre-interruption selections and spoken approval", async () => {
  for (const voice of [false, true]) {
    const { h, menu, goals } = await previousMenu();
    const old = h.take(menu, "Review Equipment");
    h.task.interruptReview();
    const fresh = await resumeMenu(h);
    const route = voice ? h.take(fresh, "Review Equipment") : old;
    const result = await h.run(route, { voice });
    assert.match(result.text, /couldn’t verify/);
    assert.ok(!has(result, click) && !has(result, opinion));
    assert.deepEqual(h.clicks, ["Tours"]);
    assert.deepEqual(h.sent, []);
    assert.equal(goals.length, 1);
  }
});

test("cancelling during the fresh semantic read cannot publish the restored menu", async () => {
  const { h, goals } = await previousMenu();
  h.task.interruptReview();
  const controller = new AbortController();
  const desktop = h.task.operator.desktop;
  const snapshot = desktop.snapshot;
  desktop.snapshot = async (...args) => {
    const snap = await snapshot(...args);
    controller.abort();
    return snap;
  };
  const route = h.task.route("continue");
  await assert.rejects(h.run(route, { signal: controller.signal }), {
    name: "AbortError",
  });
  desktop.snapshot = snapshot;
  assert.match((await h.run(route)).text, /couldn’t verify/);
  assert.equal(h.task.operator.backReview, null);
  assert.deepEqual(h.clicks, ["Tours"]);
  assert.deepEqual(h.sent, []);
  assert.equal(goals.length, 1);
});

test("an implicit page reference needs a fresh browser and a public menu before suggesting any link", async () => {
  const q = "Which days have early tours on here?";
  for (const available of [false, true, null]) {
    const h = lab();
    h.task.operator.desktop.candidate = () => available;
    const route = available ? h.task.route(q) : h.task.operator.route(q);
    if (!available) {
      assert.ok(!route?.intent?.section);
      continue;
    }
    assert.equal(route.intent.kind, "readPage");
    assert.equal(route.intent.question, q);
    assert.equal(route.intent.section.localOnly, true);
    const result = await h.run(route, { input: q });
    assert.ok(has(result, click) && !has(result, opinion), result.text);
    assert.match(result.text, /look beyond/);
    assert.deepEqual(h.clicks, []);
    assert.deepEqual(h.sent, []);
  }
});
test("reading a menu never turns a direct quote, mixed content, changed tab or a form into a site action", async () => {
  for (const mode of [
    "visible",
    "input",
    "quote",
    "changed",
    "actions",
    "mail",
  ]) {
    const h = lab();
    if (mode === "mail") h.target.app = true;
    if (mode === "actions") {
      h.page.controls.push(link("Join the club", 350));
      h.page.content += "\nJoin the club";
    }
    if (mode === "input")
      h.page.controls.push({
        ...link("Hours", 320),
        role: "entry",
        editable: true,
      });
    if (["changed", "visible"].includes(mode))
      h.page.content += "\nThe first tour starts at noon.";
    const q =
      mode === "quote"
        ? "What are the exact words on this page?"
        : "Does this page say when the first tour starts?";
    const r = await h.run(h.task.route(q), { input: q });
    assert.ok(!has(r, click) && !has(r, opinion), mode);
    if (mode === "changed") {
      h.target.title = "Another site";
      h.page.content = "Explore\nTours\nEquipment";
      const retry = await h.press(r, "Check again");
      assert.ok(!has(retry, click) && !has(retry, opinion), mode);
    }
    assert.deepEqual(h.clicks, []);
    assert.deepEqual(h.sent, []);
  }
});
test("generic planner cannot turn a travel time into a verified distance", async () => {
  const h = lab();
  const q = "How far is the lake from the car park on this website?";
  h.page.content = "The lake is a five minute walk from the car park.";
  h.page.controls = [];
  h.task.operator.planner = {
    propose: async () => ({ kind: "answer", text: h.page.content }),
  };
  const r = await h.run(h.task.route(q), { input: q });
  assert.ok(r.paused, r.text);
  assert.ok(!r.text.includes("five minute"));
  assert.deepEqual(h.clicks, []);
  assert.deepEqual(h.sent, []);
});

test("a named page reference requires a foreground browser and retains the exact user question", () => {
  const input =
    "From the dance club webpage on my screen, what time is the evening performance?";
  for (const available of [false, true, null]) {
    const h = lab();
    h.task.operator.desktop.candidate = () => available;
    const route = h.task.operator.route(input);
    if (available) {
      assert.equal(route?.intent.kind, "readPage");
      assert.equal(route.intent.question, input);
      assert.equal(route.intent.section?.localOnly, true);
    } else assert.equal(route?.intent?.section, undefined);
    assert.deepEqual(h.clicks, []);
    assert.deepEqual(h.sent, []);
  }
});

test("a print label may be identified for a manual visit but is never activated or substituted", async () => {
  for (const mode of [
    "valid",
    "sensitive",
    "mailRow",
    "editable",
    "duplicate",
    "unsafe",
  ]) {
    const h = lab();
    const label = mode === "unsafe" ? "Print and delete" : "Print catalog";
    const item = link(label, 30);
    if (["mailRow", "sensitive", "editable"].includes(mode)) item[mode] = true;
    h.page = {
      source: "atspi",
      content: label + "\nOur location",
      controls: [item, link("Our location", 180)],
    };
    if (mode === "duplicate") h.page.controls.push(link(label, 340));
    h.task.brain.models.reason.ask = async () =>
      JSON.stringify({ kind: "choose", index: 0, why: "Relevant section." });
    const input =
      "Use this website to find out which material the art prints use";
    const result = await h.run(h.task.route(input), { input });
    if (mode === "valid") assert.match(result.text, /left it alone/);
    else assert.doesNotMatch(result.text, /left it alone/);
    assert.ok(!has(result, click));
    assert.deepEqual(h.clicks, []);
    assert.deepEqual(h.sent, []);
  }
});

test("a question beginning with a source in the current tab stays a local read before a review", async () => {
  const input = "On the page in this tab, which days have early tours?";
  const h = lab();
  h.task.operator.desktop.candidate = () => true;
  const route = h.task.route(input);
  assert.equal(route?.intent.kind, "readPage");
  assert.equal(route.intent.question, input);
  assert.ok(route.intent.section?.localOnly);
  const first = await h.run(route, { input });
  assert.ok(has(first, click));
  assert.deepEqual(h.clicks, []);
  assert.deepEqual(h.sent, []);
});
