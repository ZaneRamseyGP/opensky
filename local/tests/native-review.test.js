"use strict";
// One test or more for each fault two reviewers found in the desktop loop.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const native = require("../live/native-surface");
const loop = require("../live/task-loop");
const { nativeWindow, ordinaryKind } = require("../live/native");
const { sameAs } = require("../live/when");
const { field, button, control, row, win, desk, lab, labels, n, click, put, done } = require("./fake-desktop");
const gone = (w) => { delete w.cover; w.controls = w.controls.filter((c) => !c.onTop); };
const asking = (title, text, controls) => {
  const w = { n: 1, address: "0x1", title, dialog: true, raw: text, covers: [], lines: text, scrolls: [] };
  return { target: w, windows: [w], lists: [], controls: controls.map((c) => ({ win: 0, address: "0x1", target: w, ...c })) };
};
const judged = (goal, text, name, others = []) => {
  const view = asking("Question", text, [{ role: "button", name }, { role: "button", name: "Cancel" }, ...others]);
  const near = native.prompt(view, view.controls[0]);
  return native.stance(view.controls[0], goal, near?.text, near);
};

// ---- Questions and permissions ----
test("the card quotes what a dialog asks", async () => {
  const d = desk(win("Fern Book", [button("OK")], { text: ["Use the short name?"] }));
  const h = lab(d, { replies: [click("OK")] });
  const card = await h.start("Press OK in this dialog, then stop");
  assert.match(card.text, /Use the short name\?/);
});
test("a question whose words change under its card gets a new card", async () => {
  const w = win("Fern Book", [button("OK")], { text: ["Use the short name?"] });
  const d = desk(w);
  const h = lab(d, { replies: [click("OK"), click("OK"), click("OK")] });
  const card = await h.start("Press OK in this dialog, then stop");
  w.text = ["Use the long name?"];
  const next = await h.press(card, "Press once");
  assert.deepEqual(d.log, []);
  assert.match(next.text, /long name/);
});
test("another record in the title stops an approved step, an unsaved mark does not", async () => {
  const w = win("Fern - Book", [field("Colour"), button("Apply")]);
  const d = desk(w);
  let h = lab(d, { replies: Array(6).fill(put({ Colour: "Green" })) });
  let card = await h.start("Make the colour of this one Green please, it was wrong");
  w.title = "Moss - Book";
  card = await h.press(card, "Fill in once");
  assert.deepEqual(d.log, []);
  w.title = "*Moss - Book";
  await h.press(card, "Fill in once");
  assert.deepEqual(d.log, ["type Green into Colour"]);
});
test("harmful verbs in other words and languages go back to the model once", () => {
  const say = (name, goal = "Tidy up this list") => native.stance({ role: "button", name }, goal);
  for (const name of ["Terminate", "Revoke key", "Löschen", "Senden"]) assert.equal(say(name), "unsure", name);
  for (const name of ["Empty archive", "Restore defaults", "Replace all"]) assert.equal(say(name), "unasked", name);
  assert.equal(say("Restore defaults", "Restore the defaults of this list"), "ask");
  assert.equal(say("Defenestrate"), "unsure");
  assert.equal(say("Defenestrate", "Defenestrate the cat"), "ask");
  // A title in quotes is no order.
  assert.equal(say("Discard", 'Set the title to "Discard the old map"'), "unasked");
});
test("a button nobody can explain goes back once and then gets a card that says so", async () => {
  const h = lab(desk(win("Fern Book", [button("Frobnicate"), field("Name")])), { replies: [click("Frobnicate"), click("Frobnicate")] });
  const card = await h.start("Get this book ready for the meeting and tidy it");
  assert.equal(h.asked.length, 2);
  assert.match(card.text, /doesn’t name this one/);
});

// ---- Settings ----
test("switches that share, allow or delete are never joined with other fields", async () => {
  const share = control("switch", "Share usage data", { checked: false });
  const d = desk(win("Fern Book", [field("Name"), share]));
  let h = lab(d, { replies: [put({ Name: "Moss", "Share usage data": "on" }), put({ Name: "Moss" })] });
  let card = await h.start("Change the name in this form to Moss and leave the rest");
  assert.match(h.asked[1].note, /gives a right, shares/);
  assert.doesNotMatch(card.text, /usage/);
  h = lab(d, { replies: [put({ Name: "Moss", "Share usage data": "on" })] });
  card = await h.start("Change the name in this form to Moss, then turn on share usage data");
  assert.doesNotMatch(card.text, /usage/);
  assert.equal(native.setting({ role: "switch", name: "Share usage data" }, "on", "Turn on share usage data"), "own");
  assert.equal(native.setting({ role: "combobox", name: "Visible to" }, "Everyone", "Rename it"), "unasked");
  assert.equal(native.setting({ role: "checkbox", name: "Fragile" }, "on", "Mark it as fragile"), "ask");
  assert.equal(native.setting({ role: "checkbox", name: "Heavy" }, "on", "Mark it as fragile"), "unsure");
});

// ---- Lists ----
test("a list that uses its buttons again for another row does not mislead a press", async () => {
  const star = button("Star", { row: "Ash · 1" });
  const d = desk(win("Trees", [star]));
  const h = lab(d, { replies: [click("Star"), done] });
  const card = await h.start("Star Ash in this list");
  assert.match(card.text, /in the row “Ash · 1”/);
  star.row = "Birch · 2";
  await h.press(card, "Press once");
  assert.deepEqual(d.log, []);
});
test("a new reader process never presses by an old number", async () => {
  const [a, b] = [button("Star", { row: "Ash" }), button("Star", { row: "Birch" })];
  const d = desk(win("Trees", [a, b]));
  const h = lab(d, { replies: [click("Star"), done] });
  const card = await h.start("Star Ash in this list");
  // The reader ended and counts anew: Birch has the number Ash had.
  [a.id, b.id] = [b.id, a.id];
  a.does = () => d.log.push("ash");
  b.does = () => d.log.push("birch");
  await h.press(card, "Press once");
  assert.ok(!d.log.includes("birch"));
  assert.ok(d.log.includes("ash"));
});
test("half a name is not the person that was meant", async () => {
  assert.equal(native.otherName("Open Ada Nolan and set her to Late", "Ada Quill · Early"), "Ada Nolan");
  assert.equal(native.otherName("Open Ada Nolan", "Ada Nolan · Early"), "");
  assert.equal(native.otherName("Open the entry for Friday", "Friday"), "");
  // The app's own name is not looked for in its list, also as "Guest Book's".
  for (const goal of ["Open Guest Book's entry for the pine guest", "In Guest Book, open the pine guest"])
    for (const title of ["Guest Book", "Pine - Guest Book"]) assert.equal(native.otherName(goal, "Pine guest", [title]), "");
  assert.equal(native.otherName("Open Ada Nolan's page", "Ada Quill", ["Ada Nolan - Guests"]), "Ada Nolan");
  const w = win("Guests", [row("Ada Quill"), row("Bo Reed")], { scrolls: ["down"], turn: (x) => { x.controls = [row("Cy Stone"), row("Ada Nolan")]; x.scrolls = []; } });
  const d = desk(w);
  let h = lab(d, { replies: [click("Ada Quill"), click("Ada Nolan")] });
  let card = await h.start("Choose Ada Nolan in this list");
  assert.match(card.text, /Scroll down to find “Ada Nolan”/);
  card = await h.press(card, "Scroll");
  assert.match(card.text, /Choose “Ada Nolan”/);
  // At the end of the list the person is asked.
  h = lab(desk(win("Guests", [row("Ada Quill"), row("Bo Reed")])), { replies: [click("Ada Quill")] });
  const r = await h.start("Choose Ada Nolan in this list");
  assert.match(r.text, /can’t find “Ada Nolan”/);
});
test("the model is told when a list is only a part", async () => {
  const h = lab(desk(win("Guests", [row("Ada"), row("Bo")], { scrolls: ["down"] })), { replies: [click("Ada")] });
  await h.start("Choose Ada in this list");
  assert.match(h.asked[0].lists[0].note, /part/);
});

// ---- Notices ----
test("only a plain notice is closed without asking, and the task goes on after it", async () => {
  const later = (w) => (w.cover = "Try the summer look", w.controls.push(button("Not now", { onTop: true, does: gone })));
  const w = win("Fern Book", [button("Start"), field("Name")]);
  w.controls[0].does = later;
  const d = desk(w);
  const h = lab(d, { free: true, replies: [click("Start"), put({ Name: "Moss" }), put({ Name: "Moss" }), done, done] });
  const r = await h.start("Start this, then change the name to Moss");
  // Closed by itself.
  assert.ok(d.log.includes("press Not now"));
  assert.match(r.text, /^Done\./);
});
test("a cover that holds a draft or warns is never closed by rule", async () => {
  for (const [cover, more] of [["You have an unsaved draft", []], ["Comments", [field("Comment", { onTop: true })]]]) {
    const w = win("Fern Book", [field("Name"), ...more, button("Close", { onTop: true, does: gone })], { cover });
    const d = desk(w);
    const h = lab(d, { free: true, replies: [put({ Name: "Moss" }), click("Close")] });
    await h.start("Change the name in this form to Moss and check it");
    assert.deepEqual(d.log, []);
    assert.match(JSON.stringify(h.asked.at(-1)), /may lose what lies there/);
  }
});
// ---- What leaves this computer ----
test("a window that only shares a word is read after a yes, never before", async () => {
  const make = () => desk(win("Fern Book", [field("Name")]), win("Packing Slip", [], { text: ["Name: Juniper"] }), win("Slip of the Tongue - Mail", [], { text: ["secret plan"] }));
  let h = lab(make(), { replies: [put({ Name: "Juniper" })] });
  let r = await h.start("Set the name to the one on the slip");
  assert.equal(h.asked.length, 0);
  assert.match(r.text, /Read “Packing Slip” as well\?/);
  r = await h.press(r, "Read it too");
  assert.match(JSON.stringify(h.asked[0]), /Juniper/);
  assert.doesNotMatch(JSON.stringify(h.asked[0]), /secret plan/);
  // A shared word that points nowhere stays here.
  h = lab(make(), { replies: [put({ Name: "Moss" })] });
  await h.start("Change the name in this form to Moss, not packing");
  assert.doesNotMatch(JSON.stringify(h.asked), /Juniper|Packing Slip/);
});
test("a terminal inside an ordinary window is left alone", async () => {
  const h = lab(desk(win("Fern Book", [field("Name")], { terminal: true })), { replies: [put({ Name: "x" })] });
  await h.start("Change the name in this form to Moss, all of it");
  assert.equal(h.asked.length, 0);
});

// ---- Done means done ----
test("a refused save is not reported as done", async () => {
  const w = win("Fern Book", [field("Copies"), button("Save", { does: (x) => (x.notices = ["Copies must be 1 to 9"]) })]);
  // With no model there is nobody to look at it, so the words are passed on.
  let d = desk(w);
  let h = lab(d, { sharing: false });
  let r = await h.press(await h.press(await h.start("Set copies to 12 and save it"), "Fill in once"), "Press once");
  assert.doesNotMatch(r.text, /^Done/);
  assert.match(r.text, /Copies must be 1 to 9/);
  // The model saying so does not make it true.
  w.notices = [];
  d = desk(w);
  h = lab(d, { replies: [done, done] });
  r = await h.press(await h.press(await h.start("Set copies to 12 and save it"), "Fill in once"), "Press once");
  assert.doesNotMatch(r.text, /^Done/);
});
test("a clear yes, or a window that closes, still ends a plain request without a model", async () => {
  const w = win("Fern Book", [field("Copies"), button("Save", { does: (x) => (x.notices = ["Saved"]) })]);
  const h = lab(desk(w), { replies: [] });
  const r = await h.press(await h.press(await h.start("Set copies to 7 and save it"), "Fill in once"), "Press once");
  assert.match(r.text, /^Done\./);
  assert.equal(h.asked.length, 0);
});
test("a clock is not an answer to a press", async () => {
  let t = 10;
  const w = win("Fern Book", [button("Start")], { text: ["Now 10:00:10", "Open for 10 s"] });
  const d = desk(w);
  const read = d.reader.wait;
  d.reader.wait = async (...a) => (t++, (w.text = ["Now 10:00:" + t, "Open for " + t + " s"]), read(...a));
  const first = d.reader.read;
  d.reader.read = async (...a) => (t++, (w.text = ["Now 10:00:" + t, "Open for " + t + " s"]), first(...a));
  const h = lab(d, { replies: [click("Start")] });
  const r = await h.press(await h.start("Press Start in this window, then stop"), "Press once");
  assert.match(r.text, /couldn’t see a change/);
});
test("text that keeps changing cannot make it look for ever", async () => {
  let t = 0;
  const w = win("Fern Book", [button("Start")], { scrolls: ["down"], text: ["tick"] });
  const d = desk(w);
  const read = d.reader.read;
  d.reader.read = async (...a) => ((w.text = ["Word" + "abcdefgh"[++t % 8]]), read(...a));
  const ask = { do: "ask", text: "Which colour?" };
  const h = lab(d, { replies: Array(20).fill(ask) });
  const r = await h.start("Pick the right colour in this window and tell me");
  assert.match(r.text, /Which colour\?/);
  assert.ok(h.asked.length <= 3, String(h.asked.length));
});
test("entered is not saved, and that is said", async () => {
  const make = () => desk(win("Fern Book", [field("Name"), button("Save", { does: (x) => (x.notices = ["Saved"]) })]));
  let h = lab(make(), { replies: [put({ Name: "Moss" }), done, done, done] });
  let r = await h.press(await h.start("Change the name in this form to Moss, all of it"), "Fill in once");
  assert.match(r.text, /Press “Save”\?/);
  assert.match(r.text, /doesn’t mention saving/);
  h = lab(make(), { replies: [put({ Name: "Moss" }), done, done, done] });
  r = await h.press(await h.start("Change the name in this form to Moss, but do not save it"), "Fill in once");
  assert.match(r.text, /entered but not saved yet, as you asked/);
});

// ---- Values ----
test("adding to a note keeps what is there", async () => {
  const note = field("Notes", { value: "Water weekly", lines: true });
  const d = desk(win("Fern Book", [note]));
  let h = lab(d, { replies: [put({ Notes: "Repot in May" }), done, done] });
  let card = await h.start('Add "Repot in May" to the notes of this one');
  assert.equal(h.asked[0].controls[0]["holds text"], true);
  assert.match(card.text, /adds “Repot in May” after what is there/);
  assert.doesNotMatch(card.text, /deleted/);
  await h.press(card, "Fill in once");
  assert.equal(note.value, "Water weekly\nRepot in May");
  // Replacing it says what is lost.
  h = lab(desk(win("Fern Book", [field("Notes", { value: "Water weekly" })])), { replies: [put({ Notes: "Dry" })] });
  card = await h.start("Set the notes to Dry");
  assert.match(card.text, /The text that is in “Notes” now is deleted/);
  assert.equal(native.adds("Set the notes to Dry", note), false);
  assert.equal(native.adds("Replace the notes and add Dry to the notes", note), false);
});
test("words that say where a value is are not typed as the value", () => {
  for (const input of ["Set the name to the one on the slip", "Set the date to tomorrow", "Set copies to twice the old number", "Set owner to me", "Set the total to the sum of both", "Set price to 5 more"])
    assert.equal(loop.shape(input, true).vague, true, input);
  for (const input of ['Set the name to "The One"', "Set copies to 12", "Set the name to Moss and colour to Dark Green", "Set status to Ready"])
    assert.equal(loop.shape(input, true).vague, undefined, input);
  assert.equal(new loop.Loop("Set the date to tomorrow").wanted, undefined);
  assert.equal(loop.parse("Set the date to tomorrow").plain, undefined);
});
test("polite words and marks that may belong to a value are not cut off", () => {
  assert.equal(loop.shape("Set the title to Well done!").vague, true);
  assert.equal(loop.shape("Set the title to Many thanks").vague, true);
  assert.equal(loop.parse("Set the title to Well done!").goal, "Set the title to Well done!");
  for (const input of ["Set copies to 12, thanks", "Set copies to 12 please", "Set copies to 12.", "Set copies to 12 and save it, thanks!"])
    assert.equal(loop.shape(input).vague, undefined, input);
});
test("a field that writes a value its own way has it, and one that refuses is not asked twice", async () => {
  const time = field("Start", { tidies: (v) => v.padStart(5, "0") });
  let d = desk(win("Fern Book", [time]));
  let h = lab(d, { replies: [done, done] });
  let r = await h.press(await h.start("Set start to 9:30"), "Fill in once");
  assert.equal(time.value, "09:30");
  assert.match(r.text, /its own form/);
  const stiff = field("Start");
  Object.defineProperty(stiff, "value", { get: () => "x", set() {}, enumerable: true });
  h = lab(desk(win("Fern Book", [stiff])), { replies: [put({ Start: "9:30" }), put({ Start: "9:30" }), { do: "ask", text: "Which time?" }, { do: "ask", text: "Which time?" }] });
  r = await h.press(await h.start("Set start to 9:30"), "Fill in once");
  assert.match(h.asked.at(-1).note, /did not keep/);
});
test("a day or a time may be written the way the field wants it, and nothing else", () => {
  assert.equal(sameAs("2027-03-03", ["due on 3 March 2027"]).words, "3 March 2027");
  assert.equal(sameAs("2027-03-04", ["due on 3 March 2027"]), null);
  assert.equal(sameAs("03/04/2027", ["due 3 April 2027"]).unclear, true);
  assert.equal(sameAs("03/04/2027", ["due 3 April 2027"], "Date (DD/MM/YYYY)").words, "3 April 2027");
  assert.equal(sameAs("15:00", ["at 3pm"]).words, "3pm");
  assert.equal(sameAs("15:00", ["at 3"]), null);
  const w = { address: "0x1", title: "Book", lines: [], scrolls: [], covers: [] };
  const view = { native: true, target: w, windows: [w], lists: [], controls: [{ id: 1, win: 0, address: "0x1", role: "textbox", name: "Due", editable: true }] };
  const l = new loop.Loop("Make this due on 3 March 2027 and nothing more", 0, { native: true });
  const say = (value) => loop.decide(JSON.stringify({ do: "fill", fields: [{ n: 1, value }] }), l, view);
  assert.equal(say("2027-03-03").fields[0].as, "3 March 2027");
  assert.ok(say("2027-03-05").bad);
});
test("a slider is moved to its number and never past its ends", async () => {
  const level = control("slider", "Humidity", { scale: [0, 40, 100, 1] });
  const d = desk(win("Fern Book", [level]));
  let h = lab(d, { replies: [put({ Humidity: "140" }), put({ Humidity: "65" }), done, done] });
  const card = await h.start("Bring humidity in this window to 65 or 140");
  assert.match(h.asked[1].note, /goes from 0 to 100/);
  const w = d.wins[0];
  d.focus = level;
  Object.defineProperty(level, "focused", { get: () => d.focus === level, enumerable: true });
  await h.press(card, "Fill in once");
  assert.equal(level.scale[1], 65);
  assert.equal(w.controls.length, 1);
});
test("a reply in a form that does not exist says that nothing was pressed", () => {
  const w = { address: "0x1", title: "Book", lines: [], scrolls: [], covers: [] };
  const view = { target: w, windows: [w], lists: [], controls: [{ id: 1, win: 0, address: "0x1", role: "button", name: "Dismiss" }] };
  assert.match(native.decide({ do: "dismiss", n: 1 }, { goal: "x", notes: [], lines: new Set() }, view).bad, /nothing was done or pressed.*"do":"click","n":1/);
  assert.equal(loop.onlyAsks("Clicking Dismiss has not closed it. Which one should I use?"), "Which one should I use?");
});
test("a page's switches that share or allow follow the same rule", async () => {
  const cards = [];
  const h = { review: (a, text) => (cards.push(a), text), needsYou: (text) => text, titleOf: () => "Page" };
  const box = (name) => ({ role: "checkbox", name, checked: false, box: [1, 1, 5, 5], editable: true });
  const view = { target: { title: "Plot form" }, snap: {}, controls: [], state: "s" };
  const run = (goal, names) => {
    const l = new loop.Loop(goal, 0);
    return loop.review(h, l, view, names.map((n) => ({ control: box(n), value: "on", from: "model" })));
  };
  assert.match(run("Tick fragile in this form", ["Fragile", "Share my location"]), /I leave “Share my location” to you/);
  assert.deepEqual(cards.at(-1).fields.map((f) => f.control.name), ["Fragile"]);
});

// ---- Saves that ask, and moves that land wrong ----
test("a question that comes up after saving is answered once, and nothing is saved twice", async () => {
  const ask = "That is longer than most stays. Is 40 right?";
  const w = win("Stay Book", [field("Nights", { value: "3" }), button("Save", {
    does: (x) => {
      x.text = [ask];
      const end = (kept) => () => {
        x.text = [];
        x.controls = x.controls.slice(0, 2);
        if (!kept) x.controls[0].value = "3";
        x.saved = kept ? x.controls[0].value : x.saved;
      };
      x.controls.push(button("Take the long stay", { does: end(true) }), button("Keep 3", { does: end(false) }));
    },
  })]);
  const begin = async (replies) => {
    const d = desk(w);
    const h = lab(d, { replies });
    const r = await h.press(await h.press(await h.start("Set nights to 40, then save"), "Fill in once"), "Press once");
    return { d, h, r };
  };
  // While it is open, nothing the model says makes it done.
  let { d, h, r } = await begin([done, done]);
  assert.doesNotMatch(r.text, /^Done/);
  assert.match(r.text, /Is 40 right/);
  Object.assign(w, { text: [], controls: w.controls.slice(0, 2) });
  w.controls[0].value = "3";
  // The request doesn't name the button, so it is chosen twice.
  ({ d, h, r } = await begin([click("Take the long stay"), click("Take the long stay"), done, done]));
  assert.match(r.text, /Take the long stay/);
  assert.match(h.asked[0].note, /nothing says yet/);
  r = await h.press(r, "Press once");
  assert.equal(w.saved, "40");
  assert.match(h.asked[2].note, /do not save it again/);
  assert.match(r.text, /^Done/);
  assert.equal(d.log.filter((l) => l === "press Save").length, 1);
  // The answer that puts the old value back is no save.
  Object.assign(w.controls[0], { value: "3" });
  w.saved = undefined;
  ({ d, h, r } = await begin([click("Keep 3"), click("Keep 3"), done, done, done]));
  if (labels(r).includes("Press once")) r = await h.press(r, "Press once");
  assert.equal(w.saved, undefined);
  assert.doesNotMatch(r.text, /^Done/);
});
test("a move that lands wrong is told, and is put back only after a yes", async () => {
  const pointer = require("../live/pointer");
  const real = pointer.drag;
  try {
    const names = ["Ash", "Birch", "Cedar", "Dune"];
    const w = win("Trees", names.map((x) => row(x)));
    const d = desk(w);
    let lands = ["Ash", "Dune", "Birch", "Cedar"];
    let drags = 0;
    pointer.drag = async (from, to, signal, asks) => {
      assert.equal(await asks.start(), true);
      assert.equal(await asks.end(), true);
      drags++;
      w.controls = lands.map((x) => w.controls.find((c) => c.name === x));
      d.cursor = { ...to };
      return true;
    };
    const h = lab(d, { replies: [(a) => ({ do: "drag", n: n(a, "Dune"), to: n(a, "Ash"), side: "before" }), { do: "ask", text: "Try again?" }] });
    let r = await h.start("Move Dune to the top of the list");
    r = await h.press(r, "Move once");
    assert.match(r.text, /landed in place 2, after “Ash”/);
    assert.equal(drags, 1);
    lands = names;
    r = await h.press(r, "Move back");
    assert.deepEqual(w.controls.map((c) => c.name), names);
    assert.match(h.asked.at(-1).note, /move is not done yet/);
    assert.doesNotMatch(r.text, /^Done/);
    // When other rows moved as well, one move cannot mend it.
    lands = ["Cedar", "Dune", "Ash", "Birch"];
    const h2 = lab(d, { replies: [(a) => ({ do: "drag", n: n(a, "Dune"), to: n(a, "Ash"), side: "before" })] });
    r = await h2.start("Move Dune to the top of the list");
    r = await h2.press(r, "Move once");
    assert.ok(!labels(r).includes("Move back"));
    assert.match(r.text, /Check the order/);
  } finally {
    pointer.drag = real;
  }
});
test("a row that cannot be chosen goes back to the model once, a dead button never", async () => {
  const w = win("Queue", [row("Cy"), button("Claim", { row: "Cy", does: (x) => x.notices.push("Claimed by you") })]);
  const d = desk(w);
  // This list has no choice to make.
  const press = d.desktop.press;
  d.desktop.press = async (...a) => (await press(...a), void delete w.controls[0].selected);
  const h = lab(d, { replies: [click("Cy"), click("Claim"), done, done] });
  let r = await h.press(await h.start("Press Claim for Cy"), "Choose once");
  assert.match(h.asked[1].note, /can’t be chosen/);
  assert.match(r.text, /Press “Claim” in the row “Cy”/);
  assert.match((await h.press(r, "Press once")).text, /^Done/);
  const again = lab(d, { replies: [click("Cy"), click("Cy")] });
  r = await again.press(await again.start("Press Claim for Cy"), "Choose once");
  if (labels(r).includes("Choose once")) r = await again.press(r, "Choose once");
  assert.match(r.text, /couldn’t see a change/);
  const dead = lab(desk(win("Queue", [button("Claim")])), { replies: [click("Claim"), done] });
  assert.match((await dead.press(await dead.start("Press Claim here"), "Press once")).text, /couldn’t see a change/);
  assert.ok(dead.asked.length <= 1);
});
