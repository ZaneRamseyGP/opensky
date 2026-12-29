"use strict";
// Opensky has a keyboard of its own and shares the one pointer that Linux has. The person's own
// mouse and keyboard never pause it, and it never asks because of them.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { type, typeWith } = require("../live/x11-text");
const { Work } = require("../live/all-text");

const live = path.join(__dirname, "../live");
const window = { address: "0x12ab" };
const where = () => "/sandbox/none";

test("nothing in the app pauses for the person's keyboard or pointer", () => {
  for (const f of fs.readdirSync(live).filter((f) => f.endsWith(".js"))) {
    const code = fs.readFileSync(path.join(live, f), "utf8");
    assert.doesNotMatch(code, /TAKEOVER|paused for your keyboard|You took over|You used the mouse/, f);
  }
});
test("letters go to the window by its address, wherever the person is", async () => {
  const sent = [];
  const send = async (_, text) => (sent.push(text), "ok\n".repeat(text.split("dispatch ").length - 1));
  assert.equal(await type(window, "Hi, 2\n", undefined, { send, where, whole: true }), true);
  const keys = [...sent.join().matchAll(/mods = "(\w*)", key = "(\w+)", window = "address:(\w+)"/g)].map((m) => m.slice(1));
  assert.deepEqual(keys.map((k) => k[0] + k[1]), ["SHIFTh", "i", "comma", "space", "2", "Return"]);
  assert.ok(keys.every((k) => k[2] === "0x12ab"));
});
test("letters that are on no key come from its own keyboard, with their numbers", async () => {
  const sent = [], asked = [];
  const send = async (_, text) => (sent.push(text), "ok\n".repeat(text.split("dispatch ").length - 1));
  const keyboard = { apart: async (text) => (asked.push(text), [...text].map((c, i) => String(24 + i))) };
  assert.equal(await typeWith(keyboard, window, "Zoë", undefined, { send, where }), true);
  assert.deepEqual(asked, ["Zoë"]);
  assert.deepEqual([...sent[0].matchAll(/key = "code:(\d+)"/g)].map((m) => m[1]), ["24", "25", "26"]);
  // A smiley can't come this way, nor what the keyboard has no key for. Nothing was typed then.
  sent.length = 0;
  assert.equal(await typeWith(keyboard, window, "🎉", undefined, { send, where }), false);
  assert.equal(await typeWith({ apart: async () => false }, window, "é", undefined, { send, where }), false);
  assert.deepEqual(sent, []);
  // The window went away in the middle.
  await assert.rejects(typeWith(keyboard, window, "Zoë", undefined, { send: async () => "ok\nok\nerror", where }), { code: "CHANGED" });
});
function saving({ far }) {
  const log = [];
  let front = !far, written = 1;
  const w = { address: "0x1", pid: 1, title: "* shelf.md" };
  const work = new Work({
    goal: "save it", said: [], signal: new AbortController().signal, hands: {}, numbers: ["0x1"], others: [],
    texts: { ask: async () => ({ files: { "/sandbox/shelf.md": written } }) },
    window: async () => w, status() {}, deed: (d) => log.push(d), rest: () => new Promise((r) => setTimeout(r, 50)), newcomer: async () => null,
    keys: async () => (log.push(front ? "key in front" : "key from afar"), front && written++, 1),
    fetch: async () => (front ? false : (log.push("fetch"), (front = true))),
    giveBack: async () => (log.push("give back"), (front = false)),
  });
  work.unsaved.set(1, { "/sandbox/shelf.md": 1 });
  work.wasSaved = async () => written > 1;
  return { log, save: () => work.save({ a: "save", w: 1 }, w) };
}
test("an app that saves only in front gets the front for that moment, and the person has it back", async () => {
  const far = saving({ far: true });
  assert.equal(await far.save(), undefined);
  assert.deepEqual(far.log.slice(0, 4), ["key from afar", "fetch", "key in front", "give back"]);
  const near = saving({ far: false });
  assert.equal(await near.save(), undefined);
  assert.deepEqual(near.log.filter((l) => /key|fetch|give/.test(l)), ["key in front"]);
});
test("a number of a date is counted to with the arrow keys", async () => {
  for (const [from, text, to] of [[0, "2027", 2027], [12, "01", 1], [2026, "2027", 2027], [0, "PM", 2], [30, "00", 0], [9, "09", 9]]) {
    let now = from, presses = 0;
    const work = new Work({
      signal: new AbortController().signal, rest: async () => {},
      // The first key in an empty one puts today's year or the lowest number there.
      keys: async (w, keys) => keys.forEach((k) => (presses++, (now = now || k.key !== "Up" ? now + (k.key === "Up" ? 1 : -1) : to > 1900 ? 2026 : 1))),
      texts: { ask: async () => ({ found: true, focused: true, now }) },
    });
    await work.count({ address: "0x1" }, { part: 0 }, now, text);
    assert.equal(now, to, `${from} to ${text}`);
    assert.ok(presses < 40);
  }
});
