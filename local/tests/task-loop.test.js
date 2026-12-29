"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { same, center } = require("../live/browser");
const taskLoop = require("../live/task-loop");

const box = (y) => [60, y, 200, 30];
const text = (name, y) => ({ role: "textbox", name, box: box(y), editable: true });
const button = (name, y) => ({ role: "button", name, box: box(y) });
const window = {
  browser: true,
  app: false,
  chrome: true,
  class: "google-chrome",
  title: "Stock request - Google Chrome",
  address: "0x123",
  pid: 12345,
  workspace: 1,
  rect: [20, 30, 800, 600],
};
// A small page with real state. Values never leave h.values.
function lab({ controls, content = "Weekly stock", replies, title, sharing = true, screen = false, personal = false, tabs = [], free = false } = {}) {
  const h = {
    now: 1000,
    events: [],
    values: {},
    asked: [],
    opened: 0,
    covered: new Set(),
    controls: controls ?? [text("Quantity", 100), text("Note", 150), button("Apply", 200)],
    notices: [],
    target: { ...window, ...(title && { title }) },
    controller: new AbortController(),
  };
  const now = (t, s, strict = true) => {
    s.throwIfAborted();
    if (t && !same(t, h.target, strict))
      throw Object.assign(Error("Window changed"), { code: "CHANGED" });
    return structuredClone(h.target);
  };
  const at = (c) => h.controls.find((x) => x.role === c.role && x.name === c.name);
  h.desktop = {
    candidate: () => true,
    query: async () => h.cursor ?? { x: 1, y: 1 },
    focus: async (s, t) => now(t, s),
    check: async (t, s, strict) => now(t, s, strict),
    idle: async (s) => s.throwIfAborted(),
    snapshot: async (t, s) => {
      now(t, s);
      return { source: "atspi", content: h.content ?? content, title: t.title, controls: structuredClone(h.controls), ...h.site };
    },
    point: async (t, item, s, click, check) => {
      now(t, s);
      h.onPoint?.(item);
      if (check && !(await check()))
        throw Object.assign(Error("The control changed."), { code: "CHANGED" });
      h.focus = item.name;
      if (free) h.cursor = center(item);
      h.events.push("click " + item.name);
      h.onClick?.(item);
    },
    exec: async (file, args, s, stdin) => {
      s.throwIfAborted();
      if (args[0] === "-M") h.cleared = h.focus;
      else {
        h.values[h.focus] = h.cleared === h.focus ? stdin : (h.values[h.focus] ?? "") + stdin;
        h.cleared = null;
        h.events.push("type " + h.focus);
      }
    },
  };
  const cloud = {
    ready: (scope) =>
      sharing && (scope === "pages" || (scope === "text" ? personal : screen)),
    prepare: () => {},
    open: ({ scope }) => {
      h.opened++;
      return {
        scope,
        source: "Claude",
        close() {
          this.closed = true;
        },
        async ask({ text: body, image, signal }) {
          signal?.throwIfAborted();
          h.asked.push({ ...JSON.parse(body), image: !!image });
          const r = replies.shift();
          if (r === undefined) throw Error("offline");
          return typeof r === "string" ? r : JSON.stringify(r);
        },
      };
    },
  };
  h.operator = new Operator({
    desktop: h.desktop,
    now: () => h.now,
    paths: { list: () => [] },
    research: { provider: () => null },
    native: {},
    themes: {},
    tabReader: async () => tabs,
    planner: { propose: async () => ({ kind: "stuck", text: "No next step" }) },
    cloud: () => cloud,
    fields: {
      warm() {},
      close() {},
      check: async (t, wanted) => h.blind && wanted.some((c) => c.expect) ? null : ({
        fields: [],
        notices: h.notices,
        checks: wanted.map((c) => ({
          found: !!at(c),
          covered: h.covered.has(c.name),
          ...(h.onTop?.includes(c.name) && { onTop: true }),
          focused: h.focus === c.name && !h.unfocused,
          ...(c.expect !== undefined && { match: h.values[c.name] === c.expect }),
        })),
      }),
    },
  });
  h.task = new Task({
    operator: h.operator,
    now: () => h.now,
    brain: {
      models: {},
      stop() {},
      online: { asksEveryStep: () => !free },
      launcher: {},
      machine: { parse() {} },
    },
    work: { clear() {}, parse() {} },
    files: {},
    scheme: {},
  });
  h.task.auto = false;
  h.run = (route, input = "") =>
    h.task.handle(route, { input, signal: h.controller.signal, status() {} });
  h.send = (input) => {
    const route = h.task.route(input);
    assert.ok(route?.type, input);
    return h.run(route, input);
  };
  h.press = (r, label) => {
    const b = r.buttons.find((b) => b.label === label);
    assert.ok(b, label + " missing in " + r.text);
    return h.run(h.task.consume(b.id));
  };
  // A used or replaced button leads nowhere.
  h.spent = (r) => {
    for (const b of r.buttons) assert.equal(h.task.consume(b.id), undefined);
  };
  return h;
}
const order = [text("Customer name", 100), text("City", 150), text("Order code", 200), button("Save order", 250)];
const sentence = "Priya Nair in Leeds would like code HX-204.";
const goal = "Fill in this form from the sentence, then save.";

test("a fully spelled out goal fills every field after one card, without a model", async () => {
  const h = lab({ sharing: false });
  const card = await h.send("Set quantity to 32 and note to fragile, then Apply.");
  assert.match(card.text, /Quantity · 32\nNote · fragile/);
  assert.deepEqual(h.events, []);
  const second = await h.press(card, "Fill in all");
  assert.deepEqual(h.values, { Quantity: "32", Note: "fragile" });
  // Submitting is always a separate approval.
  assert.match(second.text, /Click “Apply”/);
  assert.ok(!h.events.includes("click Apply"));
  h.onClick = (c) => c.name === "Apply" && (h.notices = ["Applied"]);
  const done = await h.press(second, "Click once");
  assert.equal(h.events.filter((e) => e === "click Apply").length, 1);
  assert.match(done.text, /^Done\. .*the page says “Applied”/);
  assert.equal(h.opened, 0);
});
test("a card works once and a changed page stops it", async () => {
  const h = lab();
  const card = await h.send("Set quantity to 32.");
  h.controls.push(text("Extra", 300));
  const r = await h.press(card, "Fill in once");
  assert.doesNotMatch(r.text, /^Done/);
  assert.deepEqual(h.events, []);
  h.spent(card);
});
test("a correction joins the open task and replaces only that value", async () => {
  const h = lab();
  const done = await h.press(await h.send("Set quantity to 20."), "Fill in once");
  assert.match(done.text, /^Quantity is 20\. .*not saved yet/);
  const card = await h.send("No, make it 25.");
  assert.match(card.text, /Quantity · 25/);
  assert.equal(h.values.Quantity, "20");
  assert.match((await h.press(card, "Fill in once")).text, /Quantity is 25/);
  assert.equal(h.values.Quantity, "25");
});
test("a correction while the first card waits cancels that card", async () => {
  const h = lab();
  const old = await h.send("Set quantity to 20.");
  const card = await h.send("No, make it 25.");
  assert.match(card.text, /Quantity · 25/);
  h.spent(old);
  await h.press(card, "Fill in once");
  assert.equal(h.values.Quantity, "25");
});
test("corrections expire and mean nothing without a task", async () => {
  const h = lab();
  const kind = () => h.task.route("No, make it 25.")?.intent?.kind;
  assert.notEqual(kind(), "goal");
  await h.send("Set quantity to 20.");
  assert.equal(kind(), "goal");
  h.now += 121000;
  assert.notEqual(kind(), "goal");
});
test("done is checked on the page, not taken from the model", async () => {
  const h = lab({ controls: order, content: sentence, replies: [{ do: "done" }] });
  const r = await h.send(goal);
  assert.doesNotMatch(r.text, /^Done/);
  assert.ok(r.paused);
});
test("values that did not stick are reported, never called done", async () => {
  const h = lab();
  const card = await h.send("Set quantity to 20.");
  const exec = h.desktop.exec;
  h.desktop.exec = async (...a) => {
    await exec(...a);
    if (h.values.Quantity) h.values.Quantity = "2";
  };
  const r = await h.press(card, "Fill in once");
  assert.match(r.text, /shows something else/);
  assert.ok(r.paused);
});
test("nothing is typed unless the named field has the focus", async () => {
  const h = lab();
  const card = await h.send("Set quantity to 20.");
  h.unfocused = true;
  await h.press(card, "Fill in once");
  assert.deepEqual(h.values, {});
});
test("one live session fills a form from the page and keeps protected fields for the person", async () => {
  const h = lab({
    controls: order,
    content: sentence,
    replies: [
      { do: "fill", fields: [{ n: 1, value: "Priya Nair" }, { n: 2, value: "Leeds" }, { n: 3, value: "HX-204" }] },
      { do: "click", n: 4 },
    ],
  });
  const card = await h.send(goal);
  assert.match(card.text, /Customer name · Priya Nair \(from this page\)/);
  assert.match(card.text, /Order code · HX-204/);
  const r = await h.press(card, "Fill in all");
  assert.deepEqual(h.values, { "Customer name": "Priya Nair", City: "Leeds", "Order code": "HX-204" });
  assert.match(r.text, /Click “Save order”/);
  assert.ok(!h.events.includes("click Save order"));
  assert.equal(h.opened, 1);
  assert.equal(h.asked.length, 2);
  assert.ok(h.asked.every((q) => !q.image));
});
test("private pages and turned off sharing send nothing", async () => {
  for (const options of [{ title: "Inbox (3) - Google Chrome" }, { sharing: false }]) {
    const h = lab({ controls: order, content: sentence, replies: [], ...options });
    const route = h.task.route(goal);
    if (route?.type === "operator") await h.run(route, goal);
    assert.equal(h.opened, 0);
    assert.deepEqual(h.events, []);
  }
});
test("no answer from the cloud ends clearly and enters nothing", async () => {
  const h = lab({ controls: order, content: sentence, replies: [] });
  const r = await h.send(goal);
  assert.match(r.text, /Claude didn’t answer/);
  assert.ok(r.paused);
  assert.deepEqual(h.events, []);
});
test("Stop cancels the turn, the card and the session", async () => {
  const h = lab({ controls: order, content: sentence, replies: [{ do: "fill", fields: [{ n: 2, value: "Leeds" }] }] });
  const card = await h.send(goal);
  const { session } = h.operator.loop;
  h.operator.clear();
  assert.equal(session.closed, true);
  const r = await h.press(card, "Fill in once");
  assert.doesNotMatch(r.text, /^Done/);
  assert.deepEqual(h.events, []);
});
test("fields that can't be read back are never called done or forgotten", async () => {
  const h = lab();
  const card = await h.send("Set quantity to 20 and note to fragile.");
  h.blind = true;
  const r = await h.press(card, "Fill in all");
  assert.doesNotMatch(r.text, /^Done/);
  h.blind = false;
});
test("a field that lost its value is offered again before done", async () => {
  const h = lab();
  const second = await h.press(await h.send("Set quantity to 20 and note to fragile."), "Fill in all");
  assert.match(second.text, /^Quantity is .*not saved yet/);
  h.values.Note = "";
  const { loop } = h.operator;
  const r = await h.run({ type: "operator", intent: { kind: "goal", loop } });
  assert.match(r.text, /“Note” no longer holds/);
  const again = await h.press(r, "Continue");
  assert.match(again.text, /Note · fragile/);
  assert.match((await h.press(again, "Fill in once")).text, /^Quantity is 20, Note is fragile\. .*not saved yet/);
});
test("a correction part way through does not end a goal the model planned", async () => {
  const h = lab({
    controls: order,
    content: sentence,
    replies: [{ do: "fill", fields: [{ n: 1, value: "Priya Nair" }] }, { do: "fill", fields: [{ n: 2, value: "Leeds" }] }],
  });
  await h.press(await h.send(goal), "Fill in once");
  const card = await h.send("No, set customer name to Priya.");
  const next = await h.press(card, "Fill in once");
  assert.doesNotMatch(next.text, /^Done/);
  assert.equal(h.opened > 0 && h.asked.at(-1).corrections.length, 1);
});
test("a number field is found when the first look gets no answer", async () => {
  const h = lab({ controls: [button("Apply", 200)] });
  let calls = 0;
  h.operator.fields.check = async () =>
    ++calls < 3 ? null : { checks: [], notices: [], fields: [text("Quantity", 100)] };
  assert.match((await h.send("Set quantity to 20.")).text, /Quantity · 20/);
});
test("a field left behind by a later step is not claimed as rechecked", async () => {
  const h = lab();
  const card = await h.press(await h.send("Set quantity to 32, then Apply."), "Fill in once");
  h.onClick = () => (h.controls = [button("Start again", 100)]);
  const r = await h.press(card, "Click once");
  assert.match(r.text, /^Done\. .*“Quantity” is no longer in view/);
});
test("steps after a quoted value are not typed into the field", async () => {
  const h = lab({ replies: [{ do: "fill", fields: [{ n: 2, value: "by the gate" }] }] });
  const r = await h.send('Fill in the note with "by the gate", make the quantity 3 and then save.');
  assert.match(r.text, /Note · by the gate\n/);
  assert.equal(h.opened, 1);
});
test("a picture goes once per page state, only when asked for and only to press something", async () => {
  const look = { do: "look" };
  const run = async (goal, options) => {
    const h = lab({ controls: [button("Pick A", 100), button("Pick B", 150)], ...options });
    let taken = 0;
    h.operator.picture = async () => (taken++, Buffer.from("jpeg"));
    await h.send(goal);
    return [taken, h.asked.map((q) => q.picture), h.asked.filter((q) => q.image).length];
  };
  const press = "Press the button under the green square and then save.";
  assert.deepEqual(
    await run(press, { screen: true, replies: [look, look, { do: "click", n: 2 }] }),
    [1, ["available", "attached", undefined], 1],
  );
  // Without screen sharing, or a request to press something, none is taken.
  assert.equal((await run(press, { replies: [look, { do: "click", n: 2 }] }))[0], 0);
  const fill = "Fill in this form from the sentence, then save.";
  assert.equal((await run(fill, { screen: true, replies: [look, { do: "ask", text: "" }] }))[0], 0);
});
test("the end of the page goes back to the task instead of ending it", async () => {
  const down = { do: "scroll", to: "down" };
  const h = lab({
    controls: order,
    content: sentence,
    replies: [down, down, { do: "fill", fields: [{ n: 2, value: "Leeds" }] }],
  });
  let keys = 0;
  h.desktop.tree = { canScroll: async () => true };
  h.desktop.key = async () => keys++;
  const r = await h.press(await h.send(goal), "Scroll");
  assert.match(r.text, /City · Leeds/);
  assert.equal(keys, 1);
  assert.match(h.asked[2].note, /does not scroll further down/);
});
test("a covered button is not pressed through what lies over it", async () => {
  const h = lab({ controls: [text("Quantity", 100), button("Got it", 180), button("Apply", 200)] });
  const card = await h.send("Set quantity to 32, then Apply.");
  h.covered.add("Apply");
  h.onTop = ["Got it"];
  const r = await h.press(card, "Fill in once");
  assert.match(r.text, /Click “Got it”/);
  assert.ok(!h.events.includes("click Apply"));
});
test("a button that shows no change is not pressed twice or called done", async () => {
  const h = lab();
  const card = await h.press(await h.send("Set quantity to 32, then Apply."), "Fill in once");
  const r = await h.press(card, "Click once");
  assert.match(r.text, /couldn’t see a change/);
  assert.equal(h.events.filter((e) => e === "click Apply").length, 1);
});

test("replies are refused unless they name what is on the page", () => {
  const loop = new taskLoop.Loop(goal, 0);
  loop.lines.add(sentence);
  const view = { controls: [...order, { role: "checkbox", name: "Gift", box: box(300) }], tabs: [] };
  const decide = (r) => taskLoop.decide(typeof r === "string" ? r : JSON.stringify(r), loop, view);
  for (const r of [
    "sure!",
    "[]",
    { do: "open", url: "https://example.com" },
    { do: "click", n: 9 },
    { do: "click", n: 0 },
    { do: "click", n: 1 },
    { do: "click", n: 4, why: "x" },
    { do: "tab", n: 1 },
    { do: "scroll", to: "left" },
    { do: "fill", fields: [] },
    { do: "fill", fields: [{ n: 4, value: "Leeds" }] },
    { do: "fill", fields: [{ n: 2, value: "London" }] },
    { do: "fill", fields: [{ n: 2, value: "Lee" }] },
    { do: "fill", fields: [{ n: 2, value: "Leeds" }, { n: 2, value: "Leeds" }] },
    { do: "fill", fields: [{ n: 5, value: "maybe" }] },
  ])
    assert.ok(decide(r).bad, JSON.stringify(r));
  assert.equal(decide({ do: "click", n: 4 }).control.name, "Save order");
  assert.equal(decide({ do: "fill", fields: [{ n: 2, value: "Leeds" }] }).fields[0].from, "page");
  assert.equal(decide({ do: "ask", text: "See https://example.com" }).text, "");
});
test("other tools, mail and passwords stay out of the loop", () => {
  for (const s of [
    "Set volume to 40",
    "Set brightness to 40% and volume to 20%",
    "Change the theme to nord",
    "Fill in the email form and then send",
    "Move the file notes.md to trash",
    "Click Save",
    "What is on this page?",
  ])
    assert.equal(taskLoop.parse(s), undefined, s);
});
test("quoted values keep their commas and duplicate fields are refused", () => {
  assert.deepEqual(taskLoop.shape('Set note to "a, b and c" and quantity to 3').fields, [
    { label: "note", value: "a, b and c" },
    { label: "quantity", value: "3" },
  ]);
  assert.equal(taskLoop.shape("Set quantity to 3 and quantity to 4"), undefined);
});
test("repeated clicks take one card, press only that control and end on takeover", async () => {
  const h = lab({ controls: [button("Red target", 100), button("Other", 200)] });
  h.desktop.query = async () => {
    const [x, y] = Object.values(center(h.controls[0]));
    return h.moved ? { x: 5, y: 5 } : { x, y };
  };
  h.onClick = () => h.events.length === 3 && (h.moved = true);
  const card = await h.send("Click the red target each time it appears.");
  assert.match(card.text, /for up to a minute/);
  assert.deepEqual(h.events, []);
  const r = await h.press(card, "Start clicking");
  assert.deepEqual(h.events, Array(3).fill("click Red target"));
  assert.match(r.text, /3 times. You moved the mouse/);
});
test("a heading is only found where it is after the page settles", async () => {
  const h = lab({ controls: [] });
  // The first read after each page key still shows the old position.
  const views = ["Start", "Materials", "Shipping details", "Repairs"];
  let at = 0, stale = 0;
  h.desktop.tree = { canScroll: async () => true };
  h.desktop.key = async (t, name, s, guard) => {
    assert.ok(await guard());
    at++;
    stale = 1;
  };
  h.desktop.snapshot = async (t) => ({
    source: "atspi",
    title: t.title,
    controls: [],
    content: views[stale-- > 0 ? at - 1 : at],
  });
  const r = await h.send('Scroll down to "Shipping details".');
  assert.match(r.text, /^Found “Shipping details”/);
  assert.equal(at, 2);
});

const mailTask = "Draft a reply to Alex accepting Friday at 3 PM. Do not send it.";
const goalRoute = (g) => ({ type: "operator", intent: { kind: "goal", goal: g } });
test("a reply is written into its box after review, and is never sent", async () => {
  const h = lab({
    title: "Inbox - Paper Mail - Google Chrome",
    personal: true,
    controls: [button("Reply", 100)],
    content: "Could we do the review on Friday at 3 PM?",
    replies: [
      { do: "click", n: 1 },
      { do: "write", n: 1, text: "Hi Alex, Friday at 3 PM works for me." },
      { do: "click", n: 2 },
    ],
  });
  h.onClick = (c) => {
    if (c.name === "Reply") h.controls = [text("Reply text", 100), button("Send", 200)];
  };
  const open = await h.run(goalRoute(mailTask), mailTask);
  assert.match(open.text, /Click “Reply”/);
  assert.deepEqual(h.events, []);
  const card = await h.press(open, "Click once");
  assert.match(card.text, /Hi Alex, Friday at 3 PM works for me\.\n\(written by Claude\)/);
  const end = await h.press(card, "Fill in once");
  assert.equal(h.values["Reply text"], "Hi Alex, Friday at 3 PM works for me.");
  assert.match(end.text, /asked me not to send it/);
  assert.ok(!h.events.includes("click Send"));
});
test("written words need a goal that asks for them and no invented facts", () => {
  const view = { controls: [text("Note", 100), button("Apply", 200)], tabs: [] };
  const write = (g, words, n = 1) => {
    const loop = new taskLoop.Loop(g, 0);
    loop.lines.add("The review is at 3:15 PM.");
    return taskLoop.decide(JSON.stringify({ do: "write", n, text: words }), loop, view);
  };
  assert.equal(write("Write a note that I agree", "I agree with\n3:15 PM.").fields[0].value, "I agree with 3:15 PM.");
  assert.ok(write("Set the quantity from the sentence", "Hello").bad);
  for (const words of ["", "See https://example.com", "Hi [name]", "Call 555 0199", "x".repeat(9000)])
    assert.ok(write("Write a note that I agree", words).bad, words);
  assert.ok(write("Write a note that I agree", "I agree", 2).bad);
});
test("mail and chat need the text setting, any other page the pages setting", () => {
  const cloud = (...on) => ({ ready: (s) => on.includes(s) });
  const both = cloud("pages", "text");
  assert.equal(taskLoop.pageScope(both, "Order form", "x"), "pages");
  assert.equal(taskLoop.pageScope(both, "Team chat", "x"), "text");
  assert.equal(taskLoop.pageScope(cloud("pages"), "Team chat", "x"), undefined);
  assert.equal(taskLoop.pageScope(both, "Team chat", "answer locally"), undefined);
  for (const t of ["My bank - chat", "Sign in - Gmail"]) assert.equal(taskLoop.pageScope(both, t, "x"), "text", t);
  for (const t of ["Checkout", "Billing"]) assert.equal(taskLoop.pageScope(both, t, "x"), "pages", t);
});
test("other tab names are sent only once the task needs one", async () => {
  const tab = (name, selected = false) => ({ name, selected, box: box(10) });
  const h = lab({
    title: "Team chat - Google Chrome",
    personal: true,
    controls: [button("Older", 100)],
    content: "Move the review to 4:30 PM.",
    tabs: [tab("Team chat", true), tab("Calendar"), tab("My bank"), tab("Sign in")],
    replies: [{ do: "tabs" }, { do: "ask", text: "Which one?" }],
  });
  await h.run(goalRoute("Move the meeting to the newest time"), "x");
  assert.equal(h.asked[0].tabs, undefined);
  assert.deepEqual(h.asked[1].tabs, [{ n: 1, title: "Calendar" }, { n: 2, title: "My bank" }, { n: 3, title: "Sign in" }]);
});

test("a request with several parts is checked once more before Done", async () => {
  const fields = [text("Quantity", 100), text("Note", 150)];
  const h = lab({
    controls: fields,
    content: "Send 5 boxes. They are fragile.",
    replies: [
      { do: "fill", fields: [{ n: 1, value: "5" }] },
      { do: "done" },
      { do: "fill", fields: [{ n: 2, value: "fragile" }] },
      { do: "done" },
      { do: "done" },
    ],
  });
  const g = "Take the amount from the sentence and update the note to match";
  const first = await h.run(goalRoute(g), g);
  const second = await h.press(first, "Fill in once");
  assert.match(h.asked[2].note, /each part of the goal/);
  assert.match(second.text, /Note · fragile/);
  assert.match((await h.press(second, "Fill in once")).text, /^Done\. Quantity is 5, Note is fragile/);
  assert.equal(h.asked.length, 5);
});

// ---- Findings of the review on 22 December ----
const link = (name, url, y = 200) => ({ role: "link", name, box: box(y), url });
const sent = (h) => JSON.stringify(h.asked);
const openTab = (name) => ({ role: "tab", name, selected: false, box: box(10) });
test("any wording that rules out the cloud is obeyed", async () => {
  for (const end of [
    ", do not use the cloud",
    " but don't use Claude",
    " without using Claude",
    " and don't send it to Claude",
    ", no cloud please",
    " and keep Claude out of it",
  ]) {
    const h = lab({ controls: order, content: sentence, replies: [{ do: "ask", text: "?" }] });
    const g = "Fill in this form from the sentence" + end;
    const r = await h.run({ type: "operator", intent: { kind: "goal", goal: g } }, g);
    assert.equal(h.opened, 0, g);
    assert.match(r.text, /keep this on your computer/, g);
  }
});
test("repeats are understood in either order, and only with a harmless ending", () => {
  const same = { kind: "repeat", label: "red target" };
  for (const s of [
    "Click the red target each time it appears.",
    "Every time the red target appears, click it",
    "Whenever the red target shows up, click it please",
    "can you hit the red target whenever it pops up",
    "keep hitting the red target until the time runs out",
    "Keep clicking the red target until it stops appearing",
    "tap the red target every single time it shows up, thanks",
  ])
    assert.deepEqual(taskLoop.parse(s), same, s);
  assert.deepEqual(taskLoop.parse("As soon as the Skip ad button shows up, press it"), {
    kind: "repeat", label: "Skip ad", role: "button",
  });
  for (const s of ["keep clicking Next until page 5", "keep pressing Red unless it is blue"])
    assert.notEqual(taskLoop.parse(s)?.kind, "repeat", s);
});
test("a box the model ticked is marked as its choice", async () => {
  const check = (name, y) => ({ role: "checkbox", name, box: box(y), checked: false });
  const h = lab({
    controls: [text("Name", 100), check("Allow marketing calls", 150), check("Gift wrap", 200), check("Extra ribbon", 250)],
    content: "Jo Park wants tea",
    replies: [{ do: "fill", fields: [{ n: 1, value: "Jo Park" }, { n: 2, value: "on" }, { n: 3, value: "on" }, { n: 4, value: "on" }] }],
  });
  const r = await h.send("Fill in this form from the sentence, tick gift wrap, then save.");
  assert.match(r.text, /Extra ribbon · on \(chosen by Claude\)/);
  // One that gives a right is not even offered when the request doesn't name it.
  assert.doesNotMatch(r.text, /Allow marketing calls · on/);
  assert.match(r.text, /I leave “Allow marketing calls” to you/);
  assert.match(r.text, /Gift wrap · on\n/);
});
test("Done needs real work, and a tab counts only once it was opened", async () => {
  const down = { do: "scroll", to: "down" };
  const h = lab({ controls: order, content: sentence, replies: [down, { do: "done" }, { do: "done" }] });
  h.desktop.tree = { canScroll: async () => true };
  h.desktop.key = async () => {
    h.content = "Further down. " + sentence;
  };
  const r = await h.press(await h.send(goal), "Scroll");
  assert.match(r.text, /haven’t changed anything yet/);

  const t = lab({ tabs: [openTab("Schedule sheet")], replies: [{ do: "tab", n: 1 }] });
  const g = "Update the time on the schedule sheet from the sentence";
  const card = await t.run({ type: "operator", intent: { kind: "goal", goal: g } }, g);
  assert.match(card.text, /Switch to the tab “Schedule sheet”/);
  assert.deepEqual(t.operator.loop.finished, []);
});
test("Done waits for the button the goal names, whatever it is called", async () => {
  for (const end of ["press OK", "hit Update", "click Next", "ok", "confirm"]) {
    const h = lab({
      controls: [text("Quantity", 100), button("Later", 200)],
      content: "Send 32 boxes",
      replies: [{ do: "fill", fields: [{ n: 1, value: "32" }] }, { do: "done" }, { do: "done" }],
    });
    const g = "Fill in the quantity from the sentence, then " + end;
    const card = await h.run({ type: "operator", intent: { kind: "goal", goal: g } }, g);
    const r = await h.press(card, "Fill in once");
    assert.doesNotMatch(r.text, /^Done/, end);
    assert.match(r.text, /haven’t (?:pressed|saved)/, end);
  }
  // Another button is not the save that was asked for.
  const h = lab({
    controls: [text("Quantity", 100), button("Next step", 200)],
    content: "Send 32 boxes",
    replies: [{ do: "click", n: 2 }, { do: "done" }, { do: "done" }],
  });
  h.onClick = () => (h.notices = ["Step 2"]);
  const g = "Go to the next step on this page and then save";
  const r = await h.press(await h.run(goalRoute(g), g), "Click once");
  assert.match(r.text, /haven’t saved it/);
});
test("words around a correction are not typed into the field", async () => {
  for (const s of [
    "Make that 25 please",
    "make it 25, thanks!",
    "Oh sorry, 25",
    "scratch that, 25",
    "25 instead",
    "wrong number, should be 25",
    "my mistake - it should have been 25",
    "Actually, use 25 instead",
    "no no, 25",
    "it needs to be 25 pls",
  ]) {
    const h = lab();
    await h.send("Set quantity to 20.");
    const card = await h.send(s);
    assert.match(card.text, /Quantity · 25\n/, s);
    await h.press(card, "Fill in once");
    assert.equal(h.values.Quantity, "25", s);
  }
  for (const s of ["What time is it?", "no thanks", "sorry", "Actually, what is this page about?", "wait"])
    assert.equal(taskLoop.correction(s), undefined, s);
});
test("Continue starts the question and scroll limits again", async () => {
  const h = lab({ controls: order, content: sentence, replies: [] });
  await h.send(goal);
  const { loop } = h.operator;
  loop.questions = taskLoop.LIMITS.questions;
  loop.scrolls = taskLoop.LIMITS.scrolls;
  const r = await h.run({ type: "operator", intent: { kind: "goal", loop } });
  assert.match(r.text, /asked 16 times for this without finishing/);
});
test("Continue after a limit goes on with the task", async () => {
  const h = lab({
    controls: order,
    content: sentence,
    replies: [{ do: "ask", text: "Which city?" }, { do: "fill", fields: [{ n: 2, value: "Leeds" }] }],
  });
  await h.send(goal);
  const { loop } = h.operator;
  loop.questions = taskLoop.LIMITS.questions;
  loop.scrolls = taskLoop.LIMITS.scrolls;
  const stop = await h.run({ type: "operator", intent: { kind: "goal", loop } });
  assert.match((await h.press(stop, "Continue")).text, /City · Leeds/);
  assert.equal(loop.scrolls, 0);
});
test("unrelated tab titles are not sent for a task on one page", async () => {
  const tabs = [openTab("Anniversary surprise ideas"), openTab("Inbox (3) Rowan divorce lawyer - Gmail")];
  const fields = [text("Quantity", 100)];
  const h = lab({
    controls: fields,
    content: "Send 5 boxes",
    personal: true,
    tabs,
    replies: [{ do: "fill", fields: [{ n: 1, value: "5" }] }, { do: "done" }, { do: "done" }],
  });
  const g = "Take the amount from the sentence, and put it in quantity";
  await h.press(await h.run(goalRoute(g), g), "Fill in once");
  assert.equal(h.asked.length, 3);
  assert.doesNotMatch(sent(h), /Anniversary|Rowan/);
  // Asked for another tab, mail subjects still need the person to mean them.
  const other = lab({ personal: true, tabs, replies: [{ do: "tabs" }, { do: "ask", text: "?" }] });
  await other.run(goalRoute(g), g);
  assert.match(sent(other), /Anniversary/);
  assert.doesNotMatch(sent(other), /Rowan/);
});
test("a Close button that is not on what covers the control is left alone", async () => {
  const h = lab({ controls: [text("Quantity", 100), button("Close", 180), button("Apply", 200)] });
  const card = await h.send("Set quantity to 32, then Apply.");
  h.covered.add("Apply");
  const r = await h.press(card, "Fill in once");
  assert.match(r.text, /Something covers “Apply”/);
  assert.ok(!h.events.includes("click Close"));
});
test("the message names each engine that did not answer", async () => {
  const h = lab({ controls: order, content: sentence, replies: [] });
  const cloud = h.operator.cloud();
  const { open } = cloud;
  cloud.open = (o) => ({
    ...open(o),
    ask: async () => {
      throw Object.assign(Error("TIMEOUT"), { code: "TIMEOUT", tried: ["claude", "openai"] });
    },
  });
  assert.match((await h.send(goal)).text, /^Claude and ChatGPT didn’t answer/);
});
test("a field called a window is still a field", () => {
  assert.equal(taskLoop.parse("Set the pickup window to Evening and the floor to 3, and save it.")?.kind, "goal");
  assert.equal(taskLoop.parse("Set the terminal window to fullscreen"), undefined);
});
test("a covered field is uncovered first, and never pressed through", async () => {
  const menu = () => ({ role: "combobox", name: "Window", box: box(150) });
  const h = lab({ controls: [text("Floor", 100), text("Shelf", 150), button("Got it", 300)] });
  h.covered.add("Shelf");
  h.onTop = ["Got it"];
  const r = await h.send("Set floor to 3 and the shelf to 4.");
  assert.match(r.text, /Click “Got it”/);
  assert.ok(!h.events.length);
  // Nothing to close: the field itself still stops the step.
  const n = lab({ controls: [menu()] });
  n.covered.add("Window");
  const review = await n.run({ type: "operator", intent: { kind: "goal", goal: "Set window to Evening and save" } });
  const end = review.buttons.some((b) => b.label === "Fill in once") ? await n.press(review, "Fill in once") : review;
  assert.match(end.text, /Something covers “Window”/);
  assert.ok(!n.events.some((e) => /click/.test(e)));
});

// ---- Handing in, pop-ups and worked-out values ----
test("a button that hands in is pressed once, after its own card, when the request asks for it", async () => {
  const page = [text("Name", 100), button("Submit response", 150)];
  const h = lab({ controls: page, replies: [{ do: "fill", fields: [{ n: 1, value: "Ada" }] }, { do: "click", n: 2 }, { do: "click", n: 2 }] });
  const input = "Answer with the name Ada and submit the response";
  const card = await h.press(await h.run(goalRoute(input), input), "Fill in once");
  assert.match(card.text, /Submit response/);
  assert.match(card.text, /hands in what is on the page/);
  assert.ok(!h.events.includes("click Submit response"));
  h.onClick = (c) => c.name === "Submit response" && (h.content = "One more question");
  const r = await h.press(card, "Click once");
  assert.equal(h.events.filter((e) => e === "click Submit response").length, 1);
  assert.match(r.text, /once already, and I won’t press it twice/);
});
test("something that loads late is seen before the person is asked", async () => {
  const h = lab({ controls: [button("Help", 100)], replies: [{ do: "ask", text: "There is no name field. Which one?" }, { do: "fill", fields: [{ n: 1, value: "Ada" }] }] });
  setTimeout(() => (h.controls = [text("Name", 100), button("Help", 150)]), 60);
  const input = "Answer the first question with Ada";
  const r = await h.run(goalRoute(input), input);
  assert.match(r.text, /Name · Ada/);
  // Nothing new: the person is asked, and Claude only once.
  const n = lab({ controls: [button("Help", 100)], replies: [{ do: "ask", text: "Which one is it?" }] });
  assert.match((await n.run(goalRoute(input), input)).text, /Which one is it\?/);
  assert.equal(n.asked.length, 1);
});
test("a sum is worked out here, from numbers that were given", () => {
  const loop = new taskLoop.Loop("Add 3 boxes of 12.50 to the total of 40", 0);
  for (const [sum, value] of [["3 * 12.50", "37.5"], ["40 + 3 * 12.5", "77.50"], ["(40 + 12.5) × 3", "157.5"], ["40 / 3", "13.33"]])
    assert.equal(taskLoop.workedOut(sum, value, loop), true, sum);
  for (const [sum, value] of [["3 * 12.50", "38"], ["7 * 12.50", "87.5"], ["40 + ", "40"], ["40", "40"], ["40 ** 3", "64000"], ["constructor + 1", "1"], ["40 / (3 - 3)", "0"]])
    assert.equal(taskLoop.workedOut(sum, value, loop), false, sum);
});
test("what was done is never told in a model's words", () => {
  assert.equal(taskLoop.onlyAsks("I have saved the form. Which row is next?"), "Which row is next?");
  assert.equal(taskLoop.onlyAsks("Saved. Which row is next?"), "Which row is next?");
  assert.equal(taskLoop.onlyAsks("The form was submitted already? Which one do you mean?").includes("Which one do you mean?"), true);
  assert.equal(taskLoop.onlyAsks("Two rows are called Fern. Which one?"), "Two rows are called Fern. Which one?");
});
test("Chrome's note about memory is not shown as part of a tab's name", async () => {
  const h = lab({
    controls: [button("Help", 100)],
    tabs: [openTab("Stock list - Memory usage - 85.4 MB")],
    replies: [{ do: "tabs" }, { do: "tab", n: 1 }],
  });
  const input = "Fill in the form from the stock list in the other tab";
  const r = await h.run(goalRoute(input), input);
  assert.match(r.text, /“Stock list”/);
  assert.doesNotMatch(r.text + sent(h), /Memory usage/);
});
test("a menu that words the choice differently is closed, and its own choice gets a new card", async () => {
  const menu = (more) => ({ role: "combobox", name: "Region", box: box(100), selection: "Any", expanded: false, ...more });
  const open = () => menu({ expanded: true, options: ["Any", "West coast"].map((name, i) => ({ name, box: [60, 130 + 30 * i, 200, 30], selected: !i, focused: !i })) });
  const h = lab({
    controls: [menu()],
    // The answer in the middle was about the menu taking "West". It is dropped.
    replies: [{ do: "fill", fields: [{ n: 1, value: "West" }] }, { do: "done" }, (a) => ({ do: "fill", fields: [{ n: 1, value: "West coast" }] })].map((r) => (typeof r === "function" ? r() : r)),
  });
  h.onClick = (c) => {
    h.controls = c.name === "Region" ? [open()] : [menu({ selection: c.name })];
  };
  h.desktop.key = async (t, name) => {
    h.events.push(name);
    h.controls = [menu()];
  };
  const input = "Choose West as the region";
  const card = await h.run(goalRoute(input), input);
  assert.match(card.text, /Region · West/);
  const next = await h.press(card, "Fill in once");
  assert.deepEqual(h.events, ["click Region", "escape"]);
  assert.match(next.text, /Region · West coast \(chosen by Claude\)/);
  assert.match(h.asked.at(-1).note, /has no choice “West”/);
  assert.deepEqual(h.asked.at(-1).controls[0].choices, ["Any", "West coast"]);
});

// ---- Speed, without losing a check ----
const { Hands } = require("../live/native-input");
const watched = (h, clear) => {
  const seen = [];
  h.desktop.hands = () =>
    new Hands(h.desktop, { observe: async (ms) => (seen.push(ms), { finish: async () => clear(seen.length), close: async () => {} }) });
  return seen;
};
test("a form waits once for idle hands, and each later input is watched", async () => {
  const h = lab();
  let idle = 0;
  h.desktop.idle = async () => void idle++;
  const seen = watched(h, () => true);
  const done = await h.press(await h.send("Set quantity to 32 and note to fragile."), "Fill in all");
  assert.match(done.text, /^Quantity is .*not saved yet/);
  assert.deepEqual(h.values, { Quantity: "32", Note: "fragile" });
  assert.equal(seen[0], 120);
  assert.ok(seen.slice(1).length >= 2 && seen.slice(1).every((ms) => ms === 40));
  assert.equal(idle, 0);
});
test("a person who touches anything between two fields doesn't stop the form", async () => {
  const h = lab();
  let typed = false;
  watched(h, () => !typed);
  const exec = h.desktop.exec;
  h.desktop.exec = async (...a) => {
    await exec(...a);
    if (a[3] !== undefined) typed = true;
  };
  const r = await h.press(await h.send("Set quantity to 32 and note to fragile."), "Fill in all");
  assert.match(r.text, /^Quantity is /);
  assert.deepEqual(h.values, { Quantity: "32", Note: "fragile" });
});
test("an early answer is used only for the very page it foretold", async () => {
  for (const surprise of [false, true]) {
    const h = lab({
      controls: order,
      content: sentence,
      replies: [{ do: "fill", fields: [{ n: 2, value: "Leeds" }] }, { do: "click", n: 4 }, { do: "ask", text: "Which one?" }],
    });
    const card = await h.send(goal);
    assert.equal(h.asked.length, 2);
    assert.deepEqual(h.events, []);
    if (surprise) {
      const exec = h.desktop.exec;
      h.desktop.exec = async (...a) => (await exec(...a), (h.controls = [...order, button("Clear all", 300)]));
    }
    const r = await h.press(card, "Fill in once");
    assert.equal(h.asked.length, surprise ? 3 : 2);
    assert.equal(/Click “Save order”/.test(r.text), !surprise);
    assert.ok(!h.events.includes("click Save order"));
  }
});
test("a clock on the page does not spoil an early answer, other changed text does", async () => {
  for (const [later, spoiled] of [["10:42:07", false], ["Order on hold", true], ["10:42 Order on hold", true]]) {
    const h = lab({
      controls: order,
      content: sentence + "\n10:41:58",
      replies: [{ do: "fill", fields: [{ n: 2, value: "Leeds" }] }, { do: "click", n: 4 }, { do: "ask", text: "Which one?" }],
    });
    const card = await h.send(goal);
    assert.equal(h.asked.length, 2);
    const exec = h.desktop.exec;
    h.desktop.exec = async (...a) => (await exec(...a), (h.content = sentence + "\n" + later));
    const r = await h.press(card, "Fill in once");
    assert.equal(h.asked.length, spoiled ? 3 : 2, later);
    assert.equal(/Click “Save order”/.test(r.text), !spoiled);
  }
});
test("an early question never carries mail or chat text in a session for ordinary pages", () => {
  const asked = [];
  const view = (title) => ({
    kind: "text", state: "s", lines: ["Made up"], notices: [], tabs: [], controls: [text("Reply", 100)],
    target: { ...window, title }, page: { title, controls: [text("Reply", 100)] },
  });
  const go = (scope) => {
    const loop = new taskLoop.Loop("Write a reply about the made up order", "");
    loop.session = { scope, ask: async (q) => (asked.push(q), "{}") };
    const v = view("Inbox (3) - Google Chrome");
    taskLoop.shared.foresee({ cloud: { ready: () => true } }, loop, v, [{ control: v.controls[0], value: "Thanks" }]);
  };
  go("pages");
  assert.equal(asked.length, 0);
  go("text");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].image, undefined);
});
test("what goes to a backup never adds mail or chat text to a session for ordinary pages", () => {
  for (const [carries, wanted] of [[["pages"], ["An ordinary line"]], [["text", "pages"], ["A mail line", "An ordinary line"]]]) {
    const asked = [];
    const loop = new taskLoop.Loop("Set quantity to 3 in the made up order", "");
    for (const [line, kind] of [["A mail line", "text"], ["An ordinary line", "pages"]]) {
      loop.lines.add(line);
      loop.kinds.set(line, kind);
    }
    loop.session = { scope: "text", carries, ask: async (q) => (asked.push(q), "{}") };
    const view = {
      kind: "text", state: "s", lines: ["Made up"], notices: [], tabs: [], controls: [text("Quantity", 100)],
      target: { ...window, title: "Inbox (3) - Google Chrome" }, page: { title: "Inbox (3) - Google Chrome", controls: [text("Quantity", 100)] },
    };
    taskLoop.shared.foresee({ cloud: { ready: () => true } }, loop, view, [{ control: view.controls[0], value: "3" }]);
    assert.equal(JSON.parse(asked[0].text).earlier, undefined);
    assert.deepEqual(JSON.parse(asked[0].whole).earlier, wanted);
  }
});
test("readers that wait are told nothing, each answers once, and none outlives the turn", async () => {
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const made = [];
  const fields = new taskLoop.Fields(() => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), told: "" });
    child.stdin.on("data", (d) => (child.told += d));
    child.stdin.on("finish", () => setImmediate(() => {
      child.stdout.write('{"checks":[]}');
      setImmediate(() => child.emit("close"));
    }));
    child.kill = () => ((child.killed = true), child.emit("close"));
    made.push(child);
    return child;
  });
  fields.warm(3);
  fields.warm(3);
  assert.equal(made.length, 3);
  await fields.check(window, [], AbortSignal.timeout(2000));
  assert.ok(made[0].told);
  assert.ok(made.slice(1).every((c) => c.told === ""));
  await fields.check(window, [], AbortSignal.timeout(2000));
  assert.ok(made[1].told && !made[2].told);
  fields.close();
  assert.equal(made[2].killed, true);
});
test("a request that spells everything out never reads the tabs", async () => {
  const h = lab();
  let reads = 0;
  h.operator.tabReader = async () => (reads++, []);
  assert.match((await h.press(await h.send("Set quantity to 32."), "Fill in once")).text, /^Quantity is .*not saved yet/);
  assert.equal(reads, 0);
});
