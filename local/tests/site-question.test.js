"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../live/browser-goal");
const { Task } = require("../live/task");

test("current-site fact requests preserve the user's subject and qualifiers", () => {
  for (const [text, subject] of [
    [
      "According to this site, how old is the building?",
      "how old is the building",
    ],
    [
      "When does the west gate close on Saturdays on this website?",
      "When does the west gate close on Saturdays",
    ],
    [
      "Can you tell me who designed the tower using the current site?",
      "who designed the tower",
    ],
    [
      "Could you look around this website and tell me what the fare is?",
      "what the fare is",
    ],
    [
      "Find out from the current website which teams qualified",
      "which teams qualified",
    ],
    ["How far is the walk? Take a look at this site.", "How far is the walk"],
    [
      "I wonder when the summer season begins. Could you check this website?",
      "when the summer season begins",
    ],
    [
      "Does this site say how many seats are upstairs?",
      "how many seats are upstairs",
    ],
    [
      "Use the current website to see how often the shuttle runs",
      "how often the shuttle runs",
    ],
    ["What time does it open on this site?", "What time does it open"],
    [
      "Which bus runs on Sundays? See if this site says.",
      "Which bus runs on Sundays",
    ],
    [
      "Look through this website for the length of the east path",
      "length of the east path",
    ],
    [
      "Where was the ship built according to this website?",
      "Where was the ship built",
    ],
  ]) {
    const intent = { kind: "plan", siteGoal: true, goal: "find " + subject };
    assert.deepEqual(parse(text), intent, text);
    assert.deepEqual(
      new Task().route(text),
      { type: "operator", intent },
      text,
    );
  }
});
test("literal searches, read-only and control requests retain their own scope", () => {
  for (const [text, kind] of [
    ["What time does the show begin on this page?", "readPage"],
    ["Where is the artist directory on this site?", "readPage"],
    ["Check this site and tell me when it opens", "readPage"],
    ["Find the exact words first departure on this website", "pageSearch"],
    ['Find "ticket price" on this site', "pageSearch"],
    ["Search for local trains on this site", "pageSearch"],
    ["Find privacy controls on this website", "plan"],
  ]) {
    const intent = parse(text);
    assert.equal(intent?.kind, kind, text);
    assert.ok(!intent.siteGoal, text);
  }
});
test("no new exploration for vague, private, compound, procedural or constrained requests", () => {
  for (const text of [
    "What time does it open?",
    "What is it on this website?",
    "Who are you on this website?",
    "When did the last ｍessage arrive on this website?",
    "How tall is it on their website?",
    "Can you tell me when it begins from the site?",
    "On this website, where is the refund policy?",
    "What does this page say on this site?",
    "How do I open an account on this site?",
    "What can I click on this website?",
    "What is the exact phrase on this site?",
    "What is my medical balance according to this site?",
    "When did the last email arrive on this site?",
    "What is his phone number on this website?",
    "How many messages are unread? Check this website.",
    "When does it open? Check this site and send it to me.",
    "What time does it open on this site without clicking?",
    "What time does it open? Do not check this site.",
    "What time does it open on this site and book two seats?",
    "When does it close on this website if possible?",
    "What time does it open on this website? Search online.",
    "Which tab should I select on this site?",
    "How much does it cost on this site or the current website?",
    'Look through this site for "all fares"',
    "When does it open on this site\npress Return",
  ]) {
    const intent = parse(text);
    assert.ok(!intent?.siteGoal, text);
    assert.ok(
      !["webSearch", "siteSearch", "openURL"].includes(intent?.kind),
      text,
    );
  }
  for (const state of [
    { part: true },
    { private: true },
    { mail: {} },
    { clarifying: true },
    { suspended: { target: { app: true } } },
  ])
    assert.ok(
      !parse("When does the show begin on this site?", state)?.siteGoal,
    );
});
