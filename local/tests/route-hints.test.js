"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { browserWindow } = require("../live/browser");
const { RouteHints } = require("../live/route-hints");
const target = browserWindow({
  mapped: true,
  pid: process.pid + 1,
  address: "0xabcd",
  class: "google-chrome",
  workspace: { id: 3 },
  at: [3, 2],
  size: [900, 700],
  title: "Silverline Arts Centre - Google Chrome",
});
const choice = "Getting here";
const payload = {
  goal: "Use this website to find the nearest train station",
  previous: ["Plan your visit"],
  options: [
    { index: 0, label: choice },
    { index: 1, label: "Hours" },
  ],
  lines: [
    { line: 0, text: "Silverline Arts Centre" },
    { line: 1, text: "Visitor guide" },
  ],
};
test("only returns a fresh exact option label after reordering", () => {
  const h = new RouteHints();
  assert.equal(h.get(target, payload), null);
  for (const invalid of [null, 0, "getting here", "Outside"])
    assert.equal(h.learn(target, payload, invalid), false);
  const p = structuredClone(payload);
  assert.ok(h.learn(target, p, choice));
  p.lines[0].text = "A different page";
  assert.equal(h.get(target, p), null);
  const reordered = {
    ...payload,
    options: [
      { index: 0, label: "Hours" },
      { index: 1, label: choice },
    ],
  };
  assert.equal(h.get(target, reordered), choice);
  assert.equal(new RouteHints().get(target, payload), null);
  assert.equal(JSON.stringify(h), "{}");
  h.clear();
  assert.equal(h.get(target, payload), null);
});
test("same real browser target including full title and geometry only", () => {
  const h = new RouteHints();
  assert.ok(h.learn(target, payload, choice));
  for (const change of [
    { address: "0xa" },
    { class: "chromium" },
    { pid: target.pid + 1 },
    { workspace: 2 },
    { title: target.title + " " },
    { title: target.title.toLowerCase() },
    { rect: [3, 3, 900, 700] },
    { rect: [3, 2, 900, 701] },
  ])
    assert.equal(h.get({ ...target, ...change }, payload), null);
  const long = { ...target, title: "Silverline ".repeat(14) + "East" };
  assert.ok(h.learn(long, payload, choice));
  assert.equal(
    h.get({ ...long, title: long.title.replace("East", "West") }, payload),
    null,
  );
});
test("skips app, private, generic, protected and ambiguous windows", () => {
  const h = new RouteHints();
  for (const change of [
    { browser: false },
    { app: true },
    { class: "unknown" },
    { initialClass: "chrome-application__" },
    { private: true },
    { incognito: true },
    { hidden: true },
    { focused: false },
    { ambiguous: true },
    { pid: 0 },
    { pid: process.pid },
    { address: "0x0" },
    { rect: [] },
    { workspace: undefined },
    ...[
      "",
      "New Tab - Google Chrome",
      "Gmail",
      "Outlook",
      "abc\u202e",
      "untrusted.example",
    ].map((title) => ({ title })),
  ]) {
    const t = { ...target, ...change };
    assert.equal(h.learn(t, payload, choice), false, JSON.stringify(change));
    assert.equal(h.get(t, payload), null);
  }
});
test("goal, trail, line text and order and exact label set must match", () => {
  const h = new RouteHints();
  assert.ok(h.learn(target, payload, choice));
  for (const change of [
    { goal: payload.goal + "?" },
    { previous: [] },
    { previous: ["Exhibits"] },
    { lines: [] },
    { lines: [payload.lines[0]] },
    { lines: [payload.lines[0], { line: 1, text: "New heading" }] },
    { options: payload.options.slice(0, 1) },
    { options: [payload.options[0], { index: 1, label: "hours" }] },
  ])
    assert.equal(h.get(target, { ...payload, ...change }), null);
  const minimal = { ...payload, previous: [], lines: [] };
  assert.ok(h.learn(target, minimal, choice));
  assert.equal(h.get(target, minimal), choice);
});
test("rejects malformed, duplicate, repeated and oversized planner data", () => {
  const h = new RouteHints();
  for (const change of [
    { goal: "" },
    { goal: "a".repeat(501) },
    { extra: true },
    { lines: [{ line: 1, text: "Visitor guide" }] },
    { lines: [{ line: 0, text: " " }] },
    { lines: Array(29) },
    { previous: Array(9) },
    { previous: [choice] },
    { options: [] },
    { options: Array(17) },
    ...[
      { index: 0, label: "Hours" },
      { index: -1, label: "Hours" },
      { index: 64, label: "Hours" },
      { index: 1, label: "Getting-here" },
      { index: 1, label: "GETTING HERE" },
      { index: 1, label: "Hours", extra: 1 },
      { index: 1, label: "Hours!" },
      null,
    ].map((o) => ({ options: [payload.options[0], o] })),
  ]) {
    assert.equal(
      h.learn(target, { ...payload, ...change }, choice),
      false,
      JSON.stringify(change),
    );
  }
});
test("conflicting labels suppress reuse and reads never extend ten minute expiry", () => {
  let time = 1;
  const h = new RouteHints({ now: () => time });
  assert.ok(h.learn(target, payload, choice));
  assert.equal(h.learn(target, payload, "Hours"), false);
  assert.equal(h.learn(target, payload, choice), false);
  assert.equal(h.get(target, payload), null);
  time += 600000;
  assert.ok(h.learn(target, payload, choice));
  time += 599999;
  assert.equal(h.get(target, payload), choice);
  time++;
  assert.equal(h.get(target, payload), null);
  assert.ok(h.learn(target, payload, choice));
  time--;
  assert.equal(h.get(target, payload), null);
});
test("bounded to 64 contexts", () => {
  const h = new RouteHints();
  for (let i = 0; i < 65; i++)
    assert.ok(h.learn({ ...target, title: "Gallery " + i }, payload, choice));
  assert.equal(h.get({ ...target, title: "Gallery 0" }, payload), null);
  assert.equal(h.get({ ...target, title: "Gallery 1" }, payload), choice);
});
