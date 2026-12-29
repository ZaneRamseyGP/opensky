"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../live/scan-goal");

test("scans default to finding a visible label, never an inferred click", () => {
  for (const [q, label, role, direction = "pageDown"] of [
    ["scroll down until you find the Privacy button", "Privacy", "button"],
    ["scan this page for Shipping details", "Shipping details"],
    ["scroll until you see Delivery options", "Delivery options"],
    [
      "look further down this page for the Delivery options link",
      "Delivery options",
      "link",
    ],
    ['Please scroll up until you see the "FAQ" link.', "FAQ", "link", "pageUp"],
    [
      "Can you scan up the current page for Returns?",
      "Returns",
      undefined,
      "pageUp",
    ],
    ["Scroll down this page until you can see Documentation", "Documentation"],
    ["look farther up for the Help button", "Help", "button", "pageUp"],
    [
      "scroll up until you find the Start here button",
      "Start here",
      "button",
      "pageUp",
    ],
  ])
    assert.deepEqual(
      parse(q),
      { kind: "scan", label, action: "find", ...(role && { role }), direction },
      q,
    );
});
test("only an explicit click yields a proposal for review", () => {
  for (const [q, label, role, direction = "pageDown"] of [
    [
      "scroll up and click the Shipping details link",
      "Shipping details",
      "link",
      "pageUp",
    ],
    ["scroll down until you see Refunds and click it", "Refunds"],
    [
      "Scan this page for the Returns button, then click it.",
      "Returns",
      "button",
    ],
    [
      "Could you scroll down and then click on the Privacy button?",
      "Privacy",
      "button",
    ],
  ])
    assert.deepEqual(
      parse(q),
      {
        kind: "scan",
        label,
        action: "click",
        ...(role && { role }),
        direction,
      },
      q,
    );
});
test("plain commands, other applications and page find stay with existing handlers", () => {
  for (const q of [
    null,
    {},
    false,
    "scroll down",
    "scroll down one page",
    "press PageDown",
    "search this page for Privacy",
    "search through this page for Privacy",
    "find Privacy on this page",
    "click the Help link",
    "scan a document",
    "scan the QR code",
    "open Chrome and scan this page for FAQ",
    "scroll down in my terminal until you see Help",
    "look further down in the desktop app for Privacy",
    "scroll up in my inbox until you see Receipts",
    "launch Chrome",
    "scroll up then press Tab",
  ])
    assert.equal(parse(q), undefined, q);
});
test("unsupported or ambiguous scans never produce partial instructions", () => {
  for (const q of [
    "scan this page",
    "scan this page for the button",
    "scan this page for https://example.org",
    "scan this page for FAQ and click Help",
    "scan this page for FAQ and click it then press Tab",
    "scroll down until you see FAQ and open it",
    "scroll up and click Help and click it",
    "scan this page for Privacy or Help",
    "scroll left until you see Privacy",
    "scroll down until you find the Name field",
    "scan this page for Help\nclick Submit",
    "scan this page for " + "a".repeat(81),
  ])
    assert.deepEqual(parse(q), { kind: "scanClarify" }, q);
});
