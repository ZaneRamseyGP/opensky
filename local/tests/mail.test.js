"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse, url } = require("../live/mail");
const now = new Date(2026, 0, 1, 10);
function search(text, query) {
  assert.deepEqual(parse(text, "", now), { kind: "search", query }, text);
}
function refine(text, prior, query) {
  assert.deepEqual(parse(text, prior, now), { kind: "refine", query }, text);
}
test("explicit mailbox searches work with either order, speech and mail questions", () => {
  for (const text of [
    "search inside my email for receipts",
    "Open Sky, could you please search inside of my e-mail for receipts?",
    "look in my G Mail for receipts, please.",
    "look for receipts in my inbox",
    "find receipts in my Gmail inbox",
    "search for receipts in my email",
    "Gmail search receipts",
    "search my mailbox for receipts",
    "search Google Mail for receipts",
    "Open my Gmail and search for receipts",
    "go into my email and look for receipts",
    "in Gmail, search for receipts",
  ])
    search(text, "receipts");
  for (const text of [
    "did Alice email me?",
    "has Alice sent me an email?",
    "do I have any emails from Alice?",
    "did I get an email from Alice?",
    "are there any messages in Gmail from Alice?",
    "search my email for a message from Alice",
    "search through my emails for something from Alice",
    "look for messages from Alice in my mail",
    "find the latest email from Alice",
    "do I have anything in my inbox from Alice?",
    "what's in my email from Alice?",
    "show me emails sent to me by Alice",
  ])
    search(text, "from:Alice");
  search("find emails to Lee", "to:Lee");
  search("find email from Jane Doe about invoices", 'from:"Jane Doe" invoices');
  search("check my inbox for invoices from Jane", "from:Jane invoices");
  search(
    "find email from jane at example dot org",
    "from:jane@" + "example.org",
  );
  search("find emails from José García", 'from:"José García"');
});
test("status, subject and attachment filters can combine with senders", () => {
  search("show unread emails from Pat", "from:Pat is:unread");
  search(
    "find emails with the subject project update",
    'subject:"project update"',
  );
  search(
    "search Gmail for subjects containing tax return",
    'subject:"tax return"',
  );
  search(
    "find emails from Riley with subject Spring trip",
    'from:Riley subject:"Spring trip"',
  );
  search(
    "find unread emails from Bob with attachments",
    "from:Bob has:attachment is:unread",
  );
  search("show mail with PDF attachments", "filename:pdf");
  search("find emails without attachments", "-has:attachment");
  search("find starred emails", "is:starred");
  search('search my email for "last week"', '"last week"');
});
test("relative periods use local calendar boundaries and date operators stay explicit", () => {
  search(
    "find emails from Sam yesterday",
    "from:Sam after:2025/12/31 before:2026/01/01",
  );
  search("show my emails from today", "after:2026/01/01 before:2026/01/02");
  search("show mail from last week", "after:2025/12/22 before:2025/12/29");
  search("show mail from last month", "after:2025/12/01 before:2026/01/01");
  search("show emails from the last seven days", "newer_than:7d");
  search("show emails from Pat in the past 2 weeks", "from:Pat newer_than:14d");
  search("find emails older than 3 months", "older_than:3m");
  search(
    "find emails since 2023-10-01 before 2024-03-01",
    "after:2023/10/01 before:2024/03/01",
  );
  search(
    "find emails from Alice on 2024/02/29",
    "from:Alice after:2024/02/29 before:2024/03/01",
  );
  search("find emails after April 15, 2025", "after:2025/04/15");
});
test("explicit Gmail operators survive without reinterpretation", () => {
  for (const query of [
    'from:sam subject:"dinner plans" is:unread',
    "{from:alice from:bob} filename:pdf",
    "label:work -has:attachment after:2025/04/01",
    "subject:(receipt OR invoice) newer_than:2m",
    "in:archive is:starred",
    "filename:report.pdf",
  ])
    search("Search Gmail for " + query, query);
});
test("refinements replace specific filters and preserve the remaining terms", () => {
  refine("only unread", "from:Lee report", "from:Lee report is:unread");
  refine("just the unread ones", "is:read from:Lee", "from:Lee is:unread");
  refine("with attachments", "from:Lee", "from:Lee has:attachment");
  refine("only those with attachments", "from:Lee", "from:Lee has:attachment");
  refine("from Pat instead", 'from:"Jane Doe" is:unread', "is:unread from:Pat");
  refine("no, from Pat", "from:Lee", "from:Pat");
  refine("I meant Sam", "from:Lee", "from:Sam");
  refine(
    "what about yesterday?",
    "from:Lee newer_than:7d",
    "from:Lee after:2025/12/31 before:2026/01/01",
  );
  refine(
    "subject quarterly plan",
    'from:Lee subject:"old subject"',
    'from:Lee subject:"quarterly plan"',
  );
  assert.equal(parse("from Pat", "{from:Lee from:Sam}").kind, "clarify");
  assert.equal(parse("from Pat"), null);
  assert.equal(parse("only unread"), null);
  assert.deepEqual(parse("search Gmail for receipts", "from:Lee"), {
    kind: "search",
    query: "receipts",
  });
});
test("missing, invalid and ambiguous search terms ask instead of guessing", () => {
  for (const text of [
    "search inside my email",
    "search within email",
    "search Gmail for",
    "find emails from",
    "find emails from her",
    "find email from my boss",
    "what did the email from Alex say?",
    "find emails from Jim or Pat",
    "find emails last Thursday",
    "find emails from seven days ago",
    "find emails after 2025-02-29",
    "find emails before April 15",
    "search Gmail for from:",
    "find emails from March",
    'search Gmail for "unclosed',
    "search Gmail for " + "x".repeat(513),
  ]) {
    const answer = parse(text);
    assert.equal(answer?.kind, "clarify", text);
    assert.ok(answer.text && !answer.query);
  }
});
test("no composition, message changes, unrelated questions or ordinary web searches", () => {
  for (const text of [
    "open Gmail",
    "show my inbox",
    "check my email",
    "open a blank email draft",
    "email Bob about lunch",
    "send an email to Alex",
    "delete emails from Bob",
    "find unread emails and delete them",
    "forward mail from Pat",
    "reply to that email",
    "change my email settings",
    "find Gmail settings",
    "what is my email address?",
    "find my Gmail app",
    "search the web for emails from Bob",
    "search for Gmail alternatives",
    "search for email marketing strategies",
    "google gmail login",
    "search for tickets",
    "look for invoices",
    "find messages from Sam",
    "what is Gmail?",
    "search my email for receipts and open the first one",
    "search Gmail for receipts\nnext",
    "search my email for \u202eabc",
    null,
    {},
  ]) {
    assert.equal(parse(text, "from:Lee"), null, String(text));
  }
});
test("URL always targets the fixed Gmail search fragment and encodes one complete query", () => {
  for (const query of [
    "from:one+two@" + 'example.org subject:"q&a"',
    "/../?a=b#compose&to=x",
    "https://example.invalid/%2F?x=a+b",
    "नमस्ते + café",
    "O'Connor *(Jan)",
  ]) {
    const result = url(query);
    assert.match(
      result,
      /^https:\/\/mail\.google\.com\/mail\/#search\/[a-zA-Z0-9._~%-]+$/,
    );
    const target = new URL(result);
    assert.equal(target.origin, "https://mail.google.com");
    assert.equal(target.pathname, "/mail/");
    assert.equal(target.search, "");
    assert.equal(
      decodeURIComponent(target.hash.slice("#search/".length)),
      query,
    );
  }
  for (const text of [
    "",
    "   ",
    null,
    {},
    [],
    "a\nb",
    "\0",
    "\u202eabc",
    "\ud800",
    "x".repeat(513),
  ])
    assert.throws(() => url(text), TypeError);
});

test("natural sender, recency and unread filters keep search terms separate", () => {
  for (const text of [
    "Find the latest unread message from Pat in my email",
    "Find the last unread email from Pat",
    "Find my newest unread email in Gmail from Pat",
    "Find unread emails from Pat",
  ])
    search(text, "from:Pat is:unread");
  search("find a message from Pat in Gmail", "from:Pat");
  search("find my last receipt in my mailbox", "receipt");
  search("help me find that email with my receipt", "receipt");
  search("check if I got an email about receipts", "receipts");
  search(
    "search my email for the last week",
    "after:2025/12/22 before:2025/12/29",
  );
  search('search Gmail for "the latest invoice"', '"the latest invoice"');
});
test("sender corrections retain existing filters after repeated refinements", () => {
  refine("narrow it to unread", "from:Pat", "from:Pat is:unread");
  refine("I meant Riley", "from:Pat is:unread", "is:unread from:Riley");
  refine("I meant Pat", "is:unread from:Riley", "is:unread from:Pat");
  assert.equal(parse("I meant Pat", "receipts is:unread", now), null);
});
