"use strict";
// Ordinary wording about the page in front, and answers that hold only what
// was checked. The model's replies are written out here. Measured with the
// real model in page-wording/sim.cjs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const numbers = require("../live/numbers");
const { onlyAsks } = require("../live/told");
const about = require("../live/page-intent");
const { look } = require("../live/page-glance");
const { understand, check } = require("../live/understand");
const { Operator } = require("../live/operator");
const taskLoop = require("../live/task-loop");
const signal = new AbortController().signal;
const control = (role, name, extra) => ({ role, name, box: [10, 10, 100, 20], ...(role === "textbox" && { editable: true }), ...extra });
const seen = {
  controls: [control("textbox", "Seats"), control("combobox", "Theme", { choices: ["Plain", "Forest"] }), control("checkbox", "Window side"), control("button", "Save table")],
  lines: ["Table 4 has 50 euros on it.", "Ask Ruta about the lamp."],
};
const view = (controls = seen.controls, extra) => ({ controls, tabs: [], lines: [], target: { title: "Tables - Google Chrome" }, ...extra });
const loopFor = (goal, lines = [], extra) => Object.assign(new taskLoop.Loop(goal), { lines, ...extra });
const decide = (reply, loop, v) => taskLoop.decide(typeof reply === "string" ? reply : JSON.stringify(reply), loop, v ?? view());

test("number words are understood, and separate numbers stay apart", () => {
  for (const [text, want] of [["eighty five", 85], ["twice a week", 2], ["a hundred and twenty", 120], ["three dozen", 36], ["half a dozen", 6], ["one thousand two hundred", 1200]])
    assert.ok(numbers.spoken(text).has(want), text);
  assert.ok(!numbers.spoken("two three").has(23));
  assert.ok(!numbers.spoken("someone in the tent").has(10));
});
test("a sum is done again here, from given numbers only", () => {
  const ok = (...a) => numbers.worked(...a);
  assert.equal(ok("12.5 + 3", "15.5", ["12.5 and 3"]), true);
  assert.equal(ok("85 / 30", "3", ["85, 30"]), "rounded");
  assert.equal(ok("85 boxes / 30 per run = 2.83", "3", ["85, 30"]), "rounded");
  assert.equal(ok("12 * 3", "37", ["12, 3"]), false);
  assert.equal(ok("12 * 4", "48", ["12"]), false, "4 is not given");
  assert.equal(ok("12", "12", ["12"]), false, "not a sum");
  assert.equal(ok("2 4", "24", ["2 4"]), false);
  assert.equal(ok("384 / 4", "96", ["4 people"], ["384"]), true, "a result worked out before");
  assert.equal(ok("process.exit()", "1", ["1"]), false);
});
test("times and days are worked out, and unclear ones are not", () => {
  const ok = (...a) => numbers.worked(...a);
  assert.equal(ok("09:15 + 45 min", "10:00", ["from 09:15, 45 minutes"]), true);
  assert.equal(ok("09:15 + 45 min", "10:05", ["from 09:15, 45 minutes"]), false);
  assert.equal(ok("09:15 + 50 min", "10:05", ["from 09:15, 45 minutes"]), false);
  assert.equal(ok("Friday - 1 day", "Thursday", ["the day before Friday"]), true);
  assert.equal(ok("14 March + 2 weeks", "28 March", ["14 March, two weeks later"]), true);
  assert.equal(ok("27 February + 3 days", "2 March", ["27 February, 3 days"]), false, "the year decides");
  assert.ok(numbers.hourMeant("15:00", ["two to three in the afternoon"]));
  assert.equal(numbers.hourMeant("03:00", ["two to three in the afternoon"]), null);
  // Either half of the day is a fair reading of "at three". Another hour is not.
  assert.ok(numbers.hourMeant("15:00", ["at three"]));
  assert.equal(numbers.hourMeant("16:00", ["at three"]), null);
});
test("a paused question carries no report from the model", () => {
  assert.equal(onlyAsks("I entered 5 in Seats. Which room?"), "Which room?");
  assert.equal(onlyAsks("The page keeps refusing 3. Should it be 4?"), "Should it be 4?");
  assert.equal(onlyAsks("Seats holds 5. Which theme?", ["Seats"]), "Which theme?");
  assert.equal(onlyAsks("There are two rooms with 12 seats. Which one do you want?"), "There are two rooms with 12 seats. Which one do you want?");
});
test("the hint holds counts and the request's own words, nothing else of the page", () => {
  const request = "the forest theme, and ask Ruta";
  const h = about.hint(request, seen);
  assert.deepEqual(h, { fields: 1, menus: 1, boxes: 1, buttons: 1, named: ["forest", "theme"], shared: ["ask", "ruta"] });
  const own = request.toLowerCase().match(/\p{L}+/gu);
  for (const w of [...h.named, ...h.shared]) assert.ok(own.includes(w), w);
  assert.equal(about.hint(request, null), undefined);
});
test("the computer's own settings and chat stay where they were", () => {
  assert.equal(about.contested("change the theme to forest", seen), true);
  assert.equal(about.contested("turn the volume up", seen), false);
  assert.equal(about.worth("change the computer's wallpaper", seen), false);
  assert.equal(about.worth("give me an idea for a theme party", seen), false);
  assert.equal(about.worth("put an idea for a theme in the form", seen), true);
  assert.equal(about.worth("why is grass green", seen), false);
  assert.equal(about.worth("who knows about the lamp", seen), true);
  assert.equal(about.plainly("set the theme to forest", seen), true);
  assert.equal(about.plainly("a bigger one would be nice", seen), false);
});
test("only a short answer is taken as the answer to an open question", () => {
  for (const s of ["yes", "the second one", "12", "3 pm", "no, the other one"]) assert.equal(about.reply(s), true, s);
  for (const s of ["no thanks", "never mind", "open my calendar", "is it raining?", "ok what is the time?"]) assert.equal(about.reply(s), false, s);
});
test("a question about the page is a job only when a page is there", async () => {
  assert.equal(check('{"job":"read"}', "who is it"), null);
  assert.deepEqual(check('{"job":"read"}', "who is it", {}), { kind: "read" });
  const asked = [];
  const cloud = { ready: () => true, prepare() {}, ask: async (q) => (asked.push(q), '{"job":"page"}') };
  await understand(cloud, "we need five", signal, about.hint("we need five", seen));
  assert.deepEqual(JSON.parse(asked[0].text), { request: "we need five", page: { fields: 1, menus: 1, boxes: 1, buttons: 1, named: [], shared: [] } });
});
const front = { browser: true, chrome: true, app: false, class: "google-chrome", title: "Tables - Google Chrome", pid: 4, address: "0x1", workspace: 1, rect: [0, 0, 9, 9] };
const operator = (title, peek, sharing = true) => {
  const o = new Operator({ desktop: { candidate: () => true }, paths: { list: () => [] }, research: { provider: () => null }, native: {}, themes: {}, peek, cloud: () => ({ ready: () => sharing }) });
  o.look = () => ({ front: { ...front, title }, named: [] });
  return o;
};
test("a look that fails, floods or hangs gives nothing", async () => {
  const child = (out) => () => {
    const c = Object.assign(new EventEmitter(), { stdin: Object.assign(new EventEmitter(), { end() {} }), stdout: Object.assign(new EventEmitter(), { setEncoding() { return this; } }), kill: () => c.emit("close") });
    if (out !== undefined) setImmediate(() => (c.stdout.emit("data", out), c.emit("close")));
    return c;
  };
  assert.deepEqual(await look(front, signal, child(JSON.stringify(seen))), seen);
  assert.equal(await look(front, signal, child("nonsense")), null);
  assert.equal(await look(front, signal, child()), null);
  assert.equal(await look({ ...front, chrome: false }, signal, child(JSON.stringify(seen))), null);
});
test("a value nobody asked for is not filled in, even when the page has it", () => {
  const loop = loopFor("we are five", ["Table 4 costs 50 euros."]);
  const v = view([control("textbox", "Seats", { digits: true }), control("textbox", "Price")]);
  const both = decide({ do: "fill", fields: [{ n: 1, value: "5" }, { n: 2, value: "50", for: "we are five" }] }, loop, v);
  // "Five" gave the seats. It says nothing about a price.
  assert.deepEqual(both.fields.map((f) => f.control.name), ["Seats"]);
  const none = decide({ do: "fill", fields: [{ n: 2, value: "50" }] }, loop, v);
  assert.notEqual(none.do, "fill");
  const whole = decide({ do: "fill", fields: [{ n: 2, value: "50" }] }, loopFor("fill in this form", ["Table 4 costs 50 euros."]), v);
  assert.equal(whole.fields.length, 1);
});
test("a number field takes digits, and words for a number give them", () => {
  const v = view([control("textbox", "Seats", { digits: true })]);
  assert.equal(decide({ do: "fill", fields: [{ n: 1, value: "5" }] }, loopFor("we are five"), v).fields[0].value, "5");
  assert.notEqual(decide({ do: "fill", fields: [{ n: 1, value: "five" }] }, loopFor("we are five"), v).do, "fill");
});
test("a menu takes only a choice it has, exactly as it is written there", () => {
  const v = view([control("combobox", "Theme", { choices: ["Plain", "Forest"], full: true })]);
  assert.equal(decide({ do: "fill", fields: [{ n: 1, value: "forest" }] }, loopFor("the forest one"), v).fields[0].value, "Forest");
  assert.notEqual(decide({ do: "fill", fields: [{ n: 1, value: "Desert" }] }, loopFor("the desert one"), v).do, "fill");
});
test("saving waits for words that ask for it", () => {
  const fields = [{ label: "Seats", value: "5", page: "Tables - Google Chrome" }];
  const press = (goal) => decide({ do: "click", n: 4 }, loopFor(goal, [], { fields })).do;
  assert.equal(press("we are five"), "done");
  assert.equal(press("we are five, then save"), "click");
  assert.equal(press("we are five and keep it"), "click");
});
test("words the goal gives are entered without the model's full stop", () => {
  const v = view([control("textbox", "Note")]);
  const loop = () => loopFor("mention that the lamp flickers");
  for (const reply of [{ do: "fill", fields: [{ n: 1, value: "The lamp flickers." }] }, { do: "write", n: 1, text: "The lamp flickers." }])
    assert.equal(decide(reply, loop(), v).fields[0].value, "The lamp flickers");
  assert.notEqual(decide({ do: "write", n: 1, text: "The lamp is dangerous." }, loop(), v).do, "fill");
});
test("a working in several steps holds only when each step does", () => {
  assert.equal(numbers.worked("10 + 20 = 30; 30 / 5 = 6", "6", ["10, 20 and 5"]), true);
  assert.equal(numbers.worked("10 + 20 = 35; 35 / 5 = 7", "7", ["10, 20 and 5"]), false);
});
test("a similar word is not the same word", () => {
  assert.deepEqual(about.common("change my wallpaper", ["Wall height"]), []);
  assert.deepEqual(about.common("two crowns", ["Crown"]), ["crowns"]);
});
