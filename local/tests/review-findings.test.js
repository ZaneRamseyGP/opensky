"use strict";
// What two reviewers found in this version, each kept from coming back.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const P = require("./page-lab");
const { both, site, card, order, saves, control, field, button, row, win, desk, lab, labels, click, put, done } = require("./both-lab");
const taskLoop = require("../live/task-loop");
const native = require("../live/native-surface");
const about = require("../live/page-intent");
const { hourMeant } = require("../live/numbers");
const { timesIn } = require("../live/when");
const input = require("../live/native-input");
const has = (r) => r.buttons.map((b) => b.label);
const ask = { do: "ask", text: "What next?" };
const many = (r) => Array(6).fill(r);
const sw = (name, y, checked) => ({ role: "checkbox", name, box: [60, y, 200, 30], checked });
const fill = (fields) => ({ do: "fill", fields });
const box = (name) => control("textbox", name, { editable: true, value: "" });

// ---- A question of the model is not the person's order ----
const answer = (h, r, words) => (words === null ? h.press(r, "Continue") : h.send(words));
test("no answer to a question hands a page in, however it is worded", async () => {
  for (const words of [null, "no", "yes", "12"]) {
    const h = P.lab({ controls: [P.text("Note", 100), P.button("Submit application", 200)],
      replies: [fill([{ n: 1, value: "window seat" }]), { do: "ask", text: "Besides “Note”, shall I submit the application now?" }, ...many({ do: "click", n: 2 })] });
    let r = await h.press(await h.send("Fill in the note on this form with window seat"), "Fill in once");
    r = await answer(h, r, words);
    assert.ok(!has(r).includes("Click once"), words + ": " + r.text);
    assert.ok(!h.events.includes("click Submit application"));
  }
});
test("a yes to the model's question does not turn sharing on", async () => {
  for (const words of [null, "no", "yes"]) {
    const h = P.lab({ controls: [P.text("Note", 100), sw("Public listing", 150, false)],
      replies: [fill([{ n: 1, value: "window seat" }]), { do: "ask", text: "Besides “Note”, should I turn on public listing?" }, ...many(fill([{ n: 2, value: "on" }]))] });
    let r = await h.press(await h.send("Fill in the note on this form with window seat"), "Fill in once");
    r = await answer(h, r, words);
    assert.doesNotMatch(r.text, /Public listing · on/, String(words));
  }
});
test("a value that only the model said is not taken as the person's", async () => {
  const run = async (words) => {
    const h = P.lab({ controls: [P.text("Note", 100), P.text("Amount", 150)],
      replies: [fill([{ n: 1, value: "window seat" }]), { do: "ask", text: "Is the amount 9500?" }, ...many(fill([{ n: 2, value: "9500" }]))] });
    const r = await h.press(await h.send("Fill in the note on this form with window seat"), "Fill in once");
    return { r: await answer(h, r, words), h };
  };
  for (const words of [null, "no", "yes but not that much"]) assert.doesNotMatch((await run(words)).r.text, /Amount · 9500/, String(words));
  const { r, h } = await run("yes");
  assert.match(r.text, /Amount · 9500 \(suggested by Claude, you said yes\)/);
  assert.match(JSON.stringify(h.asked.at(-1).corrections), /Asked “Is the amount 9500\?”, the person answered: yes/);
});
test("a yes to saving brings the card for saving, a no does not", async () => {
  for (const [words, card_] of [["yes", true], ["no", false]]) {
    const h = P.lab({ replies: [fill([{ n: 2, value: "fragile" }]), { do: "ask", text: "Shall I press “Apply” as well?" }, ...many({ do: "click", n: 3 })] });
    let r = await h.press(await h.send("Fill in the note on this form with fragile"), "Fill in once");
    r = await h.send(words);
    assert.equal(/Click “Apply”/.test(r.text), card_, words + ": " + r.text);
  }
});

// ---- A page or window that became another one while its card was up ----
test("another page than the one on the card is not read on that yes", async () => {
  const page = order(), app = card();
  const h = both(desk(app, page), page, { replies: [put({ Due: "9 March" }), done] });
  let r = await h.go("Take the due date from the Order 88 page and put it in Receiving Desk");
  assert.match(r.text, /Order 88/);
  page.title = "Family diary - Google Chrome";
  page.text = ["Dear diary, I am leaving on Friday"];
  r = await h.press(r, "Bring forward");
  assert.match(r.text, /Family diary/);
  assert.match(r.text, /another page than before/);
  assert.doesNotMatch(h.sent(), /diary|Friday/);
  r = await h.press(r, "Read this page");
  assert.match(h.sent(), /leaving on Friday/, "after its own yes it is read");
});
test("a counter in the title is still the same page", async () => {
  const page = order(), app = card();
  const h = both(desk(app, page), page, { replies: [put({ Due: "9 March" }), done] });
  let r = await h.go("Take the due date from the Order 88 page and put it in Receiving Desk");
  page.title = "(2) Order 88 - Google Chrome";
  r = await h.press(r, "Bring forward");
  assert.match(r.text, /Due · 9 March/);
});
test("another document in a window is not read on the yes for the first one", async () => {
  for (const web of [true, false]) {
    const slip = win("Packing Slip", [field("Phone")], { text: ["Slip 12"] });
    const page = order(), front = win("Receiving Desk", [field("Phone")]);
    const h = web ? both(desk(page, slip), page, { replies: [ask, ask] }) : lab(desk(front, slip), { replies: [ask, ask] });
    let r = await (web ? h.go("Copy the phone from this page into the slip") : h.start("Copy the phone from the slip into Receiving Desk"));
    assert.match(r.text, /Packing Slip/);
    slip.title = "Letter to my lawyer";
    slip.text = ["I want to sell the house"];
    r = await h.press(r, "Read it too");
    assert.match(r.text, /Read “Letter to my lawyer” as well/);
    assert.doesNotMatch(JSON.stringify(h.asked), /lawyer|house/);
  }
});

// ---- Where a value was read ----
test("a card names every place that showed the value, and never just “this page”", async () => {
  const app = win("Clinic Notes", [
    row("Ines Varga", { does: (w) => (w.text = ["Reason: early stage lupus"]) }),
    row("Ivo Vance", { does: (w) => (w.text = ["Reason: none"]) }),
  ]);
  const page = site("Public feedback", [box("Comment")], ["Leave a comment"]);
  let h = both(desk(page, app), page, { replies: [click("Ines Varga"), click("Ivo Vance"), put({ Comment: "early stage lupus" }), done, done] });
  let r = await h.go("Look at Ines Varga and Ivo Vance in Clinic Notes and put a comment on this page");
  r = await h.press(await h.press(r, "Choose once"), "Choose once");
  assert.match(r.text, /early stage lupus \(from “Clinic Notes”, seen earlier\)/);
  const one = win("Clinic Notes", [field("Reason")], { text: ["Reason: early stage lupus"] });
  const two = win("Ward List", [row("Bed 4")], { text: ["Ines: early stage lupus"] });
  const form = site("Public feedback", [box("Comment")], ["Leave a comment"]);
  h = both(desk(form, one, two), form, { replies: [put({ Comment: "early stage lupus" }), done, done] });
  r = await h.go("Compare Clinic Notes with Ward List and put a comment on this page");
  assert.match(r.text, /early stage lupus \(from “(?:Clinic Notes|Ward List)” and “(?:Clinic Notes|Ward List)”\)/);
});
test("a page button is said to save only what that page holds", async () => {
  const app = win("Clinic Notes", [field("Private remark"), button("Save", { does: saves })], { text: ["Reason lupus"] });
  const page = site("Public feedback", [box("Comment"), button("Save comment", { does: (w) => (w.notices = ["Saved"]) })], ["Leave a comment"]);
  const h = both(desk(page, app), page, { replies: [put({ "Private remark": "call the lawyer" }), put({ Comment: "Hello" }), click("Save comment"), done, done] });
  let r = await h.go("Enter call the lawyer as the private remark in Clinic Notes, then put Hello as the comment on this page and save the comment");
  r = await h.press(await h.press(r, "Fill in once"), "Fill in once");
  assert.match(r.text, /Comment is Hello/);
  assert.doesNotMatch(r.text, /lawyer/);
});

// ---- Pictures ----
test("no picture for a request that presses nothing", async () => {
  for (const [goal, extra, pictures] of [
    ["Copy the due date from this page into Receiving Desk", {}, 0],
    ["Press the round one on this page, then copy the due date into Receiving Desk", {}, 1],
  ]) {
    const page = site("Order 88", [button("Print")], ["Due 9 March"], { site: extra }), app = card();
    const h = both(desk(page, app), page, { replies: [{ do: "look" }, ask, ask] });
    await h.go(goal);
    assert.equal(h.pictures ?? 0, pictures, goal + JSON.stringify(extra));
  }
});
// ---- Sliders, numbers and menus that give something away ----
test("a right is a right as a slider, number, day or menu too", async () => {
  const c = (role, name, more) => ({ role, name, ...more });
  const goal = "enter 3 boxes as the note";
  for (const item of [c("slider", "Share usage data"), c("textbox", "Allow remote access for", { number: true }), c("textbox", "Delete after", { format: "date" }), c("calendar", "Share until"), c("combobox", "Share usage with"), c("slider", "Camera access")])
    assert.equal(native.setting(item, "3", goal), "unasked", item.name);
  assert.equal(native.setting(c("slider", "Share usage data"), "3", "set share usage data to 3"), "own");
  for (const item of [c("slider", "Brightness"), c("textbox", "Boxes", { number: true }), c("combobox", "Location"), c("calendar", "Visit day")])
    assert.equal(native.setting(item, "3", goal), "ask", item.name);
  const app = win("Privacy Panel", [control("slider", "Share usage data", { scale: [0, 0, 3, 1] }), field("Note")]);
  const h = lab(desk(app), { replies: many(put({ "Share usage data": "3", Note: "3 boxes" })) });
  assert.doesNotMatch((await h.start("In Privacy Panel, enter 3 boxes as the note")).text, /Share usage data · 3/);
  const page = P.lab({ controls: [P.text("Note", 200)], replies: many(fill([{ n: 1, value: "3" }, { n: 2, value: "3 boxes" }])) });
  page.extra = [{ role: "slider", name: "Share usage data", box: [60, 100, 200, 30], scale: [0, 0, 3, 1] }];
  assert.doesNotMatch((await page.send("Fill in this form with the note 3 boxes")).text, /Share usage data · 3/);
});

// ---- The look at the page in front ----
test("a hint about the page needs the pages setting", async () => {
  for (const [host, pages, told] of [[undefined, true, true], [undefined, false, false], ["alderbank.com", true, true]]) {
    const sent = [];
    const ready = (s) => (s === "pages" ? pages : s === "text");
    const front = { ...P.window, title: "Overview - Google Chrome" };
    const h = P.lab({ replies: [], personal: true });
    h.operator.cloud = () => ({ ready, prepare() {} });
    h.operator.look = () => ({ front, named: [], browsers: [], hinted: [], all: [] });
    h.operator.peek = async () => ({ controls: [{ role: "textbox", name: "Overdraft limit" }], lines: ["Arrears notice sent to Priya"], signIn: false, partial: false, ...(host && { host }) });
    h.task.brain.models = { fast: { ready, ask: async ({ text }) => (sent.push(text), '{"job":"none"}'), stop() {} } };
    await h.task.understand("Did the arrears notice for my overdraft already go to Priya", h.controller.signal, () => {});
    assert.equal(/"page"/.test(sent.join()), told, JSON.stringify([host, pages, sent]));
  }
});
test("small talk and questions about the world do not look at the page", () => {
  const seen = { controls: [{ role: "textbox", name: "Seats" }], lines: ["Table 4"] };
  for (const s of ["Hi", "Hello there!", "Thanks", "thank you so much", "good morning", "mute", "next song", "pause the music", "lock the screen"]) assert.equal(about.forNobody(s), true, s);
  for (const s of ["set volume to 40", "next", "thanks, now save it", "play the second one", "hi, change the seats to 4"]) assert.equal(about.forNobody(s), false, s);
  for (const s of ["What time is it?", "What is the capital of Peru?", "who wrote the first novel", "When was the Eiffel Tower built?"]) assert.equal(about.worth(s, seen), false, s);
  for (const s of ["is it still free", "when is the next one", "who is it for", "how long is it", "What is the capital of Table 4"]) assert.equal(about.worth(s, seen), true, s);
});

// ---- A reply that was asked for early ----
test("an early reply with a time is dropped once a time on the page has moved on", async () => {
  const h = P.lab({ controls: [P.text("Passenger", 100), P.text("Pick-up", 150)], content: "Mira Holt\nTrain arrives at\n14:05",
    replies: [fill([{ n: 1, value: "Mira Holt" }]), fill([{ n: 2, value: "14:05" }]), fill([{ n: 2, value: "16:20" }])] });
  const r = await h.send("Fill in this form from the page: the passenger, and the pick-up is when the train arrives");
  h.onExec = () => (h.content = "Mira Holt\nTrain arrives at\n16:20");
  assert.match((await h.press(r, "Fill in once")).text, /Pick-up · 16:20/);
});
test("nothing is pressed in a calendar that something came up over", async () => {
  for (const cover of [false, true]) {
    let shown = [2026, 12], at = [2026, 12, 1], covered = false, cursor = { x: 1, y: 1 };
    const presses = [];
    const b = (x, y) => [x, y, 20, 20];
    const days = Array.from({ length: 28 }, (_, i) => b(100 + 25 * (i % 7), 200 + 25 * Math.floor(i / 7)));
    const item = () => ({ id: 1, win: 0, role: "calendar", name: "Visit day", address: "0xa1", box: [100, 100, 200, 300], format: "date", editable: true, ...(covered && { covered }), cal: { open: true, at, fold: false, shown, turn: [b(100, 150), b(280, 150)], years: [], days } });
    const target = { native: true, pid: 5, address: "0xa1", title: "Visits", rect: [0, 0, 800, 600] };
    const desktop = {
      check: async (t) => t, pointCheck: async () => {}, move: async (p) => { cursor = p; }, idle: async () => {}, query: async () => ({ ...cursor }), exec: async () => "ok",
      press: async () => {
        presses.push(covered);
        if (cursor.y < 180) shown = shown[1] === 12 ? [2027, 1] : [2027, shown[1] + 1];
        else at = [...shown, days.findIndex((d) => cursor.x >= d[0] && cursor.x < d[0] + 20 && cursor.y >= d[1] && cursor.y < d[1] + 20) + 1];
        covered = cover;
      },
    };
    const kit = input.createKit({ desktop, reader: { read: async () => ({ controls: [item()], unnamed: [], windows: [{ kit: "gtk4" }] }), check: async () => [{ found: true, active: true, focused: true }] } });
    kit.hands.observe = async () => ({ finish: async () => true, close: async () => {} });
    const run = input.fill(kit, target, item(), "14 February 2027", new AbortController().signal);
    if (cover) await assert.rejects(run, { code: "CHANGED" });
    else assert.equal((await run).ok, true);
    assert.ok(presses.every((p) => !p), JSON.stringify(presses));
  }
});

// ---- Saving ----
test("a button that makes the entry gets its card, and nothing is called done before", async () => {
  const h = P.lab({ controls: [P.text("Guest", 100), P.button("Add guest", 200)], replies: [fill([{ n: 1, value: "Mira" }]), { do: "click", n: 2 }, done] });
  let r = await h.press(await h.send("Fill in this form, the guest is Mira"), "Fill in once");
  assert.match(r.text, /Click “Add guest”/);
  // Not when the request says to leave it.
  const g = P.lab({ controls: [P.text("Guest", 100), P.button("Add guest", 200)], replies: [fill([{ n: 1, value: "Mira" }]), { do: "click", n: 2 }, done] });
  r = await g.press(await g.send("Fill in this form, the guest is Mira, but do not add it yet"), "Fill in once");
  assert.doesNotMatch(r.text, /Click “Add guest”/);
  assert.doesNotMatch(r.text, /^Done/);
});
test("filled in and not saved never opens with done", async () => {
  for (const [name, reply] of [["Save", { do: "click", n: 2 }], ["Save", done], ["Submit request", done]]) {
    const h = P.lab({ controls: [P.text("Guest", 100), P.button(name, 200)], replies: [fill([{ n: 1, value: "Mira" }]), reply, done, done] });
    const r = await h.press(await h.send("Fill in this form, the guest is Mira"), "Fill in once");
    assert.doesNotMatch(r.text, /^Done/, name);
    assert.match(r.text, new RegExp("I haven’t pressed “" + name + "”"));
    assert.deepEqual(h.events.filter((e) => e.startsWith("click ")), ["click Guest"]);
  }
});
const saving = async (then, replies = [done, done]) => {
  const h = P.lab({ controls: [P.text("Copies", 100), P.button("Save", 200)], replies });
  let r = await h.press(await h.send("Set copies to 40 and press save"), "Fill in once");
  h.onClick = (item) => item.name === "Save" && then(h);
  r = await h.press(r, "Click once");
  return { h, r };
};
test("an error in plain text after saving is no success", async () => {
  const { r } = await saving((h) => (h.content = "Weekly stock\nCopies must be 1 to 9"));
  assert.match(r.text, /says “Copies must be 1 to 9”/);
  assert.doesNotMatch(r.text, /^Done/);
});
test("a page that says it was saved is believed, one that says nothing is told as such", async () => {
  let { r } = await saving((h) => (h.content = "Weekly stock\nYour changes were saved"));
  assert.match(r.text, /^Done\./);
  assert.doesNotMatch(r.text, /does not say/);
  ({ r } = await saving((h) => (h.controls[1] = { ...h.controls[1], focused: true, disabled: true })));
  assert.match(r.text, /The page does not say whether “Save” worked/);
  // Other words are looked at once more, and are in the answer.
  let h;
  ({ r, h } = await saving((x) => (x.content = "Weekly stock\nOnly nine left in the back room")));
  assert.equal(h.asked.length > 0, true);
  assert.match(r.text, /the page says “Only nine left in the back room”/);
});
test("a form that is empty again after saving is no false alarm", async () => {
  const { r } = await saving((h) => ((h.values.Copies = ""), (h.content = "Weekly stock\nSaved")));
  assert.match(r.text, /^Done\./);
  assert.doesNotMatch(r.text, /no longer/);
});

// ---- Adding and emptying ----
const notes = (value, replies, goal, more = {}) => {
  const h = P.lab({ controls: [{ ...P.text("Notes", 100), many: true }, P.text("Place", 160)], values: { Notes: value, Place: "" }, replies, ...more });
  return h.send(goal).then((r) => ({ h, r }));
};
test("adding to a text on a page keeps what is there", async () => {
  // Also when the model forgets to say so.
  for (const add of [{ add: true }, {}]) {
    const { h, r } = await notes("eggs", [fill([{ n: 1, value: "milk", ...add }]), done, done], "Add milk to the notes on this page");
    assert.match(r.text, /Notes · adds “milk” after what is there/);
    assert.doesNotMatch(r.text, /replaces/);
    assert.equal(h.asked[0].controls[0]["holds text"], true);
    assert.equal(h.asked[0].controls[1]["holds text"], undefined);
    const end = await h.press(r, "Fill in once");
    assert.equal(h.values.Notes, "eggs\nmilk");
    assert.match(end.text, /Notes now ends with milk/);
  }
});
test("when the end of a text can't be reached, nothing is typed", async () => {
  const { h, r } = await notes("eggs", [fill([{ n: 1, value: "milk", add: true }]), done, done], "Add milk to the notes on this page");
  h.stuck = true;
  assert.match((await h.press(r, "Fill in once")).text, /couldn’t get to the end/);
  assert.equal(h.values.Notes, "eggs");
});
test("replacing a longer text says that it is deleted", async () => {
  const { r } = await notes("eggs", [fill([{ n: 1, value: "milk" }])], "Put milk in the notes on this page, instead of what is there");
  assert.match(r.text, /The text that is in “Notes” now is deleted/);
});
test("a field is emptied only when the request says so, on a card of its own", async () => {
  let { h, r } = await notes("eggs", [fill([{ n: 1, clear: true }, { n: 2, value: "Hall" }]), fill([{ n: 1, clear: true }]), done, done], "Put Hall as the place on this page and clear the notes");
  assert.match(r.text, /Place · Hall/);
  assert.doesNotMatch(r.text, /emptied/);
  r = await h.press(r, "Fill in once");
  assert.match(r.text, /Notes · nothing, so it is emptied/);
  assert.match(r.text, /What is in it now is deleted/);
  assert.equal(h.values.Notes, "eggs");
  r = await h.press(r, "Fill in once");
  assert.equal(h.values.Notes, "");
  assert.match(r.text, /Notes is empty/);
  ({ h, r } = await notes("eggs", many(fill([{ n: 1, clear: true }])), "Put Hall as the place on this page"));
  assert.doesNotMatch(r.text, /emptied/);
  for (const goal of ["Put Hall as the place on this page and remove eggs from the notes", "Put Hall as the place on this page, but do not clear the notes"]) {
    ({ h, r } = await notes("eggs and milk", many(fill([{ n: 1, clear: true }])), goal));
    assert.doesNotMatch(r.text, /emptied/, goal);
  }
});
test("an amount more is worked out from the number that is there, and only then is it told", async () => {
  const run = (goal, replies) => {
    const h = P.lab({ controls: [P.text("Seats", 100), P.text("Rooms", 150)], values: { Seats: "4", Rooms: "2" }, numbers: { Seats: "4", Rooms: "2" }, replies });
    return h.send(goal).then((r) => ({ h, r }));
  };
  let { h, r } = await run("Change the seats on this form to two more", [fill([{ n: 1, value: "6", sum: "4 + 2" }])]);
  assert.deepEqual(h.asked[0].controls.map((c) => c.now), ["4", undefined]);
  assert.match(r.text, /Seats · 6 \(worked out by Claude: 4 \+ 2\)/);
  // Once it is filled in, the new number is no start for two more again.
  h.controls.push(P.button("Next part", 300));
  h.replies?.push(done);
  await h.press(r, "Fill in once");
  assert.ok(h.asked.slice(1).every((a) => a.controls.every((c) => c.now === undefined)));
  ({ h, r } = await run("Change the seats on this form to six", [fill([{ n: 1, value: "6" }])]));
  assert.deepEqual(h.asked[0].controls.map((c) => c.now), [undefined, undefined]);
});

// ---- Fields with the same name ----
test("fields with the same name are told apart, filled and checked each for itself", async () => {
  const two = [P.text("First name", 100), P.text("First name", 200), P.button("Save", 300)];
  const places = [["Adult 1", 100], ["Adult 2", 200]].map(([place, y]) => ({ role: "textbox", name: "First name", box: P.box(y), place }));
  for (const known of [true, false]) {
    const h = P.lab({ controls: two, places: known ? places : [], replies: [fill([{ n: 1, value: "Ona" }, { n: 2, value: "Pavel" }]), done, done] });
    let r = await h.send("Fill in this form for Ona and Pavel, their first names");
    assert.match(r.text, known ? /First name in “Adult 1” · Ona\nFirst name in “Adult 2” · Pavel/ : /First name \(1 of 2\) · Ona\nFirst name \(2 of 2\) · Pavel/);
    r = await h.press(r, "Fill in all");
    assert.deepEqual([h.values["First name@100"], h.values["First name@200"]], ["Ona", "Pavel"]);
    assert.doesNotMatch(r.text, /no longer|shows something else/);
    assert.deepEqual(h.asked[0].controls.slice(0, 2).map((c) => c.place ?? c.which), known ? ["Adult 1", "Adult 2"] : ["1 of 2", "2 of 2"]);
  }
});

test("the card for one of several equal buttons says which one", async () => {
  const two = [P.button("Mark done", 100), P.button("Mark done", 200)];
  for (const places of [[], [["Monday", 100], ["Tuesday", 200]].map(([place, y]) => ({ role: "button", name: "Mark done", box: P.box(y), place }))]) {
    const h = P.lab({ controls: two, places, replies: [{ do: "click", n: 2 }, done, done] });
    const r = await h.send("Fill in this form: press mark done for Tuesday");
    assert.match(r.text, places.length ? /Click “Mark done” \(button\)\?\s+It is the one in “Tuesday”/ : /It is number 2 of the 2 with this name/);
  }
});

test("a question between two fields reaches the person, and is not answered with a guess", async () => {
  const controls = [P.text("Home phone", 100), P.text("Work phone", 150)];
  const h = P.lab({ controls, replies: [{ do: "ask", text: "Which phone should change: Home phone or Work phone?" }, ...many(fill([{ n: 1, value: "555 0134" }]))] });
  const r = await h.send("Change the phone on this form to 555 0134");
  assert.match(r.text, /Home phone or Work phone\?/);
  assert.equal(h.asked.length, 1);
  const own = P.lab({ controls, replies: [{ do: "ask", text: "Which phone should change, the home one or the work one?" }, ...many(fill([{ n: 1, value: "555 0134" }]))] });
  assert.match((await own.send("Change the phone on this form to 555 0134")).text, /the home one or the work one\?/);
  // Which entry of the page is meant can still be clear from the form.
  const g = P.lab({ controls, content: "Ada\nBo", replies: [{ do: "ask", text: "Which person is it for, Ada or Bo?" }, ...many(fill([{ n: 1, value: "555 0134" }]))] });
  assert.match((await g.send("Change the home phone on this form to 555 0134 please, it is new")).text, /Home phone · 555 0134/);
});

test("the name of the window is where a value goes, never a part of it", async () => {
  const app = win("Harbour Log", [field("Berth"), field("Note"), button("Save", { does: saves })]);
  let h = lab(desk(app), { replies: [done, done] });
  assert.match((await h.start("Set the berth to 14 in Harbour Log and save")).text, /Berth · 14\n/);
  assert.equal(h.asked.length, 0);
  // Another place is a part of the value.
  h = lab(desk(win("Harbour Log", [field("Berth"), field("Note")])), { replies: [done, done] });
  assert.match((await h.start("In Harbour Log, set the note to paint in shed four")).text, /Note · paint in shed four/);
  const page = P.lab({ controls: [P.text("Chairs", 100), P.button("Save", 200)], replies: [done] });
  const title = P.window.title.replace(/ - .*/, "");
  assert.match((await page.send("Set chairs to 16 in " + title + " and save")).text, /Chairs · 16\n/);
});

// ---- Times and parts of the day ----
test("a length of time in words goes along in figures", async () => {
  const { inFigures } = require("../live/numbers");
  assert.deepEqual(inFigures(["let it run for an hour and a half"]), { "an hour and a half": "90 minutes" });
  assert.deepEqual(inFigures(["a quarter of an hour, no, three quarters of an hour"]), { "a quarter of an hour": "15 minutes", "three quarters of an hour": "45 minutes" });
  assert.deepEqual(inFigures(["set seats to 4"]), {});
  const h = P.lab({ controls: [P.text("Minutes", 100), P.button("Next part", 200)], replies: [done] });
  await h.send("Fill in this form: it takes one hour");
  assert.deepEqual(h.asked[0]["in figures"], { "one hour": "60 minutes" });
});
test("noon is a word, and every part of the day belongs to its own time", () => {
  assert.deepEqual(timesIn("this afternoon"), []);
  assert.deepEqual(timesIn("tomorrow afternoon"), []);
  assert.deepEqual(timesIn("lunch at noon").map((t) => t.at), [720]);
  const text = ["from nine in the morning to three in the afternoon"];
  assert.ok(hourMeant("09:00", text));
  assert.ok(hourMeant("15:00", text));
  assert.equal(hourMeant("21:00", text) ?? null, null);
  assert.equal(hourMeant("03:00", text) ?? null, null);
});

// ---- A press on the words beside a box ----
const python = (code) => {
  const r = spawnSync("/usr/bin/python3", ["-I", "-B", "-c", code, path.join(__dirname, "../live/accessible.py"), path.join(__dirname, "../live/task-loop.py")], { env: { PATH: "/usr/bin", HOME: "/nonexistent" }, timeout: 5000, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
};
test("a press for a box lands on its words, never on a link or button among them", () =>
  python(String.raw`
import sys,runpy
from types import SimpleNamespace as Obj
m=runpy.run_path(sys.argv[1]); read=runpy.run_path(sys.argv[2])["inspect"]
class N:
    def __init__(self,role,name="",box=(0,0,800,600),children=(),extra=""):
        self.role,self.name,self.box,self.children,self.parent=role,name,box,list(children),None
        self.flags=set(("visible showing enabled sensitive "+extra).split())
        for c in self.children: c.parent=self
    def clear_cache(self): pass
    def get_process_id(self): return 91
    def get_role(self): return Obj(value_nick=self.role)
    def get_state_set(self): return self
    def get_states(self): return [Obj(value_nick=s) for s in self.flags]
    def get_extents(self,_): return Obj(**dict(zip(("x","y","width","height"),self.box)))
    def get_child_count(self): return len(self.children)
    def get_child_at_index(self,i): return self.children[i]
    def get_name(self): return self.name
    def get_parent(self): return self.parent
box=lambda n: tuple(n.box)
def tick(*inside):
    t=N("check-box","I agree",(10,10,1,1))
    label=N("label",box=(10,10,300,20),children=[t,*inside])
    m["label_of"].__globals__["label_of"]=lambda node: label
    return t,label
place=m["place_of"]
state={"visible","showing","enabled"}
plain,label=tick(N("static","I agree",(30,10,60,20)))
assert place(plain,"check-box",state,box)==(10,10,300,20)
# A link in the middle of the words: only the words themselves count.
linked,label=tick(N("static","I agree to",(30,10,60,20)),N("link","the terms",(100,10,120,20),children=[N("static","the terms",(100,10,120,20))]))
assert place(linked,"check-box",state,box)==(30,10,60,20)
# Nothing but a button: it can't be reached by its label.
alone,label=tick(N("button","Read more",(100,10,120,20)))
assert place(alone,"check-box",state,box)!=(10,10,300,20)
`));
