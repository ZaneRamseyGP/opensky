"use strict";
// The only observer is the production Camera. Its initial selection is supplied
// once. The render schedule never depends on subsequent tracker responses.
const { execFileSync, spawn } = require("node:child_process");
const { lstatSync } = require("node:fs");
const { join, dirname } = require("node:path");
const { createInterface } = require("node:readline");
const { setTimeout: wait } = require("node:timers/promises");
const { parseArgs } = require("node:util");
const { Camera } = require("../live/source");
const now = () => Number(process.hrtime.bigint()) / 1e6;
const round = (n) => Number(n.toFixed(3));

function plan(style, seed, cycles) {
  const grid = style === "grid";
  const boxes = Array.from({ length: grid ? 256 : 35 }, (_, i) =>
    grid
      ? [240 + (i % 16) * 50, Math.floor(i / 16) * 50, 50, 50]
      : [80 + (i % 5) * 216, 196 + Math.floor(i / 5) * 80, 156, 48],
  );
  const recent = [];
  function next() {
    let box;
    do {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      box = boxes[Math.floor((seed / 2 ** 32) * boxes.length)];
    } while (recent.includes(box));
    recent.push(box);
    if (recent.length > 6) recent.shift();
    return box;
  }
  const selection = next(),
    events = [];
  for (let n = 0; n < cycles; ++n) {
    for (const kind of [
      "move",
      "move",
      "absent",
      "return",
      "move",
      "duplicate",
      "return",
      "move",
    ]) {
      const a = kind === "absent" ? null : next();
      const b = kind === "duplicate" ? next() : null;
      events.push({ kind, a, b, expected: b ? null : a });
    }
  }
  return { selection, events };
}

function correct(box, expected) {
  if (expected === null || box === null) return box === expected;
  // A center anywhere inside the true control is a correct localization.
  const [x, y, w, h] = expected;
  const cx = box[0] + box[2] / 2,
    cy = box[1] + box[3] / 2;
  return x <= cx && cx < x + w && y <= cy && cy < y + h;
}

function timing(ms) {
  if (!ms.length) return null;
  const sorted = [...ms].sort((a, b) => a - b);
  const p = (f) => round(sorted[Math.ceil(f * ms.length) - 1]);
  return {
    n: ms.length,
    mean: round(ms.reduce((a, b) => a + b, 0) / ms.length),
    p50: p(0.5),
    p90: p(0.9),
    p95: p(0.95),
    max: p(1),
  };
}

// Score only fresh events in [this presentation, next presentation).
// A stale box or an earlier "lost" notification never earns a fresh match.
// Since Camera suppresses repeats, also score its latched state at window end.
function score(events, replies, end, initial) {
  let held = initial;
  for (const reply of replies) {
    if (reply.at >= events[0]?.at) break;
    held = reply.box;
  }
  const work = events.map(({ kind, at, expected }, i) => {
    const until = events[i + 1]?.at ?? end;
    if (!(until > at)) throw Error("Unordered presentation times");
    const updates = replies.filter((e) => at <= e.at && e.at < until);
    const match = updates.find((r) => correct(r.box, expected));
    if (updates.length) held = updates.at(-1).box;
    return {
      kind,
      expected,
      dwell: until - at,
      ms: match ? match.at - at : null,
      fresh: updates.length > 0,
      settled: correct(held, expected),
      wrongLocation: updates.some(
        (r) => r.box !== null && !correct(r.box, expected),
      ),
    };
  });
  function summarize(rows) {
    const ms = rows.filter((r) => r.ms !== null).map((r) => r.ms);
    return {
      changes: rows.length,
      freshCorrect: ms.length,
      missed: rows.length - ms.length,
      silent: rows.filter((r) => !r.fresh).length,
      reportedWrongLocation: rows.filter((r) => r.wrongLocation).length,
      correctAtEnd: rows.filter((r) => r.settled).length,
      within178ms: ms.filter((t) => t <= 178).length,
      within276ms: ms.filter((t) => t <= 276).length,
      freshCorrectMs: timing(ms),
    };
  }
  return {
    actualDwellMs: timing(work.map((r) => r.dwell)),
    locate: summarize(work.filter((r) => r.expected !== null)),
    loseOrAmbiguous: summarize(work.filter((r) => r.expected === null)),
    byChange: Object.fromEntries(
      [...new Set(work.map((r) => r.kind))].map((kind) => [
        kind,
        summarize(work.filter((r) => r.kind === kind)),
      ]),
    ),
  };
}

function isolatedRuntime(env) {
  const {
    XDG_RUNTIME_DIR: dir,
    WAYLAND_DISPLAY: display,
    SWAYSOCK: socket,
  } = env;
  if (
    !/^\/tmp\/opensky-test\.\w{8}$/.test(dir) ||
    !/^wayland-\d+$/.test(display) ||
    !socket ||
    dirname(socket) !== dir ||
    !socket.startsWith(dir + "/sway-ipc.") ||
    "WAYLAND_SOCKET" in env ||
    env.GDK_BACKEND !== "wayland" ||
    !lstatSync(dir).isDirectory() ||
    !lstatSync(join(dir, display)).isSocket() ||
    !lstatSync(socket).isSocket()
  )
    throw Error("Run via bash tests/track-response.sh");
  const rows = JSON.parse(
    execFileSync("/usr/bin/swaymsg", ["-rt", "get_outputs"], { timeout: 2000 }),
  );
  const r = rows[0];
  if (
    rows.length !== 1 ||
    !r.active ||
    r.name !== "HEADLESS-1" ||
    r.scale !== 1 ||
    r.rect.x !== 0 ||
    r.rect.y !== 0 ||
    r.rect.width !== 1280 ||
    r.rect.height !== 800
  )
    throw Error("Expected one private 1280 x 800 headless output");
  return dir;
}

function compile(dir) {
  const xml =
    "/usr/share/wayland-protocols/stable/presentation-time/presentation-time.xml";
  const program = join(dir, "render");
  execFileSync("/usr/bin/wayland-scanner", [
    "client-header",
    xml,
    join(dir, "presentation.h"),
  ]);
  execFileSync("/usr/bin/wayland-scanner", [
    "private-code",
    xml,
    join(dir, "presentation.c"),
  ]);
  const flags = execFileSync(
    "/usr/bin/pkg-config",
    ["--cflags", "--libs", "gtk+-3.0", "wayland-client"],
    { encoding: "utf8" },
  )
    .trim()
    .split(/\s+/);
  execFileSync(
    "/usr/bin/cc",
    [
      "-O2",
      "-I",
      dir,
      join(__dirname, "track-response.c"),
      join(dir, "presentation.c"),
      "-o",
      program,
      ...flags,
    ],
    { timeout: 20000 },
  );
  return program;
}

async function bounded(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, fail) => {
        timer = setTimeout(
          () => fail(Error("Timed out waiting for fixture or camera")),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function measure(program, style, options) {
  const { selection, events } = plan(style, options.seed, options.cycles);
  const child = spawn(program, [style, options.origin], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const stream = createInterface({ input: child.stdout });
  const lines = stream[Symbol.asyncIterator]();
  const replies = [];
  let failure,
    id = 0,
    camera,
    readyMs,
    initialMs;
  child.on("error", (e) => (failure = e));
  child.stdin.on("error", (e) => (failure = e));
  async function read(type) {
    const { value, done } = await bounded(lines.next(), 3000);
    if (failure) throw failure;
    const fields = value?.split(" ");
    if (
      done ||
      fields.length !== 3 ||
      fields[0] !== type ||
      Number(fields[1]) !== id
    )
      throw Error("Missing, discarded, or unexpected fixture event: " + value);
    const t = Number(fields[2]) / 1e6;
    if (!(t > 0 && t <= now())) throw Error("Incompatible clock");
    return t;
  }
  async function show(event) {
    const position = (box) => (box ? box.slice(0, 2) : [-1, -1]);
    child.stdin.write(
      [++id, ...position(event.a), ...position(event.b)].join(" ") + "\n",
    );
    event.draw = await read("D");
    event.at = options.origin === "draw" ? event.draw : await read("P");
    if (event.at < event.draw) throw Error("Presentation predates drawing");
  }
  try {
    await show({ a: selection });
    await wait(120);
    const [x, y, w, h] = selection;
    let wake;
    const first = new Promise((resolve) => (wake = resolve));
    const start = now();
    camera = new Camera(
      {
        mode: "track",
        region: "0,0 1280x800",
        target: x + "," + y + " " + w + "x" + h,
      },
      (item) => {
        const at = now();
        if (item.type === "error") {
          failure = Error(item.text);
          wake(null);
        }
        if (item.type === "ready") readyMs = round(at - start);
        if (item.type !== "track") return;
        if (item.initial) {
          initialMs = round(at - start);
          wake(item.box);
        } else replies.push({ at, box: item.box });
      },
    );
    const initial = await bounded(first, 14500);
    if (failure) throw failure;
    if (!correct(initial, selection))
      throw Error("Initial selection failed for " + style);
    for (const event of events) {
      await show(event);
      await wait(options.dwellMs);
      if (failure) throw failure;
    }
    const end = now();
    return {
      style,
      readyMs,
      initialMs,
      drawToPresentedMs:
        options.origin === "draw"
          ? null
          : timing(events.map((e) => e.at - e.draw)),
      ...score(events, replies, end, initial),
      ...(options.trials ? { selection, initial, events, replies, end } : {}),
    };
  } finally {
    camera?.stop();
    stream.close();
    child.stdin.end();
    if (child.exitCode === null) child.kill();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      seed: { type: "string", default: "42" },
      cycles: { type: "string", default: "4" },
      "dwell-ms": { type: "string", default: "300" },
      "draw-time": { type: "boolean" },
      trials: { type: "boolean" },
    },
  });
  function integer(key, min, max) {
    const n = Number(values[key]);
    if (!Number.isInteger(n) || n < min || n > max)
      throw Error("Out of range: " + key);
    return n;
  }
  const options = {
    seed: integer("seed", 0, 2 ** 32 - 1),
    cycles: integer("cycles", 1, 20),
    dwellMs: integer("dwell-ms", 20, 1000),
    trials: !!values.trials,
    origin: values["draw-time"] ? "draw" : "presentation",
  };
  const program = compile(isolatedRuntime(process.env));
  const runs = [];
  for (const style of ["grid", "button"])
    runs.push(await measure(program, style, options));
  console.log(
    JSON.stringify(
      {
        ...options,
        endpoint: "live/source.js Camera track callback",
        scope:
          "Preselected target, software Sway, no pointer, no model, no automatic clicks",
        timeUnits:
          "milliseconds, monotonic clock, nearest-rank percentiles on fresh correct replies",
        runs,
      },
      null,
      2,
    ),
  );
}

module.exports = { plan, score, isolatedRuntime };
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
