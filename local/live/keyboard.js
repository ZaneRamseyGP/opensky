"use strict";
// What is typed at the bar arrives in it. Two ways in which letters got lost:
//   the desktop called the bar the active window, but no window had the keyboard (keyboard.py)
//   the bar was clicked while it still said "Calculator opened": its field came back a moment
//       later, without the keyboard in it
const path = require("node:path");
const { spawn } = require("node:child_process");

// Runs once in the bar's own page.
function page() {
  addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted || e.ctrlKey || e.altKey || e.metaKey || [...e.key].length !== 1) return;
      if (document.activeElement !== document.body || !["idle", "done"].includes(mode) || busy || voice) return;
      if (mode === "done") show("idle");
      input.focus(); // The letter itself then goes into the field.
    },
    true,
  );
}
function install(app, { launch = spawn, env = process.env, platform = process.platform } = {}) {
  app.on("web-contents-created", (_, view) =>
    view.on("did-finish-load", () => {
      if (view.getURL().endsWith("/bar.html")) view.executeJavaScript(`(${page})();0`).catch(() => {});
    }),
  );
  app.whenReady().then(() => {
    if (!env.DISPLAY || platform !== "linux") return;
    const child = launch("/usr/bin/python3", ["-I", "-B", path.join(__dirname, "keyboard.py"), String(process.pid)], { stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", () => {});
    child.stdin.on("error", () => {});
  });
}
module.exports = { install, page };
