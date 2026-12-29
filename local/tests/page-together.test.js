"use strict";
// Where the parts for dates and sliders, for free wording, for several windows
// and for early questions meet in one page step.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const taskLoop = require("../live/task-loop");
const across = require("../live/across");
const native = require("../live/native-surface");
const pageFields = require("../live/page-fields");
const control = (role, name, extra) => ({ role, name, box: [10, 10, 100, 20], ...(role === "textbox" && { editable: true }), ...extra });
const time = (name) => control("textbox", name, { format: "time", order: ["hour", "minute"], aim: [10, 10, 20, 20] });
const date = (name) => control("textbox", name, { format: "date", order: ["day", "month", "year"], aim: [10, 10, 20, 20] });
const slider = (name) => control("slider", name, { scale: [0, 4, 10, 1] });
const view = (controls, extra) => ({ controls, tabs: [], lines: [], notices: [], target: { title: "Trips - Google Chrome" }, ...extra });
const loopFor = (goal, lines = [], options) => Object.assign(new taskLoop.Loop(goal, Date.now(), options), { lines: new Set(lines) });
const decide = (fields, loop, controls) => taskLoop.decide(JSON.stringify({ do: "fill", fields }), loop, view(controls));

test("a time field takes a worked-out time, and refuses one that does not add up", () => {
  const loop = () => loopFor("the walk starts at 08:10 and takes 25 minutes, put in when it ends");
  const good = decide([{ n: 1, value: "08:35", sum: "08:10 + 25 min", for: "put in when it ends" }], loop(), [time("End")]);
  assert.equal(good.fields[0].value, "08:35");
  assert.equal(good.fields[0].from, "sum");
  assert.match(good.fields[0].sum, /08:10/);
  assert.ok(decide([{ n: 1, value: "08:45", sum: "08:10 + 25 min", for: "put in when it ends" }], loop(), [time("End")]).bad);
  assert.ok(decide([{ n: 1, value: "08:35" }], loop(), [time("End")]).bad, "no working, no value");
});
test("a slider takes a number said in words, within its range", () => {
  const got = decide([{ n: 1, value: "7" }], loopFor("make the volume of the speech seven"), [slider("Speech")]);
  assert.deepEqual([got.fields[0].value, got.fields[0].from], ["7", "you"]);
  assert.ok(decide([{ n: 1, value: "12" }], loopFor("make it twelve"), [slider("Speech")]).bad);
});
test("a date that only the page gives needs words of the request for its field", () => {
  const page = ["The ferry leaves on 4 March 2027."];
  const ask = (fields, goal) => decide(fields, loopFor(goal, page), [date("Return day"), control("textbox", "Name")]);
  assert.ok(ask([{ n: 1, value: "4 March 2027" }], "my name is Ona").bad);
  const asked = ask([{ n: 1, value: "4 March 2027", for: "return day" }], "the return day is when the ferry leaves");
  assert.deepEqual([asked.fields[0].value, asked.fields[0].from], ["4 March 2027", "page"]);
  const own = ask([{ n: 1, value: "4 March 2027" }], "we go back on 4 March 2027");
  assert.equal(own.fields[0].from, "you");
});
test("a task across windows may bring a value to a page without quoting the request", () => {
  const goal = "copy the crate number from the depot app to the page";
  const lines = ["Crate K-518"];
  const fields = [{ n: 1, value: "K-518" }];
  const both = loopFor(goal, lines, { across: { page: null, apps: [] } });
  assert.equal(decide(fields, both, [control("textbox", "Crate")]).fields[0].from, "page");
  assert.ok(decide(fields, loopFor("put the crate in", lines), [control("textbox", "Crate"), control("textbox", "Crate owner")]).bad);
});
test("number boxes are told apart from the other fields the reader adds", () => {
  const rect = [0, 0, 500, 500];
  const [seats, city] = pageFields.merge([], [
    { role: "textbox", name: "Seats", box: [10, 10, 50, 20], digits: true },
    { role: "textbox", name: "City", box: [10, 40, 50, 20], suggests: true },
  ], rect);
  assert.equal(seats.digits, true);
  assert.equal(city.digits, undefined);
  const sent = taskLoop.payload(loopFor("we are five"), view([seats, city, date("Day")]), "");
  assert.deepEqual(sent.controls.map((c) => c.kind), ["number field", "text field", "text field"]);
  assert.equal(sent.controls[2].takes, "a date");
});
test("a number box is not filled with a word when no model is asked", () => {
  const loop = loopFor("set seats to five");
  assert.equal(taskLoop.plain(loop, view([control("textbox", "Seats", { digits: true })])), undefined);
  assert.equal(taskLoop.plain(loopFor("set seats to 5"), view([control("textbox", "Seats", { digits: true })])).fields[0].value, "5");
});
test("every set of rules ends with the form of the reply", () => {
  for (const rules of [taskLoop.rules, native.rules, across.rules]) {
    assert.ok(rules.endsWith(native.jsonOnly));
    assert.equal(rules.split(native.jsonOnly).length, 2, "said once");
  }
});
