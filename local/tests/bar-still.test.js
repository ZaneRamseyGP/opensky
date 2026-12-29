"use strict";
// "Scroll…" shows up when the pointer reaches the bar. The bar must not grow
// then, or the microphone slides away under the click.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const bar = fs.readFileSync(path.join(__dirname, "../../app/bar.js"), "utf8");
const wide = (scroll, room = 1728) =>
  new Function(
    "scrollButton", "talkButton", "$", "screen",
    `const mode = "idle", hint = "", input = { value: "" }, over = false, prefs = { localTask: true }, handsFree = false, said = "";
     ${bar.match(/^function wantedWidth\(\)[\s\S]*?^}/m)[0]} return wantedWidth();`,
  )({ hidden: !scroll }, { hidden: false }, () => ({ hidden: true, dataset: {} }), { availWidth: room });
test("the idle bar is as wide with the scroll button as without it", () => {
  assert.equal(wide(true), 356);
  assert.equal(wide(false), 356);
  assert.equal(wide(false, 300), wide(true, 300));
});
