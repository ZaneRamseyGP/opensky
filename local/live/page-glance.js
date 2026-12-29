"use strict";
// A quick local look at the page in front, without bringing it forward. It
// only helps to tell what a request is about, and nothing is sent from here.
const { spawn } = require("node:child_process");
const path = require("node:path");
const LIMIT = 900; // The interpreter takes most of this on a cold start.
async function look(target, signal, launch = spawn) {
  signal?.throwIfAborted();
  if (!target?.chrome || target.app || !Number.isSafeInteger(target.pid) || typeof target.title !== "string")
    return null;
  const env = {};
  for (const key of ["DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS"])
    if (process.env[key]) {
      if (!/^unix:(?:path=\/|abstract=)[^;\r\n]+$/.test(process.env[key])) return null;
      env[key] = process.env[key];
    }
  if (process.env.XDG_RUNTIME_DIR?.startsWith("/")) env.XDG_RUNTIME_DIR = process.env.XDG_RUNTIME_DIR;
  let child;
  try {
    child = launch("/usr/bin/python3", ["-I", "-B", path.join(__dirname, "page-glance.py")], {
      env: { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" },
      stdio: ["pipe", "pipe", "ignore"],
      shell: false,
    });
  } catch {
    return null;
  }
  const stop = () => child.kill("SIGKILL");
  const timer = setTimeout(stop, LIMIT);
  signal?.addEventListener("abort", stop, { once: true });
  let out = "";
  try {
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8").on("data", (d) => {
      if ((out += d).length > 131072) stop();
    });
    child.stdin.end(JSON.stringify([[target.pid, target.title], env]) + "\n");
    await new Promise((done) => {
      child.once("error", done);
      child.once("close", done);
    });
    const r = JSON.parse(out);
    return r && Array.isArray(r.controls) && Array.isArray(r.lines) ? r : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    signal?.throwIfAborted();
  }
}
module.exports = { look };
