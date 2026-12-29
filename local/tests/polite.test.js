"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { polite } = require("../live/polite");
test("one clear, direct polite request retains case and labels", () => {
  for (const [original, expected] of [
    ["Could you click the Preferences button?", "click the Preferences button"],
    ["Can you please right-click Settings?", "right-click Settings"],
    ["  Would you, please, press Ctrl+F? ", "press Ctrl+F"],
    ["Will you open Calculator?", "open Calculator"],
    [
      "Could you click the Settings button, please?",
      "click the Settings button",
    ],
    ["Please click the Title field.", "click the Title field"],
    ["PLEASE scroll down!", "scroll down"],
    [
      "Could you please check the Spelling checkbox?",
      "check the Spelling checkbox",
    ],
    ["Would you uncheck the Alerts check box?", "uncheck the Alerts check box"],
    [
      "Can you choose French in the Language dropdown?",
      "choose French in the Language dropdown",
    ],
    [
      "Please set the Region combo box to East",
      "set the Region combo box to East",
    ],
    [
      "Can you turn off the Notification switch?",
      "turn off the Notification switch",
    ],
    ["Could you click “What’s new?”?", "click “What’s new?”"],
    [
      'Can you type "  How are you?  " into the Filter field?',
      'type "  How are you?  " into the Filter field',
    ],
    [
      'Could you type "What if I click or skip?"?',
      'type "What if I click or skip?"',
    ],
    ["Can you type ‘Open Files?’", "type ‘Open Files?’"],
    [
      "Please fill the Message field with 'Maybe?'?",
      "fill the Message field with 'Maybe?'",
    ],
  ]) {
    assert.equal(polite(original), expected, original);
    assert.equal(polite(expected), expected);
  }
});
test("information, alternatives, mixed intent, conditions and negation remain unchanged", () => {
  for (const raw of [
    "Can you click buttons?",
    "Can you open https://example.com?",
    "Can you click A/B?",
    "Can you click Open or Save?",
    "Can you click “Open” or “Save”?",
    "Can you click Settings and then click Privacy?",
    "Please click Help, then explain it.",
    "Would you click Settings if there is time?",
    "Can you click Save unless the file is locked?",
    "Can you click only when prompted?",
    "Please don't click the checkbox.",
    "Could you not press Enter?",
    "Could you click Cancel instead?",
    "Can you check whether Alerts is on?",
    "Can you check my battery?",
    "Could you check for updates?",
    "Can you show me how to click Preferences?",
    "Can you click the button safely?",
    "Could you maybe click that?",
    "Is it possible to click Preferences?",
    "Could you click Preferences? What happens?",
    "Can you click here without changing anything?",
    "Could you type hello?",
    "Could you type why? into the field?",
    "Please press ?",
    "Can you type “unfinished?",
    'Can you type "yes" or "no"?',
    "Can you click?",
    "Could you click?",
    "Click Preferences?",
    "click Help",
    "Open Files",
    "Please click X\nclick Y",
    "Can you click Help??",
    "Can you click \u202EHelp?",
    "Please click " + "a".repeat(2050),
    undefined,
    null,
    37,
  ])
    assert.equal(polite(raw), raw, String(raw));
});
