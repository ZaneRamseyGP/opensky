"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../live/browser-commands");

test("explicit public HTTPS addresses retain path, case, parameters and fragment", () => {
  for (const [text, url] of [
    ["Open Example.COM", "https://example.com/"],
    ["Go to example.com.", "https://example.com/"],
    [
      "Open Sky, please visit docs.example.org/a/B?q=One%20Two&n=1#Part2",
      "https://docs.example.org/a/B?q=One%20Two&n=1#Part2",
    ],
    [
      "take me to https://www.example.co.uk:443/Guide/",
      "https://www.example.co.uk/Guide/",
    ],
    [
      "could you navigate to example.dev/help in my browser",
      "https://example.dev/help",
    ],
    ["open https://host.ai/docs/index.html", "https://host.ai/docs/index.html"],
  ])
    assert.deepEqual(parse(text), { kind: "openURL", url }, text);
});
test("URLs reject local, private, IP-like, non-HTTPS and ambiguous destinations", () => {
  for (const value of [
    "http://example.com",
    "ftp://example.com",
    "//example.com",
    "javascript:alert(1)",
    "file:///tmp/a",
    "chrome://settings",
    "data:text/plain,ok",
    "https://localhost",
    "example.localhost",
    "example.local",
    "router.home.arpa",
    "demo.invalid",
    "internal",
    "host.corp",
    "127.0.0.1",
    "[::1]",
    "[2606:4700::1111]",
    "8.8.8.8",
    "127.1",
    "0x7f000001",
    "2130706433",
    "x.127.0.0.1.nip.io",
    "localtest.me",
    "foo.lvh.me",
    "example.com:22",
    "https://example.com:80/path",
    "https://example.com:4443",
    "https://name:" + "pass@" + "example.com",
    "https://example.com@" + "other.net",
    "https://example.com\\evil",
    "https://example.com/%0Aenter",
    "https://example.com/%zz",
    "https://%65xample.com",
    "https://xn--test-q3a.org",
    "xn--e.com",
    "münich.de",
    "https://.example.org",
    "bad..example.com",
    "-fail.com",
    "x-.com",
    "a".repeat(64) + ".org",
    "https://example.com./",
    "../notes.md",
    "notes.md",
    "setup.sh",
    "report.pdf",
    "data.zip",
    "example.com and close the tab",
    "example.com\nopen foo.com",
  ])
    assert.equal(parse("open " + value), null, value);
  assert.equal(parse("example.org"), null);
});
test("local page search stays distinct from public searches with literal queries", () => {
  for (const text of [
    "find C++ #4 on this page",
    "search this page for C++ #4",
    "find in page C++ #4",
    "look for C++ #4 in the current tab",
    "locate C++ #4 on the page.",
    "search for C++ #4 within this website",
  ]) {
    assert.deepEqual(
      parse(text),
      { kind: "pageSearch", query: "C++ #4" },
      text,
    );
  }
  for (const text of [
    "search the web for C++ #4",
    "look up C++ #4 online",
    "web search: C++ #4",
    "find C++ #4 on the internet",
    "search online for C++ #4",
  ]) {
    assert.deepEqual(parse(text), { kind: "webSearch", query: "C++ #4" }, text);
  }
  assert.deepEqual(parse("Search this page for Café  Déjà Vu?"), {
    kind: "pageSearch",
    query: "Café  Déjà Vu?",
  });
});
test("site search has one encoded query and an allowlisted, constant destination", () => {
  const query = 'C++ & C#? 50% "東京" + foo/bar';
  for (const [pattern, site, base] of [
    ["Search Google for X", "google", "https://www.google.com/search?q="],
    ["Google X", "google", "https://www.google.com/search?q="],
    [
      "Find X on YouTube",
      "youtube",
      "https://www.youtube.com/results?search_query=",
    ],
    [
      "Search YouTube: X",
      "youtube",
      "https://www.youtube.com/results?search_query=",
    ],
    [
      "Search You Tube for X",
      "youtube",
      "https://www.youtube.com/results?search_query=",
    ],
    ["Can you search Git Hub for X", "github", "https://github.com/search?q="],
    [
      "Look up X on Wikipedia",
      "wikipedia",
      "https://en.wikipedia.org/wiki/Special:Search?search=",
    ],
    [
      "Search Google Maps for X",
      "maps",
      "https://www.google.com/maps/search/?api=1&query=",
    ],
    [
      "Find X in Maps",
      "maps",
      "https://www.google.com/maps/search/?api=1&query=",
    ],
    ["Amazon search for X", "amazon", "https://www.amazon.com/s?k="],
  ]) {
    const text = pattern.replace("X", query);
    const result = parse(text);
    assert.deepEqual(
      result,
      {
        kind: "siteSearch",
        site,
        query,
        url: base + encodeURIComponent(query),
      },
      text,
    );
    assert.equal(new URL(result.url).hash, "");
  }
});
test("single navigation steps are fully anchored and never include typed content", () => {
  for (const [action, examples] of Object.entries({
    back: ["go back", "Go back one page.", "take me back"],
    forward: ["go forward", "navigate forward"],
    reload: ["reload", "refresh this page", "please refresh the tab"],
    newTab: ["open a new tab", "new tab", "open another tab"],
    nextTab: ["switch to the next tab", "next tab"],
    previousTab: ["previous tab", "go back to the previous tab"],
    closeTab: ["close this tab", "close the current tab"],
    reopenTab: [
      "reopen the last closed tab",
      "restore closed tab",
      "undo close tab",
    ],
    zoomIn: ["zoom in", "zoom in on this page"],
    zoomOut: ["zoom out"],
    resetZoom: ["reset zoom", "zoom to 100%"],
    top: ["scroll to the top", "go to the top of this page", "go to top"],
    bottom: ["scroll down to the bottom", "jump to the bottom of the page"],
  })) {
    for (const text of examples)
      assert.deepEqual(parse(text), { kind: "navigate", action }, text);
  }
});
test("page summaries, specific questions and controls have separate routes", () => {
  for (const text of [
    "summarize this page",
    "read this page",
    "describe this webpage",
    "Please explain the current tab.",
    "what does this page say?",
    "give me a quick summary of this page",
    "what's on this page?",
  ])
    assert.deepEqual(parse(text), { kind: "readPage" }, text);
  for (const question of [
    "what does this page say about GPUs?",
    "Which price is lowest on this page?",
    "Is there a return policy on this website?",
    "Read this page and tell me the main point",
  ])
    assert.deepEqual(parse(question), { kind: "readPage", question }, question);
  for (const text of [
    "show controls on this page",
    "show me all the buttons on the current page",
    "what can I click on this page?",
    "show this page’s controls",
    "list links on the page",
  ])
    assert.deepEqual(parse(text), { kind: "controls" }, text);
});
test("never infer a public search from generic, private, mailbox, or file requests", () => {
  for (const text of [
    "search for invoices",
    "find Alice",
    "look up my doctor",
    "look up pizza",
    "find something in Chrome",
    "search Gmail for travel",
    "search my email for Alice",
    "search for Bob in my inbox",
    "search for Bob in my G mail",
    "search Google Mail for Pat",
    "open https://mail.google.com/mail/",
    "open gmail.com",
    "search Google Docs for my notes",
    "search Google Drive for receipts",
    "search Google Maps",
    "search my files for receipts",
    "search my account for receipts on Google",
    "search my contacts for Bob online",
    "go to the last tab",
    "search for test in my documents",
    "search for notes in Downloads",
    "compose a new message",
    "send the email",
    "send a message",
    "Google Chrome",
    "open Chrome",
    "show controls",
    "go back to work",
    "forward this message",
    "close all tabs",
    "find on this page",
    "search google for",
    "search the web for",
    "search for it online",
    "search this page for",
    "search amazon for this",
    "how can I close this tab in Chrome?",
    "summarize my document",
  ])
    assert.equal(parse(text), null, text);
});
test("untrusted combinations, invisible characters and excessive input are not commands", () => {
  for (const text of [
    "go back then close this tab",
    "open example.com; click Save",
    "search google for X and send it",
    "search this page for X then press Enter",
    "search the web for X, then type hello",
    "search Google for X && open example.net",
    "search YouTube for X; start it",
    "read this page and click buy",
    "search this page for \u2066hello",
    "search the web for a\nb",
    "search Github for foo\u0000bar",
    "search Google for \ud800",
    "search google for " + "x".repeat(513),
    "open " + "x".repeat(2000),
    "",
    null,
    {},
    ["go back"],
  ])
    assert.equal(parse(text), null, String(text));
});
