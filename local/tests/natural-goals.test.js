"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../live/browser-goal");
const { quick } = require("../live/page-fast");

test("explicitly scoped controls route to the reviewed planner", () => {
  for (const q of [
    "Help me find privacy controls on this page",
    "Find privacy controls on this page",
    "Can you please help me locate the privacy controls in this tab?",
    "On this page, help me find the privacy controls.",
    "look for privacy controls on this site",
    "Use Chrome to find privacy controls",
    "help me find the privacy controls on this page, please.",
    "Use the browser to help me find privacy controls",
  ])
    assert.deepEqual(
      parse(q),
      { kind: "plan", goal: "find privacy controls" },
      q,
    );
  assert.deepEqual(parse("take me to privacy settings on this page"), {
    kind: "plan",
    goal: "open privacy settings",
  });
  assert.deepEqual(parse("locate the Appearance menu on the current website"), {
    kind: "plan",
    goal: "find Appearance menu",
  });
  assert.deepEqual(parse("Find the FAQ link on this page"), {
    kind: "plan",
    goal: "find FAQ link",
  });
});
test("the normalized goal yields separate Settings and Privacy proposals against mock pages", () => {
  const { goal } = parse("Help me find privacy controls on this page");
  const snapshot = (name) => ({
    source: "atspi",
    content: "Dashboard",
    controls: [{ name, role: "button", box: [0, 0, 120, 40] }],
  });
  for (const [name, trail] of [
    ["Settings", []],
    ["Privacy", ["Settings"]],
  ]) {
    const proposal = quick(goal, snapshot(name), trail);
    assert.equal(proposal.kind, "choose");
    assert.equal(proposal.index, 0);
  }
});
test("keep literal searches, control lists and read-only requests separate", () => {
  for (const text of [
    "Search this page for privacy controls",
    "help me search this page for privacy controls",
    "Find in page privacy controls",
    "search for privacy controls on this page",
  ])
    assert.deepEqual(
      parse(text),
      { kind: "pageSearch", query: "privacy controls" },
      text,
    );
  for (const text of [
    'Find "privacy controls" on this page',
    "find the exact words privacy controls on this page",
    "find the returns policy on this page",
    "find privacy controls in the text on this page",
  ])
    assert.equal(parse(text)?.kind, "pageSearch", text);
  for (const text of [
    "Where are the privacy controls on this page?",
    "Help me find privacy controls on this page without clicking",
    "Find privacy controls on this page, but don't open anything",
  ])
    assert.deepEqual(parse(text), { kind: "readPage", question: text }, text);
  for (const text of [
    "find controls on this page",
    "show me the buttons on this page",
    "list the links on this page",
  ])
    assert.equal(parse(text)?.kind, "controls", text);
});
test("unscoped desktop, inbox, research and sensitive requests are never promoted to browser navigation", () => {
  for (const text of [
    "Help me find privacy controls",
    "Help me find my system settings",
    "Find the menu in my desktop app",
    "find the download button on this page",
    "find privacy controls on Wikipedia",
    "Help me find invoices in my inbox",
    "look up privacy settings online",
  ])
    for (const state of [{}, { browser: true }])
      assert.notEqual(parse(text, state)?.kind, "plan", text);
  assert.deepEqual(parse("help me find receipts in Gmail"), {
    kind: "mail",
    query: "receipts",
  });
  assert.equal(parse("click the Privacy button on this page").kind, "interact");
});

test("exploring a website for information is an explicit scope", () => {
  for (const [text, goal] of [
    ["Help me find opening hours on this site", "find opening hours"],
    [
      "Use this website to find when the gallery opens",
      "find when the gallery opens",
    ],
    [
      "On this website, locate the visitor information",
      "find visitor information",
    ],
    [
      "Find out when the museum closes on the current site",
      "find when the museum closes",
    ],
  ])
    assert.deepEqual(parse(text), { kind: "plan", goal, siteGoal: true }, text);
  for (const text of [
    "Find opening hours on this page",
    "Find opening hours",
    "Help me find receipts in Gmail",
    "Find my email on this site",
    "Click the Hours link on this website",
    "Search the web for opening hours",
    "Help me find opening hours on this site without clicking",
    "Find opening hours on this site and click it",
    "Use this website to find my password",
    "Where are opening hours on this site?",
  ])
    assert.ok(!parse(text)?.siteGoal, text);
  for (const text of [
    'Find "opening hours" on this site',
    "find the exact words opening hours on this website",
    "search for opening hours on this site",
  ])
    assert.equal(parse(text).kind, "pageSearch", text);
});
