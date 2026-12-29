"use strict";
const path = require("node:path");
const cp = require("node:child_process");
const binary = path.join(__dirname, "scroll-idle");

// One explicitly armed session, never automatically rearmed. The caller
// owns the parent signal and must separately check the target and mode.
async function observe(parent) {
  const { XDG_RUNTIME_DIR, WAYLAND_DISPLAY } = process.env;
  if (
    !parent ||
    parent.aborted ||
    typeof parent.addEventListener !== "function" ||
    typeof parent.removeEventListener !== "function" ||
    !XDG_RUNTIME_DIR?.startsWith("/") ||
    !WAYLAND_DISPLAY ||
    WAYLAND_DISPLAY.includes("/")
  )
    return null;
  const start = performance.now();
  const expires = start + 45000;
  const controller = new AbortController();
  const { signal } = controller;
  let child;
  try {
    child = cp.spawn(binary, [], {
      cwd: __dirname,
      stdio: ["pipe", "pipe", "ignore"],
      shell: false,
      env: { XDG_RUNTIME_DIR, WAYLAND_DISPLAY },
    });
  } catch {
    return null;
  }
  let ready = false,
    pending = null,
    readyResult,
    requestDeadline = 0;
  let queryTimer;
  const startup = new Promise((resolve) => {
    readyResult = resolve;
  });
  const done = new Promise((resolve) => child.once("close", resolve));
  const boot = setTimeout(stop, 1400);
  const limit = setTimeout(stop, 45000);

  function stop() {
    if (signal.aborted) return;
    clearTimeout(boot);
    clearTimeout(limit);
    clearTimeout(queryTimer);
    parent.removeEventListener("abort", stop);
    readyResult?.(false);
    readyResult = null;
    if (pending) pending(false);
    pending = null;
    controller.abort();
    if (child.pid && child.exitCode == null && child.signalCode == null) {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  }
  function usable() {
    return (
      !signal.aborted &&
      !parent.aborted &&
      performance.now() < expires &&
      child.pid &&
      child.exitCode == null &&
      child.signalCode == null &&
      child.stdin.writable &&
      !child.stdout.destroyed &&
      !child.stdout.readableEnded
    );
  }
  function reply(bytes) {
    if (!usable() || bytes.length !== 1) return stop();
    if (!ready) {
      const age = performance.now() - start;
      if (bytes[0] !== 82 || age < 160 || age >= 1400) return stop();
      clearTimeout(boot);
      ready = true;
      readyResult(true);
      readyResult = null;
      return;
    }
    if (!pending || bytes[0] !== 89 || performance.now() >= requestDeadline)
      return stop();
    clearTimeout(queryTimer);
    const resolve = pending;
    pending = null;
    resolve(true);
  }
  for (const event of ["error", "exit", "close"]) child.once(event, stop);
  for (const pipe of [child.stdin, child.stdout]) {
    pipe.on("error", stop);
    pipe.once("close", stop);
  }
  child.stdout.once("end", stop);
  child.stdout.on("data", reply);
  parent.addEventListener("abort", stop, { once: true });
  if (parent.aborted) stop();

  async function check() {
    if (!ready || pending || !usable()) {
      stop();
      return false;
    }
    const result = await new Promise((resolve) => {
      pending = resolve;
      requestDeadline = performance.now() + 300;
      queryTimer = setTimeout(stop, 300);
      try {
        child.stdin.write("?", (error) => {
          if (error) stop();
        });
      } catch {
        stop();
      }
    });
    return !!(result && usable());
  }
  async function close() {
    stop();
    await done;
  }
  if (!(await startup) || !usable()) {
    stop();
    return null;
  }
  return Object.freeze({ signal, check, close });
}
module.exports = { observe };
