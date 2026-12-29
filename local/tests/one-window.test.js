"use strict";
// A request about one window by its text: with no question, with one, and when it has to look.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Work, steps, SOLO, alone, takes } = require("../live/all-text");
const { plan, fits } = require("../live/by-name");
const { days } = require("../live/days-ahead");

const thing = (kind, name, value, more) => ({ kind, name, nth: 1, many: 1, ...(value !== undefined && { value }), ...more });
// A small mail site. "answers" are what the model says, one after the other.
function site(answers = [], { goal = "do it", page = "inbox", sends = "Message sent.", gate, refuse, asks } = {}) {
  const w = { page, form: { To: "", Subject: "", Message: "" }, log: [], asked: [], title: "Post – Inbox - Google Chrome", deleted: false };
  const rows = () => [["Sam Okoro", "Dinner on Saturday?"], ...(w.deleted ? [] : [["City Library", "Your books are due"]])];
  const head = [thing("link", "Inbox"), thing("link", "Settings"), thing("button", "New message")], bar = "[link Inbox] [link Settings] [button New message]";
  const field = (n) => thing("field", n, w.form[n]);
  const pages = {
    inbox: () => ({ lines: [bar, "Inbox", ...rows().map((r) => r.join(" | "))], things: head, words: rows().flat() }),
    mail: () => ({ lines: [bar, "Your books are due", "City Library", "Two books are due on 8 January.", "[button Reply] [button Delete]"], things: [...head, thing("button", "Reply"), thing("button", "Delete")], words: ["City Library"] }),
    settings: () => ({ lines: [bar, "Signature"], things: head, words: [] }),
    write: () => ({ lines: [bar, "New message", ...(w.note ? [w.note] : []), ...Object.keys(w.form).map((n) => `[field ${n} = "${w.form[n]}"]`), "[button Send]"], things: [...head, ...Object.keys(w.form).map(field), thing("button", "Send")], words: [] }),
    sent: () => ({ lines: [bar, sends], things: head, words: [] }),
    sure: () => ({ lines: [bar, "Delete this mail?", "[button Delete] [button Cancel]"], things: [...head, thing("button", "Delete"), thing("button", "Cancel")], words: [] }),
  };
  const now = () => ({ address: "0x1", kind: "page", start: 0, more: false, whole: true, ...pages[w.page](), digest: JSON.stringify(pages[w.page]().lines) });
  const go = { Inbox: "inbox", Settings: "settings", "New message": "write", Reply: "write", "City Library": "mail", "Sam Okoro": "mail" };
  const texts = {
    async ask(what, _, more) {
      if (what === "texts") return { windows: [now()] };
      const was = now().digest;
      if (what === "press") {
        if (!more.text && !now().things.some((t) => t.name === more.name)) return { found: false };
        w.log.push("press " + more.name);
        if (more.name === "Send") refuse ? (w.note = refuse) : (w.page = "sent");
        else if (more.name === "Delete") asks && w.page !== "sure" ? (w.page = "sure") : ((w.deleted = true), (w.page = "inbox"));
        else w.page = go[more.name] ?? w.page;
        return { found: true, done: true, changed: now().digest !== was, window: now(), digest: was };
      }
      if (what === "focus") return (w.focused = more.name), { found: true, focused: true, marked: true };
      if (what === "holds") return { found: true, holds: w.form[more.name] === more.value, now: w.form[more.name] };
      if (what === "file") return { files: {} };
      return { found: true };
    },
  };
  const signal = new AbortController().signal, live = { address: "0x1", pid: 1, class: "google-chrome", title: w.title, rect: [0, 0, 900, 700], front: true };
  const work = new Work({
    solo: true, gate, goal, said: [], signal, texts, numbers: ["0x1"], own: 1, hands: { touched: false },
    window: async () => live, status() {}, deed() {}, bring: async () => false, newcomer: async () => null, rest: () => new Promise((r) => setTimeout(r, 1)), takeover() {}, keys: async () => 1,
    type: async (_, text) => ((w.form[w.focused] = text), w.log.push(`type ${w.focused} ${text}`), true),
    ask: async (text, whole, heard) => {
      w.asked.push(text);
      const said = answers.shift();
      if (said === undefined) throw Error("One question too many: " + text);
      heard(said + "\n");
      return said;
    },
  });
  return { w, work };
}

test("what the window plainly has is opened without a question", async () => {
  for (const [goal, log, said] of [
    ["open the settings page of this site", ["press Settings"], "Opened Settings."],
    ["go to the inbox and open the mail from City Library", ["press Inbox", "press City Library"], "Opened Inbox and the one from City Library."],
    ["please open the mail from city library", ["press City Library"], "Opened the one from City Library."],
  ]) {
    const { w, work } = site([], { goal, page: "inbox" });
    assert.deepEqual(await work.go(), { end: "done", text: said });
    assert.deepEqual([w.log, w.asked.length], [log, 0]);
  }
});
test("nothing is taken for plain that isn't", () => {
  const page = { kind: "page", lines: ["[link Settings]", "Nora Lind | Friday", "Nora Lind | Prints", "Sam Okoro | Dinner"], things: [thing("link", "Settings"), thing("link", "Log out"), thing("link", "Orders")], words: ["Nora Lind", "Sam Okoro"] };
  // Two mails from the same person, a name that isn't there, and what does more than open.
  for (const goal of ["open the mail from Nora Lind", "open the billing page", "go to the log out page", "open the settings page and turn on dark mode", "open spotify", "open settings", "open it", "go to the next page", "send the mail to Sam Okoro"])
    assert.equal(plan(goal, page), "", goal);
  assert.match(plan("open the mail from Sam Okoro", page), /^press 1 "Sam Okoro"\ndone /);
  assert.equal(plan("open the settings page", { ...page, kind: "sheet" }), "");
  assert.equal(plan("open the settings page", { ...page, things: [thing("link", "Settings"), thing("link", "Settings", undefined, { nth: 2 })] }), "");
  assert.deepEqual([fits("open the settings page"), fits("write to Sam"), fits("")], [true, false, false]);
});
test("a whole mail is one question, and a page that says it took it needs no second one", async () => {
  const { w, work } = site(['# reply\npress 1 "City Library"\npress 1 "Reply"\nset 1 "Message" = Thanks\npress 1 "Send"\ndone Sent it.']);
  assert.deepEqual(await work.go(), { end: "done", text: "Sent it." });
  assert.deepEqual(w.log, ["press City Library", "press Reply", "type Message Thanks", "press Send"]);
  assert.equal(w.asked.length, 1);
});
test("a refusal, a question of the page and a page that says nothing clear are shown to the model", async () => {
  const all = 'press 1 "New message"\nset 1 "Message" = Hi\npress 1 "Send"\ndone Sent it.';
  const no = site([all, "done It was not sent: an address is missing."], { refuse: "Please enter an address" });
  assert.match((await no.work.go()).text, /not sent/);
  assert.match(no.w.asked[1], /Please enter an address/);
  const sure = site(['press 1 "City Library"\npress 1 "Delete"\ndone Deleted.', 'press 1 "Delete"\ndone Deleted it.'], { asks: true });
  assert.equal((await sure.work.go()).text, "Deleted it.");
  assert.ok(sure.w.deleted);
  assert.equal(sure.w.asked.length, 2);
  const out = site([all, "done You have to sign in first."], { sends: "Please sign in to go on" });
  assert.match((await out.work.go()).text, /sign in/);
});
test("a question is answered from the page that was opened for it, never before it was seen", async () => {
  for (const [goal, asked] of [["when are my books due?", 2], ["tell me when my books are due", 2], ["open the library mail for me", 1]]) {
    const { w, work } = site(['press 1 "City Library"\ndone Opened it, look there.', "done On 8 January."], { goal });
    assert.equal((await work.go()).text, asked === 2 ? "On 8 January." : "Opened it, look there.");
    assert.equal(w.asked.length, asked);
    if (asked === 2) assert.match(w.asked[1], /Two books are due on 8 January/);
  }
});
test("deleting an entry needs no second question when the entry is gone", async () => {
  const { w, work } = site(['press 1 "City Library"\npress 1 "Delete"\ndone Deleted it.']);
  assert.equal((await work.go()).text, "Deleted it.");
  assert.equal(w.asked.length, 1);
});
test("a row named as a whole is pressed by a cell that stands there once", async () => {
  const { w, work } = site(['press 1 "City Library | Your books are due"', "done On 8 January."]);
  assert.equal((await work.go()).text, "On 8 January.");
  assert.deepEqual(w.log, ["press City Library"]);
});
test("giving up on a page it hasn't seen shows it that page, once", async () => {
  const { w, work } = site(['press 1 "City Library"\nsight The text is not shown yet.', "done On 8 January."]);
  assert.equal((await work.go()).text, "On 8 January.");
  assert.match(w.asked[1], /Two books are due on 8 January/);
  const twice = site(['press 1 "City Library"\nsight Not shown.', "sight It is a picture."]);
  assert.deepEqual(await twice.work.go(), { sight: "It is a picture." });
  assert.deepEqual(await site(["sight Another window."]).work.go(), { sight: "Another window." });
});
test("a step in other words is done, and one that can't be read is never left out", async () => {
  assert.deepEqual(steps('field "Full name" = Robin\n[button "Send"]\npress "Go"\nset "A" = 1', true, true).map((s) => [s.a, s.w, s.name]), [["set", 1, "Full name"], ["press", 1, "Send"], ["press", 1, "Go"], ["set", 1, "A"]]);
  // With several windows the number is needed.
  assert.deepEqual(steps('field "Full name" = Robin\npress "Go"').map((s) => s.a), ["odd", "odd"]);
  const { w, work } = site(['press 1 "New message"\nenter the "Message" = Hi\npress 1 "Send"\ndone Sent.', "done Nothing was sent."]);
  await work.go();
  assert.deepEqual(w.log, ["press New message"]);
  const first = site(['enter "Message" = Hi\npress 1 "New message"\ndone Sent.', "done Nothing was done."]);
  await first.work.go();
  assert.deepEqual(first.w.log, []);
});
test("asked ahead, nothing is done before it is known that this is the window", async () => {
  let open;
  const { w, work } = site(['press 1 "New message"\ndone Opened.'], { gate: new Promise((r) => (open = r)) }), going = work.go();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([w.asked.length, w.log.length], [1, 0]);
  open();
  assert.equal((await going).end, "done");
  assert.deepEqual(w.log, ["press New message"]);
  const never = site(['press 1 "New message"\ndone Opened.'], { gate: Promise.reject(Error("another window")) });
  await assert.rejects(never.work.go(), /another window/);
  assert.deepEqual(never.w.log, []);
});
test("a field that was named before its page was there is found by a near name, if only one fits", () => {
  const at = (names, name) => {
    const { work } = site([]);
    work.windows.set(1, { things: names.map((n) => thing("field", n, "")) });
    return work.find(1, { name, nth: 1 }, ["field"])?.name ?? null;
  };
  const form = ["Title", "Date", "Starts", "Ends", "Message text"];
  assert.deepEqual(["Start time", "End time", "End", "Message", "Title", "Place"].map((n) => at(form, n)), ["Starts", "Ends", "Ends", "Message text", "Title", null]);
  assert.equal(at(["Start date", "Start time"], "Start"), null);
  assert.equal(at(["Start date", "End date"], "Date"), null);
});
test("a page is worked by its text, the window of a program by sight, but for a long form", async () => {
  const at = (kind, n) => {
    const { work } = site([]);
    Object.assign(work, { own: 1, others: [] });
    const things = [...Array(n)].map((_, i) => thing("field", "Field " + i, ""));
    work.windows.set(1, { kind, lines: ["Form"], things });
    return work.unfit();
  };
  assert.equal(at("page", 1), "");
  assert.match(at("window", 3), /quicker by sight/);
  assert.equal(at("window", 5), "");
});
test("an entry is found by the words of it that one line has, and never by those of two", () => {
  const { work } = site([]);
  const at = (words, name, things = []) => (work.windows.set(1, { kind: "page", lines: words, words, things }), work.cell({ a: "press", w: 1, name, nth: 1 }).name);
  assert.equal(at(["12:00 Lunch with Nora", "18:00 Yoga"], "Lunch with Nora"), "12:00 Lunch with Nora");
  assert.equal(at(["12:00 Lunch with Nora", "13:00 Lunch with Nora"], "Lunch with Nora"), "Lunch with Nora");
  assert.equal(at(["12:00 Lunch with Noraline"], "Lunch with Nora"), "Lunch with Nora");
  assert.equal(at(["12:00 Lunch with Nora"], "Lunch with Nora", [thing("button", "Lunch with Nora, details")]), "Lunch with Nora");
});
test("plain words get a real click where they stand, and a press by name only when they are covered", async () => {
  for (const free of [true, false]) {
    const { w, work } = site(['press 1 "City Library"\ndone Opened it.']), { ask } = work.texts, clicks = [], asked = [];
    work.texts.ask = async (what, wins, more, ...r) => {
      asked.push(what);
      if (what === "press" && more.where) return { found: true, box: [10, 20, 80, 16], digest: "before", lines: [] };
      if (what === "after") return { changed: true, window: (await ask("texts", wins)).windows[0] };
      return ask(what, wins, more, ...r);
    };
    work.click = async (_, box) => (clicks.push(box), free && (w.page = "mail"), free);
    assert.equal((await work.go()).text, "Opened it.");
    assert.deepEqual(clicks, [[10, 20, 80, 16]]);
    assert.equal(w.page, "mail");
    assert.deepEqual([asked.includes("after"), w.log], free ? [true, []] : [false, ["press City Library"]]);
  }
});
test("the days a request names are reckoned here", () => {
  const now = new Date(2026, 11, 26, 12);
  // One plain date for what is to come; both when it may be about what was.
  assert.equal(days("add dentist on 14 January from 10:30 to 11:00", now)["14 January"], "2027-01-14 (Thursday)");
  assert.equal(days("what did I pay on 14 January", now)["14 January"], "next 2027-01-14 (Thursday), last 2026-01-14 (Wednesday)");
  assert.match(days("open the mail from 14 January", now)["14 January"], /^(?:next )?2027-01-14/);
  assert.equal(days("tomorrow at 9", now).tomorrow, "2026-12-27 (Sunday)");
  assert.equal(days("the day after tomorrow", now)["day after tomorrow"], "2026-12-28 (Monday)");
  assert.equal(days("lunch on friday", now).friday, "the coming one is 2027-01-01 (Friday)");
  assert.match(days("on 29 february", now)["29 february"], /^2028-02-29/);
  // With its year it is plain, and "next Friday" is not for us to say.
  for (const text of ["born 4 March 1990", "March 4, 1990", "next friday", "every monday", "call Sam", "it may 5:30"]) assert.equal(days(text, now), null, text);
});
test("one window is worked by its text, and with several places named another one may be meant", () => {
  assert.ok(SOLO.length > 500);
  assert.deepEqual([takes("Open the attic", 1), takes("What is new?", 2), takes("Write it down", 0)], [true, true, false]);
  const both = "Answer the questions in the sheet from Hall Plan";
  assert.deepEqual([alone("Open the attic", 1), alone(both, 1), alone(both, 1, false), alone("Open the attic", 2)], [true, false, true, false]);
});
