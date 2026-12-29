"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { stand } = require("../live/doubt");
const { ordinary } = require("./doubt-words.json");

test("a plain wish to stay local is known without a question", () => {
  for (const s of ["Fill in the form, but keep it local", "Don't send this to Claude", "Do it offline", "Nothing of this may leave my computer"])
    assert.equal(stand(s), "stay", s);
});
test("ordinary requests, and wishes that name no place, are never held back", () => {
  const { similar, plain } = require("./doubt-batches.json");
  for (const s of [...ordinary, ...similar, ...plain]) assert.equal(stand(s), "clear", s);
  for (const s of ['Set the label to "Local only"', "Set the status to offline", "Tell Ben to keep it private", "Write a confidential note to Tom", "Explain how to ask for a raise, and I'd hate for my boss to hear about it"])
    assert.equal(stand(s), "clear", s);
});
test("a very long text is judged quickly", () => {
  const start = performance.now();
  for (const s of ["a ".repeat(4000), "it is not my little thing to ".repeat(200), "the The And Of ".repeat(400), "\"'".repeat(2000)]) stand(s);
  assert.ok(performance.now() - start < 4000);
});
