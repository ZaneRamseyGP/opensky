"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../live/mail");
const { parse: route } = require("../live/browser-goal");

test("sender checks only route an explicit email or mailbox request to Gmail", () => {
  for (const [input, query] of [
    ["Can you see if Dana sent me an email?", "from:Dana"],
    ["Open Gmail and see if I have anything from Dana", "from:Dana"],
    [
      "Could you please check whether Jean-Luc has emailed me?",
      "from:Jean-Luc",
    ],
    ["See whether O’Neill sent me an e-mail", "from:O’Neill"],
    ["Find out if I got any emails from Sara Chen", 'from:"Sara Chen"'],
    [
      "In my inbox, see if I’ve got any messages from Zoë Noël",
      'from:"Zoë Noël"',
    ],
    [
      "Go to my Gmail inbox, then check if there are any unread messages from Mel",
      "from:Mel is:unread",
    ],
    [
      "Check if I received an email from team+blue" + "@" + "example.org",
      "from:team+blue" + "@" + "example.org",
    ],
    ["Open Google Mail and check whether 阿明 sent me a message", "from:阿明"],
  ]) {
    assert.deepEqual(
      parse(input, "from:Earlier subject:Old"),
      { kind: "search", query },
      input,
    );
    assert.deepEqual(route(input), { kind: "mail", query }, input);
  }
});
test("ambiguous sender questions never become search terms", () => {
  for (const name of [
    "her",
    "them",
    "my boss",
    "my manager",
    "the sender",
    "him or her",
    "Bo or Mo",
    "Bo and Mo",
    "Bo today",
    "Bo after yesterday",
    "Bo on Slack",
    "Bo online",
    "Bo is:starred",
    "from:Bo",
    "Bo; open something",
    "Bo, maybe",
    "Bo if possible",
    "Bo instead",
    "Bo or",
    "Bo / Mo",
    "Bo && Mo",
    "Bo's team",
    "Bo just",
    "Bo has not",
    "Bo hasn't",
    "someone",
    "a friend",
  ]) {
    for (const request of [
      "Check if " + name + " sent me an email",
      "Open Gmail and see if I have anything from " + name,
    ]) {
      assert.ok(!parse(request, "from:Previous")?.query, request);
    }
  }
});
test("no added scope from previous mail, quoted examples, instructions, web search or negation", () => {
  for (const q of [
    "Can you see if Ada sent me a message?",
    "Check if I have anything from Ada",
    "See if Ada sent me a text",
    "Check if I have an email address for Ada",
    "See if Ada sent me an email and reply",
    "Open Gmail and see if I have anything from Ada and delete it",
    "Check if Ada sent me an email and then open it",
    "See if Ada sent me an email, then summarize it",
    "Don't check if Ada sent me an email",
    "Maybe check whether Ada sent me an email",
    "See if Ada didn't send me an email",
    "Use Google to see if Ada sent me an email",
    "Search the web for whether Ada sent me an email",
    "See if I have anything from Ada on Slack",
    "Read aloud ‘see if Ada sent me an email’",
    "Open Gmail and see if I have anything from Ada\nclick the link",
    "See if Ada sent me an email in Outlook",
    "Check if I have emails from Ada in Outlook",
    "Check if I have emails from Ada or search online",
  ])
    assert.ok(!parse(q, "from:Somebody")?.query, q);
});
