"use strict";
// Switches of the loop that works by sight. The loop itself and "text" are on. The others
// are OFF in the product: the user has decided none of (a) to (f). Only the
// private test desktop can change any of them, through the test runner's
// environment. On a real computer the environment is not even read.
const fs = require("node:fs");
const names = Object.freeze({
  loop: "the new loop takes desktop work",
  titles: "(a) titles of all open windows may go to Claude to choose the window",
  list: "(b) one card may list several ordinary steps",
  looking: "(c) menus, lists and empty forms open without asking after the first approval",
  firstpic: "(d) a first picture of an app that tells nothing about itself, after a local text check",
  sonnet: "(e) Sonnet for long or stuck tasks",
  text: "long work over several windows by their text, see all-text.js",
  apps: "(f) one question per app installed outside the system folders",
});
// "text" is on as well: long work over several windows by their text.
const shipped = new Set(["loop", "text"]);
// The same signs the test apps check before they start. No real desktop has them all.
function lab(env = process.env, there = fs.existsSync) {
  return (
    env.OPENSKY_PRIVATE_LAB === "yes" && env.HOME === "/sandbox" && env.XDG_RUNTIME_DIR === "/run/w" &&
    !["/home", "/run/user", "/dev/input"].some((f) => there(f))
  );
}
function on(name, env = process.env, there) {
  if (!Object.hasOwn(names, name)) throw Error("No such switch: " + name);
  if (!lab(env, there) || env.OPENSKY_SEE === undefined) return shipped.has(name);
  return String(env.OPENSKY_SEE).split(",").includes(name);
}
// "Windows given" mode of the scorer: the windows of the list the test says
// the person chose. null everywhere else, so the usual choice is made.
function given(windows, env = process.env, there) {
  if (!lab(env, there) || !env.OPENSKY_SEE_GIVEN) return null;
  const titles = JSON.parse(env.OPENSKY_SEE_GIVEN).map((t) => new RegExp(t));
  return windows.filter((w) => titles.some((t) => t.test(String(w.title))));
}
module.exports = { names, on, given, lab };
