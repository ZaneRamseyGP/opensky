"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { Show, Desk, Ear, shader, start, step, end, install, stopping } = require("../live/see-show");

// The task's own hands, with nothing behind them.
class Hands {
  desktop = { move: async () => {} };
  async still() {}
  async own(signal, at) {
    this.at = at ?? this.at;
  }
  async rest() {
    this.at = null;
  }
  async begin() {
    this.at = { x: 5, y: 5 };
  }
}
function show(more = {}) {
  const sent = [],
    told = [],
    halted = [];
  let heard;
  class desk {
    constructor(tell) {
      heard = tell;
    }
    async send(code) {
      sent.push(code);
      return "ok";
    }
    async close() {
      sent.push("close");
    }
  }
  const hands = new Hands();
  const s = new Show(
    { voice: false, goal: "Save\nthis", cancel: (why) => halted.push(why), hands, ...more },
    { desk, tell: (...a) => told.push(a), stopAll: () => halted.push("all"), monitors: async () => [{ x: 0, y: 0, width: 3456, height: 2234, scale: 2, transform: 0 }] },
  );
  s.began -= 1000;
  return { s, sent, told, halted, hands, hear: (...a) => heard(...a) };
}

test("the strip gets the request, each step and the end", () => {
  const t = show();
  t.s.step({ text: "Clicking “Save”…" });
  t.s.end({ text: "Saved.", state: "done" });
  t.s.end();
  assert.deepEqual(t.told, [["start", "Save this"], ["tell", "Clicking “Save”…"], ["end"]]);
  assert.deepEqual(t.sent, ["close"]);
});

test("Escape ends the task and the app's own work with it, once", () => {
  const t = show();
  t.hear("stop");
  t.hear("stop");
  assert.deepEqual(t.halted, ["stop", "all"]);
  t.s.end();
  t.hear("stop");
  assert.equal(t.halted.length, 2);
});

test("the person's keys and mouse end nothing, whatever the task does just now", async () => {
  const t = show();
  await t.hands.begin();
  await t.hands.still();
  t.s.step({ text: "Typing…" });
  t.hear("key");
  t.hear("at", { x: 900, y: 400 });
  await wait(30);
  assert.deepEqual(t.halted, []);
  t.hear("stop");
  assert.deepEqual(t.halted, ["stop", "all"], "Escape does");
  t.s.end();
  assert.equal(t.hands.still, Hands.prototype.still);
  assert.equal(Object.keys(t.hands.desktop).join(), "move");
});

test("the ring is only asked of the compositor, and only for a place on the screen", async (t) => {
  const old = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ring-"));
  t.after(() => (old === undefined ? delete process.env.XDG_RUNTIME_DIR : (process.env.XDG_RUNTIME_DIR = old)));
  const s = show();
  await wait(5);
  s.s.step({ text: "Clicking", box: [100, 100, 60, 30] });
  assert.match(s.sent[0], /^opensky_show\.ring\(".*opensky-ring-\d+-\d\.frag"\)$/);
  s.s.step({ text: "Thinking" });
  assert.equal(s.sent[1], 'opensky_show.ring("")');
  s.s.step({ text: "Clicking", box: [9000, 100, 60, 30] });
  s.s.step({ text: "Clicking", box: [NaN, 1, 2, 3] });
  assert.equal(s.sent.length, 2);
  s.s.end();
  for (let i = 0; i < 40 && fs.readdirSync(process.env.XDG_RUNTIME_DIR).length; i++) await wait(25);
  assert.deepEqual(fs.readdirSync(process.env.XDG_RUNTIME_DIR), []);
});

test("the drawing holds numbers only, and the middle of the place", () => {
  const code = shader([100, 200, 60, 30], [0, 0, 1728, 1117]);
  assert.match(code, /vec2\(1728\.00, 1117\.00\) - vec2\(130\.00, 215\.00\)/);
  assert.doesNotMatch(code, /undefined|NaN/);
});

test("the desk tells what is meant for this task and gives Escape back at the end", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "desk-"));
  const asked = [];
  let events;
  const servers = [
    net.createServer((c) => c.on("data", (d) => (asked.push(String(d)), c.end("ok")))).listen(path.join(dir, ".socket.sock")),
    net.createServer((c) => (events = c)).listen(path.join(dir, ".socket2.sock")),
  ];
  t.after(() => (events?.destroy(), servers.forEach((s) => s.close())));
  await wait(30);
  const heard = [];
  const desk = new Desk((what, at) => heard.push([what, at]), { where: () => path.join(dir, ".socket.sock") });
  await desk.queue;
  assert.match(asked[0], /^eval .*inclusive = false, list = \{ "hl-virtual-keyboard-wtype".*hl\.bind\("Escape"/);
  assert.doesNotMatch(asked[0], /\n/);
  await wait(20);
  events.write(`custom>>opensky-show 1.1 stop\ncustom>>opensky-show ${desk.id} st`);
  events.write("op\n");
  await wait(20);
  assert.deepEqual(heard.map(([what]) => what), ["stop"]);
  // The compositor isn't even asked for the person's keys and mouse.
  assert.doesNotMatch(asked[0], /cursor|catchall|mouse/i);
  await desk.close();
  assert.match(asked.at(-1), /opensky_show\.off\(\)/);
  events.destroy();
});

test("nothing in here can fail a task", () => {
  step({ text: "before any start", box: "no box" });
  end();
  start({ goal: null, cancel: null });
  step(undefined);
  step({ text: 5, box: [1, 2] });
  end(undefined);
});

test("everything the bar does can be stopped, and work inside it joins it", async () => {
  const seen = [];
  class Task {
    route(input, options) {
      return options?.live ? { type: "fit" } : { type: "see", goal: input };
    }
    async handle(route) {
      seen.push(route.type);
      start({ goal: "another wording", cancel: (why) => seen.push(why), hands: new Hands() });
      step({ text: "Clicking" });
      seen.push([shown.goal, !!shown.cancel, !!shown.over]);
      end({});
      seen.push([!!shown.cancel, !!shown.over]);
      return { kind: "done" };
    }
  }
  let shown;
  const desk = class {
    async send() {}
    async close() {}
  };
  install(Task, { sight: (task, input, usual) => (usual.type === "fit" && input === "save it" ? { type: "see", goal: input } : null), make: (task) => (shown = new Show(task, { desk, tell() {}, monitors: async () => [], ear: class { close() {} } })) });
  const task = new Task();
  const route = task.route("save it", { live: true });
  assert.equal(route.type, "operator"); // The panel only hands on what it knows.
  assert.equal(task.route("save it").type, "see");
  assert.equal(task.route("what is this", { live: true }).type, "fit");
  assert.deepEqual(await task.handle(route, { input: "save it" }), { kind: "done" });
  assert.deepEqual(seen, ["see", ["save it", true, false], [false, false]]);
  assert.equal(shown.over, true);
});

test("who asked by voice can say stop, and nothing else that is said does anything", async () => {
  let tell, starts = 0, stopped = 0, off = 0;
  const voice = (f) => ((tell = f), { active: true, start: () => starts++, stop: () => off++ });
  const ear = new Ear(() => stopped++, () => {}, { voice, talking: async () => false });
  await wait(5);
  assert.equal(starts, 1);
  tell({ type: "transcript", text: "what a nice day" });
  tell({ type: "idle" });
  await wait(5);
  assert.deepEqual([starts, stopped], [2, 0]);
  tell({ type: "transcript", text: "Stop" });
  assert.equal(stopped, 1);
  ear.close();
  tell({ type: "transcript", text: "Stop" });
  assert.deepEqual([stopped, off], [1, 1]);
  // A hands-free talk listens already.
  new Ear(() => {}, () => {}, { voice, talking: async () => true });
  await wait(5);
  assert.equal(starts, 2);
  for (const yes of ["stop", "Stop it", "cancel that", "Opensky, stop", "okay opensky stop", "never mind", "please stop"]) assert.match(yes, stopping);
  for (const no of ["don't stop", "the bus stop", "go on"]) assert.doesNotMatch(no, stopping);
});

test("Stop stays under the pointer that goes for it, and its press never reaches the microphone", async () => {
  const { page } = require("../live/see-show");
  const run = async ({ mouse, key }) => {
    const heard = {}, sent = [], drawn = [];
    const on = (name, f) => (heard[name] ??= []).push(f);
    const fire = (name, e = {}) => (heard[name] ?? []).forEach((f) => f(e));
    const element = () => ({
      hidden: false, dataset: {}, classList: { toggle: (name, yes) => drawn.push(yes) }, append() {}, after() {}, focus: () => sent.push("typing"),
      querySelector: () => element(), addEventListener() {}, getBoundingClientRect: () => ({ x: 305, y: 5, width: 30, height: 30 }),
    });
    const input = element(), html = element();
    Object.assign(html, { addEventListener: on });
    const ui = {};
    const box = {
      document: { getElementById: element, createElement: element, documentElement: html, body: {}, activeElement: null, hasFocus: () => true },
      addEventListener: on, performance, setTimeout, Math, input, screen: { availWidth: 1700 }, screenX: 694, screenY: 40,
      wantedWidth: () => 402, fit() {}, sky: { send: (what) => sent.push(what), on: (name, f) => (ui[name] = f) }, mode: "idle", busy: false, finish() {},
    };
    box.globalThis = box;
    require("node:vm").runInNewContext(`(${page})()`, box);
    box.openskySee.start("reply to Sam");
    // The keyboard comes with the pointer.
    fire("focus");
    if (mouse) fire("mousemove");
    if (key) fire("keydown", { key: "a" });
    await new Promise((f) => setTimeout(f, 110));
    const small = drawn.at(-1);
    // It paused on the way, and the press comes a moment later.
    ui.ui("busy", false);
    let kept = 0;
    fire("click", { isTrusted: true, screenX: 1014, screenY: 60, preventDefault() {}, stopImmediatePropagation: () => kept++ });
    return { small, kept, sent };
  };
  const going = await run({ mouse: true });
  assert.equal(going.small, true);
  assert.equal(going.kept, 1);
  assert.deepEqual(going.sent, ["stop"]);
  // The keyboard alone, such as from the menu: the bar is there to type in.
  assert.deepEqual((await run({})).sent, ["typing"]);
  assert.deepEqual((await run({ mouse: true, key: true })).sent.slice(0, 1), ["typing"]);
});

test("Escape ends the listening while sound comes, and is free again when no more comes", async () => {
  const { listening } = require("../live/see-show");
  const made = [], stops = [];
  class Fake {
    constructor(tell, options) {
      Object.assign(this, { tell, options, closed: 0 });
      made.push(this);
    }
    close() {
      this.closed++;
    }
  }
  const sound = () => listening({ desk: Fake, stop: () => stops.push(1) });
  for (let i = 0; i < 5; i++) sound(), await wait(20);
  assert.equal(made.length, 1);
  // Only Escape, and not the tool that types for a task.
  const code = made[0].options.code("7.1");
  assert.equal(made[0].options.name, "opensky_mic");
  assert.equal(code.match(/hl\.bind\(/g).length, 1);
  assert.match(code, /hl\.bind\("Escape"[^]*inclusive = false, list = \{ "hl-virtual-keyboard-wtype"/);
  await wait(300);
  assert.equal(made[0].closed, 0);
  await wait(700);
  assert.deepEqual([made[0].closed, stops.length], [1, 0]);
  sound();
  made[1].tell("key");
  assert.equal(stops.length, 0);
  made[1].tell("stop");
  assert.deepEqual([made[1].closed, stops.length], [1, 1]);
});
