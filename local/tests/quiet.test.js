"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { available, waitQuiet, observeQuiet } = require("../live/quiet");

// Never run even the read-only observer outside the supplied headless harness.
const sandbox =
  __dirname === "/opt/opensky/local/tests" &&
  process.env.HOME === "/sandbox" &&
  process.env.XDG_RUNTIME_DIR === "/run/w" &&
  !!process.env.HYPRLAND_INSTANCE_SIGNATURE &&
  /^wayland-\d+$/.test(process.env.WAYLAND_DISPLAY || "") &&
  process.env.WAYLAND_DISPLAY !== "wayland-8" &&
  fs.existsSync("/run/w/session") &&
  !["/home", "/run/user", "/dev/input", "/dev/dri/card0"].some((path) =>
    fs.existsSync(path),
  );
const isolated = (title, fn) =>
  test(
    title,
    {
      skip: !sandbox && "Use tests/hypr/run.sh node --test tests/quiet.test.js",
    },
    fn,
  );
function activity() {
  assert.ok(sandbox);
  execFileSync("/tools/wlrctl", ["pointer", "move", "1", "0"], {
    timeout: 500,
    stdio: "ignore",
  });
}
isolated("one compositor idle interval completes successfully", async (t) => {
  assert.ok(available());
  const start = performance.now();
  assert.equal(await waitQuiet(), true, "expected ext-idle-notify support");
  const elapsed = performance.now() - start;
  t.diagnostic("idle " + elapsed.toFixed(0) + " ms");
  assert.ok(elapsed >= 230 && elapsed < 1450);
});
isolated(
  "a gated click still requires the whole idle period and permits a single check",
  async (t) => {
    for (const after of [0, 310]) {
      const signal = new AbortController().signal;
      const start = performance.now();
      const watch = await observeQuiet(180, signal);
      assert.ok(watch);
      t.after(() => watch.close());
      await delay(after);
      assert.equal(await watch.finish(), true);
      const elapsed = performance.now() - start;
      t.diagnostic(
        "gate at " + after + " ms finished after " + elapsed.toFixed(0) + " ms",
      );
      assert.ok(elapsed >= Math.max(170, after - 10) && elapsed < 1450);
      assert.equal(await watch.finish(), false);
      await watch.close();
    }
  },
);
isolated(
  "resuming after idle permanently invalidates a gated read even after a second idle",
  async (t) => {
    const watch = await observeQuiet(160, new AbortController().signal);
    assert.ok(watch);
    t.after(() => watch.close());
    await delay(320);
    activity();
    await delay(270);
    assert.equal(await watch.finish(), false);
    assert.equal(await watch.finish(), false);
  },
);
isolated(
  "gated reads deny aborted, discarded, stalled and disconnected requests",
  async (t) => {
    for (const when of ["before", "pending", "closed", "stalled", "offline"]) {
      const ctl = new AbortController();
      const display = process.env.WAYLAND_DISPLAY;
      let watch;
      try {
        if (when === "offline")
          process.env.WAYLAND_DISPLAY = "wayland-no-such-display";
        watch = await observeQuiet(180, ctl.signal);
        assert.ok(watch);
      } finally {
        process.env.WAYLAND_DISPLAY = display;
      }
      t.after(() => watch.close());
      if (when === "before") ctl.abort();
      if (when === "closed") await watch.close();
      if (when === "stalled") await delay(1500);
      const pending = watch.finish();
      if (when === "pending") ctl.abort();
      assert.equal(await pending, false);
      await watch.close();
    }
  },
);
isolated(
  "a gated read restarts the initial interval if there is early motion",
  async (t) => {
    const watch = await observeQuiet(260, new AbortController().signal);
    assert.ok(watch);
    t.after(() => watch.close());
    await delay(95);
    activity();
    const last = performance.now();
    assert.equal(await watch.finish(), true);
    assert.ok(performance.now() - last >= 220);
  },
);
isolated(
  "a burst of synthetic activity restarts the entire interval",
  async (t) => {
    let ended = false;
    const pending = waitQuiet(260).then((ok) => {
      ended = true;
      return ok;
    });
    for (let i = 0; i < 4; i++) {
      await delay(90);
      assert.equal(ended, false);
      activity();
    }
    const last = performance.now();
    assert.equal(await pending, true);
    const delta = performance.now() - last;
    t.diagnostic(
      "quiet after last synthetic activity " + delta.toFixed(0) + " ms",
    );
    assert.ok(delta >= 220);
  },
);
isolated(
  "continuing activity times out instead of granting a quiet interval",
  async (t) => {
    const start = performance.now();
    const timer = setInterval(activity, 85);
    try {
      assert.equal(await waitQuiet(280), false);
    } finally {
      clearInterval(timer);
    }
    const elapsed = performance.now() - start;
    t.diagnostic("timeout " + elapsed.toFixed(0) + " ms");
    assert.ok(elapsed >= 1350 && elapsed < 1800);
  },
);
isolated(
  "cancellation closes the helper before resolving and does not affect later waits",
  async () => {
    const ctl = new AbortController();
    const pending = waitQuiet(1100, ctl.signal);
    await delay(55);
    const start = performance.now();
    ctl.abort();
    assert.equal(await pending, false);
    assert.ok(performance.now() - start < 300);
    assert.equal(await waitQuiet(100, ctl.signal), false);
    assert.equal(await waitQuiet(100), true);
  },
);
isolated("invalid timeouts and unavailable displays fail closed", async () => {
  for (const value of [null, 0, 1.5, NaN, Infinity, -1, 1401, "240"])
    assert.equal(await waitQuiet(value), false);
  const display = process.env.WAYLAND_DISPLAY;
  try {
    process.env.WAYLAND_DISPLAY = "wayland-no-such-display";
    assert.equal(await waitQuiet(), false);
    delete process.env.WAYLAND_DISPLAY;
    assert.equal(await waitQuiet(), false);
  } finally {
    process.env.WAYLAND_DISPLAY = display;
  }
});
