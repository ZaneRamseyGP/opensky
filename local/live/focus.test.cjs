// Test only. This VM can call only the fake application, clock and compositor.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(__dirname + "/actions.js", "utf8");

const target = {
  pid: 42,
  address: "0xab",
  workspace: { id: 3 },
  mapped: true,
  hidden: false,
  at: [43, 157],
  size: [150, 150],
  focusHistoryID: 1,
};
const other = { ...target, address: "0xff" };

function fixture(options = {}) {
  const module = { exports: {} };
  const panel = Object.assign(new EventEmitter(), {
    focused: true,
    destroyed: false,
    raised: true,
    isDestroyed() {
      return this.destroyed;
    },
    isFocused() {
      return this.focused;
    },
    isAlwaysOnTop() {
      return this.raised;
    },
    setAlwaysOnTop(value) {
      this.raised = value;
    },
    leave() {
      this.focused = false;
      this.emit("blur");
    },
    returnToPanel() {
      this.focused = true;
      this.emit("focus");
    },
    close() {
      this.destroyed = true;
      this.emit("closed");
    },
  });
  const state = {
    panel,
    clock: 0,
    waits: [],
    reads: [],
    dispatches: 0,
    submissions: 0,
    events: [],
    failures: [],
    active: target,
    async run() {
      const result = await this.actions.run(
        "inspect the current window",
        panel,
        options.guided ? {} : undefined,
        options.fullDisplay,
      );
      assert.equal(this.actions.busy(), false);
      assert.equal(panel.listenerCount("blur"), 0);
      assert.equal(panel.listenerCount("focus"), 0);
      assert.equal(panel.listenerCount("closed"), 0);
      assert.ok(this.dispatches <= 1);
      assert.ok(this.submissions <= 1);
      if (this.failures.length) throw this.failures[0];
      return result;
    },
  };
  // Preserve unexpected harness errors. actions.run catches production errors.
  const checked =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args);
      } catch (error) {
        state.failures.push(error);
        throw error;
      }
    };
  const json = (value) => ({ stdout: JSON.stringify(value) });
  const app = { ...target, ...options.previous };
  const panelWindow = {
    pid: 18,
    address: "0xcd",
    title: "Opensky Live",
    workspace: { id: 3 },
    focusHistoryID: 0,
  };
  const bar = {
    ...panelWindow,
    address: "0xce",
    title: "Opensky",
    focusHistoryID: 1,
  };
  const sway = !!options.sway;
  const execFile = checked(async (file, args, { signal, timeout }) => {
    assert.equal(timeout, 1200);
    assert.equal(signal.aborted, false);
    if (sway) {
      assert.equal(file, "/usr/bin/swaymsg");
      if (args[0] === "-t") {
        assert.equal(args.join(" "), "-t get_tree -r");
        if (state.dispatches) state.reads.push(state.clock);
        return json({
          focus: [14, 23],
          floating_nodes: [],
          nodes: [14, 23].map((id) => ({
            type: "con",
            id,
            nodes: [],
            floating_nodes: [],
            focused: id === (state.dispatches ? 23 : 14),
          })),
        });
      }
      assert.equal(args.join(" "), "[con_id=23] focus");
    } else {
      assert.equal(file, "/usr/bin/hyprctl");
      if (args.join(" ") === "-j clients") {
        options.onClients?.(state);
        if (state.submissions > 0)
          return json(options.afterClients || [{ ...app, focusHistoryID: 0 }]);
        if (options.away) return json([{ ...app, focusHistoryID: 0 }, { ...panelWindow, focusHistoryID: 1 }]);
        return json(
          options.bar
            ? [panelWindow, bar, { ...app, focusHistoryID: 2 }]
            : [panelWindow, app],
        );
      }
      if (args.join(" ") === "-j layers")
        return json(options.layers || { panel: { levels: { 2: [], 3: [] } } });
      if (args.join(" ") === "-j activewindow") {
        state.reads.push(state.clock);
        const index = state.reads.length;
        options.onRead?.(state, index);
        if (options.invalidRead === index) return { stdout: "[malformed" };
        return json(options.frames?.[index - 1] ?? state.active);
      }
      assert.equal(
        args.join(" "),
        'dispatch hl.dsp.focus({ window = "address:0xab" })',
      );
    }
    state.dispatches++;
    if (options.onDispatch) options.onDispatch(state);
    else panel.leave(); // blur may arrive before the dispatch completes
    return { stdout: options.dispatchReply ?? "ok\n" };
  });
  const companion = {
    ready: () => true,
    submit: checked(async (input, signal, notify, focused) => {
      state.submissions++;
      assert.equal(signal.aborted, false);
      assert.equal(panel.focused, false);
      assert.equal(panel.destroyed, false);
      assert.equal(focused.expected, sway ? 23 : target.address);
      assert.equal(input, "inspect the current window");
      notify("review", true);
      assert.equal(panel.raised, false);
      await options.onReview?.(state, focused, signal);
      notify("review", false);
      await options.afterClose?.(state, focused, signal);
      notify("end", { kind: "done", text: "Simulated result" });
    }),
  };
  const imports = new Map([
    ["node:child_process", { execFile }],
    [
      "./hypr-info",
      {
        read: async (key, signal) =>
          JSON.parse(
            (
              await execFile("/usr/bin/hyprctl", ["-j", key], {
                signal,
                timeout: 1200,
              })
            ).stdout,
          ),
      },
    ],
    ["node:util", { promisify: (fn) => fn }],
    [
      "node:timers/promises",
      {
        setTimeout: async (ms, value, { signal }) => {
          signal.throwIfAborted();
          state.clock += ms;
          state.waits.push(ms);
          await checked(() => options.onWait?.(state))();
          signal.throwIfAborted();
        },
      },
    ],
    ["../../app/main", { companion }],
    ["./point-guard", { guided: () => ({}) }],
    ["./see-show", { start() {}, end() {} }],
    [
      "./cursor-help",
      { clearAt: (...args) => require("./cursor-help").clearAt(...args) },
    ],
  ]);
  const env = sway
    ? {
        XDG_RUNTIME_DIR: "/tmp/opensky-test.abcdefgh",
        SWAYSOCK: "/tmp/opensky-test.abcdefgh/sway-ipc.fake",
      }
    : { HYPRLAND_INSTANCE_SIGNATURE: "mock" };
  vm.runInNewContext(source, {
    module,
    AbortController,
    process: { pid: 18, env },
    require(name) {
      assert.ok(imports.has(name), "Unexpected module " + name);
      return imports.get(name);
    },
  });
  state.actions = module.exports;
  state.actions.onState((event) => state.events.push(event.state));
  return state;
}

async function refused(options, reason = "paused") {
  const state = fixture(options);
  assert.equal(await state.run(), false);
  assert.equal(state.submissions, 0);
  assert.equal(state.events.at(-1), reason);
  return state;
}
test("two stable observations and a blur permit a single reviewed handoff", async () => {
  for (const bar of [false, true]) {
    const state = fixture({ bar });
    assert.equal(await state.run(), true);
    assert.deepEqual(state.waits, [20, 20]);
    assert.deepEqual(state.reads, [20, 40]);
    assert.equal(state.dispatches, 1);
    assert.equal(state.submissions, 1);
    assert.equal(state.panel.raised, true);
    assert.deepEqual(state.events, ["running", "approval", "status", "done"]);
  }
});
test("asked by voice, the window that has the keyboard all the time is the one", async () => {
  const state = fixture({ away: true, onDispatch() {} });
  state.panel.focused = false;
  assert.equal(await state.run(), true);
  assert.equal(state.dispatches, 1);
  assert.equal(state.submissions, 1);
});
test("blur within the first interval permits fast completion", async () => {
  const state = fixture({
    onDispatch() {},
    onWait(s) {
      if (s.clock === 20) s.panel.leave();
    },
  });
  assert.equal(await state.run(), true);
  assert.equal(state.clock, 40);
});
test("missing blur, late blur, partial data, and changing geometry wait 125 ms", async () => {
  for (const options of [
    {
      onDispatch(s) {
        s.panel.focused = false;
      },
    },
    {
      onDispatch() {},
      onWait(s) {
        if (s.clock > 20) s.panel.leave();
      },
    },
    { frames: [{}] },
    { frames: [target, {}] },
    { frames: [{ ...target, at: [44, 157] }] },
    { frames: [target, { ...target, size: [151, 150] }] },
    { frames: [{ ...target, workspace: undefined }] },
    { frames: [{ ...target, pid: undefined }] },
    { frames: [{ ...target, hidden: undefined }] },
    { previous: { at: undefined, size: undefined } },
  ]) {
    const state = fixture(options);
    assert.equal(await state.run(), true);
    assert.equal(state.clock, 125);
    assert.equal(state.reads.at(-1), 125);
    assert.equal(state.submissions, 1);
    assert.equal(state.dispatches, 1);
  }
});
test("any observed conflicting window aborts, even if the target reappears", async () => {
  for (const conflict of [
    other,
    { ...target, pid: 61 },
    { ...target, pid: 18 },
    { ...target, workspace: { id: 7 } },
    { ...target, hidden: true },
    { ...target, mapped: false },
    { pid: 88 },
    { address: "0x123" },
  ]) {
    for (const frames of [
      [conflict, target],
      [target, conflict, target],
      [{}, conflict, target],
    ]) {
      const state = await refused({ frames });
      assert.equal(state.reads.length, frames.indexOf(conflict) + 1);
      assert.equal(state.dispatches, 1);
    }
  }
  await refused({
    onDispatch(s) {
      s.panel.focused = false;
    },
    frames: [other, target],
  });
});
test("unverified or malformed final evidence never proceeds", async () => {
  for (const last of [
    {},
    { ...target, pid: undefined },
    { ...target, mapped: undefined },
  ])
    await refused({ frames: [{}, last] });
  await refused({ onDispatch() {} });
  await refused({ invalidRead: 1 }, "error");
  await refused({ invalidRead: 2 }, "error");
  await refused({ dispatchReply: "failed" });
});
test("ineligible prior windows never receive a dispatch", async () => {
  for (const previous of [
    { address: "bad" },
    { pid: 18 },
    { pid: 0 },
    { mapped: false },
    { hidden: true },
    { workspace: { id: 18 } },
  ]) {
    const state = await refused({ previous });
    assert.equal(state.dispatches, 0);
    assert.deepEqual(state.reads, []);
  }
});
test("a transient refocus, closure, or cancellation blocks handoff at every boundary", async () => {
  for (const interrupt of [
    (s) => {
      s.panel.returnToPanel();
      s.panel.leave();
    },
    (s) => s.panel.close(),
    (s) => s.actions.cancel(),
  ]) {
    const early = await refused({ onClients: interrupt }, "cancelled");
    assert.equal(early.dispatches, 0);
    for (const hooks of [
      {
        onDispatch(s) {
          s.panel.leave();
          interrupt(s);
        },
      },
      {
        onWait(s) {
          if (s.clock === 20) interrupt(s);
        },
      },
      {
        onWait(s) {
          if (s.clock === 40) interrupt(s);
        },
      },
      {
        onRead(s, n) {
          if (n === 1) interrupt(s);
        },
      },
      {
        onRead(s, n) {
          if (n === 2) interrupt(s);
        },
      },
      {
        frames: [{}],
        onRead(s, n) {
          if (n === 2) interrupt(s);
        },
      },
    ])
      await refused(hooks, "cancelled");
  }
});
test("the final panel state is checked after the last asynchronous read", async () => {
  for (const key of ["focused", "destroyed"]) {
    await refused({
      onRead(s, n) {
        if (n === 2) s.panel[key] = true;
      },
    });
  }
});
test("review retains fresh observations and refocus cancels late completion", async () => {
  const state = fixture({
    async onReview(s, focused, signal) {
      assert.equal(await focused(), target.address);
      s.active = other;
      assert.equal(await focused(), other.address);
      s.panel.returnToPanel();
      assert.equal(signal.aborted, true);
    },
  });
  assert.equal(await state.run(), false);
  assert.equal(state.panel.raised, true);
  assert.equal(state.submissions, 1);
  assert.deepEqual(state.events, ["running", "approval", "cancelled"]);
});
test("isolated Sway branch retains its original 125 ms wait", async () => {
  const state = fixture({ sway: true });
  assert.equal(await state.run(), true);
  assert.deepEqual(state.waits, [125]);
  assert.deepEqual(state.reads, [125]);
});

const point = { x: 134, y: 234 };
async function runClick(options, check) {
  const s = fixture({
    ...options,
    async afterClose(s, focused, signal) {
      assert.ok(focused.singleClick);
      await check(s, focused.singleClick, signal);
    },
  });
  assert.equal(await s.run(), true);
  assert.equal(s.dispatches, 1);
  return s;
}
test("pointer review closes onto two stable focus samples and checks again at the point", async () => {
  const s = await runClick({}, async (state, bound) => {
    await bound.settle();
    await bound.verify(point);
  });
  assert.deepEqual(s.waits, [20, 20, 16, 16]);
  assert.deepEqual(s.reads, [20, 40, 56, 72, 72]);
});
test("an incomplete view after approval retains the full wait, but a conflicting window is final", async () => {
  const s = await runClick(
    { frames: [target, target, {}] },
    async (state, bound) => {
      await bound.settle();
      await bound.verify(point);
    },
  );
  assert.deepEqual(s.waits, [20, 20, 16, 69]);
  assert.equal(s.reads.at(-1), 125);
  for (const frames of [
    [other, target],
    [target, other, target],
    [{}, {}, target],
    [{}, other, target],
  ]) {
    await runClick(
      { frames: [target, target, ...frames] },
      async (state, bound) => {
        await assert.rejects(bound.settle(), /Paused/);
      },
    );
  }
});
test("single-click validation withholds input after takeover, changed geometry, overlap or missing layers", async () => {
  const active = { ...target, focusHistoryID: 0 };
  const popup = { ...other, at: [133, 233], size: [3, 3], floating: true };
  const layer = { x: 130, y: 230, w: 30, h: 30 };
  for (const opts of [
    { afterClients: [] },
    { afterClients: [active, active] },
    { afterClients: [target] },
    { afterClients: [active, popup] },
    {
      afterClients: [active, { ...popup, workspace: { id: 9 }, pinned: true }],
    },
    ...[
      { pid: 75 },
      { at: [44, 157] },
      { size: [149, 150] },
      { class: "changed" },
      { title: "changed" },
      { visible: false },
      { workspace: { id: 2 } },
      { hidden: true },
      { mapped: false },
    ].map((delta) => ({ afterClients: [{ ...active, ...delta }] })),
    { layers: {} },
    { layers: { panel: { levels: { 2: [] } } } },
    { layers: { panel: { levels: { 2: [layer], 3: [] } } } },
    { layers: { panel: { levels: { 2: [], 3: [layer] } } } },
    { frames: [target, target, target, target, other] },
    { frames: [target, target, target, target, { ...target, at: [44, 157] }] },
    { frames: [target, target, target, target, {}] },
    { location: { x: 193, y: 234 } },
    { location: { x: 134, y: 156 } },
    { location: { x: 134.5, y: 234 } },
  ]) {
    await runClick(opts, async (state, bound) => {
      await bound.settle();
      await assert.rejects(bound.verify(opts.location || point), /Paused/);
    });
  }
  await runClick(
    { afterClients: [active, { ...popup, workspace: { id: 9 } }] },
    async (state, bound) => {
      await bound.settle();
      await bound.verify(point);
    },
  );
});

test("the hidden bar and a stable foreground allow an earlier capture, never a takeover", async () => {
  const s = await runClick({}, async (state, bound) => {
    await bound.captureReady();
  });
  assert.deepEqual(s.waits, [20, 20, 32, 32]);
  const active = { ...target, focusHistoryID: 0 };
  const ownBar = { ...target, address: "0xde", pid: 18, focusHistoryID: 2 };
  const waiting = await runClick(
    { afterClients: [active, ownBar] },
    async (state, bound) => {
      await bound.captureReady();
    },
  );
  assert.deepEqual(waiting.waits, [20, 20, 32, 268]);
  await runClick(
    { frames: [target, target, other, target] },
    async (state, bound) => {
      await assert.rejects(bound.captureReady(), /Paused/);
    },
  );
});

test("a full-display preview preserves the original animation delay", async () => {
  const state = await runClick({ fullDisplay: true }, async (s, bound) =>
    bound.captureReady(),
  );
  assert.deepEqual(state.waits, [20, 20, 300]);
});

test("a guided click keeps Live below the review until completion and restores it on takeover", async () => {
  for (const what of ["success", "different", "refocus", "stop", "error"]) {
    let action = 0;
    const job = fixture({
      guided: true,
      fullDisplay: true,
      async afterClose(s, focused, signal) {
        assert.equal(s.panel.raised, false);
        if (what === "refocus") s.panel.returnToPanel();
        if (what === "stop") s.actions.cancel();
        if (what === "different") s.active = other;
        if (what === "error") {
          s.active = {};
        }
        if (what !== "success") {
          await assert.rejects(focused.singleClick.settle());
          return;
        }
        await focused.singleClick.settle();
        await focused.singleClick.verify(point);
        signal.throwIfAborted();
        assert.equal(s.panel.raised, false);
        action++;
      },
    });
    await job.run();
    assert.equal(action, what === "success" ? 1 : 0);
    assert.equal(job.dispatches, 1);
    assert.equal(job.panel.raised, true);
  }
});
