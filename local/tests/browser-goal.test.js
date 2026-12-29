"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../live/browser-goal");
const web = require("../live/web-goal");

test("short controls follow-ups are scoped to an active browser conversation", () => {
  assert.equal(parse("show controls"), undefined);
  for (const q of [
    "show controls",
    "list the visible buttons",
    "show me the links",
  ])
    assert.equal(parse(q, { browser: true }).kind, "controls");
  assert.equal(parse("show me what is on this page").kind, "readPage");
});

test("Gmail clarification preserves the sender, simple topic, date or new explicit filter", () => {
  assert.equal(parse("Search my inbox").kind, "mailClarify");
  const state = { clarifying: true };
  for (const [s, query] of [
    ["Search Gmail for unread", "is:unread"],
    ["unread", "is:unread"],
    ["from Pat", "from:Pat"],
    ["travel confirmations", "travel confirmations"],
    ["with attachments", "has:attachment"],
  ])
    assert.deepEqual(parse(s, state), { kind: "mail", query }, s);
  assert.match(
    parse("last week", state).query,
    /after:\d{4}\/\d{2}\/\d{2} before:/,
  );
});
test("fresh requests escape a pending Gmail clarification", () => {
  for (const [s, kind] of [
    ["summarize this page", "readPage"],
    ["research Bluetooth headphones", "webSearch"],
    ["search Wikipedia for hiking", "siteSearch"],
    ["look up how to open Chrome history", "procedure"],
    ["open a new tab", "navigate"],
    ["search this page for pricing", "pageSearch"],
    ["click Settings button", "interact"],
    ["show page controls", "controls"],
  ]) {
    assert.equal(parse(s, { clarifying: true })?.kind, kind, s);
  }
  for (const s of [
    "launch Calculator",
    "change volume",
    "remember this",
    "search my files for notes",
    "read the clipboard",
    "stop",
    "what is on this page",
    "translate this page",
  ]) {
    assert.notEqual(parse(s, { clarifying: true })?.kind, "mail", s);
  }
});
test("explicit help requests use fixed Gmail documentation, mailbox searches still go to Gmail", () => {
  for (const s of [
    "look up Gmail search operators",
    "look up Gmail search operators attachments",
    "find Gmail search operators for attachments",
    "search online for Gmail search operators",
    "look up how to search Gmail for attachments",
    "research Gmail keyboard shortcuts",
  ]) {
    for (const state of [
      {},
      { clarifying: true },
      { mail: { query: "is:unread" } },
    ]) {
      const route = parse(s, state);
      assert.equal(route.kind, "webSearch", s);
      assert.equal(
        route.query,
        s.includes("keyboard")
          ? "Gmail keyboard shortcuts"
          : "Gmail search operators attachments",
      );
    }
  }
  for (const s of [
    "look up unread emails in Gmail",
    "search Gmail for unread",
    "find emails in my inbox from Pat",
    "find emails with attachments",
    "search Gmail for search operators",
  ]) {
    assert.equal(parse(s).kind, "mail", s);
  }
});
test("public summaries search only the named topic, without opening a result", () => {
  for (const s of [
    "search the web for Arch Linux and summarize the results",
    "search online for Arch Linux, then summarise the search results.",
    "research Arch Linux and show me the sources",
  ]) {
    assert.deepEqual(parse(s), {
      kind: "webSearch",
      query: "Arch Linux",
      confirm: false,
    });
  }
  assert.deepEqual(parse("Find the official website for Arch Linux"), {
    kind: "webSearch",
    query: "Arch Linux",
    confirm: true,
  });
});
test("source review and follow-up remain separate from public search terms", () => {
  for (const s of [
    "search the web for Arch Linux and open the official website",
    "search the internet for Arch Linux then open the top result",
    "research Arch Linux and show me the first article",
  ]) {
    const result = parse(s);
    assert.equal(result.kind, "webSearch", s);
    assert.equal(result.query, "Arch Linux");
    assert.equal(result.visit, true);
    assert.equal(result.index, 0);
    assert.equal(result.after, undefined);
  }
  const result = parse(
    "Search the web for Arch Linux and open the second link then tell me how the package manager works",
  );
  assert.equal(result.index, 1);
  assert.equal(result.query, "Arch Linux");
  assert.deepEqual(result.after, {
    kind: "readPage",
    question: "tell me how the package manager works",
  });
  assert.equal(
    parse("Look up Arch Linux and summarize the first result").after.kind,
    "readPage",
  );
});
test("field names never authorize or become part of a search", () => {
  assert.deepEqual(
    parse("Look up trail maps and put the result URL in the website field"),
    {
      kind: "researchFill",
      query: "trail maps",
      label: "website",
      confirm: true,
    },
  );
  assert.deepEqual(
    parse(
      "Search the web for Arch Linux and type the first link in the Project field",
    ),
    {
      kind: "researchFill",
      query: "Arch Linux",
      label: "Project",
      confirm: false,
    },
  );
});
test("unsupported action suffixes and private topics are never sent as public queries", () => {
  for (const s of [
    "search the web for Arch Linux then tell me how to install it",
    "search the web for Arch Linux and open another program",
    "research Arch Linux and click the buy button",
    "search online for my email and open the first link",
    "search the web for Arch Linux and open the first source then send a message",
    "look up my project and insert the link in the URL field",
  ]) {
    assert.deepEqual(web.parse(s), { kind: "publicClarify" }, s);
    assert.deepEqual(parse(s), { kind: "publicClarify" }, s);
  }
  assert.equal(
    parse("search the web for music and art").query,
    "music and art",
  );
});

test("Gmail search alone never chooses a message, even for latest", () => {
  for (const text of [
    "Find the latest email from Pat",
    "Find my last email from Pat",
    "Find the most recent email in my inbox from Pat",
  ])
    assert.deepEqual(parse(text), { kind: "mail", query: "from:Pat" });
  assert.deepEqual(parse('Search Gmail for "open and summarize it"'), {
    kind: "mail",
    query: '"open and summarize it"',
  });
  assert.deepEqual(parse("Find something in my email about receipts"), {
    kind: "mail",
    query: "receipts",
  });
});
test("explicit result requests stay separate from the Gmail query", () => {
  for (const [text, query, index, after] of [
    [
      "Find the latest email from Pat and summarize it",
      "from:Pat",
      0,
      { kind: "readPage" },
    ],
    [
      "Find the last unread email from Pat and tell me the amount",
      "from:Pat is:unread",
      0,
      { kind: "readPage", question: "tell me the amount" },
    ],
    [
      "Find unread emails from Pat and open the second one",
      "from:Pat is:unread",
      1,
      null,
    ],
    [
      "Search my email for receipts then read the third result",
      "receipts",
      2,
      { kind: "readPage" },
    ],
    ["Search Gmail for the latest receipt and open it", "receipt", 0, null],
  ])
    assert.deepEqual(parse(text), { kind: "mail", query, index, after }, text);
});
test("Gmail follow-ups require a mailbox context and preserve corrections", () => {
  const state = { mail: { query: "from:Pat is:unread" } };
  for (const [text, index, after] of [
    ["open the first result", 0, null],
    ["what does the first one say?", 0, { kind: "readPage" }],
    ["summarize the second email", 1, { kind: "readPage" }],
    ["open the third one and read it", 2, { kind: "readPage" }],
  ]) {
    assert.notEqual(parse(text)?.kind, "row");
    assert.deepEqual(parse(text, state), { kind: "row", index, after }, text);
  }
  assert.deepEqual(parse("No, from Riley instead", state), {
    kind: "mail",
    query: "is:unread from:Riley",
  });
  for (const text of [
    "Find emails from Pat and summarize it then send it",
    "Find emails from Pat and delete the first one",
    "Find emails from Pat and open the sixth one",
  ])
    assert.equal(parse(text, state), undefined, text);
});

test("browser prefixes stay out of keywords, implicit public searches require confirmation", () => {
  for (const text of [
    "Open Google Chrome and search for GitHub",
    "Launch Chrome, then look for GitHub.",
    "Use the browser to search for GitHub",
  ])
    assert.deepEqual(
      parse(text),
      { kind: "webSearch", query: "GitHub", confirm: true },
      text,
    );
  assert.deepEqual(parse("use Chrome to research Hyprland gestures"), {
    kind: "webSearch",
    query: "Hyprland gestures",
    confirm: false,
  });
  for (const text of [
    "go to Wikipedia and look up the M1 Max",
    "Visit Wikipedia, then search for the M1 Max.",
    "Open Chrome and search Wikipedia for the M1 Max",
  ])
    assert.deepEqual(
      parse(text),
      {
        kind: "siteSearch",
        site: "wikipedia",
        query: "the M1 Max",
        url: "https://en.wikipedia.org/wiki/Special:Search?search=the%20M1%20Max",
      },
      text,
    );
});
test("private mailbox requests handle Chrome and Gmail wording without public lookup", () => {
  assert.equal(
    parse("Open Chrome and find something in my email").kind,
    "mailClarify",
  );
  assert.deepEqual(parse("open gmail and find the last email from Pat"), {
    kind: "mail",
    query: "from:Pat",
  });
  for (const text of [
    "Where is the tracking number in my email?",
    "Where can I find my tracking number in Gmail?",
    "How do I find the tracking number in my inbox?",
  ])
    assert.deepEqual(
      parse(text),
      { kind: "mail", query: "tracking number" },
      text,
    );
  const current = parse("find Gmail invoices from this month");
  assert.equal(current.kind, "mail");
  assert.match(
    current.query,
    /^after:\d{4}\/\d{2}\/01 before:\d{4}\/\d{2}\/01 invoices$/,
  );
  for (const text of [
    "Go to Wikipedia and look up my inbox",
    "Open Chrome and search for my password",
    "Open GitHub and search for receipts",
    "Use Chrome to research my tracking number",
    "Open Chrome and search for " + ["user", "example.com"].join("@"),
    "Open Google and search for the page and tell me the password",
    "Go to Wikipedia and search for Linux and open the first link",
    "Search Google for my private documents",
  ]) {
    assert.deepEqual(parse(text), { kind: "publicClarify" }, text);
  }
});
test("questions and reviewed navigation on the current page remain local", () => {
  const question = "where is the returns policy on this site";
  assert.deepEqual(parse(question), { kind: "readPage", question });
  for (const text of [
    "look at chrome and tell me what i need to do next",
    "Review the browser and explain what i need to do next",
  ])
    assert.deepEqual(
      parse(text),
      { kind: "readPage", question: "what i need to do next" },
      text,
    );
  for (const text of [
    "look on this page for the documentation and open it",
    "find the documentation on this page then click it",
    "Use Chrome to look on this page for the documentation and open it",
  ])
    assert.deepEqual(
      parse(text),
      { kind: "plan", goal: "open the documentation" },
      text,
    );
  assert.equal(
    parse("look on this page for the documentation").kind,
    "pageSearch",
  );
});
test("a second field or a save is never typed into the first field", () => {
  const { parse } = require("../live/browser-goal");
  for (const s of [
    "Set the pickup window to Evening and the floor to 3, and save it.",
    "Set the pickup window to Evening and save",
    "Fill the name field with Jo and the city field with Leeds",
  ])
    assert.notEqual(parse(s)?.kind, "interact", s);
  assert.equal(parse('Set the title field to "Evening and the floor to 3"')?.literal, "Evening and the floor to 3");
  assert.equal(parse("Fill the title field with salt and pepper")?.literal, "salt and pepper");
});
