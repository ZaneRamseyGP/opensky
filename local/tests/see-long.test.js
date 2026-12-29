"use strict";
// Long work that is called done although it isn't: the look over it before the
// end, documents that were not saved, and conditions that have to be read first.
// Windows, model and person are made up here.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Run, LONG, CHECK, RULES } = require("../live/see-loop");
const { FastCloud } = require("../live/fast-cloud");

const client = (address, title, more = {}) => ({ address, pid: 40 + Number(address), class: "soffice", title, at: [0, 0], size: [400, 300], mapped: true, hidden: false, floating: false, workspace: { id: 1 }, focusHistoryID: Number(address), ...more });
const sheet = () => client("0x1", "fees.ods — LibreOffice Calc"), page = () => client("0x2", "Rooms - Google Chrome", { class: "google-chrome" });
// checks: what the one who looks it over answers, in order.
function rig({ answers, checks = [], looks, windows = [sheet(), page()], once, chosen = windows.map((w) => w.address) }) {
  const log = { asked: [], checks: [], strong: [], ready: [] };
  const state = { front: windows[0].address, n: 0, given: new Set() };
  const window = (c) => ({ native: true, address: c.address, pid: c.pid, class: c.class, title: c.title, rect: [...c.at, ...c.size], workspace: 1 });
  // "once": a picture is given out only the first time, as live/see-window.js does. 0: none can be taken.
  const given = (n, address) => {
    if (once && !n) return { ok: false, why: "failed" };
    const had = once && state.given.has(n);
    state.given.add(n);
    return { n, same: !!had, picture: had ? null : { image: Buffer.from("p" + address + (once ? "#" + n : "")) } };
  };
  const tools = {
    sleep: async () => {}, window,
    desktop: {
      query: async (what) => (what === "clients" ? windows.map((c) => ({ ...c, focusHistoryID: c.address === state.front ? 0 : 1 })) : windows.find((c) => c.address === state.front)),
      exec: async (file, args) => ((state.front = /address:(0x\w+)/.exec(args[1] ?? "")?.[1] ?? state.front), "ok"),
      check: async (t) => t, pointCheck: async () => {}, move: async () => {},
    },
    reader: { read: async () => null },
    hands: { still: async () => {}, own: async () => {}, begin: async () => {}, rest: async () => {} },
    eyes: { look: async (list) => ({ ok: true, same: false, ...given(looks ? looks(list.at(-1), log) : ++state.n, list.at(-1)), text: "", width: 400, height: 300, place: (x, y) => ({ x, y, address: list.at(-1) }) }) },
    point: { snap: async () => ({}), tap: async () => ({ ok: true, sent: true }) },
    type: async () => true, typeable: () => true, send: async () => "ok", aside: async () => {}, glance: async () => Buffer.from("x"), raise: async () => false, lower: async () => {}, close() {},
    together: (list) => ({ images: list.slice(0, 2).map((p) => p.image), words: ["all"] }),
    talk: {
      prepare: (system, strong) => strong && log.ready.push(system),
      check: async ({ text, image, signal }) => {
        log.checks.push({ ...JSON.parse(text), images: image.length, shown: image.map(String) });
        signal.addEventListener("abort", () => (log.stopped = (log.stopped ?? 0) + 1));
        const said = checks.shift() ?? "done";
        if (said instanceof Error) throw said;
        return said;
      },
      open: ({ strong }) => (log.strong.push(!!strong), { source: "Claude", closed: false, close() { this.closed = true; }, ask: async ({ text }) => {
        log.asked.push(JSON.parse(text));
        const a = answers.shift() ?? "done It is all done.";
        if (a instanceof Error) throw a;
        await new Promise(setImmediate);
        return typeof a === "function" ? a(log) : a;
      } }),
    },
  };
  const run = new Run({ goal: "book them and save the sheet", windows: chosen });
  run.altering = true; // The made-up steps stand for real changes, see the tests of an ending too early.
  return { run, log, tools, go: () => run.go(tools, new AbortController().signal) };
}
const type = 'press "cell" 10 10\ntype "Hall"', save = "key ctrl+s";
const fill = (n) => Array.from({ length: n }, (_, i) => `press "entry ${i}" ${10 + i} 10`);
const said = (r, i = -1) => r.log.asked.at(i).now.join("\n");

test("short work ends without a look over it", async () => {
  const r = rig({ answers: ["show 2", ...fill(3), "done It is booked."] });
  assert.equal((await r.go()).end, "done");
  assert.equal(r.log.checks.length, 0);
  assert.equal(r.log.ready.length, 0);
});
test("long work over two windows is looked over once, with a picture of each", async () => {
  const r = rig({ answers: ["show 2", ...fill(LONG.across), "done It is booked."] });
  assert.equal((await r.go()).text, "It is booked.");
  assert.equal(r.log.checks.length, 1);
  assert.equal(r.log.checks[0].images, 2);
  assert.equal(r.log.checks[0].request, "book them and save the sheet");
  assert.equal(r.log.checks[0]["its steps"].length, LONG.across);
  assert.deepEqual(r.log.ready, [CHECK]);
});
test("a further window comes with a word about its heading, once", async () => {
  const r = rig({ answers: ["show 2", "show 1", "show 2", 'press "Row" 50 10', "done It is booked."] });
  await r.go();
  assert.deepEqual(r.log.asked.map((q) => /Read its heading/.test(q.now.join("\n"))), [false, true, false, false, false]);
});
// Windows that look the same as long as "look" doesn't say otherwise.
const steady = (look = () => 0) => (address, log) => 10 * Number(address) + look(address, log);
const long = ["show 2", ...fill(LONG.across - 2), "show 1", `${type}\n${save}`];
test("the look over it begins with the last look after saving, and counts when nothing changed since", async () => {
  const r = rig({ looks: steady(), answers: [...long, (log) => ((log.early = log.checks.length), "done It is booked.")] });
  assert.equal((await r.go()).text, "It is booked.");
  assert.deepEqual([r.log.early, r.log.checks.length, r.log.checks[0].images], [1, 1, 2]);
  assert.equal("its last words" in r.log.checks[0], false);
  assert.match(r.log.checks[0]["its steps"].at(-1), /Ctrl \+ S/i);
});
test("what the early look found goes back like that of a later one", async () => {
  const r = rig({ looks: steady(), checks: ["- C3 has to be 45", "done"], answers: [...long, "done Booked.", `${type}\n${save}`, "done All right."] });
  assert.equal((await r.go()).text, "All right.");
  assert.match(said(r, -2), /C3 has to be 45/);
  assert.equal(r.log.checks.length, 2);
});
test("an early look is not taken when something was done or a window changed after it, when it failed, or when a question ends the work", async () => {
  // Another step after the saving. The old one is stopped, and the end is looked over with its last words.
  let r = rig({ looks: steady(), answers: [...long, 'press "Row" 60 10', "done Booked."] });
  await r.go();
  assert.deepEqual(r.log.checks.map((c) => "its last words" in c), [false, true]);
  assert.equal(r.log.stopped, 1);
  // The window still showed the saving.
  r = rig({ looks: steady((a, log) => (log.kept && a === "0x1" ? 1 : 0)), answers: [...long, (log) => ((log.kept = true), "wait 1"), "done Booked."] });
  await r.go();
  assert.deepEqual([r.log.checks.length, r.log.stopped], [2, 1]);
  r = rig({ looks: steady(), checks: [Error("no answer"), "done"], answers: [...long, "done Booked."] });
  await r.go();
  assert.deepEqual(r.log.checks.map((c) => "its last words" in c), [false, true]);
  r = rig({ looks: steady(), answers: [...long, "ask Which of the two Annas is meant?"] });
  await r.go();
  assert.equal("its last words" in r.log.checks.at(-1), true);
});
test("an early look counts also when a caret blinks or the window in front was still changing, as long as it stays so", async () => {
  // How the window in front looks at the model's look, at the early one, and at the end.
  const end = async (views, blinked) => {
    let n = 0;
    const r = rig({ once: true, looks: (a, log) => 10 * Number(a) + (a === "0x1" && log.saved ? views[Math.min(n++, views.length - 1)] : 0), answers: [...long.slice(0, -1), (log) => ((log.saved = true), `${type}\n${save}`), "done Booked."] });
    r.tools.eyes.blinked = blinked;
    await r.go();
    return r.log.checks.map((c) => ["its last words" in c ? "late" : "early", c.shown[0]]);
  };
  const caret = (a, b) => Math.min(a, b) === 10 && Math.max(a, b) === 11;
  assert.deepEqual(await end([0, 1, 0], caret), [["early", "p0x1#11"]]);
  assert.deepEqual(await end([0, 1, 1]), [["early", "p0x1#11"]]);
  // It changed once more, or went back: then what was looked over is not how it is now.
  assert.deepEqual(await end([0, 1, 2]), [["early", "p0x1#11"], ["late", "p0x1#12"]]);
  assert.deepEqual(await end([0, 1, 0]), [["early", "p0x1#11"], ["late", "p0x1#10"]]);
});
test("the look over it gets every window as it is now, also when an early one came to nothing", async () => {
  // The note under the pointer went away right after the model's picture, while another window was looked at early.
  let n = 0;
  let r = rig({ once: true, looks: (a, log) => 10 * Number(a) + (a === "0x1" && log.saved && n++ ? 1 : 0), answers: [...long.slice(0, -1), (log) => ((log.saved = true), `${type}\n${save}`), "done Booked."] });
  await r.go();
  assert.deepEqual(r.log.checks.at(-1).shown, ["p0x1#11", "p0x2#20"]);
  // The same, and the model looks at the other window before it is done.
  n = 0;
  r = rig({ once: true, looks: (a, log) => 10 * Number(a) + (a === "0x1" && log.saved && n++ ? 1 : 0), answers: [...long.slice(0, -1), (log) => ((log.saved = true), `${type}\n${save}`), "show 2", "done Booked."] });
  await r.go();
  assert.deepEqual(r.log.checks.at(-1).shown, ["p0x1#11", "p0x2#20"]);
});
test("a window that no picture could be taken of is named in the look over it", async () => {
  const r = rig({ once: true, looks: (a, log) => (a === "0x2" && log.last ? 0 : 10 * Number(a)), answers: [...long, (log) => ((log.last = true), "ask Which of the two Annas is meant?")] });
  await r.go();
  const { pictures, shown } = r.log.checks.at(-1);
  assert.deepEqual(shown, ["p0x1#10"]);
  assert.match(pictures.join("\n"), /No picture could be taken of window "Rooms - Google Chrome"/);
});
test("the early look also begins when the last answer makes the work long, after looking around, and after a page's own button", async () => {
  const early = async (answers, more = {}) => {
    const r = rig({ looks: steady(), answers, ...more });
    await r.go();
    return r.log.checks.map((c) => !("its last words" in c));
  };
  const n = LONG.across - 4; // With the two answers before, the saving and the last one it is just long enough.
  assert.deepEqual(await early(["show 2", ...fill(n), "show 1", `${type}\n${save}`, "done Booked."]), [true]);
  assert.deepEqual(await early(["show 2", ...fill(n - 1), "show 1", `${type}\n${save}`, "done Booked."]), []);
  assert.deepEqual(await early([...long, "scroll down", "done Booked."]), [true, true]);
  assert.deepEqual(await early(["show 1", type, save, "show 2", ...fill(LONG.across), 'press "Save button" 20 20', "done Booked."]), [true]);
  // Another press changes something, or may.
  assert.deepEqual(await early([...long, 'press "Row" 60 10', "done Booked."]), [true, false]);
});
test("nothing is looked over early before the work is long, or while something isn't saved", async () => {
  for (const answers of [["show 2", "show 1", `${type}\n${save}`, "done Booked."], ["show 2", ...fill(LONG.across - 2), "show 1", type, "wait 1", 'press "x" 5 5']]) {
    const r = rig({ looks: steady(), answers });
    await r.go();
    assert.equal(r.log.checks.filter((c) => !("its last words" in c)).length, 0);
  }
});
test("work in one window is not looked over, however long", async () => {
  const r = rig({ windows: [sheet()], answers: [...fill(LONG.answers + 4), "done"] });
  await r.go();
  assert.equal(r.log.checks.length, 0);
});
test("what is missing goes back, the work goes on, and it is looked over again", async () => {
  const r = rig({ checks: ["- the remark on the choir was never read", "done"], answers: ["show 2", ...fill(LONG.across), "done Booked.", 'press "choir" 50 10', "done Booked in the Hall."] });
  assert.equal((await r.go()).text, "Booked in the Hall.");
  assert.match(said(r, -2), /Not the end yet.*\n- the remark on the choir was never read/);
  assert.equal(r.log.checks.length, 2);
  assert.deepEqual(r.log.strong, [false]);
});
test("when nothing was done about it, the better model takes over, and is not looked over for ever", async () => {
  const r = rig({ checks: ["- the choir is missing", "- the choir is missing", "done"], answers: ["show 2", ...fill(LONG.across), "done", "done", 'press "choir" 50 10', "done Now it is there."] });
  assert.equal((await r.go()).text, "Now it is there.");
  assert.deepEqual(r.log.strong, [false, true]);
  assert.match(said(r, -2), /the choir is missing/);
  // What it put right is looked at once more.
  assert.equal(r.log.checks.length, 3);
  // But a finding that never ends isn't followed for ever, and without a step nothing is looked at again.
  const more = Array(9).fill("- the choir is missing");
  const long = rig({ checks: [...more], answers: ["show 2", ...fill(LONG.across), "done", ...Array(8).fill(0).flatMap((_, i) => [`press "choir ${i}" ${50 + i} 10`, "done Now."])] });
  assert.equal((await long.go()).text, "Now.");
  assert.equal(long.log.checks.length, LONG.checks);
  const idle = rig({ checks: [...more], answers: ["show 2", ...fill(LONG.across), "done", "done", "done It is right as it is."] });
  assert.equal((await idle.go()).text, "It is right as it is.");
  assert.equal(idle.log.checks.length, 2);
});
test("a question at the end of long work is looked over too", async () => {
  const r = rig({ checks: ["- open bill 2105, its remark may tell"], answers: ["show 2", ...fill(LONG.across), "ask Which of the two bills was paid?", 'press "bill 2105" 50 10', "done Paid."] });
  assert.equal((await r.go()).end, "done");
  assert.match(said(r, -2), /open bill 2105/);
});
test("a look over it that fails or says nothing useful doesn't hold up the end", async () => {
  for (const bad of ["I think it is fine.", "", "Done."]) {
    const r = rig({ checks: [bad], answers: ["show 2", ...fill(LONG.across), "done Booked."] });
    assert.equal((await r.go()).text, "Booked.");
  }
});
test("a document that was changed after it was last saved is saved before the end", async () => {
  const r = rig({ answers: ["show 2", ...fill(LONG.across - 4), "show 1", type, save, type, "done Saved.", save, "done Saved now."] });
  assert.equal((await r.go()).text, "Saved now.");
  assert.match(said(r, -2), /window 1 "fees\.ods/);
  // Here every look at a window is a new picture, so none that began early counts.
  assert.equal(r.log.checks.filter((c) => "its last words" in c).length, 1);
});
test("a saved one is not mentioned, nor is a web page or a search", async () => {
  for (const steps of [["show 1", type, save], ["show 1", type, 'press "Save button" 10 10'], ["show 2", type], ["show 1", "key ctrl+f", 'type "Hall"']]) {
    const r = rig({ answers: ["show 2", ...fill(LONG.across), ...steps, "done All set."] });
    assert.equal((await r.go()).text, "All set.");
    assert.ok(!r.log.asked.some((q) => /was changed after/.test(q.now.join("\n"))), steps.join());
  }
});

// ---- The connection ----
const policy = { shares: () => true, fastAvailable: () => true, countFast() {} };
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
function cloud(reply) {
  const started = [];
  const launch = (file, args) => {
    started.push(args[args.indexOf("--model") + 1]);
    const p = new EventEmitter();
    Object.assign(p, { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
    p.stdin.on("data", () => p.stdout.write(JSON.stringify({ type: "result", result: reply() }) + "\n"));
    return p;
  };
  return { started, it: new FastCloud({ launch, find: () => "claude", policy }) };
}
test("a patient conversation keeps what it saw for longer than 20 turns", async () => {
  const { it } = cloud(() => "ok");
  const long = it.open({ scope: "screen", system: RULES, patient: true });
  for (let i = 0; i < 40; i++) assert.equal(await long.ask({ text: "next " + i, ms: 1000 }), "ok");
  const short = it.open({ scope: "screen", system: RULES });
  for (let i = 0; i < 20; i++) await short.ask({ text: "next " + i, ms: 1000 });
  await assert.rejects(short.ask({ text: "one more", ms: 1000 }), { code: "ENDED" });
  it.stop();
});
test("one question to the better model starts no spare one of it", async () => {
  const { it, started } = cloud(() => "done");
  assert.equal(await it.ask({ scope: "screen", system: CHECK, text: "look", ms: 1000, strong: true, patient: true }), "done");
  assert.deepEqual(started, ["claude-sonnet-5-6"]);
  it.stop();
});
test("a model that says nothing is no lost connection", async () => {
  const { it } = cloud(() => "");
  for (let i = 0; i < 3; i++) await assert.rejects(it.open({ scope: "screen", system: RULES, patient: true }).ask({ text: "next", ms: 1000 }), { code: "NO_ANSWER" });
  assert.equal(it.ready("screen"), true);
  it.stop();
});
test("when the small model says nothing twice, the better one goes on", async () => {
  const none = () => Object.assign(Error("NO_ANSWER"), { code: "NO_ANSWER" });
  const r = rig({ answers: ["show 2", 'press "choir" 50 10', none(), none(), "done Booked."] });
  assert.equal((await r.go()).text, "Booked.");
  assert.deepEqual(r.log.strong, [false, false, true]);
});
