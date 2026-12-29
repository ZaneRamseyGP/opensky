"use strict";
// The task loop in desktop windows, on a made-up desktop. The real reader and
// real input have tests of their own; tests/native-tasks runs all of it in
// real apps.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const native = require("../live/native-surface");
const front = require("../live/in-front");

const { rect, control, field, button, row, win, desk, lab, labels, n, click, put, done } = require("./fake-desktop");

// ---- One window ----
test("fields and the button that keeps them get a card each, and Done names only what was checked", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), field("Cone"), button("Save firing", { does: (w) => (w.notices = ["Firing saved"]) })]));
  const h = lab(d, { replies: [put({ Glaze: "Celadon", Cone: "6" }), click("Save firing"), done, done] });
  const one = await h.start("Set the glaze to Celadon and the cone to 6, then save the firing");
  assert.match(one.text, /Kiln Log\nFill in these 2 fields\?\n\nGlaze · Celadon\nCone · 6/);
  assert.deepEqual(d.log, []);
  const two = await h.press(one, "Fill in all");
  assert.deepEqual(d.log, ["type Celadon into Glaze", "type 6 into Cone"]);
  assert.match(two.text, /Press “Save firing”\?\n\nThis keeps Glaze · Celadon, Cone · 6\./);
  const end = await h.press(two, "Press once");
  assert.match(end.text, /^Done\. .*it says “Firing saved”.*checked the values just before pressing “Save firing”/s);
  assert.equal(d.log.filter((l) => l === "press Save firing").length, 1);
  // Positions, addresses and what a field held before are never sent.
  assert.doesNotMatch(JSON.stringify(h.asked), /"box"|0xa|"value"/);
});
test("a value that did not hold is not called done, and nothing is saved with it", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), button("Save firing")]));
  const h = lab(d, { replies: [put({ Glaze: "Celadon" }), click("Save firing"), { do: "ask", text: "It does not take that. What now?" }] });
  const card = await h.press(await h.start("Set the glaze to Celadon and save the firing"), "Fill in once");
  d.wins[0].controls[0].value = "Cel";
  const r = await h.press(card, "Press once");
  assert.ok(!d.log.includes("press Save firing"));
  assert.doesNotMatch(r.text, /^Done/);
  assert.match(h.asked[0].note, /no longer hold what was entered: Glaze/);
});
test("Done is refused while nothing was done or the button is missing", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), button("Save firing")]));
  const h = lab(d, { replies: [done, done, done, done] });
  assert.doesNotMatch((await h.start("Set the glaze to Celadon")).text, /^Done/);
  const g = lab(d, { replies: [put({ Glaze: "Celadon" }), done, done, done, done] });
  d.wins[0].controls.pop();
  const r = await g.press(await g.start("Set the glaze to Celadon and save the firing"), "Fill in once");
  assert.doesNotMatch(r.text, /^Done/);
  assert.match(r.text, /haven’t saved/);
});
test("a button that does nothing is pressed once, never twice", async () => {
  const d = desk(win("Kiln Log", [button("Start firing")]));
  const h = lab(d, { replies: [click("Start firing")] });
  const r = await h.press(await h.start("Press start firing"), "Press once");
  assert.match(r.text, /couldn’t see a change\. I won’t press it twice/);
  assert.deepEqual(d.log, ["press Start firing"]);
});
test("handing in is pressed once, and a second time is left to the person", async () => {
  const d = desk(win("Bake Sale", [field("Stall"), button("Submit entry", { does: (w) => w.text.push("Entry received") })]));
  const h = lab(d, { replies: [put({ Stall: "Rye" }), click("Submit entry"), click("Submit entry")] });
  const card = await h.press(await h.start("Enter Rye as the stall and submit the entry"), "Fill in once");
  assert.match(card.text, /Press “Submit entry”\?\n\nThis hands in what is in the window\. I press it once\./);
  const r = await h.press(card, "Press once");
  assert.match(r.text, /once already, and I won’t press it twice/);
  assert.equal(d.log.filter((l) => l === "press Submit entry").length, 1);
});

// ---- What a button may do ----
test("each button is asked for or sent back", () => {
  const stance = (name, goal, around = "", role = "button") => native.stance({ role, name }, goal, around);
  for (const [name, goal] of [
    ["Save", "Set the size to 4 and save it"], ["Submit entry", "Fill it in and submit it"], ["Sign me up", "Sign me up for the list"],
    ["Print label", "Print the label"], ["Discard changes", "Discard the changes"], ["Clear board", "Clear the board"], ["Done", "Add the row"],
  ]) assert.equal(stance(name, goal), "ask", name);
  for (const [name, goal] of [
    ["Print label", "Save the label"], ["Submit entry", "Fill in the name"], ["Discard changes", "Rename it and keep the changes"],
    ["Don’t save", "Change the tab and save it"], ["Clear board", "Add a card to the board"], ["Print label", "Save the label but don't print it"],
    ["Archive", "Rename the entry"], ["Restart", "Change the name"],
  ]) assert.equal(stance(name, goal), "unasked", name + " / " + goal);
  for (const [name, goal] of [["Send", "Write the note and send it"], ["Buy now", "Buy the ticket"], ["Delete", "Delete the row"], ["Allow", "Allow it"], ["Publish", "Publish the page"], ["Install", "Install it"]])
    assert.equal(stance(name, goal), "ask", name);
  assert.equal(stance("Send", "Rename the row"), "unsure");
});
// ---- What never leaves ----
test("without the text setting nothing is sent, and it says so", async () => {
  const d = desk(win("Trail Book", [field("Title")], { text: ["Trail list"] }));
  const h = lab(d, { sharing: false });
  assert.match((await h.start("Work out a good title from the list")).text, /Cloud text” is off/);
  assert.equal(h.asked.length, 0);
});
test("the text setting is enough without the one for web pages", async () => {
  const d = desk(win("Trail Book", [field("Title")]));
  const h = lab(d, { pages: false, replies: [put({ Title: "Ridge walk" })] });
  assert.match((await h.start("Give it the title Ridge walk")).text, /Title · Ridge walk/);
});
test("a picture is only taken when Claude asks, once for each state", async () => {
  const d = desk(win("Trail Book", [field("Title")]));
  const h = lab(d, { replies: [{ do: "look" }, { do: "look" }, { do: "ask", text: "Which one?" }] });
  await h.start("Tidy up the title");
  assert.equal(h.pictures, 1);
  assert.equal(h.asked.filter((a) => a.image).length, 1);
});

// ---- Menus ----
test("a choice worded differently gets a new card with the real one", async () => {
  const menu = control("combobox", "Meeting place", { choices: ["Library", "Orchard shed"], selection: "Library", full: true });
  const d = desk(win("Club Plan", [menu]));
  const h = lab(d, { replies: [put({ "Meeting place": "Orchard" }), put({ "Meeting place": "Orchard shed" })] });
  d.reader.read = ((read) => async (l) => { const s = await read(l); s.windows[0].kit = "qt"; return s; })(d.reader.read);
  const card = await h.start("Set the meeting place to Orchard");
  assert.match(card.text, /Meeting place · Orchard shed \(chosen by Claude\)/);
  assert.match(h.asked[1].note, /no choice “Orchard”/);
  assert.deepEqual(d.log, []);
});

// ---- More than one window ----
test("a dialog that follows a step is answered, and the changes are kept", async () => {
  const sheet = win("Bee Diary", [field("Keeper"), control("tab", "Queens", { does: (w) => {
    d.open(win("Bee Diary", [button("Discard"), button("Keep them", { does: (x) => d.close(x) })], { modal: true, text: ["Keep the changes to Keeper?"] }), { pid: w.pid });
  } })]);
  const d = desk(sheet);
  const h = lab(d, { replies: [put({ Keeper: "Tove" }), click("Queens"), click("Discard"), click("Keep them"), done, done] });
  let r = await h.press(await h.start("Set the keeper to Tove, keep the change and go to Queens"), "Fill in once");
  r = await h.press(r, "Choose once");
  // Throwing it away was not asked for, so that went back to Claude.
  assert.match(r.text, /Press “Keep them”\?/);
  assert.match(h.asked.at(-1).note, /does not ask for/);
  r = await h.press(r, "Press once");
  assert.match(r.text, /^Done\./);
  assert.ok(!d.log.includes("press Discard"));
});
test("two apps that the request names are one task, others are not read", async () => {
  const d = desk(win("Seed Order", [field("Bulbs")]), win("Field Notes", [row("Bulbs: 40")], { text: ["Bulbs: 40"] }), win("Diary Page", [row("private thing")]));
  const h = lab(d, { replies: [put({ Bulbs: "40" })] });
  const r = await h.start("Copy the number of bulbs from Field Notes into Seed Order");
  assert.match(r.text, /Seed Order\nFill in this field\?\n\nBulbs · 40 \(from “Field Notes”\)/);
  assert.deepEqual(h.asked[0].windows.map((w) => w.title).sort(), ["Field Notes", "Seed Order"]);
  assert.doesNotMatch(JSON.stringify(h.asked), /private thing|Diary/);
});
test("another app that comes to the front ends the task before anything else", async () => {
  const w = win("Kiln Log", [button("Start firing", { does: () => d.open(win("Chat", [field("Message")])) })]);
  const d = desk(w);
  const h = lab(d, { replies: [click("Start firing"), done] });
  const r = await h.press(await h.start("Press start firing"), "Press once");
  assert.match(r.text, /Another window came to the front/);
  assert.equal(h.asked.length, 1);
});
test("the person's hands don't stop the next input", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), field("Cone")]));
  const h = lab(d, { replies: [put({ Glaze: "Celadon", Cone: "6" }), done] });
  const card = await h.start("Set the glaze to Celadon and the cone to 6");
  d.touched = true;
  const r = await h.press(card, "Fill in all");
  assert.doesNotMatch(r.text, /paused|took over/);
  assert.deepEqual(d.wins[0].controls.map((c) => c.value), ["Celadon", "6"]);
});
test("a window that changed after its card is looked at again, and nothing is pressed", async () => {
  const d = desk(win("Kiln Log", [row("Bisque"), button("Start firing")]));
  const h = lab(d, { replies: [click("Start firing"), click("Start firing")] });
  const card = await h.start("Press start firing");
  d.wins[0].controls[0].name = "Raku";
  const r = await h.press(card, "Press once");
  assert.deepEqual(d.log, []);
  assert.match(r.text, /Press “Start firing”\?/);
});

// ---- Steps without a question ----
test("a notice in the way is closed first, with a card, or free after one approval", async () => {
  const make = () => {
    const w = win("Kiln Log", [field("Glaze"), button("Not now", { onTop: true, does: (x) => { delete x.cover; x.controls = x.controls.filter((c) => !c.onTop); } })], { cover: "Try the new Kiln Cloud" });
    return desk(w);
  };
  let d = make();
  let h = lab(d, { replies: [put({ Glaze: "Celadon" })] });
  const card = await h.start("Set the glaze to Celadon");
  assert.match(card.text, /Press “Not now”\?\n\nIt says: “Try the new Kiln Cloud”\n\nIt lies over “Glaze”/);
  // With "ask every step" on, bringing up or scrolling asks as well.
  d = desk(win("Long List", [row("Ash"), row("Birch")], { scrolls: ["down"], turn: (w) => { w.controls.push(row("Quince")); w.scrolls = []; } }));
  h = lab(d, { replies: [{ do: "scroll", to: "down" }, click("Quince")] });
  assert.ok(labels(await h.start("Choose Quince in the list")).includes("Scroll"));
  assert.deepEqual(d.log, []);
});
test("before asking about something missing, Claude is told that the window goes on", async () => {
  const d = desk(win("Long List", [row("Ash")], { scrolls: ["down"] }));
  const h = lab(d, { replies: [{ do: "ask", text: "There is no Quince. Which one?" }, { do: "scroll", to: "down" }] });
  assert.ok(labels(await h.start("Choose Quince in the list")).includes("Scroll"));
  assert.match(h.asked[1].note, /scroll before you ask/);
});

// ---- Replies ----
test("a reply can only point at listed things", () => {
  const w = { address: "0x1", title: "List", lines: [] };
  const rows = ["Ash", "Birch", "Cedar"].map((name, i) => ({ role: "row", name, win: 0, address: "0x1", box: [0, 40 * i, 200, 40] }));
  const view = { target: w, windows: [w, { address: "0x2", lines: [] }, { address: "0x3", shut: true, lines: [] }], controls: [...rows, { role: "button", name: "Off", disabled: true, win: 0 }], lists: [{ win: 0, rows: ["Ash", "Birch", "Cedar"] }], state: "s" };
  const loop = { goal: "Move Cedar above Ash", notes: [] };
  const say = (r) => native.decide(r, loop, view);
  assert.deepEqual(say({ do: "drag", n: 3, to: 1, side: "before" }).wanted, ["Cedar", "Ash", "Birch"]);
  assert.ok(say({ do: "drag", n: 1, to: 2, side: "before" }).bad);
  assert.ok(say({ do: "drag", n: 1, to: 1, side: "before" }).bad);
  assert.ok(say({ do: "drag", n: 1, to: 9, side: "after" }).bad);
  assert.ok(say({ do: "drag", n: 1, to: 2, side: "left" }).bad);
  assert.equal(say({ do: "open", n: 2 }).window.address, "0x2");
  assert.ok(say({ do: "open", n: 3 }).bad);
  assert.ok(say({ do: "open", n: 1 }).bad);
  assert.ok(say({ do: "click", n: 4 }).bad);
  assert.ok(say({ do: "click", n: 40 }).bad);
  assert.ok(say({ do: "hover", n: "1" }).bad);
  // Places, keys and commands are not part of any reply.
  for (const r of [{ do: "click", x: 4, y: 5 }, { do: "click", n: 1, x: 4 }, { do: "key", key: "Return" }, { do: "drag", n: 1, to: 2, side: "after", x: 1 }, { do: "run", command: "ls" }])
    assert.equal(say(r)?.do, undefined);
});
test("a request for a longer list of rows is sent only the ones it may mean", async () => {
  const far = ["Milo Marsh", "Nora Marsh", "Otis Field"].map((x) => row(x, { away: "down" }));
  const d = desk(win("Guest Book", [row("Ada Marsh"), ...far]));
  const h = lab(d, { replies: [click("Otis Field")] });
  const card = await h.start("Choose Otis Field");
  assert.match(card.text, /Choose “Otis Field”\?/);
  assert.equal(h.asked[0].controls.some((c) => c.label === "Nora Marsh"), false);
});

// ---- Where a request goes ----
const page = { class: "google-chrome", title: "Allotment plan - Google Chrome" };
function routed(d, input, options) {
  const h = lab(d, options);
  return { h, route: h.task.route(input) };
}
test("work in the app in front goes to it, whatever apps its words sound like", () => {
  const make = () => desk(win("Members", [field("Email"), field("Notes"), button("Save")], { class: "org.club.Members" }));
  for (const input of [
    "Change the email of this record to ada@example.com and add a note that she moved",
    "In Members, set the notes field to early shift and save it",
    "On this form, fill in the email and the calendar week, then press Save",
    "Put gmail as the source in this record, then save",
    "Tick the music box in this list and store the page",
  ]) {
    const { route } = routed(make(), input);
    assert.ok((route?.type === "operator" && route.intent.native && route.intent.goal === input) || route?.type === "fit", input + " → " + JSON.stringify(route));
  }
});
test("plain requests to open something, questions and chat stay as they were", () => {
  const d = desk(win("Members", [field("Email")], { class: "org.club.Members" }));
  const away = lab(desk());
  for (const input of [
    "open my email", "open notes", "check my email", "open the calendar", "what is the weather today", "how do I save a file",
    "write me a haiku about rain", "play some music", "open settings", "make the text bigger",
  ]) {
    let { route } = routed(d, input);
    // At most the window is looked at here first. It has nothing of this.
    if (route?.type === "fit") {
      assert.equal(front.fits(input, { labels: ["Email"], title: "Members" }), "no", input);
      route = route.usual;
    }
    assert.deepEqual(route && JSON.parse(JSON.stringify(route)), away.task.route(input) && JSON.parse(JSON.stringify(away.task.route(input))), input);
  }
});
test("an app named in the request is used even when a page is in front", () => {
  const d = desk(win("", [], page), win("Seed Order", [field("Bulbs")]));
  d.wins[0].title = page.title;
  const { route } = routed(d, "In Seed Order, set the bulbs to 40 and save the order");
  assert.equal(route.type, "operator");
  assert.equal(route.intent.native, true);
});
test("an unclear request is compared with the window here, before anyone is asked", async () => {
  const yes = lab(desk(win("Seed Order", [field("Bulbs"), field("Supplier")])), { replies: [put({ Bulbs: "40" })] });
  const seen = await yes.operator.fits("Change bulbs to 40 and supplier to Fern", yes.controller.signal);
  assert.equal(seen.fit, "yes");
  assert.equal(seen.route.intent.native, true);
  assert.equal(yes.asked.length, 0);
  const no = lab(desk(win("Seed Order", [field("Bulbs")])));
  assert.equal((await no.operator.fits("Email the landlord about the boiler", no.controller.signal)).fit, "no");
});
test("work in a window never ends at the local picture model while Claude works", async () => {
  const d = desk(win("Seed Order", [field("Bulbs")]));
  const h = lab(d, { replies: [{ do: "ask", text: "Which row?" }] });
  const input = "In Seed Order, sort out the bulbs and then save the order";
  const r = await h.run(h.task.route(input), input);
  assert.ok(r.text);
  assert.equal(h.vision, 0);
});

// ---- The next question, asked while the card is up ----
test("the question after a fill is asked early, and its answer is used when the window looks as foretold", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), button("Save firing", { disabled: true })]));
  const type = d.desktop.exec;
  d.desktop.exec = async (...a) => {
    const r = await type(...a);
    if (a[3] !== undefined) d.wins[0].controls[1].disabled = false;
    return r;
  };
  const h = lab(d, { replies: [put({ Glaze: "Celadon" }), click("Save firing")] });
  const card = await h.start("Fill in this firing for a celadon glaze, then save it");
  // Asked, but nothing was entered or pressed on the strength of it.
  assert.equal(h.asked.length, 2);
  assert.deepEqual(d.log, []);
  const next = await h.press(card, "Fill in once");
  assert.equal(h.asked.length, 2);
  // The button still gets its own card.
  assert.match(next.text, /Press “Save firing”\?/);
  assert.deepEqual(d.log, ["type Celadon into Glaze"]);
});
test("an early answer about a window that turned out differently is thrown away, and guessing stops", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), field("Cone"), button("Save firing"), button("Print log")]));
  const type = d.desktop.exec;
  d.desktop.exec = async (...a) => {
    const r = await type(...a);
    if (a[3] !== undefined) d.log.length === 1 && d.wins[0].text.push("Celadon needs cone 6");
    return r;
  };
  const h = lab(d, { replies: [put({ Glaze: "Celadon" }), click("Print log"), put({ Cone: "6" }), click("Save firing")] });
  const card = await h.start("Fill in this firing for a celadon glaze, then save it");
  assert.equal(h.asked.length, 2);
  const next = await h.press(card, "Fill in once");
  assert.doesNotMatch(next.text, /Print log/);
  assert.match(next.text, /Cone · 6/);
  assert.match(h.asked[2].note, /did not come about\. Ignore it/);
  // One wrong guess is enough for this task. No question is out now.
  assert.equal(h.asked.length, 3);
  assert.match((await h.press(next, "Fill in once")).text, /Press “Save firing”/);
  assert.equal(h.asked.length, 4);
});
test("an early answer never outlives a Stop or the person’s next words", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), button("Save firing")]));
  const h = lab(d, { replies: [put({ Glaze: "Celadon" }), click("Save firing")] });
  const card = await h.start("Fill in this firing for a celadon glaze, then save it");
  const { loop } = h.operator;
  assert.ok(loop.ahead);
  loop.renew();
  assert.equal(loop.ahead.off, true);
  h.operator.clear();
  assert.equal(loop.ahead, null);
  await h.press(card, "Fill in once");
  assert.deepEqual(d.log, []);
});
test("with sharing off nothing is asked early", async () => {
  const d = desk(win("Kiln Log", [field("Glaze"), button("Save firing")]));
  const h = lab(d, { sharing: false });
  await h.start("Set glaze to Celadon");
  assert.equal(h.asked.length, 0);
});
