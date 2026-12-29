"use strict";
// Only the main process may create a proposal. A label match never grants
// permission. The stock review window still has to approve a single click.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const exec = promisify(execFile);
const changed =
  "Paused · The selected text or its window changed. Review it again.";
const check = (value) => {
  if (!value) throw Error(changed);
};
const inside = ([x, y, w, h], [a, b, c, d]) =>
  x >= a && y >= b && x + w <= a + c && y + h <= b + d;
const rect = (box) =>
  Array.isArray(box) &&
  box.length === 4 &&
  box.every(Number.isSafeInteger) &&
  box[2] >= 2 &&
  box[3] >= 2;

function proposal(command, point) {
  check(
    point &&
      typeof point.region === "string" &&
      typeof point.label === "string",
  );
  const { label, region } = point;
  check(
    label.trim() === label &&
      label.length &&
      label.length <= 100 &&
      !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(label) &&
      command === "Click " + label,
  );
  const match = /^(-?\d{1,6}),(-?\d{1,6}) ([1-9]\d{0,4})x([1-9]\d{0,4})$/.exec(
    region,
  );
  check(match && rect(point.box));
  const area = match.slice(1).map(Number),
    box = [...point.box];
  check(rect(area) && inside(box, area));
  return { region, label, area, box };
}

// Start a single verifier with no request data. The confirmed label and
// fresh crop stay in the main process until the full sample passes.
const verifyMs = 5000;
const idleMs = 2000;
function labelWorker(signal, run, timeout = verifyMs) {
  const job = run(
    path.resolve(__dirname, "../benchmarks/venv/bin/python"),
    ["-B", path.join(__dirname, "verify-label.py"), "--stdin"],
    {
      signal,
      timeout,
      maxBuffer: 65536,
      killSignal: "SIGKILL",
      cwd: __dirname,
      env: { PATH: "/usr/bin", LANG: "C.UTF-8" },
    },
  );
  // Startup may fail before prepare(), or the handoff may be cancelled and
  // never call it. Observe exit and broken-pipe errors immediately.
  const result = job.then(
    ({ stdout }) => stdout,
    () => null,
  );
  const { child } = job;
  child.stdin?.on("error", () => {});
  return async (region, label, png) => {
    signal.throwIfAborted();
    check(
      child.stdin?.writable &&
        child.exitCode == null &&
        child.signalCode == null,
    );
    child.stdin.write(JSON.stringify([region, label]) + "\n");
    child.stdin.end(png);
    const stdout = await result;
    signal.throwIfAborted();
    check(stdout);
    return JSON.parse(stdout).box;
  };
}

// During the command preview, only load the verifier's libraries. The main
// process holds a disposable ticket, with no way to write to the worker.
// An expired, unused ticket may fall back to the normal cold start. A
// cancelled or already claimed ticket must never start another verification.
const waiting = new WeakMap();
function preloadVerifier(run = exec) {
  const controller = new AbortController();
  const worker = labelWorker(controller.signal, run, idleMs + verifyMs);
  const ticket = Object.freeze({ dispose });
  let linked;
  function dispose() {
    clearTimeout(timer);
    linked?.removeEventListener("abort", dispose);
    waiting.delete(ticket);
    controller.abort();
  }
  let timer = setTimeout(() => {
    dispose();
    waiting.set(ticket, null);
  }, idleMs);
  timer.unref();
  waiting.set(ticket, (signal) => {
    clearTimeout(timer);
    linked = signal;
    linked.addEventListener("abort", dispose, { once: true });
    timer = setTimeout(dispose, verifyMs);
    timer.unref();
    return worker;
  });
  return ticket;
}

async function desktop(signal, expected, box) {
  const query = async (file, args) =>
    JSON.parse(
      (await exec(file, args, { signal, timeout: 1200, maxBuffer: 4194304 }))
        .stdout,
    );
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE) {
    const hypr = (kind) => require("./hypr-info").read(kind, signal);
    const [outputs, win, clients] = await Promise.all([
      hypr("monitors"),
      hypr("activewindow"),
      hypr("clients"),
    ]);
    check(outputs.length === 1);
    const { x, y, width, height, scale, transform, name, id } = outputs[0];
    check(
      transform === 0 &&
        Number.isInteger(scale) &&
        scale >= 1 &&
        win.address === expected &&
        win.pid > 0 &&
        win.pid !== process.pid &&
        win.monitor === id &&
        win.mapped &&
        !win.hidden &&
        rect([...win.at, ...win.size]) &&
        inside(box, [...win.at, ...win.size]),
    );
    for (const other of clients) {
      if (other.pid !== process.pid || !other.mapped || other.hidden) continue;
      const [u, v] = other.at,
        [w, h] = other.size;
      check(
        box[0] + box[2] <= u ||
          box[1] + box[3] <= v ||
          box[0] >= u + w ||
          box[1] >= v + h,
      );
    }
    return {
      bounds: [x, y, width / scale, height / scale],
      name,
      scale,
      window: [win.pid, win.address, win.workspace.id, ...win.at, ...win.size],
    };
  }
  const rt = process.env.XDG_RUNTIME_DIR;
  check(
    /^\/tmp\/opensky-test\.\w{8}$/.test(rt) &&
      process.env.SWAYSOCK?.startsWith(rt + "/sway-ipc."),
  );
  const tree = await query("/usr/bin/swaymsg", ["-t", "get_tree", "-r"]);
  const find = (node) =>
    node.focused && node.id === expected
      ? node
      : [...node.nodes, ...node.floating_nodes].map(find).find(Boolean);
  const win = find(tree);
  check(win);
  const { x, y, width, height } = win.rect;
  check(inside(box, [x, y, width, height]));
  return {
    bounds: [0, 0, 1280, 800],
    name: "HEADLESS-1",
    scale: 1,
    window: [win.id, x, y, width, height],
  };
}

// A one-shot capability with no raw input primitive. All reads are fresh
// captures. The OCR process only sees the selected crop, never the display.
function guided(command, point, readDesktop = desktop, ocr, run = exec) {
  const { region, label, area, box } = proposal(command, point);
  const px = box[0] + Math.floor(box[2] / 2),
    py = box[1] + Math.floor(box[3] / 2);
  let capture,
    signal,
    expected,
    display,
    initial,
    step,
    approved = false,
    spent = false;
  const verifier = new AbortController();
  let handoff;
  function warm(token, ticket) {
    check(!handoff && !capture);
    token.throwIfAborted();
    verifier.signal.throwIfAborted();
    handoff = token;
    const lifetime = AbortSignal.any([token, verifier.signal]);
    if (ticket) {
      const claim = waiting.get(ticket);
      check(claim !== undefined && !ocr);
      waiting.delete(ticket);
      ocr = claim?.(lifetime);
    }
    ocr ??= labelWorker(lifetime, run);
  }
  function dispose() {
    verifier.abort();
    ocr = null;
  }
  // The stock review and post-action guard retain their full view.
  // Extra freshness checks need only the region and the compositor identity.
  async function sample(full = false) {
    signal.throwIfAborted();
    const before = performance.now();
    const direct =
      !full &&
      readDesktop === desktop &&
      !!process.env.HYPRLAND_INSTANCE_SIGNATURE;
    const {
      bounds: [x, y, w, h],
      scale,
      name,
    } = display;
    const rect = Object.freeze({
      x: (area[0] - x) * scale,
      y: (area[1] - y) * scale,
      width: area[2] * scale,
      height: area[3] * scale,
    });
    // A guided preview and its unscaled crop must come from the very same
    // capture. The initial OCR check and final check still read the region
    // independently at full resolution. No image is reused across requests.
    const request = full
      ? Object.freeze({
          name,
          pixelWidth: w * scale,
          pixelHeight: h * scale,
          rect,
        })
      : undefined;
    let image, lossless;
    if (direct) {
      const { stdout } = await exec(
        "/usr/bin/grim",
        ["-g", region, "-t", "png", "-l", "1", "-"],
        {
          encoding: "buffer",
          timeout: 950,
          signal,
          maxBuffer: 48 * 1024 * 1024,
        },
      );
      image = require("electron").nativeImage.createFromBuffer(stdout);
    } else {
      const result = await capture(false, request);
      if (result && ("region" in result || "preview" in result)) {
        check(!!request && result.region && result.preview);
        image = result.preview;
        lossless = result.region;
      } else image = result;
    }
    const now = await readDesktop(signal, expected, box);
    signal.throwIfAborted();
    check(
      performance.now() - before < 1000 &&
        JSON.stringify(now) === JSON.stringify(display),
    );
    check(typeof image?.getSize === "function");
    const size = image.getSize();
    let pixels, crop;
    if (lossless) {
      const preview = require("./frame").viewSize(
        request.pixelWidth,
        request.pixelHeight,
      );
      check(
        preview &&
          preview.width === size.width &&
          preview.height === size.height &&
          Object.keys(rect).every((k) => lossless[k] === rect[k]) &&
          Buffer.isBuffer(lossless.image),
      );
      pixels = lossless.image;
    } else {
      check(
        size.width === (direct ? area[2] : w) * scale &&
          size.height === (direct ? area[3] : h) * scale,
      );
      crop = direct ? image : image.crop(rect);
      pixels = crop.toBitmap();
    }
    check(pixels.length === area[2] * area[3] * scale * scale * 4);
    if (initial) check(initial.equals(pixels));
    else initial = pixels;
    return { image, crop };
  }
  return {
    warm,
    dispose,
    async prepare(read, window, token) {
      check(!capture);
      if (!handoff) warm(token);
      capture = read;
      expected = window;
      signal = AbortSignal.any([token, handoff]);
      token.addEventListener("abort", dispose, { once: true });
      try {
        signal.throwIfAborted();
        verifier.signal.throwIfAborted();
        check(window);
        display = await readDesktop(signal, expected, box);
        // A whole-screen point also carries the PID, window address,
        // workspace and geometry seen by the live reader before approval.
        if (point.owner) {
          check(
            Array.isArray(point.owner) &&
              point.owner.length === 7 &&
              JSON.stringify(point.owner) === JSON.stringify(display.window),
          );
        }
        check(rect(display.bounds) && inside(area, display.bounds));
        const [x, y, w, h] = display.bounds;
        const { crop } = await sample();
        verifier.signal.throwIfAborted();
        const hit = await ocr(region, label, crop.toPNG(), signal);
        verifier.signal.throwIfAborted();
        check(rect(hit) && inside(hit, area) && inside([px, py, 1, 1], hit));
        const edges = ([x, y, w, h]) => [x, y, x + w, y + h];
        check(edges(box).every((v, i) => Math.abs(v - edges(hit)[i]) <= 1));
        signal.throwIfAborted();
        step = Object.freeze({
          action: "click",
          x: (1000 * (px - x)) / w,
          y: (1000 * (py - y)) / h,
        });
        return step;
      } finally {
        token.removeEventListener("abort", dispose);
        dispose();
      }
    },
    // Called by guard.before and guard.recheck. Every selected pixel must
    // remain stable, including when the cursor moves over the target.
    async read() {
      const { image } = await sample(true);
      const { width, height } = image.getSize();
      const frame =
        Math.max(width, height) > 1440
          ? image.resize(width >= height ? { width: 1440 } : { height: 1440 })
          : image;
      return "data:image/jpeg;base64," + frame.toJPEG(78).toString("base64");
    },
    async beforeReview(candidate) {
      check(candidate === step && !spent && !approved);
      await sample();
    },
    allow(candidate) {
      check(candidate === step && !spent && !approved);
      approved = true;
    },
    async consume(candidate, position, cursor) {
      check(
        candidate === step &&
          approved &&
          !spent &&
          position.x === px &&
          position.y === py,
      );
      spent = true;
      const start = performance.now();
      await sample();
      const current = await cursor();
      signal.throwIfAborted();
      check(
        performance.now() - start < 500 && current.x === px && current.y === py,
      );
    },
    get spent() {
      return spent;
    },
  };
}
module.exports = { guided, preloadVerifier };
