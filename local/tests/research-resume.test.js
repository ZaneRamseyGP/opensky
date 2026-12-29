"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { Research } = require("../live/research");

function fixture() {
  const f = {
    requests: [],
    actions: [],
    visible: "Help",
    title: "Example",
    result: () => [],
    article: [
      {
        title: "Reference",
        url: "https://example.org/help",
        excerpt: "See the Help panel.",
      },
    ],
  };
  const desktop = {
    candidate: () => true,
    async focus(signal, expected) {
      if (expected) await this.check(expected, signal);
      return { title: f.title, browser: true, app: false, chrome: true };
    },
    async check(target, signal) {
      signal.throwIfAborted();
      if (target.title !== f.title)
        throw Object.assign(Error("Window changed"), { code: "CHANGED" });
      return target;
    },
    async snapshot(target, signal) {
      await this.check(target, signal);
      return {
        source: "atspi",
        title: f.title,
        content: "PAGE-CANARY",
        controls: [{ name: f.visible, role: "button", box: [10, 20, 120, 30] }],
      };
    },
    async point(...args) {
      f.actions.push(args);
    },
  };
  const operator = new Operator({
    desktop,
    paths: { list: () => [] },
    research: new Research({
      lookup: async (q) => {
        f.requests.push(q);
        return f.result();
      },
    }),
    planner: {
      async propose(_, request) {
        assert.deepEqual(request.evidence, f.article);
        return { kind: "answer", text: "Open Help first." };
      },
    },
  });
  const task = (f.task = new Task({ operator }));
  // With "ask before every step" on, as {"every": true} sets it.
  task.brain.online.asksEveryStep = () => true;
  const handle = (route, input = "", voice = false) => {
    assert.equal(route?.type, "operator", input);
    return task.handle(route, {
      input,
      voice,
      status: () => {},
      signal: new AbortController().signal,
    });
  };
  f.send = (input, voice = false) =>
    handle(task.route(input, { voice }), input, voice);
  f.button = (reply, label) => {
    const id = reply.buttons.find((b) => b.label === label)?.id;
    assert.ok(id, "Missing " + label + " in " + reply.text);
    const route = task.consume(id);
    assert.ok(route && !task.consume(id));
    return handle(route);
  };
  return f;
}
async function missing(f) {
  const start = await f.send("click the Documentation button");
  assert.ok(start.paused);
  const review = await f.send("look it up online and continue");
  assert.match(review.text, /Documentation/);
  assert.deepEqual(f.requests, []);
  return f.button(review, "Look up");
}
test("retry repeats only the disclosed query, and the refreshed target still requires a click review", async () => {
  const f = fixture();
  const failed = await missing(f);
  assert.deepEqual(f.requests, ["Documentation"]);
  f.result = () => {
    f.visible = "Documentation";
    return f.article;
  };
  const review = await f.button(failed, "Retry lookup");
  assert.deepEqual(f.requests, ["Documentation", "Documentation"]);
  assert.match(review.text, /Click “Documentation”/);
  assert.deepEqual(f.actions, []);
  f.visible = "Other";
  await f.button(review, "Click once");
  assert.deepEqual(f.actions, []);
});
test("local recheck of a failed automatic manual lookup does not fetch again", async () => {
  const f = fixture();
  const failed = await f.send("click the Omarchy themes button");
  assert.deepEqual(f.requests, ["Omarchy themes"]);
  await f.button(failed, "Recheck page");
  assert.deepEqual(f.requests, ["Omarchy themes"]);
  f.visible = "Omarchy themes";
  const review = await f.send("continue");
  assert.match(review.text, /Click “Omarchy themes”/);
  assert.deepEqual(f.requests, ["Omarchy themes"]);
  assert.deepEqual(f.actions, []);
});
test("no manual is looked up for a request that is kept on this computer", async () => {
  const consent = require("../live/consent");
  for (const answer of [consent.kept, consent.pressedKeep]) {
    const f = fixture();
    await consent.within(answer, () => f.send("click the Omarchy themes button"));
    assert.deepEqual(f.requests, []);
  }
});
test("changing public keywords preserves the original control and requires fresh opt-in", async () => {
  const f = fixture();
  const failed = await missing(f);
  await f.button(failed, "Change keywords");
  const approval = await f.send("Widget documentation");
  assert.match(approval.text, /Widget documentation/);
  assert.deepEqual(f.requests, ["Documentation"]);
  f.result = () => {
    f.visible = "Documentation";
    return f.article;
  };
  const review = await f.button(approval, "Look up");
  assert.match(review.text, /Click “Documentation”/);
  assert.deepEqual(f.requests, ["Documentation", "Widget documentation"]);
  assert.deepEqual(f.actions, []);
});
test("advice on a missing control leaves the action paused for reviewed continuation", async () => {
  const f = fixture();
  f.result = () => f.article;
  const advice = await missing(f);
  assert.ok(advice.paused);
  assert.match(advice.text, /Open Help first/);
  assert.equal(advice.checks.length, 1);
  f.visible = "Documentation";
  const review = await f.button(advice, "Continue");
  assert.match(review.text, /Click “Documentation”/);
  assert.deepEqual(f.requests, ["Documentation"]);
  assert.deepEqual(f.actions, []);
});
test("named continuation submits only public keywords and rechecks the original task", async () => {
  const f = fixture();
  await f.send("click the Documentation button");
  f.result = () => {
    f.visible = "Documentation";
    return f.article;
  };
  const review = await f.send("look up Omarchy default browser and continue");
  assert.match(review.text, /Click “Documentation”/);
  assert.deepEqual(f.requests, ["Omarchy default browser"]);
  assert.deepEqual(f.actions, []);
});
test("spoken or local-only continuation cannot send a query without opt-in", async () => {
  for (const voice of [true, false]) {
    const f = fixture();
    f.task.auto = voice;
    await f.send("click the Documentation button");
    const approval = await f.send(
      "look up Linux touchpad gestures then continue",
      voice,
    );
    assert.match(approval.text, /Linux touchpad gestures/i);
    assert.deepEqual(f.requests, []);
    await f.button(approval, "Cancel");
    assert.deepEqual(f.requests, []);
    assert.deepEqual(f.actions, []);
    assert.equal(f.task.operator.state.suspended, undefined);
  }
});
test("a changed target during lookup cannot be used for an action or retry", async () => {
  const f = fixture();
  f.result = () => {
    f.title = "Another page";
    f.visible = "Documentation";
    return f.article;
  };
  const failure = await missing(f);
  assert.match(failure.text, /Window changed/);
  await f.send("continue");
  assert.deepEqual(f.requests, ["Documentation"]);
  assert.deepEqual(f.actions, []);
});
test("spoken correction cannot reuse a previously approved search", async () => {
  const f = fixture();
  await missing(f);
  const approval = await f.send("look it up online and continue", true);
  assert.match(approval.text, /Look up.*Documentation/);
  assert.deepEqual(f.requests, ["Documentation"]);
  const canceled = await f.button(approval, "Cancel");
  assert.match(canceled.text, /Cancel/);
  assert.deepEqual(f.actions, []);
});
test("the original browser must still be active before retrying a lookup", async () => {
  const f = fixture();
  const failed = await missing(f);
  f.title = "Different tab";
  const changed = await f.button(failed, "Retry lookup");
  assert.match(changed.text, /Window changed/);
  assert.deepEqual(f.requests, ["Documentation"]);
  assert.deepEqual(f.actions, []);
});

test("a named continuation never sends private terms or a chained instruction", async () => {
  for (const input of [
    "look up my password and continue",
    "look up Omarchy themes and open the first result then continue",
    "research Linux and click the buy button then continue",
  ]) {
    const f = fixture();
    await f.send("click the Documentation button");
    const reply = await f.send(input);
    assert.match(reply.text, /public topic/i);
    assert.deepEqual(f.requests, []);
    assert.deepEqual(f.actions, []);
  }
});

test("a public search and a specific result separate lookup review from opening the page", async () => {
  for (const [input, topic, idx] of [
    [
      "Please open Chrome, search for trail shoes and open the first result",
      "trail shoes",
      0,
    ],
    [
      "Use the browser to look for black tea then visit the second link",
      "black tea",
      1,
    ],
    [
      "Start my browser then search for baking tins and open the top link and summarize it",
      "baking tins",
      0,
    ],
  ]) {
    const f = fixture();
    const route = f.task.route(input);
    assert.equal(route.intent.kind, "webSearch", input);
    assert.equal(route.intent.confirm, true);
    assert.equal(route.intent.visit, true);
    assert.equal(route.intent.index, idx);
    assert.equal(route.intent.query, topic);
    const preview = await f.send(input);
    assert.ok(preview.paused && preview.text.includes(topic));
    assert.equal(f.requests.length, 0);
    assert.equal(f.actions.length, 0);
    if (idx === 0) {
      f.result = () => f.article;
      const open = await f.button(preview, "Look up");
      assert.ok(open.paused);
      assert.deepEqual(f.requests, [topic]);
      assert.equal(f.actions.length, 0);
    }
  }
});
test("an explicit public browser scope never shares disallowed topics or extends a result action", () => {
  for (const topic of [
    "my emails",
    "the clipboard",
    "my documents",
    "my address",
    "stock and also pay",
    "my accounts",
    "access tokens",
    "Riley or Devin",
    "this page",
  ]) {
    const f = fixture();
    const r = f.task.route(
      "Open Chrome, search for " + topic + " and open the first result",
    );
    assert.ok(
      !["siteSearch", "webSearch", "researchFill"].includes(r?.intent?.kind),
      topic,
    );
  }
  for (const suffix of [
    "and send it",
    "and place an order",
    "then click the button",
    "then upload files",
    "and run it",
  ]) {
    const f = fixture();
    assert.notEqual(
      f.task.route(
        "Open Chrome, search for trail shoes and open the first result " +
          suffix,
      )?.intent?.visit,
      true,
      suffix,
    );
  }
});
test("a request for help on a paused control always reviews the original public topic", async () => {
  const f = fixture();
  const first = await f.send("click the Documentation button");
  assert.ok(first.paused);
  const review = await f.send("Find out how to do it and keep going");
  assert.ok(review.paused);
  assert.ok(review.buttons.some((b) => b.label === "Look up"));
  assert.match(review.text, /Documentation/i);
  assert.doesNotMatch(review.text, /PAGE-CANARY/);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.actions, []);
  const other = fixture();
  assert.notEqual(
    other.task.route("Find out how to fix that and continue")?.intent?.kind,
    "learn",
  );
});
