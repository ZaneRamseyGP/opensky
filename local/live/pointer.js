"use strict";
const path = require("node:path");
const { promisify } = require("node:util");
const { execFile, spawn } = require("node:child_process");
const run = promisify(execFile);
const read = (...args) => require("./hypr-info").read(...args);
async function move({ x, y }, signal) {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y))
    throw Error("Invalid pointer location.");
  try {
    // Emit absolute motion to the client. A compositor cursor warp can leave
    // the focused surface unaware of its new local pointer position.
    await run(path.join(__dirname, "pointer/move"), [String(x), String(y)], {
      timeout: 850,
      signal,
    });
    const actual = await read("cursorpos", signal, { timeout: 650 });
    if (actual.x === x && actual.y === y) return;
  } catch {
    signal?.throwIfAborted();
  }
  throw Object.assign(Error("Paused · Unable to verify the pointer location."), { code: "POINTER" });
}
// How far a point is from the straight line between two others.
function off(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
  const t = Math.max(0, Math.min(1, along || 0));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
// One drag with one held button. "start" is asked right before the press and
// "end" right before letting go. The helper takes no next step until the
// helper has said where it is. If a person pushed it away right at the start or the end, or
// an answer is no, it goes back to the start and lets go there. "hand" is told
// when it was a push. True means it was dropped at "to".
async function drag(
  from,
  to,
  signal,
  { start, end },
  { launch = spawn } = {},
) {
  signal.throwIfAborted();
  const spots = [from.x, from.y, to.x, to.y];
  if (!spots.every(Number.isSafeInteger)) throw Error("Invalid pointer location.");
  const { XDG_RUNTIME_DIR, WAYLAND_DISPLAY } = process.env;
  const env = { XDG_RUNTIME_DIR, WAYLAND_DISPLAY };
  const helper = path.join(__dirname, "pointer/drag");
  const child = launch(helper, spots.map(String), {
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
    env,
  });
  const said = [];
  let heard = 0,
    rest = "",
    closed = false,
    pressed = false,
    wake = () => {};
  child.stdin.on("error", () => {});
  child.stdout.on("data", (chunk) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    said.push(...lines);
    wake();
  });
  const done = new Promise((resolve) => {
    const finish = () => {
      closed = true;
      wake();
      resolve();
    };
    child.once("error", finish);
    child.once("close", finish);
  });
  // Closing the pipe is the stop signal. Killing it could leave a button down.
  const back = () => {
    child.stdin.end();
    wake();
  };
  signal.addEventListener("abort", back, { once: true });
  const next = async () => {
    while (heard === said.length && !closed && !signal.aborted)
      await new Promise((resolve) => (wake = resolve));
    return signal.aborted ? undefined : said[heard++];
  };
  try {
    if ((await next()) !== "S") return false;
    // The person's hand may push the pointer meanwhile: the helper presses and lets go at the
    // right places all the same.
    if (await start()) {
      pressed = true;
      child.stdin.write("P");
      for (let word; (word = await next()); ) {
        if (word === "H") {
          if ((await end()) && !signal.aborted) child.stdin.write("G");
          break;
        }
        // On its way somewhere else. Then it goes back.
        const [, x, y] = /^M (-?\d+) (-?\d+)$/.exec(word) ?? [];
        const spot = { x: Number(x), y: Number(y) };
        if (!x || off(spot, from, to) > 2) break;
        // Pushed by the person's hand on the way: the next small move goes to its own place again.
        if (signal.aborted) break;
        child.stdin.write("M");
      }
    }
  } catch {
    // Any doubt means it goes back.
  } finally {
    back();
    const limit = setTimeout(() => child.kill("SIGTERM"), 4000);
    await done;
    clearTimeout(limit);
    signal.removeEventListener("abort", back);
  }
  // Killed from outside while it held the button. Hyprland then keeps the
  // drag going, and the next click anywhere would drop it there.
  const last = said.at(-1);
  if (pressed && last !== "D" && last !== "B")
    await new Promise((resolve) => {
      const free = launch(helper, spots.slice(0, 2).map(String), {
        stdio: "ignore",
        timeout: 650,
        env,
      });
      free.once("error", resolve);
      free.once("close", resolve);
    });
  signal.throwIfAborted();
  return last === "D";
}
// A question makes the hidden bar visible again. Hyprland focuses a window
// that appears, even one shown without asking for focus, so closing the
// question could hand the keyboard to the bar. That looks exactly like a
// person taking over. While a question is up, the bar can't take the
// keyboard. Nothing else changes: moving the mouse, or focus that someone
// gave the bar before or after the question, still ends the task.
function keepFocus({ Visibility }) {
  const { review } = Visibility.prototype;
  Visibility.prototype.review = function (visible) {
    const { win } = this;
    if (win.isDestroyed()) return review.call(this, visible);
    if (visible && this.parked && !win.isFocused() && win.isFocusable()) {
      win.setFocusable(false);
      this.held = true;
    }
    try {
      return review.call(this, visible);
    } finally {
      if (!visible && this.held) {
        this.held = false;
        win.setFocusable(true);
      }
    }
  };
}
function install(linux) {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return;
  keepFocus(require("../../app/visibility"));
  const stock = linux.linux;
  linux.linux = (...options) => {
    const driver = stock(...options);
    if (driver.hypr) {
      driver.move = move;
      // Keep every original query and single-display requirement. A fresh
      // IPC round trip avoids launching a new utility inside the guard.
      driver.cursor = async () => {
        const { x, y } = await read("cursorpos");
        return { x, y };
      };
      driver.monitor = async () => {
        const screens = await read("monitors");
        // With several screens, the one the person is at.
        const { x, y, width, height, scale, transform, name } = screens.find((m) => m.focused) ?? screens[0] ?? {};
        if (
          ![x, y, width, height, scale].every(Number.isFinite) ||
          Math.min(scale, width, height) <= 0 ||
          !Number.isInteger(transform) ||
          transform < 0 ||
          transform > 7 ||
          typeof name !== "string" ||
          !name
        )
          throw Error("Paused · Cannot verify the active display.");
        const rotated = transform % 2 === 1;
        const display = {
          name,
          x,
          y,
          width: Math.round((rotated ? height : width) / scale),
          height: Math.round((rotated ? width : height) / scale),
        };
        // Source dimensions come from the same fresh read. Keep the public
        // logical bounds shape unchanged for the rest of the stock driver.
        return Object.defineProperties(display, {
          pixelWidth: { value: width },
          pixelHeight: { value: height },
          transform: { value: transform },
        });
      };
      require("./frame").install(driver);
    }
    return driver;
  };
}
module.exports = { install, move, drag, keepFocus };
