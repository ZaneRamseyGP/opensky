"use strict";
const path = require("node:path");
const cp = require("node:child_process");

// The worker sees only a local accessibility bus, pid, bounds and one-byte
// requests. It never gets the page title, URL, speech or a Wayland input path.
function environment() {
  const env = { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" };
  for (const key of ["DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS"]) {
    if (!process.env[key]) continue;
    if (!/^unix:(?:path=\/|abstract=)[^;\r\n]+$/.test(process.env[key])) return;
    env[key] = process.env[key];
  }
  if (!env.DBUS_SESSION_BUS_ADDRESS && !env.AT_SPI_BUS_ADDRESS) return;
  if (process.env.XDG_RUNTIME_DIR?.startsWith("/"))
    env.XDG_RUNTIME_DIR = process.env.XDG_RUNTIME_DIR;
  return env;
}
function valid(target) {
  return (
    Number.isSafeInteger(target?.pid) &&
    target.pid > 0 &&
    Array.isArray(target.rect) &&
    target.rect.length === 4 &&
    target.rect.every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 100000)
  );
}
function reference(id) {
  return typeof id === "string" && /^[0-9a-f]{64}$/.test(id);
}
// Review the window selected by the user. This helper cannot scroll and
// returns no page text. The worker compares its own foreground result.
async function identify(target, signal) {
  const env = environment();
  if (!env || signal.aborted || !valid(target)) return;
  return new Promise((resolve) => {
    const child = cp.execFile(
      "/usr/bin/python3",
      [
        "-I",
        "-B",
        path.join(__dirname, "scroll_component.py"),
        "--review",
        String(target.pid),
        ...target.rect.map(String),
      ],
      {
        env,
        signal,
        shell: false,
        timeout: 900,
        killSignal: "SIGKILL",
        maxBuffer: 1024,
        encoding: "utf8",
      },
      (error, out) => {
        if (error || signal.aborted || !reference(out.trim())) return resolve();
        resolve(out.trim());
      },
    );
    child.stdin?.end();
  });
}
async function open(target, parent, failed) {
  const env = environment();
  if (
    !env ||
    parent.aborted ||
    !valid(target) ||
    !reference(target.reviewedPage)
  )
    return;
  env.OPENSKY_REVIEWED_PAGE = target.reviewedPage;
  const child = cp.spawn(
    "/usr/bin/python3",
    [
      "-I",
      "-B",
      path.join(__dirname, "worker.py"),
      String(target.pid),
      ...target.rect.map(String),
    ],
    { shell: false, env, stdio: ["pipe", "pipe", "ignore"] },
  );
  let closed = false,
    pending,
    timer;
  const usable = () =>
    !closed &&
    !parent.aborted &&
    !!child.pid &&
    child.exitCode == null &&
    child.signalCode == null &&
    child.stdin.writable &&
    !child.stdout.destroyed &&
    !child.stdout.readableEnded;
  function resolve(value) {
    clearTimeout(timer);
    const last = pending;
    pending = undefined;
    last?.done(value);
  }
  function close() {
    if (closed) return;
    closed = true;
    parent.removeEventListener("abort", close);
    resolve(false);
    if (child.pid && child.exitCode == null && child.signalCode == null) {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  }
  function fail() {
    if (closed) return;
    close();
    failed();
  }
  function write(byte) {
    if (!usable()) return fail();
    try {
      child.stdin.write(byte, (e) => {
        if (e) fail();
      });
    } catch {
      fail();
    }
  }
  async function reply(data) {
    const p = pending;
    if (!usable() || !p || performance.now() >= p.until || data.length !== 1)
      return fail();
    const byte = data[0];
    if (p.interlock && p.waiting === "G" && byte === 71) {
      // Recheck the foreground window, voice and idle observer together
      // after finding the exact AT-SPI object. Never queue an approval.
      p.waiting = null;
      const start = performance.now();
      const allowed = await p.interlock();
      if (
        !usable() ||
        pending !== p ||
        allowed !== true ||
        performance.now() - start >= 22 ||
        performance.now() >= p.until ||
        p.commit() !== true
      )
        return fail();
      p.waiting = "M";
      write("+");
      return;
    }
    if (!p.waiting || p.waiting === "G" || byte !== p.waiting.charCodeAt(0))
      return fail();
    resolve(true);
  }
  function request(send, waiting, limit, interlock, commit) {
    if (pending || !usable()) {
      fail();
      return Promise.resolve(false);
    }
    return new Promise((done) => {
      pending = {
        done,
        waiting,
        interlock,
        commit,
        until: performance.now() + limit,
      };
      timer = setTimeout(fail, limit);
      if (send) write(send);
    });
  }
  for (const event of ["error", "close", "exit"]) child.once(event, fail);
  for (const stream of [child.stdout, child.stdin]) {
    stream.on("error", fail);
    stream.once("close", fail);
  }
  child.stdout.once("end", fail);
  child.stdout.on("data", (bytes) => {
    void reply(bytes).catch(fail);
  });
  parent.addEventListener("abort", close, { once: true });
  if (parent.aborted) close();
  if (!(await request(null, "R", 1250)) || !usable()) {
    close();
    return;
  }
  return Object.freeze({
    valid: () => request("?", "Y", 400),
    prepare(dir) {
      if (dir !== "up" && dir !== "down") return Promise.resolve(false);
      return request(dir === "up" ? "u" : "d", "y", 450);
    },
    move(direction, interlock, commit) {
      if (
        (direction !== "up" && direction !== "down") ||
        typeof interlock !== "function" ||
        typeof commit !== "function"
      ) {
        fail();
        return Promise.resolve(false);
      }
      return request(
        direction === "up" ? "U" : "D",
        "G",
        760,
        interlock,
        commit,
      );
    },
    close,
  });
}
module.exports = { open, identify };
