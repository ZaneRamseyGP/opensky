"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const probe = require("node:util").promisify(execFile);
const binary = path.join(__dirname, "quiet", "quiet");
function available() {
  try {
    fs.accessSync(binary, fs.constants.X_OK);
    return fs.statSync(binary).isFile();
  } catch {
    return false;
  }
}
async function waitQuiet(ms = 240, signal) {
  if (
    !Number.isInteger(ms) ||
    ms < 1 ||
    ms > 1400 ||
    signal?.aborted ||
    !available()
  )
    return false;
  const { XDG_RUNTIME_DIR, WAYLAND_DISPLAY } = process.env;
  if (!XDG_RUNTIME_DIR || !WAYLAND_DISPLAY) return false;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(binary, [String(ms)], {
        stdio: "ignore",
        shell: false,
        env: { XDG_RUNTIME_DIR, WAYLAND_DISPLAY },
      });
    } catch {
      return resolve(false);
    }
    let expired = false;
    function cancel() {
      expired = true;
      if (child.exitCode == null && child.signalCode == null)
        child.kill("SIGKILL");
    }
    const timer = setTimeout(cancel, 1400);
    child.once("error", () => {
      expired = true;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(!expired && !signal?.aborted && code === 0);
    });
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

let gated;
// Older source installations can still use the full sequential idle check.
// Probe only the version, once, without access to the display.
function supportsGate() {
  return (gated ??= probe(binary, ["--gate-version"], {
    env: {},
    timeout: 350,
    maxBuffer: 16,
  }).then(
    ({ stdout }) => stdout === "G1\n",
    () => false,
  ));
}

// The caller gets a one-use idle confirmation for a reviewed browser
// click or page key. Missing support returns null before observation. Once
// started, every failure denies this action, including a lost pipe or a
// helper that exited successfully before the request.
async function observeQuiet(ms, signal) {
  signal.throwIfAborted();
  if (!Number.isInteger(ms) || ms < 1 || ms > 1400)
    throw new RangeError("Invalid idle interval.");
  const { XDG_RUNTIME_DIR, WAYLAND_DISPLAY } = process.env;
  if (!XDG_RUNTIME_DIR || !WAYLAND_DISPLAY || !available()) return null;
  if (!(await supportsGate())) return null;
  signal.throwIfAborted();
  const child = spawn(binary, [String(ms), "--gate"], {
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
    env: { XDG_RUNTIME_DIR, WAYLAND_DISPLAY },
  });
  let requested = false,
    acknowledged = false,
    stopped = false,
    closed = false;
  function cancel() {
    stopped = true;
    if (
      child.pid &&
      !child.killed &&
      child.exitCode == null &&
      child.signalCode == null
    )
      child.kill("SIGKILL");
  }
  const timer = setTimeout(cancel, 1400);
  const done = new Promise((resolve) => {
    child.once("error", cancel);
    child.stdin.on("error", cancel);
    child.stdout.on("error", cancel);
    child.stdout.on("data", (chunk) => {
      if (!requested || acknowledged || chunk.length !== 1 || chunk[0] !== 89)
        return cancel();
      acknowledged = true;
    });
    child.once("close", (code, reason) => {
      closed = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      resolve(
        !stopped &&
          !signal.aborted &&
          requested &&
          acknowledged &&
          code === 0 &&
          reason == null,
      );
    });
  });
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  return {
    async finish() {
      if (requested || stopped || closed || !child.stdin.writable) return false;
      requested = true;
      try {
        child.stdin.end("G");
      } catch {
        cancel();
      }
      return (await done) && !stopped && !signal.aborted;
    },
    async close() {
      if (!closed) cancel();
      await done;
    },
  };
}
module.exports = { waitQuiet, available, observeQuiet };
