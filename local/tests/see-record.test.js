"use strict";
// What is written down in work over several windows: what the windows say goes along word for
// word, and entries keep to the rules that the windows give. Work in one window hears none of it.
// Windows, model and person are made up here.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Run, LONG, CHECK, RECORD, SUM, literal } = require("../live/see-loop");
const { FastCloud } = require("../live/fast-cloud");

const client = (address, title, more = {}) => ({ address, pid: 40 + Number(address), class: "soffice", title, at: [0, 0], size: [400, 300], mapped: true, hidden: false, floating: false, workspace: { id: 1 }, focusHistoryID: Number(address), ...more });
const sheet = () => client("0x1", "fees.ods — LibreOffice Calc"), page = () => client("0x2", "Rooms - Google Chrome", { class: "google-chrome" });
// checks: what the one who looks it over answers, in order.
function rig({ answers, checks = [], windows = [sheet(), page()], chosen = windows.map((w) => w.address), texts = {}, marks = {} }) {
  const log = { raw: [], asked: [], checks: [], strong: [], ready: [] };
  const state = { front: windows[0].address, n: 0 };
  const window = (c) => ({ native: true, address: c.address, pid: c.pid, class: c.class, title: c.title, rect: [...c.at, ...c.size], workspace: 1 });
  const tools = {
    sleep: async () => {}, window,
    desktop: {
      query: async (what) => (what === "clients" ? windows.map((c) => ({ ...c, focusHistoryID: c.address === state.front ? 0 : 1 })) : windows.find((c) => c.address === state.front)),
      exec: async (file, args) => ((state.front = /address:(0x\w+)/.exec(args[1] ?? "")?.[1] ?? state.front), "ok"),
      check: async (t) => t, pointCheck: async () => {}, move: async () => {},
    },
    reader: { read: async () => ({ windows: [{ text: texts[state.front] ?? [], ...marks[state.front] }], controls: [], unnamed: [] }) },
    hands: { still: async () => {}, own: async () => {}, begin: async () => {}, rest: async () => {} },
    eyes: { look: async (list) => ({ ok: true, same: false, n: ++state.n, text: "", picture: { image: Buffer.from("p" + list.at(-1)) }, width: 400, height: 300, place: (x, y) => ({ x, y, address: list.at(-1) }) }) },
    point: { snap: async () => ({}), tap: async () => ({ ok: true, sent: true }) },
    type: async () => true, typeable: () => true, send: async () => "ok", aside: async () => {}, glance: async () => Buffer.from("x"), raise: async () => false, lower: async () => {}, close() {},
    together: (list) => ({ images: list.slice(0, 2).map((p) => p.image), words: ["all"] }),
    talk: {
      prepare: (system, strong) => strong && log.ready.push(system),
      check: async ({ text, image }) => (log.checks.push({ size: text.length, ...JSON.parse(text), images: image.length }), checks.shift() ?? "done"),
      open: ({ strong }) => (log.strong.push(!!strong), { source: "Claude", closed: false, close() { this.closed = true; }, ask: async ({ text, whole }) => {
        log.asked.push(JSON.parse(text));
        log.raw.push(text);
        log.whole = JSON.parse(whole);
        const a = answers.shift() ?? "done It is all done.";
        if (a instanceof Error) throw a;
        return a;
      } }),
    },
  };
  const run = new Run({ goal: "book them and save the sheet", windows: chosen });
  run.altering = true; // The made-up steps stand for real changes, see the tests of an ending too early.
  return { run, log, go: () => run.go(tools, new AbortController().signal) };
}
const type = 'press "cell" 10 10\ntype "Hall"', save = "key ctrl+s";
const fill = (n) => Array.from({ length: n }, (_, i) => `press "entry ${i}" ${10 + i} 10`);
const said = (r, i = -1) => r.log.asked.at(i).now.join("\n");

const key = "when you write something down";
const texts = { "0x1": ["Boat · State"], "0x2": ["Grey canoe · in the shed", "Two paddles"] };

test("work in one window is asked word for word as before", async () => {
  // Taken on 25 Dec 2026, when "done if" was taken out of the questions. When a question is
  // changed on purpose, take it anew.
  const steps = ['press "page" 5 10', 'press "Name" 9 10\ntype "Ann"\npress "Next" 20 10', "scroll 50 60 down 5", 'fill "Reason" 10 10 "taken"', "key Tab", ...fill(LONG.answers), 'press "Save" 30 10'];
  const r = rig({ windows: [page()], texts, answers: [...steps, "done Saved."] });
  await r.go();
  const sum = require("node:crypto").createHash("sha256").update(r.log.raw.join("\n") + JSON.stringify(r.log.whole)).digest("hex").slice(0, 16);
  assert.deepEqual([r.log.raw.length, sum], [21, "2b7b4310bad42f6a"]);
  assert.ok(!r.log.raw.some((t) => t.includes(key) || t.includes("word for word")));
  assert.equal(r.log.checks.length, 0);
});
test("a sum in a sheet is asked for as a formula, and nothing else is told so", async () => {
  const told = async (goal, windows = [sheet()]) => {
    const r = rig({ windows, texts, answers: ['press "B7" 10 10\ntype "=SUM(B2:B6)\\n"', save, "done The total is in B7."] });
    r.run.goal = goal;
    await r.go();
    return new Set(r.log.asked.map((q) => q["for the sum"]));
  };
  for (const q of ["add up the amounts and put the total under them", "add the prices together in B7", "put the sum of the hours in the last row", "Add all of the amounts up."]) assert.deepEqual([...(await told(q))], [SUM], q);
  for (const q of ["add up the amounts, as a plain number", "put the total in B7 without a formula", "sort the sheet by date", "add a row for Ann", "what is the total?"]) assert.deepEqual([...(await told(q))], [undefined], q);
  assert.deepEqual([...(await told("add up the amounts and put the total in the note", [page()]))], [undefined]);
});
test("work over several windows is told to keep to the rules of the form", async () => {
  const r = rig({ texts, answers: ["show 2", 'fill "State" 10 10 "good"', "done Entered."] });
  await r.go();
  assert.ok(r.log.asked.every((q) => q[key] === RECORD));
  // Whoever has seen the pictures isn't sent their text. Whoever takes over is.
  assert.ok(!r.log.asked.some((q) => "read in the windows so far, word for word" in q));
  assert.deepEqual(r.log.whole["read in the windows so far, word for word"], [{ window: "fees.ods — LibreOffice Calc", text: ["Boat · State"] }, { window: "Rooms - Google Chrome", text: texts["0x2"] }]);
});
test("the look over long work holds what was written against what was read, both whole", async () => {
  const long = "Grey canoe, in the shed, two paddles, and one more line that is long enough to be cut";
  const r = rig({ texts, answers: ["show 2", ...fill(LONG.across), "show 1", `press "cell" 10 10\ntype "Ann\\t${long}\\n"`, save, "done It is booked."] });
  await r.go();
  const [q] = r.log.checks;
  assert.deepEqual(q["written by the assistant, word for word"], [`fees.ods — LibreOffice Calc: Ann | ${long}`]);
  assert.deepEqual(q["read in the windows, word for word"].map((w) => w.text).flat().sort(), [...texts["0x1"], ...texts["0x2"]].sort());
  assert.match(CHECK, /held against what was read, both word for word/);
});
test("what was read fits into the question, and a password stays out of it", async () => {
  const many = Array.from({ length: 80 }, (_, i) => `entry ${i} ` + "x".repeat(280));
  const r = rig({ texts: { "0x1": many, "0x2": ["secret words"] }, marks: { "0x2": { password: true } }, answers: ["show 2", ...fill(LONG.across), `fill "Text" 10 10 "${"long ".repeat(230)}"`, "done It is booked."] });
  await r.go();
  assert.ok(r.log.checks[0].size < 24000);
  assert.ok(r.log.checks[0]["read in the windows, word for word"][0].text.length > 10);
  assert.doesNotMatch(JSON.stringify([r.log.checks, r.log.whole]), /secret words/);
  // The same line once, and the latest page first when there is no room for both.
  assert.deepEqual(literal([{ title: "a", lines: ["one", "two"] }, { title: "b", lines: ["two", "three"] }]), [{ window: "a", text: ["one"] }, { window: "b", text: ["two", "three"] }]);
  assert.deepEqual(literal([{ title: "a", lines: ["one"] }, { title: "b", lines: ["two"] }], 8), [{ window: "b", text: ["two"] }]);
});
test("a page that speaks of its rules is pointed out once, in work over several windows", async () => {
  const more = { "0x1": texts["0x1"], "0x2": ["Boats", "Entries follow the guide."] };
  const r = rig({ texts: more, answers: ["show 2", 'fill "State" 10 10 "good"', 'fill "To do" 20 10 "none"', "show 1", "show 2", "done Entered."] });
  await r.go();
  const told = r.log.asked.filter((q) => q.now.join("\n").includes("This window says “Entries follow the guide.”"));
  assert.equal(told.length, 1);
  assert.equal(r.log.asked.indexOf(told[0]) <= 2, true);
  const alone = rig({ windows: [page()], texts: { "0x1": more["0x2"] }, answers: ['fill "State" 10 10 "good"', "done Entered."] });
  await alone.go();
  assert.ok(!alone.log.raw.some((q) => q.includes("This window says")));
});
test("much that was written in few answers is looked over too", async () => {
  const fields = (n) => Array.from({ length: n }, (_, i) => `fill "Field ${i}" ${10 + i} 10 "text ${i}"`).join("\n");
  for (const [n, checks] of [[LONG.wrote, 1], [LONG.wrote - 2, 0]]) {
    const r = rig({ texts, answers: ["show 2", fields(n >> 1), fields(n - (n >> 1)), "done Entered."] });
    await r.go();
    assert.equal(r.log.checks.length, checks, String(n));
  }
});
