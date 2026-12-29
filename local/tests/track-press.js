"use strict";
// Inert private fixture only. The Camera gets one fixed selection. The board
// chooses each later location independently and reports only a GTK hit/miss.
const { execFileSync, spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { existsSync, lstatSync, readlinkSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { setTimeout: wait } = require("node:timers/promises");
const { Camera } = require("../live/source");
const { isolatedRuntime } = require("./track-response");

const budget = 60_000;
const fixture = "/tmp/press-board";
const pointer = "/tmp/press-pointer";
const now = () => Number(process.hrtime.bigint()) / 1e6;
const round = (value) => Number(value.toFixed(3));
function check(ok, why) {
  if (!ok) throw Error(why);
}

function privateDisplay() {
  const env = process.env;
  check(
    __dirname === "/lab/tests" &&
      process.cwd() === "/lab" &&
      env.HOME === "/sandbox" &&
      env.OPENSKY_TEST_SCOPE === "track-press" &&
      env.WLR_BACKENDS === "headless" &&
      env.WLR_RENDERER === "pixman" &&
      env.WLR_HEADLESS_OUTPUTS === "1" &&
      env.WLR_LIBINPUT_NO_DEVICES === "1" &&
      ![
        "DISPLAY",
        "XAUTHORITY",
        "DBUS_SESSION_BUS_ADDRESS",
        "HYPRLAND_INSTANCE_SIGNATURE",
        "WAYLAND_SOCKET",
      ].some((k) => k in env) &&
      ![
        "/dev/input",
        "/dev/uinput",
        "/dev/dri",
        "/sys",
        "/home",
        "/run/user",
        "/tmp/.X11-unix",
      ].some(existsSync) &&
      /^pid:\[\d+\]$/.test(env.OUTER_PID) &&
      /^net:\[\d+\]$/.test(env.OUTER_NET) &&
      readlinkSync("/proc/self/ns/pid") !== env.OUTER_PID &&
      readlinkSync("/proc/self/ns/net") !== env.OUTER_NET,
    "Use bash tests/track-press.sh --run in its isolated namespace.",
  );
  const pid = Number(env.PRIVATE_SWAY_PID);
  check(
    Number.isSafeInteger(pid) &&
      pid > 1 &&
      readlinkSync("/proc/" + pid + "/exe") === "/usr/bin/sway" &&
      env.SWAYSOCK ===
        env.XDG_RUNTIME_DIR +
          "/sway-ipc." +
          process.getuid() +
          "." +
          pid +
          ".sock",
    "Wrong compositor identity",
  );
  const dir = isolatedRuntime(env);
  const st = lstatSync(dir);
  check(
    st.uid === process.getuid() && !(st.mode & 0o077),
    "Runtime directory is shared",
  );
}

function exclusive(tree, pid, title) {
  const windows = [];
  function visit(node) {
    if (node.type === "con" || node.type === "floating_con") windows.push(node);
    for (const child of [...(node.nodes || []), ...(node.floating_nodes || [])])
      visit(child);
  }
  visit(tree);
  const w = windows[0];
  return (
    windows.length === 1 &&
    w.type === "con" &&
    w.pid === pid &&
    w.name === title &&
    w.focused === true &&
    w.fullscreen_mode === 1 &&
    w.visible !== false &&
    w.rect?.x === 0 &&
    w.rect.y === 0 &&
    w.rect.width === 1280 &&
    w.rect.height === 800
  );
}
function mapped(board, title) {
  check(
    board.exitCode === null &&
      board.signalCode === null &&
      readlinkSync("/proc/" + board.pid + "/exe") === fixture,
    "The test surface exited",
  );
  const tree = JSON.parse(
    execFileSync("/usr/bin/swaymsg", ["-rt", "get_tree"], { timeout: 850 }),
  );
  return exclusive(tree, board.pid, title);
}

// Pass the measured center directly. No snapping to the known board cells.
function center(box) {
  if (
    !Array.isArray(box) ||
    box.length !== 4 ||
    !box.every(Number.isSafeInteger)
  )
    return null;
  const [x, y, w, h] = box,
    px = x + Math.floor(w / 2),
    py = y + Math.floor(h / 2);
  if (
    w < 45 ||
    w > 55 ||
    h < 45 ||
    h > 55 ||
    px < 240 ||
    px >= 1040 ||
    py < 0 ||
    py >= 800
  )
    return null;
  return [px, py];
}
function distribution(ms) {
  if (!ms.length) return null;
  const sorted = [...ms].sort((a, b) => a - b);
  const p = (q) => round(sorted[Math.ceil(q * sorted.length) - 1]);
  return {
    n: ms.length,
    mean: round(ms.reduce((a, b) => a + b, 0) / ms.length),
    p50: p(0.5),
    p95: p(0.95),
    max: p(1),
  };
}
function score(rows) {
  const start = rows[0]?.presented;
  check(Number.isFinite(start), "No timed presentation");
  const stop = start + budget;
  const timed = rows.filter((r) => r.presented >= start && r.presented < stop);
  const presses = timed.filter((r) => r.pressed != null && r.pressed < stop);
  const hits = presses.filter((r) => r.hit);
  for (const r of presses)
    check(r.pressed >= r.sent && r.sent >= r.presented, "Invalid event order");
  const final = timed.at(-1);
  return {
    budgetMs: budget,
    targets: timed.length,
    presses: presses.length,
    hits: hits.length,
    misses: presses.length - hits.length,
    unresolved: timed.length - hits.length,
    noPressInBudget: timed.length - presses.length,
    latePresses: timed.filter((r) => r.pressed >= stop).length,
    earlyObservations: timed.filter((r) => r.observed < r.presented).length,
    unresolvedTailMs:
      final.hit && final.pressed < stop ? 0 : round(stop - final.presented),
    hitsPerSecond: round(hits.length / 60),
    budgetMsPerHit: hits.length ? round(budget / hits.length) : null,
    presentationToPressMs: distribution(
      presses.map((r) => r.pressed - r.presented),
    ),
    presentationToHitMs: distribution(hits.map((r) => r.pressed - r.presented)),
    hitIntervalsMs: distribution(
      hits.map((r, i) => r.pressed - (hits[i - 1]?.pressed ?? start)),
    ),
    trackerToDispatchMs: distribution(presses.map((r) => r.sent - r.observed)),
    dispatchToGtkMs: distribution(presses.map((r) => r.pressed - r.sent)),
    drawToPresentationMs: distribution(timed.map((r) => r.presented - r.draw)),
  };
}

async function run(seed, trials) {
  privateDisplay();
  const title = "Opensky inert grid " + randomUUID();
  const board = spawn(fixture, [title, String(seed)], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const rows = [];
  const finished = Promise.withResolvers();
  let mouse, camera, active, start, stop, cameraStart, readyMs, calibratedMs;
  let done = false,
    error;
  let timer = setTimeout(
    () => finish(Error("Calibration or first presentation timed out")),
    18000,
  );
  function finish(reason) {
    if (done) return;
    done = true;
    error = reason;
    finished.resolve();
  }
  function onEvent(fn) {
    return (item) => {
      if (done) return;
      try {
        fn(item);
      } catch (e) {
        finish(e);
      }
    };
  }
  function watch(child, fn) {
    const name = child === board ? "GTK board" : "private pointer";
    child.once("error", finish);
    child.once("close", (code, signal) =>
      finish(
        Error(
          name +
            " exited with " +
            (signal || "code " + code) +
            ", scene " +
            (active?.id ?? "unmapped") +
            ", phase " +
            (active?.sent
              ? "dispatched"
              : active?.presented
                ? "presented"
                : "startup/draw"),
        ),
      ),
    );
    child.stdin.on("error", finish);
    createInterface({ input: child.stdout }).on("line", onEvent(fn));
  }
  function dispatch() {
    const r = active;
    if (!r?.id || !r.presented || !r.point || r.sent || !stop || now() >= stop)
      return;
    // This guard is part of the measured interval for every single press.
    check(mapped(board, title), "Unexpected surface or focus takeover");
    check(
      mouse.exitCode === null &&
        mouse.signalCode === null &&
        mouse.stdin.writable &&
        readlinkSync("/proc/" + mouse.pid + "/exe") === pointer,
      "Missing private pointer",
    );
    const sent = now();
    if (sent >= stop) return;
    r.sent = sent;
    mouse.stdin.write(r.point.join(" ") + "\n");
  }
  function observed(item) {
    if (item.type === "error") throw Error(item.text);
    if (item.type === "ready") readyMs = round(now() - cameraStart);
    if (item.type !== "track") return;
    const point = center(item.box);
    if (item.initial) {
      check(
        active?.id === 0 &&
          active.presented &&
          point?.[0] === 665 &&
          point[1] === 425,
        "Failed to acquire fixed selection",
      );
      calibratedMs = round(now() - cameraStart);
      board.stdin.write("start\n");
      return;
    }
    if (!active?.id || active.sent) return;
    active.point = point;
    active.observed = point ? now() : undefined;
    dispatch();
  }
  function event(line) {
    const [kind, ...fields] = line.split(" ");
    const [id, ns, x, y, hit] = fields.map(Number);
    const at = ns / 1e6;
    check(
      Number.isSafeInteger(id) &&
        at > 0 &&
        at <= now() &&
        fields.length === (kind === "B" ? 5 : 2),
      "Malformed fixture message or incompatible clocks",
    );
    if (kind === "D") {
      check(
        id === (active ? active.id + 1 : 0) &&
          (!active || (active.presented && (!active.id || active.hit))),
        "Unprompted redraw",
      );
      active = { id, draw: at };
      if (id) rows.push(active);
      return;
    }
    check(active?.id === id, "Wrong scene");
    if (kind === "P") {
      check(!active.presented && at >= active.draw, "Invalid presentation");
      active.presented = at;
      if (!id) {
        cameraStart = now();
        camera = new Camera(
          { mode: "track", region: "0,0 1280x800", target: "640,400 50x50" },
          onEvent(observed),
        );
        return;
      }
      if (id === 1) {
        start = at;
        stop = start + budget;
        clearTimeout(timer);
        // Collect late GTK notifications without giving them credit.
        timer = setTimeout(() => finish(), Math.ceil(stop - now() + 250));
      }
      dispatch();
      return;
    }
    check(
      kind === "B" &&
        id &&
        active.sent &&
        !active.pressed &&
        at >= active.sent &&
        Number.isSafeInteger(x) &&
        Number.isSafeInteger(y) &&
        (hit === 0 || hit === 1),
      "Unexpected or duplicate button event",
    );
    active.pressed = at;
    active.delivered = [x, y];
    active.hit = !!hit;
    // Only the GTK renderer advances after a hit. A miss stays unresolved.
  }

  try {
    watch(board, event);
    for (let i = 0; i < 120 && !done && !mapped(board, title); i++)
      await wait(25);
    if (error) throw error;
    check(
      mapped(board, title),
      "Expected only the focused fullscreen inert GTK surface",
    );
    mouse = spawn(pointer, [], { stdio: ["pipe", "pipe", "inherit"] });
    watch(mouse, (line) => {
      check(
        line === "ready" && !active && mapped(board, title),
        "Private pointer failed to attach",
      );
      board.stdin.write("prime\n");
    });
    await finished.promise;
    if (error) throw error;
    return {
      seed,
      grid: "16x16, 50 px, pixman Sway HEADLESS-1 1280x800",
      scope:
        "Preselected Camera tracking, no model, approvals or production input path",
      clock:
        "CLOCK_MONOTONIC, wp_presentation to GTK button-press handler entry, nearest-rank percentiles",
      readyMs,
      calibratedMs,
      ...score(rows),
      ...(trials ? { rows } : {}),
    };
  } finally {
    done = true;
    clearTimeout(timer);
    camera?.stop();
    for (const child of [mouse, board]) {
      if (!child) continue;
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
  }
}

module.exports = { score, exclusive, center };
if (require.main === module) {
  const [seed, flags] = process.argv.slice(2);
  check(
    /^[1-9]\d{0,8}$/.test(seed) && ["", "--trials"].includes(flags),
    "Use tests/track-press.sh",
  );
  run(Number(seed), flags === "--trials").then(
    (result) => console.log(JSON.stringify(result, null, 2)),
    (e) => {
      console.error(e.message);
      process.exitCode = 1;
    },
  );
}
