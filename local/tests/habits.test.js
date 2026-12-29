"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Habits, wants } = require("../live/habits"), { Memory } = require("../live/memory");
function rig(t, settings = "") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-habits-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const old = new Memory(path.join(dir, "notes.json"));
  return { old, h: new Habits({ file: path.join(dir, "about-me.json"), old, settings: () => settings }), dir };
}
test("which words are a note, and which only sound like one", () => {
  for (const [q, text] of [["remember that I sign mails with Robin", "I sign mails with Robin"], ["From now on answer in German", "From now on answer in German"], ["always use Firefox", "always use Firefox"], ["please remember that my wife is called Ann", "my wife is called Ann"]]) assert.deepEqual(wants(q), { do: "keep", text }, q);
  for (const q of ["never mind", "always on top", "remember to buy milk", "remember this path as Privacy", "forget it", "I always forget my keys", "remember me", ""]) assert.equal(wants(q), null, q);
  for (const q of ["what do you remember?", "show memory", "what do you know about me"]) assert.deepEqual(wants(q), { do: "show" }, q);
  assert.deepEqual([wants("forget everything you know about me"), wants("forget about Firefox")], [{ do: "drop" }, { do: "drop", text: "Firefox" }]);
});
test("notes are kept, go along once each, and are forgotten one by one or all", (t) => {
  const { h, old, dir } = rig(t, "Write in British English.");
  old.add("I prefer dark themes");
  h.add("always use Firefox");
  h.add("Always use  Firefox");
  h.add("I sign mails with Robin, https://example.org/robin");
  assert.deepEqual(h.list(), ["I prefer dark themes", "always use Firefox", "I sign mails with Robin, https://example.org/robin"]);
  assert.equal(fs.statSync(path.join(dir, "about-me.json")).mode & 0o777, 0o600);
  assert.equal(Object.values(h.told())[0][0], "Write in British English.");
  assert.equal(Object.values(h.told())[0].length, 4);
  assert.deepEqual(h.remove("Firefox"), ["always use Firefox"]);
  assert.deepEqual(h.remove("the weather in Rome"), []);
  assert.deepEqual(h.remove("what I said about dark themes"), ["I prefer dark themes"]);
  assert.equal(h.list().length, 1);
  h.clear();
  assert.deepEqual([h.list(), old.list()], [[], []]);
});
test("nothing goes along when nothing was told, and passwords are not kept", (t) => {
  const { h } = rig(t);
  assert.deepEqual(h.told(), {});
  for (const s of ["my password is apple", "my card number: 4111 1111 1111 1111", "the PIN is 1234"]) assert.throws(() => h.add(s), { code: "SECRET" });
  h.add("I keep my passwords in KeePass");
  assert.equal(h.list().length, 1);
});
