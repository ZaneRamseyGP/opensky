"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: turn } = require("node:timers/promises");
const { Session } = require("../live/session");
const { rectangle } = require("../live/source");
const { target, matches } = require("../live/text-target");
const { windowTarget } = require("../live/text-target");
const { disjoint, corners, displayGeometry } = require("../live/placement");
const area = "100,100 500x300";
const label = (x = 125) => ({ text: "Save", box: [x, 110, 40, 24], line: 1 });
test("accept only a complete lossless BGRA frame with bounded dimensions", () => {
  const { decode } = require("../live/frame");
  const raw = Buffer.alloc(28);
  raw.writeUInt32LE(0x31474f42);
  raw.writeUInt32LE(2, 4);
  raw.writeUInt32LE(2, 8);
  assert.equal(decode(raw).image.length, 16);
  assert.throws(() => decode(raw.subarray(0, 27)));
  assert.throws(() => decode(Buffer.concat([raw, Buffer.alloc(1)])));
  assert.throws(() => decode(Buffer.alloc(10)));
  raw.writeUInt32LE(65535, 8);
  assert.throws(() => decode(raw));
});
function fixture(t, opts = {}) {
  const f = {
    events: [],
    calls: [],
    runs: [],
    focus: true,
    busy: false,
    barStops: 0,
    cancels: 0,
    modelStops: 0,
  };
  class Camera {
    constructor(args, receive) {
      Object.assign(this, args, { receive });
      f.cam = this;
    }
    refresh() {
      this.fresh = (this.fresh || 0) + 1;
    }
    stop() {
      this.stopped = true;
    }
  }
  class Voice {
    constructor(event) {
      this.event = event;
    }
    start() {
      this.active = true;
      this.event({ type: "listening" });
    }
    stop() {
      this.active = false;
    }
  }
  const action = {
    onState: (notify) => {
      f.notify = notify;
      return () => (f.detached = true);
    },
    busy: () => f.busy,
    run: (command, panel, point) => {
      f.busy = true;
      f.runs.push({ command, panel, point });
    },
    cancel() {
      f.cancels++;
      f.busy = false;
      f.notify({ state: "cancelled", text: "Stopped" });
    },
    stopAll() {
      f.barStops++;
    },
  };
  const models = {
    guide: (clip, question, signal, prior, ocr) =>
      new Promise((resolve, reject) =>
        f.calls.push({ clip, question, signal, prior, ocr, resolve, reject }),
      ),
    explain: (question, context, signal, progress) =>
      new Promise((resolve, reject) =>
        f.calls.push({ context, question, signal, progress, resolve, reject }),
      ),
    stop() {
      f.modelStops++;
    },
  };
  f.s = new Session({
    emit: (state) => f.events.push(structuredClone(state)),
    source: Camera,
    voice: Voice,
    panel: { isFocused: () => f.focus },
    actions: action,
    models,
    chooseArea: async (sig, what) =>
      what === "object" ? "110,115 25x30" : area,
    asks: () => true, // The setting that brings the card for every step back.
    ...opts,
  });
  f.watch = async (mode = "guide", goal = "Which number?") => {
    await f.s.select(mode, false, goal);
    f.cam.receive({ type: "ready" });
  };
  f.video = (data, ocr = "") => f.cam.receive({ type: "video", data, ocr });
  f.ocr = (text, words = []) => f.cam.receive({ type: "text", text, words });
  t.after(() => f.s.dispose());
  return f;
}
test("pause keeps a goal but discards video, pending input, capture and mic", async (t) => {
  const f = fixture(t);
  await f.watch();
  f.s.listen();
  f.video("before");
  const old = f.calls[0];
  f.s.preview("Press Tab");
  assert.ok(f.s.state.review);
  const id = f.s.state.review.id;
  f.s.redirect("pause");
  assert.ok(f.cam.stopped && old.signal.aborted);
  assert.equal(f.s.state.goal, "Which number?");
  assert.equal(f.s.state.mic, "off");
  assert.equal(f.s.state.review, null);
  assert.equal(f.s.state.area, null);
  assert.deepEqual(f.s.state.history, []);
  await f.s.confirm(id);
  assert.deepEqual(f.runs, []);
  f.s.redirect("end task");
  assert.equal(f.s.state.goal, "");
  assert.equal(f.barStops, 1);
});
test("a superseded shared question cannot replace a newer answer or its source", async (t) => {
  const f = fixture(t);
  const jobs = [];
  f.s.actions.discuss = (question, spoken, signal, notify) =>
    new Promise((resolve) =>
      jobs.push({ question, spoken, signal, notify, resolve }),
    );
  const old = f.s.discuss("First", true);
  const latest = f.s.discuss("Second", false);
  assert.ok(jobs[0].signal.aborted && jobs[0].spoken);
  jobs[1].notify("end", { text: "New reply", source: "Local", buttons: [{}] });
  jobs[1].resolve(true);
  await latest;
  jobs[0].notify("end", { text: "Old reply" });
  jobs[0].resolve(true);
  await old;
  assert.equal(f.s.state.result, "New reply");
  assert.match(f.s.state.detail, /top bar/);
  assert.equal(f.s.state.thinking, false);
});
test("file and system questions during capture keep their results until Resume", async (t) => {
  for (const mode of ["guide", "text", "track"]) {
    const desk = new (require("../live/task").Task)();
    const f = fixture(t, {
      classify: (q, spoken) => desk.route(q, { voice: spoken }),
    });
    await f.watch(mode, "Watch the counter");
    const goal = f.s.watchGoal;
    const calls = [];
    f.s.actions.discuss = async (q, spoken, signal, notify) => {
      calls.push(q);
      notify("end", { text: "checked " + q, source: "Local" });
      return true;
    };
    for (const q of [
      "read notes.md",
      "List work files",
      "Show failed services",
      "Local tools",
      "Check GPU",
    ]) {
      await f.s.redirect(q);
      assert.equal(calls.at(-1), q);
      assert.equal(f.s.watchGoal, goal);
      assert.equal(f.s.pinned, true);
      if (mode === "guide") f.video("clip");
      if (mode === "text") f.ocr("different content");
      if (mode === "track")
        f.cam.receive({ type: "track", box: [0, 0, 20, 20] });
      assert.equal(f.s.state.result, "checked " + q);
      assert.equal(f.calls.length, 0);
      await f.s.redirect("continue");
      assert.equal(f.s.pinned, false);
      assert.equal(f.s.state.goal, goal);
    }
    assert.equal(calls.length, 5);
  }
});
test("a declined desktop query reports the missing result and never invents one", async (t) => {
  const f = fixture(t, { classify: () => ({ type: "document" }) });
  f.s.actions.discuss = async () => false;
  await f.s.redirect("read notes.md");
  assert.match(f.s.state.status, /unavailable/i);
  assert.equal(f.calls.length, 0);
  assert.equal(f.s.state.thinking, false);
});
test("geometry validates regions and keeps gap around panel", () => {
  assert.deepEqual(rectangle("-30,95 400x122"), [-30, 95, 400, 122]);
  for (const s of ["../", "1 1", "4,5 0x12", "0,0 5x3", "0,0 5x5;ls"])
    assert.throws(() => rectangle(s));
  const display = { x: 0, y: 0, width: 1728, height: 1117 },
    panel = { x: 200, y: 100, width: 436, height: 515 };
  assert.equal(disjoint(rectangle(area), panel), false);
  assert.equal(disjoint(rectangle(area), { ...panel, x: 607 }), false);
  assert.equal(disjoint(rectangle(area), { ...panel, x: 608 }), true);
  assert.ok(corners(display, panel).some((p) => disjoint(rectangle(area), p)));
  assert.ok(
    corners(display, panel).every((p) => !disjoint([0, 0, 1728, 1117], p)),
  );
});
test("queue contains newest video only, and redirect aborts stale work", async (t) => {
  const f = fixture(t);
  await f.watch();
  for (const clip of ["a", "b", "c", "d"]) f.video(clip);
  assert.equal(f.calls.length, 1);
  f.calls[0].resolve("first");
  await turn();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].clip, "d");
  f.s.redirect("Which color?");
  assert.equal(f.cam.fresh, 1);
  assert.ok(f.calls[1].signal.aborted);
  f.video("e");
  f.calls[2].resolve("green");
  await turn();
  f.calls[1].resolve("stale");
  await turn();
  assert.equal(f.s.state.result, "green");
  f.video("f");
  f.s.stop(true);
  f.calls[3].resolve("stale");
  await turn();
  assert.equal(f.s.state.result, "");
  assert.equal(f.s.state.stage, "idle");
  assert.ok(f.cam.stopped && f.calls[3].signal.aborted);
  assert.equal(f.modelStops, 1);
  assert.equal(f.barStops, 1);
});
test("display view masks owned windows and the reserved top on a scaled monitor", () => {
  const screen = {
    x: -1728,
    y: 0,
    scale: 2,
    width: 3456,
    height: 2234,
    reserved: [0, 32, 0, 0],
    transform: 0,
  };
  const panel = {
    title: "Opensky Live",
    pid: 123,
    mapped: true,
    hidden: false,
    at: [-464, 100],
    size: [436, 515],
  };
  const win = [
    panel,
    { ...panel, title: "Opensky", at: [-984, 40], size: [240, 42] },
    { ...panel, pid: 456, at: [-1728, 0] },
  ];
  const result = displayGeometry([screen], win, 123);
  assert.deepEqual(result.overlays, [
    [1252, 88, 1712, 627],
    [732, 28, 996, 94],
    [0, 0, 1728, 32],
  ]);
  assert.equal(result.region, "-1728,0 1728x1117");
  assert.throws(() => displayGeometry([screen, screen], win, 123));
  assert.throws(() => displayGeometry([screen], win, 789));
  assert.throws(() => displayGeometry([{ ...screen, transform: 1 }], win, 123));
});
test("only an explicit display choice starts it and switching modes requests a new area", async (t) => {
  const full = "0,0 1728x1117";
  let requests = 0,
    picks = 0;
  const f = fixture(t, {
    desktop: async () => {
      requests++;
      return { region: full, overlays: [[1, 2, 3, 4]] };
    },
    chooseArea: async () => {
      picks++;
      return area;
    },
  });
  const spoken = f.s.redirect("Watch my entire display");
  f.calls[0].resolve("I cannot start capture.");
  await spoken;
  assert.equal(requests, 0);
  await f.s.select("guide", false, "What changed?", true);
  assert.equal(requests, 1);
  assert.equal(f.cam.region, full);
  f.cam.receive({ type: "ready" });
  assert.equal(f.s.state.whole, true);
  f.cam.receive({ type: "reading", text: "Save", words: [label()] });
  f.s.preview("Save", true);
  assert.equal(f.s.state.review, null);
  const saved = f.cam;
  await f.s.switchMode("text");
  assert.equal(picks, 1);
  assert.ok(saved.stopped);
  assert.equal(f.s.state.whole, false);
  assert.equal(f.cam.region, area);
  f.s.stop(true);
  assert.equal(f.s.state.whole, false);
});
test("changing modes and cancelling selection invalidates older streams", async (t) => {
  const f = fixture(t);
  await f.watch("text");
  const old = f.cam;
  await f.s.switchMode("track");
  assert.ok(old.stopped);
  assert.equal(f.cam.target, "110,115 25x30");
  old.receive({ type: "text", text: "stale" });
  assert.equal(f.s.state.result, "");
  f.cam.receive({ type: "track", box: [120, 120, 20, 30] });
  assert.equal(f.s.state.result, "Center at 130, 135");
  f.cam.receive({ type: "track", box: null });
  assert.match(f.s.state.status, /lost/);
  let pending;
  f.s.chooseArea = () => new Promise((r) => (pending = r));
  const sel = f.s.select();
  f.s.stop();
  pending(area);
  await sel;
  assert.equal(f.s.watching, false);
});
test("OCR is data, text history is bounded and pending reasoning is cancellable", async (t) => {
  const f = fixture(t);
  await f.watch("text");
  for (let i = 0; i < 9; i++) f.ocr("line " + i);
  f.ocr("Act, open an app");
  assert.equal(f.s.state.history.length, 6);
  assert.equal(f.s.state.review, null);
  const job = f.s.think("what happened?");
  f.calls[0].progress("partial");
  f.ocr("newer");
  assert.equal(f.s.state.result, "partial");
  assert.match(f.calls[0].context, /line 8/);
  f.s.resume();
  f.calls[0].progress("late");
  f.calls[0].resolve("obsolete");
  await job;
  assert.equal(f.s.state.result, "");
  assert.equal(f.runs.length, 0);
});
test("exact label requires a single, unchanged, in-bounds target", () => {
  const words = [label(), { text: "all", box: [170, 110, 25, 24], line: 1 }];
  const point = target(area, words, "Save all");
  assert.deepEqual(point.box, [125, 110, 70, 24]);
  assert.ok(Object.isFrozen(point.box));
  assert.ok(matches(point, words));
  assert.equal(target(area, [label(95)], "Save"), null);
  assert.equal(target(area, [label(), label(250)], "Save"), null);
  assert.equal(target(area, [label()], "save"), null);
  assert.equal(
    target(area, [words[0], { ...words[1], line: 2 }], "Save all"),
    null,
  );
  assert.equal(matches(point, [label(126), words[1]]), false);
});
test("display labels are tied to a unique visible window and its bounds", () => {
  const owner = [10003321, "0xffbe", 1, 100, 100, 440, 200];
  const point = windowTarget(area, [label()], "Save", owner);
  assert.deepEqual(point.box, label().box);
  assert.ok(Object.isFrozen(point) && Object.isFrozen(point.owner));
  assert.equal(point.display, area);
  assert.ok(matches(point, [label()], owner));
  assert.ok(!matches(point, [label()], [...owner.slice(0, 6), 210]));
  assert.ok(
    !matches(point, [label()], [10003321, "0xabcd", ...owner.slice(2)]),
  );
  assert.equal(windowTarget(area, [label(), label(250)], "Save", owner), null);
  assert.equal(windowTarget(area, [label(525)], "Save", owner), null);
  assert.equal(
    windowTarget(area, [label()], "Save", [process.pid, ...owner.slice(1)]),
    null,
  );
  assert.equal(windowTarget(area, [label()], "Save", null), null);
});
test("an app switch invalidates even a visually identical display label", async (t) => {
  const f = fixture(t, { desktop: async () => ({ region: area }) });
  await f.s.select("guide", false, "Read the window", true);
  f.cam.receive({ type: "ready" });
  const owner = [10003321, "0xffbe", 1, 100, 100, 440, 200];
  const read = { type: "reading", text: "Save", words: [label()], owner };
  f.cam.receive(read);
  f.s.redirect("Click Save");
  const id = f.s.state.review.id;
  assert.equal(f.s.state.review.regionClick, true);
  f.cam.receive({ ...read, owner: [10003321, "0xf001", ...owner.slice(2)] });
  assert.equal(f.s.state.review, null);
  await f.s.confirm(id);
  assert.equal(f.runs.length, 0);
});
test("review ID, focus and label freshness all required and a command runs once", async (t) => {
  const f = fixture(t);
  await f.watch("text");
  f.ocr("Save Save", [label(), label(250)]);
  f.s.preview("Click Save");
  assert.equal(f.s.state.review, null);
  f.ocr("Save", [label()]);
  f.s.preview("Save", true);
  const first = f.s.state.review.id;
  f.ocr("Save", [label(128)]);
  assert.equal(f.s.state.review, null);
  await f.s.confirm(first);
  assert.equal(f.runs.length, 0);
  f.s.preview("Save", true);
  const id = f.s.state.review.id;
  await f.s.confirm(first);
  f.focus = false;
  await f.s.confirm(id);
  assert.equal(f.runs.length, 0);
  assert.equal(f.s.state.review, null);
  assert.match(f.s.state.status, /No action sent/);
  f.focus = true;
  await f.s.confirm(id);
  assert.equal(f.runs.length, 0);
  f.s.preview("Save", true);
  const fresh = f.s.state.review.id;
  await f.s.confirm(fresh);
  await f.s.confirm(fresh);
  assert.equal(f.runs.length, 1);
  assert.equal(f.runs[0].command, "Click Save");
  assert.deepEqual(f.runs[0].point.box, [128, 110, 40, 24]);
  f.s.hear({ type: "speech-start" });
  assert.equal(f.cancels, 1);
  f.notify({ state: "done", text: "late" });
  assert.notEqual(f.s.state.result, "late");
});
test("only a unique selected label opens a private verifier with no target data", async (t) => {
  const f = fixture(t);
  const calls = [];
  let disposed = 0;
  const ticket = Object.freeze({ dispose: () => disposed++ });
  f.s.actions.preloadPoint = (...args) => {
    calls.push(args);
    return ticket;
  };
  f.s.preview("Press Tab");
  f.s.dismiss();
  await f.watch("text");
  f.ocr("Save Save", [label(), label(250)]);
  f.s.preview("Click Save");
  f.ocr("Save", [label()]);
  assert.deepEqual(calls, []);
  f.s.preview("Click Save");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [f.s.panel]);
  assert.deepEqual(f.runs, []);
  assert.equal(Object.hasOwn(f.s.state, "verifier"), false);
  assert.equal(Object.hasOwn(f.s.state.review, "verifier"), false);
  const id = f.s.state.review.id;
  await f.s.confirm("not this review");
  assert.equal(disposed, 0);
  const inputs = [];
  f.s.actions.run = async (...args) => {
    inputs.push(args);
    assert.equal(disposed, 0);
    throw Error("Rejected handoff");
  };
  await f.s.confirm(id);
  await f.s.confirm(id);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0][4], ticket);
  assert.equal(disposed, 1);
  assert.equal(f.s.state.action, false);
});
test("unused visual verifiers stop on dismissal, replacement, stale labels and interruption", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const reason of [
    "dismiss",
    "replace",
    "stale",
    "timeout",
    "busy",
    "blur",
    "pause",
    "stop",
    "error",
    "speech",
    "bar",
    "dispose",
  ]) {
    const f = fixture(t);
    await f.watch("text");
    f.ocr("Save", [label()]);
    let disposed = 0;
    f.s.actions.preloadPoint = () => ({ dispose: () => disposed++ });
    f.s.preview("Save", true);
    const id = f.s.state.review.id;
    if (reason === "dismiss") f.s.dismiss();
    if (reason === "replace") f.s.preview("Press Tab");
    if (reason === "stale") f.ocr("Save", [label(128)]);
    if (reason === "timeout") t.mock.timers.tick(60000);
    if (reason === "busy") f.busy = true;
    if (reason === "blur") f.focus = false;
    if (reason === "pause") f.s.pause();
    if (reason === "stop") f.s.stop(true);
    if (reason === "error") f.cam.receive({ type: "error" });
    if (reason === "speech") f.s.hear({ type: "speech-start" });
    if (reason === "bar") {
      f.s.state.choices = [{ id: "old" }];
      f.s.barTakeover();
      assert.deepEqual(f.s.state.choices, []);
      assert.equal(f.s.state.review, null);
      assert.equal(f.s.camera, f.cam);
    }
    if (reason === "dispose") f.s.dispose();
    await f.s.confirm(id);
    assert.equal(disposed, 1, reason);
    assert.deepEqual(f.runs, [], reason);
  }
});
test("no model action on an invalid, expired, spoken or dismissed command", async (t) => {
  const f = fixture(t);
  await f.watch();
  f.s.preview("Open \u202eexample");
  assert.equal(f.s.state.review, null);
  f.s.preview("t".repeat(2100));
  assert.equal(f.s.state.review, null);
  f.s.listen();
  f.s.hear({ type: "transcript", text: "Act, open Chrome" });
  const id = f.s.state.review.id;
  f.s.dismiss();
  await f.s.confirm(id);
  assert.equal(f.runs.length, 0);
  f.s.hear({ type: "transcript", text: "Stop the house" });
  assert.equal(f.s.state.mic, "off");
  assert.equal(f.barStops, 1);
});
test("without that setting a typed or spoken command starts at once, with no card", async (t) => {
  const f = fixture(t, { asks: () => false });
  f.s.redirect("Please open Chrome");
  assert.deepEqual(f.runs.map((r) => r.command), ["open Chrome"]);
  assert.equal(f.events.some((e) => e.review), false);
  f.busy = false;
  f.focus = false; // Asked by voice while working in another window.
  f.s.listen();
  f.s.hear({ type: "transcript", text: "press Tab" });
  assert.deepEqual(f.runs.map((r) => r.command), ["open Chrome", "press Tab"]);
  f.busy = false;
  await f.watch("text");
  f.ocr("Save", [label()]);
  f.s.redirect("Click Save");
  assert.equal(f.runs.length, 3);
  assert.deepEqual(f.runs[2].point.box, [125, 110, 40, 24]);
  f.s.hear({ type: "transcript", text: "stop" });
  assert.equal(f.barStops, 1);
  // Not a command, and hidden characters still are none.
  f.s.preview("Open \u202eexample");
  assert.equal(f.runs.length, 3);
});
test("work in a window goes to the bar at once, spoken or typed", async (t) => {
  const f = fixture(t, { asks: () => false, classify: () => ({ type: "operator" }) });
  const asked = [];
  f.s.actions.discuss = async (question, spoken) => (asked.push([question, spoken]), true);
  f.s.redirect("click Save");
  f.s.preview("scroll down");
  f.s.hear({ type: "transcript", text: "put the order in the notes" });
  await turn();
  assert.deepEqual(asked, [["click Save", false], ["scroll down", false], ["put the order in the notes", true]]);
  assert.deepEqual(f.runs, []);
});
test("with the card setting a direct command only prepares a review", async (t) => {
  const f = fixture(t);
  await f.watch();
  f.s.redirect("Please open Chrome");
  assert.equal(f.s.state.review.command, "open Chrome");
  f.s.dismiss();
  f.s.listen();
  f.s.hear({ type: "transcript", text: "press Tab" });
  assert.equal(f.s.state.review.command, "press Tab");
  const first = f.s.state.review.id;
  f.busy = true;
  await f.s.confirm(first);
  assert.equal(f.s.state.review, null);
  f.busy = false;
  await f.s.confirm(first);
  assert.equal(f.runs.length, 0);
  f.s.redirect("Click Save or Save As?");
  assert.equal(f.s.state.review, null);
  assert.equal(f.s.watchGoal, "Click Save or Save As?");
  f.s.redirect("Act, select the menu");
  assert.equal(f.s.state.review.command, "select the menu");
  assert.equal(f.runs.length, 0);
});
test("the latest direction survives the picker and a stop requests a clean UI", async (t) => {
  let choose;
  const f = fixture(t, {
    chooseArea: () => new Promise((resolve) => (choose = resolve)),
  });
  const picker = f.s.select("guide", false, "What happened?");
  f.s.redirect("What is visible?");
  assert.equal(f.s.state.goal, "What is visible?");
  choose(area);
  await picker;
  f.cam.receive({ type: "ready" });
  f.video("a");
  assert.equal(f.calls[0].question, "What is visible?");
  const prior = f.s.state.reset;
  f.s.stop(true);
  assert.notEqual(prior, f.s.state.reset);
  assert.equal(f.s.state.goal, "");
});
test("capture error pauses work, retry uses a new camera", async (t) => {
  const f = fixture(t);
  await f.watch();
  f.video("1");
  f.cam.receive({ type: "error", text: "Display changed" });
  assert.equal(f.s.state.status, "Display changed");
  assert.equal(f.s.watching, false);
  assert.ok(f.calls[0].signal.aborted);
  await f.watch();
  f.video("2");
  f.calls[1].reject(Error("model stopped"));
  await turn();
  assert.equal(f.s.pinned, true);
  f.s.resume();
  assert.equal(f.s.pinned, false);
  assert.equal(f.cam.fresh, 1);
});
test("only the model receives smaller frames and panel masking follows the display scale", () => {
  const { maskRegion, scaleFor } = require("../live/model-view");
  assert.equal(scaleFor("Click Save"), 768);
  assert.equal(scaleFor("Read the tiny details in the terminal"), 1440);
  assert.equal(scaleFor("Find the next step"), 960);
  const area = maskRegion(
    { x: 1264, y: 100, width: 436, height: 515 },
    { x: 0, y: 0, width: 1728, height: 1117 },
    3456,
    2234,
  );
  assert.deepEqual(area, { left: 2518, top: 190, right: 3410, bottom: 1240 });
  assert.deepEqual(
    maskRegion(
      { x: -1200, y: 120, width: 100, height: 100 },
      { x: -1200, y: 110, width: 1200, height: 900 },
      1200,
      900,
    ),
    { left: 0, top: 5, right: 105, bottom: 115 },
  );
});
test("video label clicks are explicit, camera-bound and never inferred from a reply", async (t) => {
  const f = fixture(t);
  await f.watch("guide");
  f.cam.receive({ type: "reading", text: "Save", words: [label()] });
  f.video("A", "Save");
  assert.equal(f.calls[0].ocr, "Save");
  f.calls[0].resolve("Click Save");
  await turn();
  assert.equal(f.s.state.review, null);
  f.s.preview("Click the Save button.");
  const id = f.s.state.review.id;
  assert.equal(f.s.state.review.regionClick, true);
  f.cam.receive({ type: "reading", text: "Saved", words: [] });
  await f.s.confirm(id);
  assert.equal(f.runs.length, 0);
  f.s.preview("Save", true);
  assert.equal(f.s.state.review, null);
  f.cam.receive({ type: "reading", text: "Save", words: [label()] });
  f.s.preview("Save", true);
  await f.s.confirm(f.s.state.review.id);
  assert.equal(f.runs.length, 1);
  assert.equal(f.runs[0].point.region, area);
  f.busy = false;
  f.notify({ state: "done", text: "Done" });
  assert.equal(f.s.pinned, false);
  assert.equal(f.s.state.goal, "Which number?");
  assert.equal(f.cam.fresh, 1);
});

test("visual Continue requests a fresh area, never the prior display or another task", async (t) => {
  let shares = 0,
    picks = 0;
  const f = fixture(t, {
    desktop: async () => {
      shares++;
      return { region: "0,0 1920x1080", overlays: [] };
    },
    chooseArea: async () => {
      if (++picks === 1) throw Error("Selection cancelled");
      return area;
    },
  });
  const flags = [];
  f.s.actions.setVisualPaused = (value) => flags.push(value);
  f.s.actions.discuss = () =>
    assert.fail("A previous bar task must not resume");
  await f.s.select("guide", false, "Watch for the green light", true);
  const old = f.cam;
  old.receive({ type: "ready" });
  f.s.listen();
  f.s.preview("Press Enter");
  const approval = f.s.state.review.id;
  f.s.redirect("pause");
  assert.equal(f.s.state.visualPaused, true);
  assert.equal(f.s.state.whole, false);
  assert.equal(f.s.state.mic, "off");
  assert.ok(old.stopped);
  await f.s.redirect("continue");
  assert.equal(f.s.state.visualPaused, true);
  assert.equal(f.s.watching, false);
  assert.equal(f.s.state.goal, "Watch for the green light");
  f.s.listen();
  await f.s.hear({ type: "transcript", text: "Resume watching." });
  assert.equal(f.s.voice.active, false);
  assert.equal(f.s.state.mic, "off");
  assert.equal(f.s.state.whole, false);
  assert.equal(f.s.state.visualPaused, false);
  assert.equal(f.cam.region, area);
  assert.equal(shares, 1);
  assert.equal(picks, 2);
  assert.deepEqual(flags, [true, false, true, false]);
  assert.equal(f.calls.length, 0);
  await f.s.confirm(approval);
  assert.deepEqual(f.runs, []);
  f.cam.receive({ type: "ready" });
  f.video("new");
  assert.equal(f.calls[0].question, "Watch for the green light");
  f.s.pause();
  f.s.stop();
  await f.s.resume();
  assert.equal(f.s.watching, false);
  assert.equal(picks, 2);
});

test("paused tracking reselects both areas and ignores repeated Continue while picking", async (t) => {
  const f = fixture(t);
  await f.watch("track", "Follow this object");
  f.s.pause();
  let resolve;
  const picks = [];
  f.s.chooseArea = async (_signal, what) => {
    picks.push(what);
    return what === "area"
      ? new Promise((r) => (resolve = r))
      : "150,160 50x40";
  };
  const pending = f.s.resume();
  f.s.redirect("continue");
  assert.equal(f.s.state.goal, "Follow this object");
  resolve(area);
  await pending;
  assert.deepEqual(picks, ["area", "object"]);
  assert.equal(f.cam.target, "150,160 50x40");
  assert.equal(f.s.state.mic, "off");
});

// Load only the stock main-process bridge declarations, never Electron or its
// startup path. Both surfaces use the same mock guard and synthetic task.
function mockBar(t) {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const src = fs.readFileSync(
    require.resolve("../../app/main.js"),
    "utf8",
  );
  const start = src.indexOf("let steeringRead;");
  const end = src.indexOf("async function run(input, job, selection", start);
  assert.ok(start > 0 && end > start);
  const f = fixture(t);
  const controller = new AbortController();
  const replies = [],
    stops = [],
    calls = [];
  let resolve;
  const task = {
    auto: true,
    policy: require("../live/task").Task.prototype.policy,
    handle: async (route) => {
      calls.push(route.type);
      if (route.type === "pause") {
        f.s.pause();
        return { kind: "thread", text: "Continue old task" };
      }
      return new Promise((r) => (resolve = r));
    },
    say: (text, options) => ({ kind: "thread", text, ...options }),
  };
  const exports = {};
  const context = {
    exports,
    module: { exports },
    driver: { desk: task },
    collapseChat() {
      assert.fail("A model or voice turn cannot fold the desktop UI");
    },
    waylandOnly: false,
    provider: () => "here",
    reviewMode: () => "all",
    guard: { signal: controller.signal },
    busy: true,
    reviewing: () => false,
    voice: false,
    talk: null,
    setup: { active: false },
    disarm() {},
    refreshSettings() {},
    finish: (data) => replies.push(data),
    stop: (message, keepTask) => {
      stops.push([message, keepTask]);
      controller.abort();
    },
  };
  vm.runInNewContext(src.slice(start, end), context);
  const bridge = exports.companion;
  f.s.actions.setVisualPaused = bridge.setVisualPaused;
  f.s.actions.interruptRead = bridge.interruptRead;
  f.s.actions.routing = bridge.routing;
  return {
    f,
    controller,
    context,
    replies,
    calls,
    stops,
    run: (type, input) =>
      context.desktopTurn(task, { type }, input, controller.signal),
    finish: () => resolve({ kind: "thread", text: "late answer" }),
  };
}
test("the same mode applies during viewing, while paused and after stop without a cloud preview", async (t) => {
  const { f, context } = mockBar(t);
  const drafts = [];
  const task = context.driver.desk;
  f.s.consult = (text) => drafts.push(text);
  await f.watch();
  const cam = f.cam;
  const goal = f.s.watchGoal;
  f.s.redirect("Local only.", true);
  assert.equal(task.auto, false);
  for (const input of [
    "Hybrid mode",
    "Turn on cloud",
    "Use hybrid mode",
    "Allow automatic cloud",
  ]) {
    f.s.redirect(input, true);
    assert.equal(task.auto, false);
    assert.match(f.s.state.detail, /Type .hybrid mode/);
  }
  f.s.redirect("Cloud status?");
  assert.equal(f.s.watchGoal, goal);
  assert.equal(f.s.state.goal, goal);
  assert.match(f.s.state.detail, /local only/i);
  assert.equal(f.s.camera, cam);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(drafts, []);
  f.s.pause();
  f.s.redirect("Hybrid mode");
  assert.equal(task.auto, true);
  assert.equal(f.s.state.visualPaused, true);
  assert.equal(f.s.state.goal, goal);
  f.s.redirect("Turn off cloud");
  f.s.stop();
  f.s.redirect("Cloud status");
  assert.match(f.s.state.result, /local only/i);
  assert.equal(task.auto, false);
  assert.deepEqual(drafts, []);
  for (const phrase of [
    "Ask cloud.",
    "Ask cloud:",
    "Ask cloud: What time is it?",
  ])
    f.s.redirect(phrase, true);
  assert.deepEqual(drafts, ["", "", "What time is it?"]);
});
test("the bar directs visual continuation back to Live without running a stale app choice", async (t) => {
  const bar = mockBar(t);
  await bar.f.watch();
  await bar.run("pause", "pause");
  await bar.run("app", "Continue.");
  await bar.run("continue", "");
  assert.deepEqual(bar.calls, ["pause"]);
  assert.equal(bar.replies.length, 3);
  for (const reply of bar.replies) {
    assert.match(reply.text, /Resume in Live/);
    assert.equal(reply.paused, true);
    assert.equal(reply.remember, false);
  }
  assert.equal(bar.f.s.watching, false);
});
test("a pinned browser request can resume after noise while the live stream stays selected", async (t) => {
  const f = fixture(t);
  const requested = [];
  f.s.classify = () => ({ type: "operator" });
  f.s.actions.discuss = async (q, spoken, signal, notify) => {
    requested.push(q);
    notify("end", {
      browser: true,
      paused: true,
      text: "Check this step",
      buttons: [{ id: String(requested.length), label: "Review" }],
    });
    return true;
  };
  await f.watch("guide", "Track a changing page");
  const original = f.cam;
  await f.s.redirect("use the browser to find a section");
  assert.equal(f.s.pinned, true);
  f.s.listen();
  f.s.hear({ type: "speech-start" });
  assert.deepEqual(f.s.state.choices, []);
  f.s.hear({ type: "listening" });
  assert.match(f.s.state.status, /continue/i);
  await f.s.hear({ type: "transcript", text: "Continue" });
  assert.deepEqual(requested, [
    "use the browser to find a section",
    "Continue",
  ]);
  assert.equal(f.s.state.choices[0].id, "2");
  await f.s.redirect("resume");
  assert.equal(f.s.pinned, true);
  assert.equal(requested.at(-1), "resume");
  await f.s.redirect("resume watching");
  assert.equal(f.cam, original);
  assert.equal(f.s.pinned, false);
  assert.equal(requested.length, 3);
});
test("speech onset cancels a bar read before any transcript and rejects a late answer", async (t) => {
  const bar = mockBar(t);
  const pending = bar.run("reason", "How does this work?");
  bar.f.s.listen();
  bar.f.s.hear({ type: "speech-start" });
  assert.ok(bar.controller.signal.aborted);
  assert.deepEqual(bar.stops, [["", true]]);
  bar.finish();
  await pending;
  assert.deepEqual(bar.replies, []);
  assert.equal(bar.f.s.state.mic, "hearing");
});
test("speech cannot stop an unrelated bar action, review, setup, voice or superseding job", async (t) => {
  for (const [type, overrides] of [
    ["apply", {}],
    ["reason", { reviewing: () => true }],
    ["reason", { setup: { active: true } }],
    ["reason", { voice: true }],
    ["reason", { guard: { signal: new AbortController().signal } }],
  ]) {
    const bar = mockBar(t);
    Object.assign(bar.context, overrides);
    const pending = bar.run(type, "synthetic");
    bar.f.s.listen();
    bar.f.s.hear({ type: "speech-start" });
    assert.deepEqual(bar.stops, []);
    bar.finish();
    await pending;
    assert.equal(bar.replies.length, 1);
  }
});

test("a single explicit button label is resolved locally across natural click verbs", async (t) => {
  const f = fixture(t);
  await f.watch("guide");
  f.cam.receive({ type: "reading", text: "Save", words: [label()] });
  for (const cmd of [
    "Please click on the Save button once.",
    "tap Save",
    "Click the Save button.",
  ]) {
    f.s.preview(cmd);
    assert.equal(f.s.state.review?.regionClick, true);
    assert.equal(f.s.state.review?.command, "Click Save");
    assert.equal(f.s.state.review?.original, cmd);
    f.s.dismiss();
  }
  for (const cmd of [
    "Click Save or Cancel",
    "tap Save twice",
    "tap Save then Quit",
  ]) {
    f.s.preview(cmd);
    assert.equal(f.s.state.review, null);
  }
  f.cam.receive({
    type: "reading",
    text: "Save Save",
    words: [label(), label(250)],
  });
  f.s.preview("Tap Save");
  assert.equal(f.s.state.review, null);
  assert.equal(f.runs.length, 0);
  assert.equal(f.calls.length, 0);
});
test("paced video keeps only the newest frame and cancels its timer on interruption", async (t) => {
  const f = fixture(t);
  let held = true,
    finishes = 0;
  f.s.models.videoPace = {
    remaining: () => (held ? 45 : 0),
    finish: async () => {
      finishes++;
    },
    reset() {
      held = false;
    },
  };
  await f.watch();
  held = true;
  f.video("a");
  f.video("b");
  assert.equal(f.calls.length, 0);
  held = false;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].clip, "b");
  f.calls[0].resolve("recent");
  await turn();
  assert.equal(finishes, 1);
  held = true;
  f.video("c");
  assert.ok(f.s.paceTimer);
  f.s.stop(true);
  assert.equal(f.s.paceTimer, null);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(f.calls.length, 1);
});

test("while video loads, prefer the latest state and pace only the inference", async (t) => {
  const f = fixture(t);
  const ready = Promise.withResolvers();
  let paced;
  f.s.models.readyForVideo = () => ready.promise;
  f.s.models.videoPace = {
    reset() {},
    remaining: () => 0,
    finish(_m, start) {
      paced = start;
    },
  };
  await f.watch("guide", "Which color is visible now?");
  f.video("blue", "stale");
  f.video("cyan");
  f.video("red", "fresh");
  await turn();
  assert.equal(f.calls.length, 0);
  const begin = performance.now();
  ready.resolve();
  await turn();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].clip, "red");
  assert.equal(f.calls[0].ocr, "fresh");
  f.calls[0].resolve("Red");
  await turn();
  assert.ok(paced >= begin);
  assert.equal(f.calls.length, 1);
  assert.equal(f.s.state.result, "Red");
});
test("loading preserves initial motion context and cancels stale frames on a pause", async (t) => {
  const f = fixture(t);
  const ready = Promise.withResolvers();
  f.s.models.readyForVideo = () => ready.promise;
  await f.watch("guide", "What happened between the first and last frame?");
  f.video("first");
  f.video("second");
  ready.resolve();
  await turn();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].clip, "first");
  const again = Promise.withResolvers();
  f.s.models.readyForVideo = () => again.promise;
  f.calls[0].resolve("It moved");
  await turn();
  assert.equal(f.calls.length, 1);
  f.s.redirect("pause");
  again.resolve();
  await turn();
  assert.equal(f.calls.length, 1);
});

test("only explicit present questions use the newest state, even on a redirect", async (t) => {
  const f = fixture(t, { classify: () => null });
  await f.watch("guide", "What color is visible now?");
  assert.equal(f.cam.current, true);
  assert.equal(f.cam.latest, true);
  const commands = fakePipe(f.cam);
  const goals = [
    ["Which number?", "current"],
    ["What is currently shown?", "latest"],
    ["Read the current status.", "latest"],
    ["What is on my screen right now?", "latest"],
    ["What was visible before?", "timeline"],
    ["What changed on screen?", "timeline"],
    ["Compare the prior and current screen.", "timeline"],
    ["What happened between then and now?", "timeline"],
    ["How fast is it moving now?", "timeline"],
    ["Watch for a light to appear on screen.", "timeline"],
    ["Is the current label blinking?", "timeline"],
    ["What is the progress now?", "timeline"],
    ["What is visible in the previous frame?", "timeline"],
    ["What does the latest status say?", "latest"],
  ];
  for (const [i, [goal, command]] of goals.entries()) {
    f.s.redirect(goal);
    assert.equal(commands[i], command + " " + (i + 1) + "\n", goal);
  }
  f.cam.refresh();
  assert.equal(commands.at(-1), "refresh " + (goals.length + 1) + "\n");
  assert.equal(f.calls.length, 0);
  assert.equal(f.runs.length, 0);
});

function fakePipe(cam) {
  const writes = [];
  cam.generation = 0;
  cam.proc = { stdin: { writable: true, write: (line) => writes.push(line) } };
  cam.refresh = require("../live/source").Camera.prototype.refresh;
  return writes;
}

test("a late clip or reading cannot populate a different guide question", async (t) => {
  const f = fixture(t, { classify: () => null });
  await f.watch("guide", "What changed?");
  assert.equal(f.cam.current, false);
  assert.equal(f.cam.latest, false);
  fakePipe(f.cam);
  const old = { type: "reading", text: "Save", words: [label()] };
  f.cam.receive(old);
  assert.equal(f.s.state.reading, "Save");
  f.video("first");
  f.s.redirect("What is visible now?");
  f.s.redirect("What is the current status?");
  assert.equal(f.cam.generation, 2);
  assert.ok(f.calls[0].signal.aborted);
  assert.equal(f.s.state.reading, "");
  assert.deepEqual(f.s.words, []);
  for (const generation of [undefined, 0, 1, 3]) {
    f.cam.receive({ ...old, generation });
    f.cam.receive({ type: "video", data: "late", generation });
  }
  f.calls[0].resolve("Old answer");
  await turn();
  assert.equal(f.calls.length, 1);
  assert.equal(f.s.state.result, "");
  assert.equal(f.s.state.reading, "");
  f.cam.receive({ ...old, generation: 2 });
  f.cam.receive({ type: "video", data: "new", ocr: "Save", generation: 2 });
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].clip, "new");
  assert.equal(f.calls[1].question, "What is the current status?");
  f.calls[1].resolve("Save");
  await turn();
  assert.equal(f.s.state.reading, "Save");
  assert.equal(f.s.state.result, "Save");
  assert.equal(f.s.state.review, null);
  assert.equal(f.runs.length, 0);
});

test("Text and Tracking keep plain refresh commands", () => {
  for (const mode of ["text", "track"]) {
    const cam = { mode };
    const writes = fakePipe(cam);
    cam.refresh();
    cam.refresh(true, true);
    assert.deepEqual(writes, ["refresh\n", "refresh\n"]);
  }
});

test("the capture sampler preserves motion and coalesces tagged or legacy requests", () => {
  const { execFileSync } = require("node:child_process");
  const source = String.raw`
from collections import deque
from io import BytesIO
from types import SimpleNamespace
import sys
sys.path.insert(0, sys.argv[1])
import capture
history = deque([(9.70, "A"), (9.93, "B"), (9.98, "C")])
def frames(direction):
    return "".join(value for _, value in capture.samples(history, 10, direction))
assert frames(b"latest") == "CC"
assert frames(b"current") == "BBCC"
assert frames(b"timeline") == "ABCC"
assert len(history) == 3
capture.stop = lambda: None
def commands(body):
    capture.sys.stdin = SimpleNamespace(buffer=BytesIO(body))
    capture.controls()
    assert len(capture.requests) == 1
    return capture.requests.popleft()
assert commands(b"current\nrefresh\n") == (b"current", 0)
assert commands(b"timeline 1\nlatest 2\nrefresh 3\n") == (b"latest", 3)
assert commands(b"latest 4\ntimeline 5\n") == (b"timeline", 5)
`;
  execFileSync(
    "python3",
    ["-IB", "-c", source, require("node:path").resolve(__dirname, "../live")],
    { timeout: 4000 },
  );
});

function liveRead(cam, line = "Status: Ready", options = {}) {
  cam.receive({
    type: "video",
    data: "same-frame-clip",
    generation: cam.generation,
    ocr: line,
    evidence: {
      shape: "circle",
      color: "purple",
      line,
      stamp: Number(process.hrtime.bigint()) / 1e6,
    },
    ...options,
  });
}

test("the local video model is not loaded early while the cloud sees the screen", async (t) => {
  for (const [sees, expected] of [
    [() => true, 0],
    [() => false, 1],
    [undefined, 1],
  ]) {
    const f = fixture(t, { classify: () => null });
    let warms = 0;
    f.s.models.prepare = () => warms++;
    f.s.actions.cloudSees = sees;
    await f.watch("guide", "Tell me when the drawing looks finished");
    assert.equal(warms, expected);
  }
});

test("a command preview starts the idle cloud process only for a click", (t) => {
  const f = fixture(t);
  let ready = 0;
  f.s.actions.prepareClick = (...args) => {
    assert.deepEqual(args, []);
    ready++;
  };
  f.s.preview("Press Tab");
  assert.equal(ready, 0);
  f.s.preview("Click the Save button");
  assert.ok(f.s.state.review);
  assert.equal(ready, 1);
});

test("selected-area reads stay local and discard old generations, paused and stopped views", async (t) => {
  const f = fixture(t, { classify: () => null });
  let warms = 0;
  f.s.models.prepare = () => warms++;
  await f.watch("guide", "What color is this circle?");
  const writes = fakePipe(f.cam);
  assert.equal(f.cam.latest, true);
  assert.equal(warms, 0);
  liveRead(f.cam);
  assert.equal(f.s.state.result, "Purple");
  assert.equal(f.s.state.detail, "Local color");
  f.s.redirect("What is the status?");
  assert.deepEqual(writes, ["latest 1\n"]);
  liveRead(f.cam, "Status: Wrong", { generation: 0 });
  assert.equal(f.s.state.result, "");
  liveRead(f.cam);
  assert.equal(f.s.state.result, "Ready");
  assert.equal(f.s.state.detail, "Local text");
  f.s.redirect("What color is the circle and what number is shown?");
  liveRead(f.cam, "Count 25");
  assert.equal(f.s.state.result, "Purple · 25");
  assert.equal(f.s.state.detail, "Local color + text");
  f.s.preview("Press Tab");
  const review = f.s.state.review;
  liveRead(f.cam, "Count 26");
  assert.equal(f.s.state.review, review);
  assert.equal(f.s.state.result, "Purple · 25");
  f.s.pause();
  liveRead(f.cam, "Count 27");
  assert.equal(f.s.state.result, "Purple · 25");
  f.s.stop();
  liveRead(f.cam, "Count 28");
  assert.equal(f.s.state.result, "");
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.runs, []);
});

test("open, temporal, mixed, stale and whole-display questions retain genuine video input", async (t) => {
  const f = fixture(t, {
    classify: () => null,
    desktop: async () => ({ region: area, overlays: [] }),
  });
  await f.watch("guide", "What does the color tell us?");
  fakePipe(f.cam);
  for (const [goal, invalid] of [
    ["What does the color tell us?", {}],
    ["What color was this circle before?", {}],
    ["Read the text and tell me what to do.", {}],
    ["What is the status?", { evidence: { stamp: 0, line: "Status: Ready" } }],
    ["Read the visible text.", { evidence: null }],
    ["What color is the square?", {}],
  ]) {
    f.s.redirect(goal);
    liveRead(f.cam, undefined, invalid);
    const call = f.calls.at(-1);
    assert.equal(call.question, goal);
    assert.equal(call.clip, "same-frame-clip");
    assert.equal(call.ocr, "Status: Ready");
    call.resolve("model");
    await turn();
    assert.equal(f.s.state.result, "model");
    assert.match(f.s.state.detail, /^Liquid Omni/);
  }
  f.s.stop();
  await f.s.select("guide", false, "Read the text", true);
  f.cam.receive({ type: "ready" });
  fakePipe(f.cam);
  liveRead(f.cam);
  assert.equal(f.calls.at(-1).question, "Read the text");
  assert.equal(f.s.state.result, "");
  assert.deepEqual(f.runs, []);
});

test("a fresh local reading supersedes queued and running video without bypassing pacing", async (t) => {
  const f = fixture(t, { classify: () => null });
  await f.watch("guide", "Read the text.");
  fakePipe(f.cam);
  let finished = 0;
  f.s.models.videoPace = {
    remaining: () => 0,
    reset() {},
    finish() {
      finished++;
    },
  };
  f.video("old");
  f.video("obsolete");
  liveRead(f.cam);
  f.calls[0].resolve("Old answer");
  await turn();
  assert.equal(f.s.state.result, "Status: Ready");
  assert.equal(f.s.state.detail, "Local text");
  assert.equal(f.calls.length, 1);
  assert.equal(finished, 1);
  liveRead(f.cam, "Press enter");
  assert.equal(f.s.state.result, "");
  assert.equal(f.s.state.detail, "");
  assert.equal(f.calls.length, 2);
  liveRead(f.cam, "All done");
  f.calls[1].reject(new Error("stale failure"));
  await turn();
  assert.equal(f.s.state.result, "All done");
  assert.equal(f.s.pinned, false);
  assert.equal(f.s.state.review, null);
  assert.deepEqual(f.runs, []);
});
