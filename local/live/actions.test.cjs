// Unit-only harness. No Electron, compositor, local model, IPC or input.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const vm = require("node:vm");
const fs = require("node:fs");
const source = fs.readFileSync(__dirname + "/actions.js", "utf8");
function fixture(
  submit,
  { ready = true, change = false, bar = false, guide, preloadVerifier } = {},
) {
  const module = { exports: {} };
  const events = [],
    shown = [];
  const panel = Object.assign(new EventEmitter(), {
    focused: true,
    visible: true,
    raised: true,
    isFocused() {
      return this.focused;
    },
    isVisible() {
      return this.visible;
    },
    isMinimized() {
      return !!this.minimized;
    },
    isDestroyed() {
      return false;
    },
    hide() {
      this.focused = false;
      this.visible = false;
    },
    showInactive() {
      this.visible = true;
    },
    isAlwaysOnTop() {
      return this.raised;
    },
    setAlwaysOnTop(value) {
      this.raised = value;
    },
  });
  const app = {
    pid: 40,
    address: "0xb",
    mapped: true,
    focusHistoryID: bar ? 2 : 1,
  };
  const requireMock = (id) => {
    if (id === "./hypr-info")
      return {
        read: async (key, signal) =>
          JSON.parse(
            (
              await requireMock("node:child_process").execFile(
                "/usr/bin/hyprctl",
                ["-j", key],
                { signal },
              )
            ).stdout,
          ),
      };
    if (id === "node:util") return { promisify: (fn) => fn };
    if (id === "node:child_process")
      return {
        execFile: async (file, args) => {
          assert.equal(file, "/usr/bin/hyprctl");
          if (args[0] === "dispatch") {
            assert.equal(args[1], 'hl.dsp.focus({ window = "address:0xb" })');
            panel.focused = false;
            return { stdout: "ok" };
          }
          assert.equal(args[0], "-j");
          if (args[1] === "clients")
            return {
              stdout: JSON.stringify([
                { pid: 99, focusHistoryID: 0 },
                app,
                ...(bar
                  ? [{ pid: 99, title: "Opensky", focusHistoryID: 1 }]
                  : []),
              ]),
            };
          assert.equal(args[1], "activewindow");
          return {
            stdout: JSON.stringify(change ? { ...app, address: "0xa" } : app),
          };
        },
      };
    if (id === "node:timers/promises") return { setTimeout: async () => {} };
    if (id === "./see-show") return { start: (task) => shown.push(task.goal), end: () => shown.push("end") };
    if (id === "./point-guard") return { guided: () => guide, preloadVerifier };
    assert.equal(id, "../../app/main");
    return { companion: { ready: () => ready, submit } };
  };
  vm.runInNewContext(source, {
    module,
    require: requireMock,
    process: { pid: 99, env: { HYPRLAND_INSTANCE_SIGNATURE: "simulated" } },
    AbortController,
  });
  const actions = module.exports;
  actions.onState((e) => events.push(e.state));
  return { panel, actions, events, shown };
}
test("exact command, visible control panel, approval and result", async () => {
  const { panel, actions, events, shown } = fixture(async (input, signal, notify) => {
    assert.equal(input, "type Hi");
    assert.equal(panel.visible, true);
    assert.equal(panel.focused, false);
    notify("review", true);
    assert.equal(panel.raised, false);
    notify("review", false);
    assert.equal(panel.raised, true);
    notify("end", { kind: "done", text: "Done" });
  });
  assert.equal(await actions.run("type Hi", panel), true);
  assert.deepEqual(events, ["running", "approval", "status", "done"]);
  assert.equal(actions.busy(), false);
  // The strip with Stop is there from the start to the end.
  assert.deepEqual(shown, ["type Hi", "end"]);
});
test("preflight is optional and available only to a focused, visible local panel", async () => {
  for (const blocked of ["settings", "focus", "hidden", "minimized", "busy", "none"]) {
    const ticket = Object.freeze({ dispose() {} });
    const calls = [];
    const marks = [];
    const { actions, panel, events } = fixture(
      async (input, signal, notify) => {
        notify("end", { kind: "done", text: "Done" });
      },
      {
        ready: blocked !== "settings",
        preloadVerifier(...args) {
          calls.push(args);
          return ticket;
        },
        guide: {
          warm(signal, value) {
            marks.push(value);
          },
        },
      },
    );
    if (blocked === "focus") panel.focused = false;
    if (blocked === "hidden") panel.visible = false;
    if (blocked === "minimized") panel.minimized = true;
    const ongoing = blocked === "busy" ? actions.run("press Tab", panel) : null;
    const preloaded = actions.preloadPoint(panel);
    if (ongoing) await ongoing;
    else assert.deepEqual(events, []);
    if (blocked !== "none") {
      assert.equal(preloaded, undefined);
      assert.deepEqual(calls, []);
      continue;
    }
    assert.equal(preloaded, ticket);
    assert.deepEqual(calls, [[]]);
    assert.equal(panel.focused, true);
    assert.equal(actions.busy(), false);
    assert.equal(
      await actions.run("Click Save", panel, {}, false, preloaded),
      true,
    );
    assert.deepEqual(marks, [ticket]);
  }
});
test("reject a changed target and idle cloud/less review settings", async () => {
  for (const config of [{ change: true }, { ready: false }]) {
    let calls = 0;
    const { actions, panel, events } = fixture(() => calls++, config);
    assert.equal(await actions.run("type Hi", panel), false);
    assert.equal(calls, 0);
    assert.equal(panel.visible, true);
    assert.equal(events.at(-1), "paused");
  }
});
test("cancel during handoff never sends input", async () => {
  let calls = 0;
  const { actions, panel, events } = fixture(() => calls++);
  const running = actions.run("type Hi", panel);
  actions.cancel();
  await running;
  assert.equal(calls, 0);
  assert.equal(events.at(-1), "cancelled");
});
test("redirect, takeover and stop abort an approval and suppress late completion", async () => {
  for (const focus of [true, false]) {
    const started = Promise.withResolvers();
    const { actions, panel, events } = fixture(
      async (input, signal, notify) => {
        notify("review", true);
        started.resolve();
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve),
        );
        notify("end", { kind: "done", text: "late" });
      },
    );
    const work = actions.run("type Hi", panel);
    await started.promise;
    assert.equal(actions.busy(), true);
    assert.equal(await actions.run("type replacement", panel), false);
    if (focus) panel.emit("focus");
    else actions.cancel();
    assert.equal(await work, false);
    assert.equal(actions.busy(), false);
    assert.equal(panel.raised, true);
    assert.deepEqual(events, ["running", "approval", "cancelled"]);
  }
});
test("a freshly focused bar can hand back to the preceding external app", async () => {
  const { panel, actions } = fixture(
    async (input, signal, notify, focused) => {
      assert.equal(await focused(), "0xb");
      notify("end", { kind: "done", text: "Done" });
    },
    { bar: true },
  );
  assert.equal(await actions.run("press Tab", panel), true);
});
test("guided OCR overlaps handoff and releases on every exit", async () => {
  for (const mode of ["normal", "changed", "abort", "busy", "error"]) {
    const marks = [];
    const guide = {
      warm(signal) {
        assert.equal(signal.aborted, false);
        assert.equal(panel.focused, true);
        marks.push("ready");
      },
      dispose() {
        marks.push("closed");
      },
    };
    const { actions, panel } = fixture(
      async (input, signal, notify, focused, point) => {
        assert.equal(point, guide);
        assert.equal(await focused(), "0xb");
        marks.push("submit");
        if (mode === "error") throw Error("Paused · Try again");
        notify("end", { kind: "done", text: "Done" });
      },
      { ready: mode !== "busy", change: mode === "changed", guide },
    );
    const pending = actions.run("click Example", panel, {});
    if (mode === "abort") actions.cancel();
    assert.equal(await pending, mode === "normal");
    assert.equal(actions.busy(), false);
    assert.deepEqual(
      marks,
      mode === "busy"
        ? ["closed"]
        : mode === "normal" || mode === "error"
          ? ["ready", "submit", "closed"]
          : ["ready", "closed"],
    );
  }
});
