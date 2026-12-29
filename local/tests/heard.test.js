"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const heard = require("../live/heard.js");
test("only a spoken request is told as one that may have been misheard", () => {
  assert.deepEqual(heard(false), {});
  assert.match(heard(true)["how it was given"], /sounds like it/);
});
