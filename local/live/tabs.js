"use strict";
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const run = promisify(execFile);
// Only for explicit tab requests. Results are untrusted labels, never commands.
async function tabs(target, signal = new AbortController().signal) {
  signal.throwIfAborted();
  if (
    !target?.chrome ||
    target.app ||
    !Number.isSafeInteger(target.pid) ||
    target.pid <= 0 ||
    typeof target.title !== "string" ||
    !/ - (Google Chrome|Chromium)$/.test(target.title) ||
    !Array.isArray(target.rect) ||
    target.rect.length !== 4 ||
    !target.rect.every(Number.isSafeInteger)
  )
    return null;
  const { Desktop, protectedTitle } = require("./browser");
  if (protectedTitle(target.title)) return null;
  const env = { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" };
  for (const key of ["DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS"]) {
    if (process.env[key]) {
      if (!/^unix:(?:path=\/|abstract=)[^;\r\n]+$/.test(process.env[key]))
        return null;
      env[key] = process.env[key];
    }
  }
  if (!env.DBUS_SESSION_BUS_ADDRESS && !env.AT_SPI_BUS_ADDRESS) return null;
  if (process.env.XDG_RUNTIME_DIR?.startsWith("/"))
    env.XDG_RUNTIME_DIR = process.env.XDG_RUNTIME_DIR;
  try {
    const desktop = new Desktop();
    const current = await desktop.check(target, signal);
    if (!current.chrome || current.app) return null;
    const { stdout } = await run(
      "/usr/bin/python3",
      [
        "-I",
        "-B",
        path.join(__dirname, "tabs.py"),
        JSON.stringify([current.pid, current.rect]),
      ],
      {
        env,
        signal,
        timeout: 1350,
        maxBuffer: 150 * 1024,
        killSignal: "SIGKILL",
      },
    );
    const rows = JSON.parse(stdout);
    if (!Array.isArray(rows) || !rows.length || rows.length > 50) return null;
    const [x, y, w, h] = current.rect;
    const safe = [];
    for (const { name, role, box, selected } of rows) {
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 400 ||
        protectedTitle(name) ||
        /\p{C}/u.test(name) ||
        role !== "tab" ||
        typeof selected !== "boolean" ||
        !Array.isArray(box) ||
        box.length !== 4 ||
        !box.every(Number.isSafeInteger)
      )
        return null;
      const [a, b, c, d] = box;
      if (
        a < x ||
        b < y ||
        a + c > x + w ||
        b + d > y + h ||
        b - y > 60 ||
        c < 64 ||
        d < 20 ||
        d > 64
      )
        return null;
      safe.push({ name, role, box, selected });
    }
    const selected = safe.filter((t) => t.selected);
    if (
      selected.length !== 1 ||
      selected[0].name !==
        current.title.replace(/ - (Google Chrome|Chromium)$/, "")
    )
      return null;
    await desktop.check(current, signal);
    return safe;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}
module.exports = { tabs };
