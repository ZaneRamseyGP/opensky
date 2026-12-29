"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const see = require("../live/see-route");
const win = (title, cls, more = {}) => ({ title, class: cls, initialClass: cls, mapped: true, hidden: false, at: [0, 0], size: [800, 600], floating: false, workspace: { id: 1 }, ...more });
const open = (...list) => list.map((w, i) => ({ address: "0xa" + i, pid: 4000001 + i, focusHistoryID: i, ...w }));
const desk = open(win("Player", "org.made.Player"), win("December - Calendar", "org.gnome.Calendar"), win("Mum - Signal", "signal"), win("Inbox (3) - Mozilla Thunderbird", "thunderbird"));
// A stand-in for Claude. Each answer is used once.
function cloud(...answers) {
  const asked = [];
  return { asked, ready: () => true, ask: async (o) => {
    asked.push(o);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return typeof a === "string" ? a : JSON.stringify(a);
  } };
}
const choose = (goal, answers = [], more = {}) => {
  const c = cloud(...answers);
  return see.choose({ goal, clients: desk, cloud: c, entries: () => [{ name: "Omafoo" }, { name: "Calendar" }], ...more }).then((got) => ({ got, asked: c.asked }));
};
const failed = (code) => Object.assign(Error(code), { code });

test("a request goes to the window Claude names", async () => {
  const { got, asked } = await choose("move the dentist to friday", [{ about: "window", in: [[2]] }]);
  assert.deepEqual(got, { windows: ["0xa1"] });
  assert.equal(asked.length, 1);
  const sent = JSON.parse(asked[0].text);
  assert.equal(sent.request, "move the dentist to friday");
  assert.deepEqual(sent.windows[0], { n: 1, title: "Player", app: "Player", front: true });
  assert.equal(asked[0].scope, "text");
});
test("two windows, one to read and one to enter", async () => {
  const { got } = await choose("mum messaged me when she lands, add it to my calendar", [{ about: "window", in: [[2], [3]] }]);
  assert.deepEqual(got, { windows: ["0xa1", "0xa2"] });
});
test("a second window that nothing in the request speaks of is left out", async () => {
  assert.deepEqual((await choose("move the dentist to friday", [{ about: "window", in: [[2], [1]] }])).got, { windows: ["0xa1"] });
  assert.deepEqual((await choose("who has the late shift?", [{ about: "window", in: [[2], [3]] }])).got, { windows: ["0xa1"] });
});
test("what somebody just sent is looked for in the messages", async () => {
  assert.deepEqual((await choose("mum messaged me when she lands, add it to my calendar", [{ about: "window", in: [[2]] }])).got, { windows: ["0xa1", "0xa2"] });
  assert.deepEqual((await choose("add lunch with mum to my calendar", [{ about: "window", in: [[2]] }])).got, { windows: ["0xa1"] });
});
test("chat, the computer and what the app does itself give null", async () => {
  assert.equal((await choose("should I get a dog or a cat", [{ about: "talk" }])).got, null);
  assert.equal((await choose("connect to the wifi at home and tell me the speed", [{ about: "computer" }])).got, null);
  for (const goal of ["thanks!", "tell me a joke", "write me a poem about snow", "make it darker", "close this window", "is bluetooth on", "open firefox", "what's the weather tomorrow", "turn the volume down"]) {
    const { got, asked } = await choose(goal);
    assert.equal(got, null, goal);
    assert.equal(asked.length, 0, goal);
  }
  for (const usual of [{ type: "proposal" }, { type: "scheme" }, { type: "remember" }, { type: "operator", intent: { kind: "webSearch" } }]) assert.equal(see.wanted("do the thing with it", usual), "no");
  assert.equal(see.wanted("can you put 'bring cake' under friday in my diary", { type: "operator", intent: { kind: "interact" } }), "maybe");
});
test("a named window and the only window need no question", async () => {
  const named = await choose("In Player, skip to the third one");
  assert.deepEqual([named.got, named.asked.length], [{ windows: ["0xa0"] }, 0]);
  const only = await choose("take the chickpeas off the list", [], { clients: open(win("Cupboard", "org.made.Cupboard")) });
  assert.deepEqual([only.got, only.asked.length], [{ windows: ["0xa0"] }, 0]);
  // But not when the request names another app, or speaks of another kind.
  for (const goal of ["in Write, type the line Milk and leave it open", "add milk to my Todoist"]) assert.equal((await choose(goal, [{ about: "open", app: "x" }], { clients: open(win("Player", "org.made.Player")) })).asked.length, 1, goal);
  const other = await choose("move the dentist in my calendar to friday", [{ about: "open", app: "calendar" }], { clients: open(win("Cupboard", "org.made.Cupboard")) });
  assert.deepEqual([other.got, other.asked.length], [{ open: "calendar" }, 1]);
});
test("every open window can be chosen: browsers, terminals and password apps too", async () => {
  const clients = open(win("Player", "org.made.Player"), win("Household - KeePassXC", "org.keepassxc.KeePassXC"), win("Your sign-in code is 482 913 - Messages", "org.gnome.Messages"), win("me@box: ~", "foot"), win("New Incognito Tab - Google Chrome", "google-chrome"));
  const { got, asked } = await choose("list the files there", [{ about: "window", in: [[4]] }], { clients });
  assert.equal(JSON.parse(asked[0].text).windows.length, 5);
  assert.deepEqual(got, { windows: ["0xa3"] });
  assert.equal(see.windows(clients, { own: 4000001 }).length, 4);
});
test("a wish to stay here or no sharing asks nothing", async () => {
  for (const goal of ["add eggs to the list, but keep this on my computer"]) {
    const { got, asked } = await choose(goal);
    assert.deepEqual([got, asked.length], [null, 0], goal);
  }
  const c = { ...cloud(), ready: () => false };
  assert.equal(await see.choose({ goal: "move the dentist to friday", clients: desk, cloud: c }), null);
  for (const code of ["KEPT", "LIMIT", "LOCAL_ONLY"]) assert.equal((await choose("move the dentist to friday", [failed(code)])).got, null, code);
});
test("signing in with a password is work like any other", () => {
  assert.equal(see.wanted("sign me in there, the password is hunter2", undefined), "maybe");
});
test("what the app can't do itself, and work after a lookup, may be in a window", () => {
  assert.equal(see.wanted("skip this song", { type: "reason" }), "maybe");
  assert.equal(see.wanted("skip this song", { type: "media" }), "no");
  const lookup = { type: "operator", intent: { kind: "webSearch" } };
  assert.equal(see.wanted("look up the opening hours of the library on google maps", lookup), "no");
  assert.equal(see.wanted("look up the opening hours of the library on google maps and save the place", lookup), "maybe");
});
test("a password app or a terminal is no second window unless it is spoken of", async () => {
  const clients = open(win("Permits", "org.made.Permits"), win("Household - KeePassXC", "org.keepassxc.KeePassXC"), win("me@box: ~", "foot"));
  const both = [{ about: "window", in: [[1], [2], [3]] }];
  assert.deepEqual((await choose("get dad a permit, his car is silver", both, { clients })).got, { windows: ["0xa0"] });
  assert.deepEqual((await choose("sign in to permits with the login from keepassxc", both, { clients })).got, { windows: ["0xa0", "0xa1"] });
});
test("an installed app named first opens at once when no window is it", async () => {
  for (const [goal, app] of [["In Omafoo, type Milk", "Omafoo"], ["on youtube, find the news", "youtube"]]) {
    const { got, asked } = await choose(goal);
    assert.deepEqual([got, asked.length], [{ open: app }, 0], goal);
  }
  for (const goal of ["in the evening, dim it", "in calendar, move the dentist to friday"]) assert.equal((await choose(goal, [{ about: "window", in: [[2]] }])).got?.open, undefined, goal);
});
test("a later answer goes along with the request", async () => {
  const { asked } = await choose("move the dentist to friday", [{ about: "talk" }], { answer: "the family one" });
  assert.deepEqual(JSON.parse(asked[0].text).corrections, ["the family one"]);
});
test("an app that isn't open is named with its site", async () => {
  assert.deepEqual((await choose("add milk to my todoist", [{ about: "open", app: "Todoist", site: "todoist.com" }])).got, { open: "Todoist", site: "todoist.com" });
});
test("odd answers never choose a window that isn't there", async () => {
  for (const bad of ["nonsense", { about: "window", in: [[9]] }, { about: "window", in: [] }, { about: "window" }]) {
    const { got, asked } = await choose("hm, could the thing go there", [bad, bad]);
    assert.deepEqual([got, asked.length], [null, 2]);
  }
});
test("without an answer only plain work goes on, where its words are", async () => {
  assert.deepEqual((await choose("change the calendar entry to friday", [failed("TIMEOUT"), failed("TIMEOUT")])).got, { windows: ["0xa1"] });
  assert.equal((await choose("should I get a dog or a cat", [failed("TIMEOUT"), failed("TIMEOUT")])).got, null);
});
test("a guess between windows takes the likeliest and asks nothing", async () => {
  const far = (n) => ({ workspace: { id: n } });
  const clients = open(win("Player", "org.made.Player"), win("Tandry", "tandry", far(2)), win("Oskelin", "oskelin", far(3)), win("Drovik", "drovik", far(4)));
  const { got } = await choose("add the new strings for tomorrow", [{ about: "window", in: [[2, 3, 4]] }], { clients });
  assert.deepEqual(got, { windows: ["0xa1"] });
  const { got: then, asked } = await choose("add the new strings for tomorrow", [], { clients, answer: "Oskelin" });
  assert.deepEqual([then, asked.length], [{ windows: ["0xa2"] }, 0]);
});
test("a stop is passed on", async () => {
  await assert.rejects(choose("move the dentist to friday", [failed("X")], { signal: AbortSignal.abort() }));
});
test("turning it up is the computer's sound, unless what is in front plays or heats", async () => {
  const { louder, wanted } = require("../live/see-route");
  const w = (title, cls = "org.x." + title) => [{ address: "0x1", pid: 1, class: cls, title, mapped: true, hidden: false, at: [0, 0], size: [500, 500], workspace: { id: 1 }, focusHistoryID: 0 }];
  for (const q of ["turn it up a bit", "Turn it down.", "make it louder", "louder please"]) {
    assert.equal(louder(q, w("Letter to Ann")), false, q);
    assert.equal(louder(q, w("Radio player")), true, q);
  }
  assert.equal(louder("turn it up a bit in the letter", w("Radio player")), false);
  const machine = require("../live/machine").createMachine();
  for (const q of ["turn it up a bit", "turn it down", "make it louder", "quieter"]) assert.ok(machine.isRelative(q), q);
  assert.ok(!machine.isRelative("turn it over"));
  assert.equal(wanted("turn it up a bit", { type: "relative" }), "no");
});
test("a question about the mail is about the mailbox in front, and a search in Gmail stays one", async () => {
  const { mailbox } = require("../live/see-route");
  const usual = { type: "operator", intent: { kind: "mail" } }, post = open(win("Post – Inbox - Google Chrome", "google-chrome"));
  for (const q of ["which mails are in the inbox?", "what is in my inbox", "do I have unread mail?", "find the mail about the books and put the date in a new note"]) {
    assert.equal(mailbox(q, usual, post), true, q);
    assert.equal(mailbox(q, usual, open(win("Letter to Ann", "gedit"))), false, q);
    assert.deepEqual((await choose(q, [], { clients: post, usual })).got.windows.length, 1, q);
  }
  for (const q of ["search Gmail for the invoice", "which mails in Gmail are from Ana", "which mails are in the inbox? keep this on my computer", "what is on Tuesday"]) assert.equal(mailbox(q, usual, post), false, q);
  assert.equal(mailbox("which mails are in the inbox?", { type: "reason" }, post), false);
});
test("who wrote is about the mailbox in front, who wrote a book isn't", async () => {
  const { mailbox } = require("../live/see-route");
  const usual = { type: "reason" }, post = open(win("Post – Inbox - Google Chrome", "google-chrome"));
  for (const q of ["who wrote about dinner?", "Who wrote to me today?", "who sent me the invoice?", "did Sam reply?", "has City Library written back?", "did Nora Lind write about Friday?"]) {
    assert.equal(mailbox(q, usual, post), true, q);
    assert.equal(mailbox(q, usual, open(win("Letter to Ann", "gedit"))), false, q);
    assert.equal((await choose(q, [], { clients: post, usual })).got.windows.length, 1, q);
  }
  for (const q of ["who wrote Hamlet?", "who wrote the book about dinosaurs?", "did Shakespeare write comedies?", "who asked that in the film?", "who wrote about dinner? keep this on my computer", "who sent the first email ever?"]) assert.equal(mailbox(q, usual, post), false, q);
});
test("an address the person says to open gets a page of its own, a file or a plain word doesn't", async () => {
  const clients = open(win("Parcel form - Google Chrome", "google-chrome"));
  for (const [q, at] of [["open localhost:8000/shop and buy the lamp", "localhost:8000/shop"], ["go to example.com, then fill in the form", "example.com"], ["please visit www.example.org/a", "www.example.org/a"]])
    assert.deepEqual((await choose(q, [], { clients })).got, { open: at, site: at }, q);
  for (const q of ["open report.pdf and fix the title", "open settings and make it dark"])
    assert.deepEqual((await choose(q, [{ about: "window", in: [[1]] }], { clients })).got, { windows: ["0xa0"] }, q);
});
test("the window in front and the likeliest other one on the screen are asked about early", () => {
  const at = (goal, list = desk) => see.likely(goal, list);
  // The words of the request fit the calendar; the one in front is always there.
  assert.deepEqual(at("move the dentist in my calendar to friday"), ["0xa0", "0xa1"]);
  // They fit the one in front only.
  assert.deepEqual(at("skip this song"), ["0xa0"]);
  // Nothing fits: one more is still worth it.
  assert.equal(at("take the blue one").length, 2);
  // One on another workspace isn't on the screen.
  assert.deepEqual(at("move the dentist in my calendar", open(win("Player", "a.Player"), win("Calendar", "b.Calendar", { workspace: { id: 2 } }))), ["0xa0"]);
  assert.deepEqual(at("anything", []), []);
});
test("what was said just before goes along, and only then", async () => {
  const before = [{ user: "what is a good name for a cat?", reply: "Mochi." }], heard = {};
  const { got, asked } = await choose("another one", [{ about: "talk" }], { before, heard });
  assert.deepEqual([got, JSON.parse(asked[0].text).before, heard.answered], [null, [{ person: before[0].user, assistant: "Mochi." }], true]);
  assert.equal("before" in JSON.parse((await choose("move the dentist to friday", [{ about: "window", in: [[2]] }])).asked[0].text), false);
});
