"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Native, nativeWindow, createDesktop } = require("../live/native");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { same } = require("../live/browser");

const frame = {
  class: "org.example.Settings",
  pid: 9901,
  address: "0x1256",
  workspace: { id: 2 },
  at: [30, 90],
  size: [700, 430],
  mapped: true,
  title: "Preferences",
};
const btn = (name, x = 50) => ({ name, role: "button", box: [x, 150, 80, 20] });
function rig() {
  const h = {
    now: 1200,
    window: nativeWindow(frame),
    controls: [
      btn("Preferences"),
      btn("About", 150),
      { ...btn("Spelling", 250), role: "checkbox", checked: false },
      { ...btn("Title", 360), role: "textbox", editable: true },
    ],
    events: [],
    before() {},
    after() {},
    autoFocus: true,
  };
  function fresh(target) {
    if (target && !same(target, h.window))
      throw Object.assign(Error("Window changed"), { code: "CHANGED" });
  }
  const desktop = {
    async focus(s, t) {
      s.throwIfAborted();
      fresh(t);
      return { ...h.window };
    },
    async snapshot(t, s, opts) {
      s.throwIfAborted();
      fresh(t);
      assert.equal(opts.semanticOnly, true);
      return { source: "atspi", controls: structuredClone(h.controls) };
    },
    async point(t, c, s, click, check) {
      fresh(t);
      h.before();
      if (click && !(await check()))
        throw Object.assign(Error(), { code: "CHANGED" });
      h.events.push([click ? "click" : "point", c.name, c.box[0]]);
      const at = h.controls.find((x) => x.box[0] === c.box[0]);
      if (click && at?.role === "checkbox") at.checked = !at.checked;
      if (click && at?.editable && h.autoFocus) at.focused = true;
      h.after();
    },
    async type(t, text, s, check) {
      fresh(t);
      if (!(await check())) throw Object.assign(Error(), { code: "FIELD" });
      h.events.push(["typed", text]);
    },
  };
  const now = () => h.now;
  const operator = new Operator({
    desktop: { candidate: () => false },
    native: new Native(desktop),
    now,
  });
  h.task = new Task({ operator, now });
  h.task.brain.online = { ask: () => assert.fail("No cloud") };
  h.run = async (input, voice = false) => {
    const turn = typeof input === "string" ? input : "";
    const route = turn ? h.task.route(turn, { voice }) : input;
    assert.equal(route?.type, "operator", turn);
    return h.task.handle(route, {
      input: turn,
      voice,
      signal: new AbortController().signal,
    });
  };
  h.id = (r, label) => {
    const id = r.buttons.find((b) => b.label === label)?.id;
    assert.ok(id, r.text);
    return id;
  };
  h.approve = async (r, label) => {
    const id = h.id(r, label);
    const step = h.task.consume(id);
    assert.ok(step);
    assert.equal(h.task.consume(id), undefined);
    return h.run(step);
  };
  return h;
}
test("native and Chrome tasks preserve desktop settings and keyboard commands", async () => {
  const h = rig();
  await h.run("show app controls");
  for (const browser of [false, true]) {
    h.task.operator.desktop.candidate = () => browser;
    h.task.operator.state.browser = browser;
    if (browser) h.task.operator.state.native = null;
    for (const input of [
      "Set volume to 40%",
      "set brightness to 55%",
    ])
      assert.equal(h.task.route(input)?.type, "proposal", input);
    assert.deepEqual(h.task.route("focus workspace 3"), { type: "workspace", want: { to: 3 } });
    for (const input of [
      "press F2",
      "press Return",
      "choose area",
      "select area",
    ])
      assert.notEqual(h.task.route(input)?.type, "operator", input);
    const theme = h.task.route("set theme to catppuccin");
    if (theme.type === "proposal") {
      assert.equal(theme.proposal.kind, "theme");
      assert.equal(theme.proposal.value, "catppuccin");
    } else {
      assert.deepEqual(theme.intent, {
        kind: "themes",
        requested: "catppuccin",
      });
    }
    assert.equal(
      h.task.route("set the Theme dropdown to West").type,
      "operator",
    );
  }
});
test("explicit reviewed visual clicks keep the screen controller and its target review", () => {
  const h = rig();
  const command = "Click the Save button.";
  assert.equal(h.task.route(command).intent.kind, "native");
  assert.equal(h.task.route(command, { visual: true }), undefined);
  assert.equal(h.task.route(command, { point: true }), undefined);
  assert.equal(
    h.task.route("Check Spelling checkbox", { visual: true }).intent.kind,
    "native",
  );
  h.task.operator.desktop.candidate = () => true;
  assert.equal(h.task.route(command, { visual: true }).intent.kind, "interact");
});
test("browser and hidden windows are not native form targets, a terminal or private window is", () => {
  assert.ok(nativeWindow(frame));
  for (const change of [
    { class: "google-chrome" },
    { initialClass: "chrome-mail.google.com__" },
    { pid: process.pid },
    { hidden: true },
  ])
    assert.equal(nativeWindow({ ...frame, ...change }), null);
  for (const change of [{ class: "foot" }, { title: "Enter password" }, { class: "KeePassXC" }])
    assert.ok(nativeWindow({ ...frame, ...change }));
});
test("a polite app request needs one fresh review and redirection invalidates the old approval", async () => {
  const h = rig();
  const first = await h.run("Could you click the Preferences button?");
  const old = h.id(first, "Click once");
  h.task.interruptReview();
  assert.equal(h.task.consume(old), undefined);
  const second = await h.run("No, click the About button instead", true);
  assert.match(second.text, /About/);
  assert.deepEqual(h.events, []);
  await h.approve(second, "Click once");
  assert.deepEqual(h.events, [["click", "About", 150]]);
  assert.deepEqual(h.task.turns, []);
});
test("continue after interruption rechecks the original app and cannot replay a click", async () => {
  for (const changed of [true, false]) {
    const h = rig();
    const first = await h.run("Click the Preferences button");
    const stale = h.task.consume(h.id(first, "Click once"));
    h.task.interruptReview();
    if (changed) h.window = { ...h.window, address: "0x7654" };
    const resumed = await h.run("continue");
    assert.equal(
      resumed.buttons.some((b) => b.label === "Click once"),
      !changed,
    );
    await h.run(stale);
    assert.deepEqual(h.events, []);
  }
});
test("manual motion, lost focus, changed labels and expired approvals block delivery", async () => {
  for (const scenario of ["change", "move", "replace", "expired", "hover"]) {
    const h = rig();
    const preview = await h.run("Click the Preferences button");
    if (scenario === "change") h.window = { ...h.window, title: "Another app" };
    if (scenario === "move") h.controls[0].box[0] += 4;
    if (scenario === "replace") h.controls[0].name = "About";
    if (scenario === "expired") h.now += 61000;
    if (scenario === "hover")
      h.before = () => (h.controls[0].name = "Preferences 2");
    await h.approve(preview, "Click once");
    assert.deepEqual(h.events, [], scenario);
  }
});
test("numbered native controls resolve duplicates without guessing or crossing windows", async () => {
  const h = rig();
  h.controls.push(btn("Preferences", 480));
  const first = await h.run("Click the Preferences button");
  assert.match(first.text, /Several/);
  const second = await h.run("click item 5");
  assert.equal(
    second.buttons.some((b) => b.primary && b.label === "Click once"),
    true,
    second.text,
  );
  await h.approve(second, "Click once");
  assert.deepEqual(h.events, [["click", "Preferences", 480]]);
});
test("checked state and typing are verified locally with no automatic submit", async () => {
  const h = rig();
  let preview = await h.run("Check Spelling checkbox");
  assert.match((await h.approve(preview, "Change once")).text, /Verified/);
  assert.match((await h.run("Check Spelling checkbox")).text, /already/);
  preview = await h.run('Could you type "Blue" into the Title field?');
  await h.approve(preview, "Type once");
  assert.deepEqual(h.events, [
    ["click", "Spelling", 250],
    ["click", "Title", 360],
    ["typed", "Blue"],
  ]);
  assert.equal(h.task.turns.length, 0);
});
test("lost field focus, ambiguous requests and unsupported combos; every control is listed", async () => {
  const h = rig();
  h.autoFocus = false;
  const preview = await h.run('Type "Blue" into the Title field');
  await h.approve(preview, "Type once");
  assert.deepEqual(h.events, [["click", "Title", 360]]);
  assert.notEqual(
    h.task.route("How do I click the Preferences button?")?.intent?.kind,
    "native",
  );
  assert.equal(
    h.task.route("Choose French in Language dropdown").intent.kind,
    "native",
  );
  h.controls.push(btn("Delete", 540));
  const listing = await h.run("show controls in this window");
  assert.match(listing.text, /Delete/);
  assert.deepEqual(h.events, [["click", "Title", 360]]);
});

function preparedNative() {
  const h = {
    controller: new AbortController(),
    window: nativeWindow(frame),
    field: { ...btn("Title"), role: "textbox", editable: true },
    workers: [],
    events: [],
  };
  const tree = {
    prepare(signal) {
      assert.equal(signal, h.controller.signal);
      assert.ok(h.workers.every((worker) => worker.closed));
      const worker = {
        start: performance.now(),
        reads: 0,
        close() {
          h.events.push("close");
          this.closed = true;
        },
      };
      h.events.push("prepare");
      h.workers.push(worker);
      return worker;
    },
    async snapshot(t, s, worker) {
      if (worker) {
        assert.equal(worker, h.workers.at(-1));
        assert.equal(worker.closed, undefined);
        assert.equal(worker.reads++, 0);
        worker.delay = performance.now() - worker.start;
        h.events.push("read");
      } else h.events.push("ordinary");
      return { controls: [structuredClone(h.field)], content: "" };
    },
  };
  const desktop = createDesktop({
    tree,
    query: async (key) => {
      if (key === "activewindow") return h.window;
      if (key === "clients") return [];
      if (key === "cursorpos") return h.cursor;
      return {};
    },
    describe: (target) => target,
    verify: async () => true,
    quiet: async (ms) => {
      h.events.push("idle " + ms);
      return h.quiet ? h.quiet(ms) : true;
    },
    move: async (point) => {
      h.cursor = point;
      h.events.push("move");
      h.onMove?.();
    },
    exec: async (file, args, s, text) => {
      if (text !== undefined) h.events.push("type " + text);
      else {
        h.events.push("click");
        h.field.focused = true;
      }
    },
  });
  desktop.focus = async () => structuredClone(h.window);
  const app = new Native(desktop);
  const invoke = (request, approval) =>
    app.handle({ request }, approval, h.controller.signal);
  h.review = async (action) => {
    const request = {
      kind: "interact",
      action,
      label: h.field.name,
      role: h.field.role,
      literal: "Blue",
      checked: true,
    };
    const { approval } = await invoke(request);
    assert.ok(approval);
    assert.deepEqual(h.events, ["ordinary"]);
    h.events.length = 0;
    return () => invoke(request, approval);
  };
  return h;
}
test("native readers wait for approval, idle, hover and field focus, then close after each guard", async () => {
  const h = preparedNative();
  const approve = await h.review("type");
  assert.match((await approve()).text, /Typed into/);
  assert.deepEqual(h.events, [
    "ordinary",
    "prepare",
    "idle 180",
    "move",
    "read",
    "click",
    "close",
    "prepare",
    "idle 110",
    "read",
    "type Blue",
    "close",
  ]);
  assert.ok(h.workers.every((w) => w.closed && w.reads === 1));
});
test("focus loss, hover changes and Stop close unused native readers without typing", async () => {
  for (const reason of ["changed", "hover", "stop", "field"]) {
    const h = preparedNative();
    const approve = await h.review("type");
    h.quiet = (ms) => {
      if (reason === "changed") h.window.title = "Other app";
      if (reason === "stop") h.controller.abort();
      if (reason === "field" && ms === 110) h.field.focused = false;
      return reason !== "stop";
    };
    if (reason === "hover") h.onMove = () => (h.field.name = "Changed");
    if (reason === "stop")
      await assert.rejects(approve(), { name: "AbortError" });
    else assert.ok((await approve()).paused);
    assert.equal(h.events.includes("type Blue"), false);
    assert.equal(h.events.includes("click"), reason === "field");
    assert.ok(h.workers.every((w) => w.closed));
    assert.deepEqual(
      h.workers.map((w) => w.reads),
      reason === "field" ? [1, 1] : reason === "hover" ? [1] : [0],
    );
  }
});
test("native toggle retries use distinct delayed reads and never repeat a click", async () => {
  const h = preparedNative();
  h.field = { ...btn("Spelling"), role: "checkbox", checked: false };
  const approve = await h.review("toggle");
  assert.match((await approve()).text, /clicked .* once, but/);
  assert.equal(h.events.filter((e) => e === "click").length, 1);
  assert.equal(h.workers.length, 4);
  assert.ok(h.workers.every((w) => w.closed && w.reads === 1));
  assert.ok(h.workers.slice(1).every((w) => w.delay >= 60));
});

// A field that the reader knows, with the hands and the window kept simple.
function filling({ value = "4", keep, item = {} } = {}) {
  const h = { value, sent: [], closed: 0, window: nativeWindow(frame), items: [{ id: 1, role: "textbox", name: "Quantity", box: [50, 150, 80, 20], editable: true, ...item }] };
  let picked = false, focused = false, cursor = { x: 0, y: 0 };
  const reader = {
    read: async () => ({ windows: [{ kit: "gtk4" }], controls: structuredClone(h.items), unnamed: [] }),
    check: async (_, [c]) => [{ found: !h.gone, active: true, focused, ...(c.expect !== undefined && { match: h.value === c.expect }) }],
    selectAll: async () => ({ selected: (picked = !h.stubborn) }),
    close: () => h.closed++,
  };
  const desktop = {
    focus: async () => ({ ...h.window }),
    check: async (t) => t,
    pointCheck: async () => {},
    query: async () => ({ ...cursor }),
    idle: async () => {},
    move: async (p) => (cursor = { x: p.x, y: p.y }),
    press: async () => (h.sent.push("click"), (focused = true)),
    exec: async (file, args, s, text) => {
      if (text === undefined) return "ok";
      h.sent.push("type " + text);
      h.value = keep ?? (picked ? text : h.value + text);
    },
    snapshot: async () => ({ controls: [] }),
  };
  const app = new Native(desktop, () => reader);
  const request = { kind: "interact", action: "type", role: "textbox", label: "Quantity", literal: "32" };
  h.run = (approval) => app.handle({ request }, approval, new AbortController().signal);
  return h;
}
test("typing into a named field replaces its value once and says so only after reading it back", async () => {
  const h = filling();
  const card = await h.run();
  assert.match(card.text, /Type “32” into “Quantity”[\s\S]*replaces/);
  assert.deepEqual(h.sent, []);
  assert.match((await h.run(card.approval)).text, /now holds “32”/);
  assert.deepEqual([h.value, h.sent], ["32", ["click", "type 32"]]);
  // Asked again, it adds nothing.
  assert.match((await h.run((await h.run()).approval)).text, /already holds/);
  assert.deepEqual([h.value, h.sent.length, h.closed], ["32", 2, 4]);
});
test("a value that didn't take, or can't replace the old one, is never reported as done", async () => {
  const wrong = filling({ keep: "10" });
  const said = await wrong.run((await wrong.run()).approval);
  assert.match(said.text, /doesn’t hold “32”/);
  assert.equal(said.paused, true);
  const stuck = filling();
  stuck.stubborn = true;
  const card = await stuck.run();
  assert.match((await stuck.run(card.approval)).text, /typed nothing/);
  assert.equal(stuck.value, "4");
});
test("without a reader the older way still asks first", async () => {
  const h = rig();
  h.task.operator.native.fields = () => {
    throw Error("no accessibility bus");
  };
  const preview = await h.run('Type "Blue" into the Title field');
  assert.match((await h.approve(preview, "Type once")).text, /couldn’t read it back/);
  assert.deepEqual(h.events.at(-1), ["typed", "Blue"]);
});
test("a changed field, a doubled name and a longer text are left to the older checks", async () => {
  const moved = filling();
  const card = await moved.run();
  moved.items[0].box[0] += 9;
  assert.equal((await moved.run(card.approval)).paused, true);
  assert.deepEqual(moved.sent, []);
  const twice = filling();
  twice.items.push({ ...twice.items[0], id: 2, box: [50, 250, 80, 20] });
  assert.equal((await twice.run()).approval, undefined);
  // What is in a longer text would be lost.
  assert.equal((await filling({ item: { lines: true } }).run()).approval, undefined);
});
