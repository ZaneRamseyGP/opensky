"use strict";
// "Ask before" in Settings is the switch that Opensky Local really uses, and no
// choice there turns its own path off.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../../app/main.js"), "utf8");
const part = (name) => main.match(new RegExp("^function " + name + "\\([\\s\\S]*?^}", "m"))[0];
function app({ connection = "here", every = false, saved = "never" } = {}) {
  const desk = { brain: { online: { every, asksEveryStep() { return this.every; }, setAskEveryStep(v) { this.every = v; } } } };
  const make = new Function(
    "driver", "provider", "config", "written",
    `const waylandOnly = false, manyScreens = false, windowOnly = {}, reviewLevel = (c) => c.reviewMode;
     const setOption = (c, n, v) => ({ ...c, [n]: v }), write = (n) => written.push(n), refreshSettings = () => {}, settings = () => shownReview(), stop = () => {};
     ${part("reviewMode")} ${part("shownReview")} ${part("desktopTask")} ${part("change")}
     return { reviewMode, shownReview, desktopTask, change };`,
  );
  const written = [];
  return { ...make({ desk }, () => connection, { reviewMode: saved }, written), desk, written };
}
test("a saved choice for another AI leaves the fast path on", () => {
  for (const saved of ["never", "matters", "all"]) assert.equal(app({ saved }).desktopTask()?.brain.online.every, false);
});
test("the page shows and sets the real switch, and writes nothing else", () => {
  const a = app();
  assert.equal(a.shownReview(), "never");
  assert.equal(a.change("reviewMode", "all"), "all");
  assert.equal(a.desk.brain.online.every, true);
  assert.equal(a.change("reviewMode", "never"), "never");
  assert.ok(a.desktopTask());
  assert.deepEqual(a.written, []);
});
test("another AI keeps its own choice", () => {
  const a = app({ connection: "chatgpt", saved: "matters" });
  assert.equal(a.desktopTask(), null);
  assert.equal(a.shownReview(), "matters");
  a.change("reviewMode", "never");
  assert.equal(a.written[0].reviewMode, "never");
});
