"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyse } = require("../live/inbox");

const query = 'from:Lin subject:"Booking update"';
const box = [250, 340, 800, 36];
const title = "Search results - Example account - Gmail";
const pager = "1–2 of 2";
const base = {
  source: "atspi",
  title,
  content: [
    "Gmail",
    "Search mail",
    "Compose",
    "Inbox 9",
    "Search results for " + query,
    pager,
  ].join("\n"),
  controls: [],
};
const row = (name, role = "link") => ({ name, role, box });
const first = row(
  "Unread, Lin, Booking update, Has attachment, Dec 14, Private preview",
);
function hidden(snapshot, expected) {
  const result = analyse(snapshot, query);
  assert.equal(result.state, expected);
  assert.deepEqual(result.rows, []);
  assert.doesNotMatch(result.text, /Booking|Lin|preview|Example account/);
}

test("accessibility rows retain sender and subject without snippets or account details", () => {
  const data = analyse(
    {
      ...base,
      controls: [
        row("Inbox 9"),
        row("Select all", "checkbox"),
        row("Latest conversations", "button"),
        first,
        row("Lin, Booking update, 8:21 AM", "checkbox"),
        row("Lin Travel | Booking update 2 | preview | 10:15 AM", "row"),
      ],
    },
    query,
  );
  assert.equal(data.state, "results");
  assert.deepEqual(data.rows, [
    { text: "Lin — Booking update", box },
    { text: "Lin Travel — Booking update 2", box },
  ]);
  assert.doesNotMatch(
    data.text,
    /Example account|preview|attachment|Select all|Search mail|Inbox 9/i,
  );
  assert.notEqual(data.rows[0].box, box);
});
test("a dated checkbox label can provide text but never a click target", () => {
  const result = analyse(
    { ...base, controls: [row(first.name, "checkbox")] },
    query,
  );
  assert.deepEqual(result.rows, [{ text: "Lin — Booking update" }]);
  const invalid = analyse(
    { ...base, controls: [{ ...first, box: [0, 1, -1, 50] }] },
    query,
  );
  assert.deepEqual(invalid.rows, [{ text: "Lin — Booking update" }]);
});
test("fresh OCR requires the active mailbox, query, search filters and results pager", () => {
  const data = {
    source: "ocr",
    content: [
      "Gmail",
      "Search mail: " + query,
      "Compose",
      "Inbox",
      "Any time",
      "Has attachment",
      "1-3 of 3",
      "Lin  Booking update - Private preview  10:15 AM",
      "Lin Travel | Booking update 2 — Private preview   Dec 14",
      "Lin Booking update 3 - Private preview 2:12 pm",
    ].join("\n"),
    controls: [],
  };
  const result = analyse(data, query);
  assert.equal(result.state, "results");
  assert.deepEqual(result.rows, [
    { text: "Lin — Booking update" },
    { text: "Lin Travel — Booking update 2" },
    { text: "Lin Booking update 3" },
  ]);
  assert.doesNotMatch(result.text, /preview/);
  hidden({ ...data, content: data.content.replace("Any time", "") }, "unknown");
  hidden({ ...data, content: data.content.replace(query, "other") }, "waiting");
});
test("AT-SPI flattened row needs a label, snippet boundary and timestamp", () => {
  const content =
    base.content +
    "\nUnread\nLin\nBooking update\n-\nPrivate preview\n9:00 AM\nOther sender\nSome text\nDec 11";
  const result = analyse({ ...base, content }, query);
  assert.deepEqual(result.rows, [{ text: "Lin — Booking update" }]);
});
test("generic results title only admits direct per-row matches when the field is hidden", () => {
  const data = {
    ...base,
    content: "Search mail\nCompose\nInbox\n" + pager,
    controls: [first, row("Lina, Booking update, 5:12 PM")],
  };
  const result = analyse(data, query);
  assert.deepEqual(result.rows, [{ text: "Lin — Booking update", box }]);
  for (const term of [
    "from:Lin is:unread",
    "from:Lin yesterday",
    "has:attachment",
    "from:Li",
    "subject:Travel",
    "from:Lin OR from:Tom",
  ]) {
    const reply = analyse(data, term);
    assert.equal(reply.state, "unknown");
    assert.deepEqual(reply.rows, []);
  }
});
test("inbox, stale search and transient UI can never contribute rows", () => {
  const data = { ...base, controls: [first] };
  hidden({ ...data, title: "Inbox (21) - Example account - Gmail" }, "waiting");
  hidden(
    { ...data, title: "Search results for Other - Example account - Gmail" },
    "waiting",
  );
  hidden({ ...data, content: "Loading…\n" + base.content }, "waiting");
  hidden({ ...data, content: base.content.replace(query, "other") }, "waiting");
  hidden(
    {
      ...data,
      title: "Gmail",
      content: "Gmail\nSearch mail\nCompose\nInbox 2\n" + query + "\n" + pager,
    },
    "unknown",
  );
  hidden(
    { ...data, content: "Back to search results\n" + base.content },
    "unknown",
  );
  hidden(
    {
      ...data,
      title: "Search results - unrelated",
      content: "Someone mentioned Gmail\n" + query + "\n" + pager,
    },
    "unknown",
  );
});
test("Gmail login and empty state have priority over old thread labels", () => {
  hidden(
    { ...base, title: "Sign in - Google Accounts", controls: [first] },
    "login",
  );
  hidden(
    {
      ...base,
      content: "Choose an account\nto continue to Gmail",
      controls: [first],
    },
    "login",
  );
  hidden(
    {
      ...base,
      content: base.content + "\nNo conversations matched your search.",
      controls: [first],
    },
    "empty",
  );
  hidden(
    { ...base, content: "Search mail\nNo messages matched your search." },
    "unknown",
  );
});
test("leave out hidden characters and rows without a time and cap displayed rows", () => {
  const data = analyse(
    {
      ...base,
      controls: [
        row("Someone, \u202eHidden, 1:22 PM"),
        row("Recent searches"),
        row("Lin, Booking update"),
        row("Lin, Booking update, Dec 1", "button"),
      ],
    },
    query,
  );
  assert.equal(data.state, "results");
  assert.deepEqual(data.rows, []);
  const lots = analyse(
    {
      ...base,
      content: base.content.replace(pager, "1–50 of 530"),
      controls: Array.from({ length: 50 }, (_, i) =>
        row("Lin, Booking update " + i + ", Dec 1"),
      ),
    },
    query,
  );
  assert.equal(lots.rows.length, 5);
  assert.ok(lots.text.length < 1000);
  for (const bad of [
    null,
    {},
    { ...base, source: "unknown" },
    { ...base, content: 1 },
  ])
    hidden(bad, "unknown");
});
test("a sender name in a result row cannot validate all other threads as matches", () => {
  const data = {
    ...base,
    content:
      "Search mail\n" +
      pager +
      "\nLin\nUnrelated | A different subject | Dec 12",
    controls: [first],
  };
  const result = analyse(data, "Lin");
  assert.deepEqual(result.rows, [{ text: "Lin — Booking update", box }]);
  hidden(
    { ...base, content: "Recent searches\n" + base.content, controls: [first] },
    "waiting",
  );
  hidden(
    { ...base, title: "Search results for books - Gmail", controls: [first] },
    "waiting",
  );
});
