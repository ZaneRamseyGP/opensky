"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { stray } = require("../live/whose.js");
const own = "robin@example.com";
test("the person's own address is no recipient unless they mean themselves", () => {
  const seen = "Inbox\nrobin@example.com\nNora Lind";
  assert.match(stray(own, { words: "draft an email to Nora that I will be late", seen, own }), /own address.*their name/);
  for (const words of ["send me an email with the list", "email it to myself", "put my email in the form", "sign up for the newsletter", "draft a mail to Robin@Example.com"]) assert.equal(stray(own, { words, seen, own }), "", words);
  // By sight nothing is known of what was read, but whose address it is, is.
  assert.match(stray(own, { words: "write to Nora", own }), /own address/);
  assert.equal(stray("nora@example.org", { words: "write to Nora", own }), "");
});
test("an address that stands nowhere isn't typed, and that is said once", () => {
  const told = new Set(), at = { words: "write to Nora", seen: "Nora Lind <nora@example.org>", own, told };
  assert.equal(stray("nora@example.org", at), "");
  assert.equal(stray("Nora", at), "");
  assert.match(stray("nora.lind@example.com", at), /neither in the request nor/);
  assert.equal(stray("nora.lind@example.com", at), "");
  assert.equal(stray("sam@example.org", { ...at, asked: "write to Nora\nSam is sam@example.org" }), "");
});
