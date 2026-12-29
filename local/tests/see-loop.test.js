"use strict";
// The new desktop loop: what it asks, what it refuses, and what goes back to
// the model. Windows, model and person are made up here.
const test = require("node:test");
const assert = require("node:assert/strict");
const { nextMove, Run, parse, chord, agrees, final, wording, route, handle, LIMITS } = require("../live/see-loop");

const client = (more = {}) => ({ address: "0xa", pid: 42, class: "org.example.Notes", title: "Notes", at: [0, 0], size: [400, 300], mapped: true, hidden: false, floating: false, workspace: { id: 1 }, focusHistoryID: 1, ...more });
const bar = client({ address: "0xf", pid: process.pid, title: "Opensky", focusHistoryID: 0 });

// "things": what stands at which place, as { "10,20": { name, ... } }.
function rig({ answers, things = {}, cards = [], ask = true, clients = [client(), bar], ...more } = {}) {
  const log = { asked: [], cards: [], did: [], opened: 0 };
  const state = { clients, front: "0xf", seen: 0, picture: 1, focused: null, answers: [...answers], cards: [...cards] };
  const window = (c) => (/authenticate/i.test(c.title) ? null : { native: true, address: c.address, pid: c.pid, class: c.class, title: c.title, rect: [...c.at, ...c.size], workspace: 1 });
  const look = async (target, o = {}) => ({ target, windows: [target, ...(o.group ?? [])], own: target.rect, above: state.above ?? [], pic: { w: 1, h: 1 }, state: { controls: state.focused ? [state.focused] : [], unnamed: [], plain: [] } });
  const tools = {
    sleep: async () => {},
    window,
    desktop: {
      query: async (what) => (what === "clients" ? state.clients : state.clients.find((c) => c.address === state.front) ?? {}),
      exec: async (file, args) => {
        const focus = /hl\.dsp\.focus\(\{ window = "address:(0x\w+)"/.exec(args[1] ?? "");
        const key = /mods = "([^"]*)", key = "([^"]*)"/.exec(args[1] ?? "");
        if (focus) state.front = focus[1];
        if (key) log.did.push(["key", key[1], key[2]]);
        if (args[0] === "pointer") log.did.push(args);
        return "ok";
      },
      check: async (t) => t,
      pointCheck: async () => {},
      move: async (p) => (state.at = p),
    },
    reader: { read: async () => ({ controls: state.focused ? [state.focused] : [], unnamed: [] }) },
    hands: { still: async () => {}, own: async () => {}, get acted() { return log.did.some((d) => d[0] !== "begin") ? performance.now() : undefined; }, set acted(at) {}, begin: async () => log.did.push(["begin"]), rest: async () => {} },
    eyes: {
      look: async () => {
        const same = state.seen === state.picture;
        state.seen = state.picture;
        return { ok: true, same, n: state.picture, text: "", covered: 0, picture: same ? null : { image: Buffer.from("p" + state.picture) }, width: 400, height: 300, words: [], spot: (b) => b, place: (x, y) => (x >= 0 && y >= 0 && x < 400 && y < 300 ? { x, y, address: "0xa" } : null), ...state.view };
      },
    },
    point: {
      look,
      find: async (l, p, how = {}) => {
        const t = things[`${p.x},${p.y}`];
        if (t?.why) return { ok: false, why: t.why };
        return { ok: true, name: "", by: "both", kind: "button", role: "button", place: p, button: how.button ?? "left", times: how.times ?? 1, hold: how.hold ?? [], look: l, target: l.target, mark: {}, ...t };
      },
      press: async (f, how) => {
        const bad = state.press?.shift();
        log.did.push(["press", f.name, ...(how.after ? ["after"] : [])]);
        if (bad) return { ok: false, why: bad };
        f.does?.(state);
        return { ok: true };
      },
      ready: async (f) => ({ ok: true, look: f.look }),
      still: () => state.same ?? false,
      snap: async () => ({}),
      tap: async (seen, { x, y }, { button, times, only, sure }) => {
        if (!sure && state.moved?.({ x, y })) return { ok: false, why: "looks" };
        if (only) return { ok: true };
        log.did.push(["click", x, ...(button === "right" ? ["right"] : []), ...(times > 1 ? [times] : [])]);
        things[`${x},${y}`]?.does?.(state);
        return { ok: true, sent: true };
      },
    },
    drag: async (a, b) => (log.did.push(["drag", a.x, b.x]), true),
    type: async (t, text) => (log.did.push(["type", text]), true),
    typeable: () => true,
    send: async (command) => {
      const key = /mods = "([^"]*)", key = "([^"]*)"/.exec(command);
      log.did.push(["key", key[1], key[2]]);
      return "ok";
    },
    aside: async () => {},
    alike: () => true,
    drawn: () => true,
    glance: async () => Buffer.from("x"),
    raise: async () => false,
    lower: async () => {},
    close() {},
    card: async (o) => {
      log.cards.push(wording(o.step).title);
      return state.cards.shift() ?? "yes";
    },
    talk: {
      open: () => {
        log.opened++;
        return {
          source: "Claude",
          closed: false,
          close() {
            this.closed = true;
          },
          async ask({ text, image, whole, signal, heard, twice }) {
            const { request, corrections = [], now, ...more } = JSON.parse(text);
            const before = Object.values(more).flat().map((d) => "- " + d);
            log.asked.push({ text: ["Request: " + request, ...corrections.map((c) => "Correction: " + c), ...before, ...now].join("\n"), image: image?.toString(), raw: text, whole, twice });
            const a = state.answers.shift();
            if (a instanceof Error) throw a;
            if (typeof a === "function") return a(state, signal, heard);
            return typeof a === "string" ? a : JSON.stringify({ note: "", do: a });
          },
        };
      },
    },
    ...more,
  };
  const run = new Run({ goal: "tidy up", windows: ["0xa"], cards: ask });
  run.altering = true; // The made-up steps stand for real changes, see the tests of an ending too early.
  return { run, tools, log, state, go: () => run.go(tools, new AbortController().signal) };
}
const free = (o) => rig({ ...o, ask: false });
const done = [{ a: "done", text: "It is saved." }];
const press = (x, what, more = {}) => ({ a: "press", x, y: 10, what, ...more });

test("an answer is read with fences, words around it and raw line breaks", () => {
  assert.deepEqual(parse('Sure.\n```json\n{"note":"a } b","do":[{"a":"type","text":"one\ntwo"}]}\n``` ok').list, [{ a: "type", text: "one\ntwo" }]);
  assert.equal(parse('{"a":"wait","s":1}').list.length, 1);
  for (const bad of ["no", '{"do":[]}', '{"do":[{"a":"run","text":"rm"}]}', '{"do":["press"]}', '{"note":"x"']) assert.throws(() => parse(bad));
});
test("keys of apps are known, keys of the desktop are not", () => {
  assert.deepEqual({ ...chord("ctrl+s") }, { mods: "CTRL", key: "s", text: "Ctrl + S" });
  assert.equal(chord("shift+Down").key, "Down");
  assert.equal(chord("Return").key, "Return");
  assert.equal(chord("ctrl++").key, "plus");
  assert.equal(chord("F2").key, "F2");
  for (const no of ["super+q", "meta+Return", "ctrl+alt+Delete", "XF86PowerOff", 'a", window = "x', "", "ctrl+"]) assert.equal(chord(no), null, no);
});
test("a name nobody can see has to fit as a whole", () => {
  const found = (name, by, more = {}) => ({ name, by, kind: "button", ...more });
  assert.equal(agrees("save icon", found("Save a copy for the accountant", "app")), false);
  assert.equal(agrees("save the ledger", found("Save a copy for the accountant", "tip")), false);
  assert.equal(agrees("Save button", found("Save", "app")), true);
  assert.equal(agrees("Save changes", found("Save", "both")), true);
  assert.equal(agrees("Cancel button", found("Delete", "both")), false);
  assert.equal(agrees("Swimming alarm switch", found("06:40", "app", { row: "06:40 · Swimming · Tue, Sat" })), true);
  assert.equal(agrees("Swimming edit icon", found("Duplicate", "app", { row: "Swimming · Duplicate" })), false);
  assert.equal(agrees("name field", { name: "€14.20", by: "app", kind: "field" }), true);
  assert.equal(agrees("the cross", found("", null)), true);
});
test("the words of a card come from what was found", () => {
  const w = wording({ kind: "press", a: { what: "harmless" }, name: "Delete", found: { ok: true, name: "Delete", button: "left", times: 1, hold: [], row: "Invoice 7", another: { name: "Delete", count: 2 } } });
  assert.equal(w.title, "Click “Delete”?");
  assert.ok(w.lines.some((l) => /Invoice 7/.test(l)) && w.lines.some((l) => /another “Delete”/.test(l)) && !JSON.stringify(w).includes("harmless"));
  assert.match(wording({ kind: "press", a: {}, name: "", found: { name: "", button: "left", times: 1, hold: [] } }).lines[0], /can’t read what this is/);
  assert.equal(final({ found: { name: "Send now", kind: "button" } }), true);
  assert.equal(final({ found: { name: "Send to", kind: "field" } }), false);
});

test("the first picture of a window that was just brought to the front waits until it is drawn anew", async () => {
  const first = async (front) => {
    const r = free({ answers: [done, done] }), { look } = r.tools.eyes, seen = [];
    r.state.front = front;
    r.tools.eyes.look = async (windows, o) => (seen.push([r.state.front, o.since]), look(windows, o));
    await r.go();
    return seen[0];
  };
  assert.deepEqual(await first("0xf"), ["0xa", 0]);
  assert.deepEqual(await first("0xa"), ["0xa", undefined]);
});
test("each step gets a card, and the end is the model's own message", async () => {
  const r = rig({ answers: [[press(10, "Save")], done], things: { "10,10": { name: "Save", does: (s) => s.picture++ } } });
  assert.deepEqual(await r.go(), { end: "done", text: "It is saved." });
  assert.deepEqual(r.log.cards, ["Click “Save”?"]);
  assert.match(r.log.asked[0].text, /^Request: tidy up/);
  assert.equal(r.log.asked[0].image, "p1");
  assert.equal(r.log.asked[1].image, "p2");
  assert.ok(!/- pressed/.test(r.log.asked[1].text) && /- pressed/.test(r.log.asked[1].whole.replace(/"pressed/g, "- pressed")));
});
test("nothing is done after a no, and the same step is not shown again", async () => {
  const r = rig({ answers: [[press(10, "Save"), press(20, "Next")], [press(10, "Save")], done], things: { "10,10": { name: "Save" }, "20,10": { name: "Next" } }, cards: ["no"] });
  assert.equal((await r.go()).end, "done");
  assert.equal(r.log.cards.length, 1);
  assert.ok(!r.log.did.some((d) => d[0] === "press"));
  assert.match(r.log.asked[1].text, /the person refused this step\. The actions after it were not done either/);
  assert.match(r.log.asked[2].text, /refused this step before/);
});
test("Stop on a card and no answer to a card both end the work without input", async () => {
  for (const [said, end] of [["stop", "stop"], ["timeout", "timeout"]]) {
    const r = rig({ answers: [[press(10, "Save")]], things: { "10,10": { name: "Save" } }, cards: [said] });
    assert.equal((await r.go()).end, end);
    assert.ok(!r.log.did.some((d) => d[0] === "press"));
  }
});
test("the rest of an answer waits when a window opens", async () => {
  const dialog = client({ address: "0xb", title: "Add", floating: true, focusHistoryID: 0, at: [50, 50], size: [100, 100] });
  const opens = (s) => {
    s.clients = [dialog, client({ focusHistoryID: 1 }), bar];
    s.front = "0xb";
    s.picture++;
  };
  const r = rig({ answers: [[press(10, "Add"), press(20, "Next")], done], things: { "10,10": { name: "Add", does: opens }, "20,10": { name: "Next" } } });
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did.filter((d) => d[0] === "press"), [["press", "Add"]]);
  assert.match(r.log.asked[1].text, /Then another window opened\. Not tried yet: press "Next" at 20,10/);
  assert.match(r.log.asked[1].text, /2 "Add" \(current\)/);
});
test("a later step is compared with what the step before it left", async () => {
  const r = rig({ answers: [[press(10, "One"), press(20, "Two")], done], things: { "10,10": { name: "One" }, "20,10": { name: "Two" } } });
  await r.go();
  assert.deepEqual(r.log.did.filter((d) => d[0] === "press"), [["press", "One"], ["press", "Two", "after"]]);
});
test("a failed press goes back with its reason, and the same one is given up", async () => {
  const r = rig({ answers: [[press(10, "Save")], [press(10, "Save")], [press(10, "Save")], [press(10, "Save")]], things: { "10,10": { name: "Save" } } });
  r.state.press = ["gone", "gone", "gone", "gone"];
  const out = await r.go();
  assert.equal(out.end, "twice");
  assert.match(r.log.asked[1].text, /Not done: press "Save" at 10,10: it is no longer there/);
  assert.match(r.log.asked[2].text, /failed twice now/);
});
test("what the fading card still lay over is looked at again before the press", async () => {
  const r = rig({ answers: [[press(10, "Save")], done], things: { "10,10": { name: "Save" } } });
  r.state.press = ["row", "around"];
  assert.equal((await r.go()).end, "done");
  assert.ok(!/Not done/.test(r.log.asked[1].text));
  assert.equal(r.log.cards.length, 1);
});
test("a place outside or a covered one is refused", async () => {
  const r = rig({ answers: [[press(900, "Save")], [press(395, "Field")], [press(30, "Row")], done], things: { "30,10": { why: "covered" }, "395,10": { name: "marmalade", row: "Router marmalade" } } });
  r.state.press = ["moved"];
  await r.go();
  assert.deepEqual(r.log.cards, ["Click “marmalade”?"]);
  assert.match(r.log.asked[1].text, /not in the picture/);
  assert.match(r.log.asked[2].text, /it moved/);
  assert.match(r.log.asked[3].text, /something else lies over/);
});
test("another thing than the model meant is pressed only after it said so again", async () => {
  const things = { "10,10": { name: "Save a copy for the accountant", by: "app" } };
  const r = rig({ answers: [[press(10, "Save icon")], [press(10, "Save icon", { sure: true })], done], things });
  await r.go();
  assert.match(r.log.asked[1].text, /there is “Save a copy for the accountant”, and you wrote "Save icon"/);
  assert.equal(r.log.cards.length, 1);
});
test("the last words begin with no template word, and a button called Done is no command", () => {
  const end = (said) => parse(said).list.at(-1);
  assert.deepEqual(end("done MESSAGE: The porch light is on."), { a: "done", text: "The porch light is on." });
  assert.equal(end("done MESSAGE The key box is set.").text, "The key box is set.");
  assert.equal(end("done MESSAGE: I ordered it.").text, "I ordered it.");
  assert.equal(end("done closed: The van key is on hook 12.").text, "The van key is on hook 12.");
  assert.deepEqual(end('press "Save" 1 2\ndone if "Saved": MESSAGE: It is saved.'), { a: "done", proof: { words: ["Saved"], all: false }, text: "It is saved." });
  assert.equal(end("ask QUESTION: Which Ada is meant?").text, "Which Ada is meant?");
  // Words that only look like it are the person's.
  for (const text of ["Message sent to Ada.", "MESSAGES are off now.", "Closed: 3 windows.", "The board says MESSAGE: hello."]) assert.equal(end("done " + text).text, text);
  // A sentence about the button, before the command and after it.
  assert.deepEqual(parse("# all set\nDone was pressed once, and the timetable shows 8:10.\ndone The bell rings at 8:10.").list, [{ a: "done", text: "The bell rings at 8:10." }]);
  assert.equal(end("Done was pressed once, and the timetable shows 8:10.\ndone").text, "Done was pressed once, and the timetable shows 8:10.");
  assert.equal(end("done The bell rings at 8:10.\nDone was pressed once.").text, "The bell rings at 8:10.\nDone was pressed once.");
  assert.equal(end("done The bell rings at 8:10.\ndone").text, "The bell rings at 8:10.");
  assert.throws(() => parse("Done was pressed once and the bell rings at 8:10."));
  // Its own forms go on counting.
  for (const said of ["done It is on.", "Done: It is on.", "Done It is on.", "`done` It is on.".replace(/`/g, ""), "- done It is on.", "done\nIt is on."]) assert.deepEqual(parse(said).list, [{ a: "done", text: "It is on." }], said);
  assert.equal(end('press "Save" 1 2\nDone if "Saved": It is on.').proof.words[0], "Saved");
  assert.equal(end("done with everything: it is on.").text, "with everything: it is on.");
});
test("a last answer that begins with the button Done reaches the person whole", async () => {
  const r = free({ answers: ['press "Done button" 10 10', "Done was pressed once and the bell rings at 8:10 now."] });
  assert.equal((await r.go()).text, "Done was pressed once and the bell rings at 8:10 now.");
});
test("told once what is there, the same press again is the model's answer, another place is not", async () => {
  const things = { "10,10": { name: "Away", by: "app" }, "30,10": { name: "Late", by: "app" } };
  const r = rig({ answers: [[press(10, "absent cross")], [press(30, "absent cross")], [press(30, "absent cross")], done], things });
  await r.go();
  assert.match(r.log.asked[1].text, /there is “Away”/);
  assert.match(r.log.asked[2].text, /there is “Late”/);
  assert.deepEqual(r.log.cards, ["Click “Late”?"]);
});
test("typing needs a text field with the keyboard, before and after the press", async () => {
  const field = { role: "textbox", name: "Name", focused: true };
  const things = { "10,10": { name: "Name", kind: "field", role: "textbox", does: (s) => (s.focused = field) }, "20,10": { name: "Save", role: "button" } };
  const r = rig({ answers: [[{ a: "type", text: "x" }], [{ a: "key", keys: ["ctrl+a"] }], [{ a: "fill", x: 20, y: 10, what: "Save", text: "x" }], [{ a: "fill", x: 10, y: 10, what: "Name", text: "Ada" }], done], things });
  assert.equal((await r.go()).end, "done");
  assert.match(r.log.asked[1].text, /no text field has the keyboard/);
  assert.match(r.log.asked[2].text, /no text field has the keyboard/);
  assert.match(r.log.asked[3].text, /no text field/);
  assert.deepEqual(r.log.cards, ["Type “Ada”?"]);
  assert.deepEqual(r.log.did.filter((d) => d[0] !== "begin"), [["press", "Name"], ["key", "CTRL", "a"], ["type", "Ada"]]);
});
test("text goes only into the field that was pressed, never into another one", async () => {
  const name = { role: "textbox", name: "Name", focused: true, box: [0, 40, 100, 20] };
  const r = rig({ answers: [[{ a: "fill", x: 10, y: 10, what: "Amount", text: "171.40" }], done], things: { "10,10": { name: "Amount", kind: null, role: null, does: (s) => (s.focused = name) } } });
  await r.go();
  assert.ok(!r.log.did.some((d) => ["type", "key"].includes(d[0])));
  assert.match(r.log.asked[1].text, /gave no text field the keyboard/);
});
test("text and the Enter after it are one step, and a row of keys is counted", async () => {
  const r = rig({ answers: [[{ a: "type", text: "Ada" }, { a: "key", keys: ["Return"] }], [{ a: "key", keys: ["Down", "Down", "Down", "Tab"] }], done] });
  r.state.focused = { role: "textbox", name: "Name", focused: true };
  await r.go();
  assert.deepEqual(r.log.cards, ["Type “Ada” and press Enter?", "Press Down 3 times, then Tab?"]);
  assert.deepEqual(r.log.did.filter((d) => d[0] !== "begin").slice(0, 2), [["type", "Ada"], ["key", "", "Return"]]);
});
test("the last answer is understood without its frame", () => {
  assert.deepEqual(parse('{"done":true,"text":"Ready."}').list, [{ a: "done", text: "Ready." }]);
  assert.equal(parse('{"action":"done","text":"Ready."}').list[0].a, "done");
});
test("a field that the question closed is opened again the way it was, and the card says so", async () => {
  const field = { role: "textbox", name: "New name", focused: true, box: [0, 20, 100, 20] };
  const things = { "10,10": { name: "Rename", role: "menuitem", kind: "menuitem", does: (s) => (s.focused = { ...field }) } };
  const r = rig({ answers: [[press(10, "Rename")], [{ a: "type", text: "Ada" }], done], things });
  const card = r.tools.card;
  const said = [];
  r.tools.card = async (o) => {
    said.push(wording(o.step).lines.join(" "));
    if (o.step.kind === "type") r.state.focused = null;
    return card(o);
  };
  assert.equal((await r.go()).end, "done");
  assert.match(said[1], /field closes, “Rename” opens it again/);
  assert.deepEqual(r.log.did.filter((d) => d[0] !== "begin").map((d) => d[0] + " " + d[1]), ["press Rename", "press Rename", "type Ada"]);
  assert.equal(r.log.cards.length, 2);
});
test("what the step before brought up is found by the name the model wrote, or not at all", async () => {
  const form = (name) => ({ role: "textbox", kind: "field", name, focused: true });
  for (const [name, typed] of [["Name", true], ["Phone", false]]) {
    const things = { "10,10": { name: "New member", does: (s) => { things["20,10"] = form(name); s.focused = form(name); } }, "20,10": { name: "Noor Haddad", role: "row", kind: "row" } };
    const r = rig({ answers: [[press(10, "New member"), { a: "fill", x: 20, y: 10, what: "Name field", text: "Ada" }], done], things });
    await r.go();
    assert.equal(r.log.did.some((d) => d[0] === "type"), typed, name);
    assert.deepEqual(r.log.cards, typed ? ["Click “New member”?", "Type “Ada”?"] : ["Click “New member”?"]);
  }
});
test("what lay under a menu that the step before closed is found by its name", async () => {
  for (const [what, done1] of [["boat.jpg to Bin", true], ["kite.jpg to Bin", false]]) {
    const things = { "10,10": { name: "", popup: true }, "50,10": { name: "Bin" } };
    const r = rig({ answers: [[{ a: "key", keys: ["Escape"] }, { a: "drag", from: [10, 10], to: [50, 10], what }], done], things, drawn: () => false });
    const exec = r.tools.desktop.exec;
    r.tools.desktop.exec = async (file, args) => {
      if (/key = "Escape"/.test(args[1] ?? "")) things["10,10"] = { name: "boat.jpg", role: "row", kind: "row" };
      return exec(file, args);
    };
    await r.go();
    assert.equal(/Drag “boat.jpg”/.test(r.log.cards[1] ?? ""), done1, what);
  }
});
test("a switch whose name says send does not send", () => {
  assert.equal(final({ found: { name: "Send the newsletter", role: "switch", kind: "switch" } }), false);
  assert.equal(final({ found: { name: "Send the newsletter", role: "button", kind: "button" } }), true);
});
test("a sending step without a visible change is never done twice", async () => {
  const r = rig({ answers: [[press(10, "Send")], [press(10, "Send")]], things: { "10,10": { name: "Send" } } });
  const out = await r.go();
  assert.equal(out.end, "twice");
  assert.match(out.text, /once and saw no change/);
  assert.equal(r.log.did.filter((d) => d[0] === "press").length, 1);
});
test("an ordinary step without a change is told, and stops after two", async () => {
  const r = rig({ answers: [[press(10, "More")], [press(10, "More")], [press(10, "More")], done], things: { "10,10": { name: "More" } } });
  await r.go();
  assert.match(r.log.asked[1].text, /No change seen after your last steps/);
  assert.equal(r.log.asked[1].image, undefined);
  assert.match(r.log.asked[3].text, /exactly this twice/);
  assert.equal(r.log.did.filter((d) => d[0] === "press").length, 2);
});
test("only scrolling runs without a card, and only after the first yes", async () => {
  const scroll = { a: "scroll", x: 100, y: 100, dir: "down", amount: 2 };
  const r = rig({ answers: [[scroll], [scroll], [{ a: "hover", x: 10, y: 10, what: "More" }], done], things: { "10,10": { name: "More" } } });
  await r.go();
  assert.deepEqual(r.log.cards, ["Scroll down?", "Point at “More”?"]);
  assert.deepEqual(r.log.did.filter((d) => d[0] === "pointer").length, 2);
});
test("a yes still counts when the same thing only moved", async () => {
  const r = rig({ answers: [[press(10, "Save")], [press(20, "Save")], done], things: { "10,10": { name: "Save" }, "20,10": { name: "Save" } } });
  Object.assign(r.state, { press: ["moved"], same: true });
  await r.go();
  assert.equal(r.log.cards.length, 1);
});
test("Done in the same answer as steps is only taken after a look at the result", async () => {
  const r = rig({ answers: [[press(10, "Save"), ...done], done], things: { "10,10": { name: "Save", does: (s) => s.picture++ } } });
  await r.go();
  assert.equal(r.log.asked.length, 2);
  assert.match(r.log.asked[1].text, /Look at the result first/);
});
test("the budget ends the work, and an answer nobody can read is asked for once more", async () => {
  const many = rig({ answers: Array(LIMITS.answers).fill([{ a: "wait", s: 1 }]) });
  assert.equal((await many.go()).end, "budget");
  assert.equal(many.log.asked.length, LIMITS.answers);
  const bad = rig({ answers: ["hm", "hm"] });
  assert.equal((await bad.go()).end, "cloud");
  assert.match(bad.log.asked[1].text, /not understood/);
});
test("a new line to the model hears the request, what was done, and gets the last picture", async () => {
  const lost = Object.assign(Error("x"), { code: "UNAVAILABLE" });
  const r = rig({ answers: [[press(10, "More")], lost, done], things: { "10,10": { name: "More" } } });
  assert.equal((await r.go()).end, "done");
  assert.equal(r.log.opened, 2);
  assert.match(r.log.asked[2].text, /^Request: tidy up\n- pressed “More”/);
  assert.equal(r.log.asked[2].image, "p1");
  const gone = rig({ answers: [lost, lost] });
  assert.equal((await gone.go()).end, "cloud");
});
test("a window that can’t be seen gives no picture and takes no press", async () => {
  const ask = client({ address: "0xb", title: "Authenticate", floating: true, focusHistoryID: 0, at: [50, 50], size: [100, 100] });
  const r = rig({ clients: [ask, client(), bar], answers: [[press(10, "OK")], done] });
  assert.equal((await r.go()).end, "done");
  assert.equal(r.log.asked[0].image, undefined);
  assert.match(r.log.asked[0].text, /no picture of the window in front/);
  assert.equal(r.log.cards.length, 0);
});
test("a window that gets the keyboard leaves the pointer and the person's setting alone", async () => {
  const other = client({ address: "0xc", title: "Notes 2" }), sent = [];
  const r = rig({ clients: [client(), other, bar], answers: [done], ask: false });
  const { exec } = r.tools.desktop;
  r.tools.desktop.exec = async (file, args, ...more) => (/dsp\.focus/.test(args[1]) && sent.push(args), exec(file, args, ...more));
  await r.go();
  assert.ok(sent.length);
  for (const [how, code] of sent) {
    assert.equal(how, "eval");
    // Off, the keyboard, and what it was before, in that order and in one call.
    assert.match(code, /was = hl\.get_config\("cursor\.no_warps"\).*no_warps = true.*pcall\(.*hl\.dsp\.focus.*no_warps = was/);
  }
  // The window closed in that moment: no fault of its own.
  const gone = rig({ answers: [done, done], ask: false });
  let n = 0;
  const { exec: run } = gone.tools.desktop;
  gone.tools.desktop.exec = async (file, args, ...more) => {
    if (/dsp\.focus/.test(args[1]) && !n++) throw Error("exit 7");
    return run(file, args, ...more);
  };
  assert.equal((await gone.go()).end, "done");
  assert.ok(n > 1);
});
test("the person goes to another window: that one is left alone, and the work goes on in its own", async () => {
  const other = client({ address: "0xc", pid: 77, title: "Mail" });
  const r = free({ clients: [client(), other, bar], answers: [[press(10, "Save")], [press(20, "Close")], done], things: { "10,10": { name: "Save", does: (s) => ((s.front = "0xc"), s.picture++) }, "20,10": { name: "Close", does: (s) => s.picture++ } } });
  r.tools.hands.stirred = true;
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did.filter((d) => d[0] === "click").map((d) => d[1]), [10, 20]);
  assert.ok(r.log.asked.every((a) => !/"Mail" \(current\)/.test(a.text)), "never worked in");
});
test("without a list of windows nothing is taken", () => {
  assert.equal(route({}, "tidy up", {}), null);
});
test("the mouse or the keyboard of the person never ends the wait for an answer", async () => {
  const run = async (moves) => {
    const r = rig({ answers: [(state, signal) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      setTimeout(() => resolve(JSON.stringify({ do: done })), 200);
    })] });
    const at = { x: 100, y: 100 };
    const query = r.tools.desktop.query;
    Object.assign(r.tools.desktop, { quiet: async () => true, query: async (what) => (what === "cursorpos" ? { ...at } : query(what)) });
    const hands = Object.assign(r.tools.hands, { gate: null, at: null, stirred: false, begin: async () => Object.assign(hands, { gate: {}, at: { ...at } }) });
    r.tools.sleep = (ms, v, o) => require("node:timers/promises").setTimeout(Math.min(ms, 5), v, o);
    setTimeout(() => (Object.assign(at, moves), (hands.stirred = true)), 60);
    return (await r.go()).end;
  };
  assert.deepEqual(await Promise.all([{ x: 300 }, {}, { x: 110 }].map(run)), ["done", "done", "done"]);
});
test("only the person's own words are judged as theirs, and all of them", async () => {
  const consent = require("../live/consent");
  const r = rig({ answers: [done], clients: [client({ title: "Privacy: keep this on my computer" }), bar] });
  r.run.said.push("the blue one");
  await r.go();
  assert.deepEqual(consent.spoken(r.log.asked[0].raw), ["tidy up", "the blue one"]);
  assert.deepEqual(consent.spoken(r.log.asked[0].whole), ["tidy up", "the blue one"]);
  const kept = rig({ answers: [Object.assign(Error("KEPT"), { code: "KEPT" })] });
  assert.equal((await kept.go()).end, "kept");
});
test("a question stays open for the next words, and Stop is told as Stop", async () => {
  const task = { say: (text, o) => ({ text, ...o }) };
  const which = [{ a: "ask", text: "Which Nadia?" }];
  // The first time, before anything was looked at, it is sent back to the windows.
  const r = rig({ ask: false, answers: [which, which, done] });
  const options = { signal: new AbortController().signal, status() {} };
  const first = await handle(task, { type: "see", goal: "show it", windows: ["0xa"] }, options, r.tools);
  assert.equal(first.text, "Which Nadia?");
  assert.ok(task.seeing.route.run);
  await handle(task, { type: "see", run: task.seeing.route.run, answer: "Farrow" }, options, r.tools);
  assert.match(r.log.asked[1].text, /Not asked yet: "Which Nadia\?"/);
  assert.match(r.log.asked[2].text, /^Request: show it\nCorrection: Farrow/);
  assert.equal(task.seeing, null);
  const s = rig({ answers: [[press(10, "Save")]], things: { "10,10": { name: "Save" } }, cards: ["stop"] });
  const asking = { ...task, brain: { online: { asksEveryStep: () => true } } };
  assert.deepEqual(await handle(asking, { type: "see", goal: "x", windows: ["0xa"] }, options, s.tools), { kind: "stop" });
});
test("a request of its own begins afresh when the window that was asked about is closed, an answer does not", async (t) => {
  const front = require("../live/in-front"), was = front.clients, goal = "add tape, 12 euros, to the budget spreadsheet";
  t.after(() => (front.clients = was));
  const task = { say: (text, o) => ({ text, ...o }) }, usual = { type: "reason", text: "x" };
  const ask = [{ a: "ask", text: "Where is the budget?" }], options = { signal: new AbortController().signal, status() {} };
  await handle(task, { type: "see", goal, windows: ["0xa"] }, options, rig({ ask: false, answers: [ask, ask, ask] }).tools);
  const { run } = task.seeing.route, at = (words) => (([r]) => (r?.run === run ? "answer" : r?.goal))([route(task, words, usual)]);
  const own = [goal, "Add tape, 12 euros to the budget spreadsheet.", "add glue, 3 euros, to the budget spreadsheet", "please open the letter to Ana and print it out"];
  const answers = ["no, on Sunday", "in Documents", "the one from March", "Farrow", "yes", "add it to the second sheet", "put that in the other file too", "make it 15 euros", "not there, open the one from March"];
  // The window is still there: whatever is said belongs to the question, as before.
  front.clients = () => [client(), client({ address: "0xb" })];
  for (const words of [...own, ...answers]) assert.equal(at(words), "answer", words);
  // A question about something else is none of it.
  for (const words of ["how many mails did Nora send", "wat did i download last"]) assert.notEqual(at(words), "answer", words);
  for (const words of ["what budget do you mean", "what else is there", "how much?", "which one do you see"]) assert.equal(at(words), "answer", words);
  // It is closed, and another one is open.
  front.clients = () => [client({ address: "0xb", title: "budget.ods" })];
  for (const words of own) assert.equal(at(words), words);
  for (const words of answers) assert.equal(at(words), "answer", words);
  // The new one has got the address of the old one.
  front.clients = () => [client({ pid: 77, title: "budget.ods" })];
  assert.equal(at(goal), goal);
  assert.equal(at("no, on Sunday"), "answer");
  // Hidden is not closed for good, but nobody sees it: the same. Without a list nothing is known.
  front.clients = () => [client({ mapped: false }), client({ address: "0xb" })];
  assert.equal(at(goal), goal);
  front.clients = () => null;
  assert.equal(at(goal), "answer");
  // It is done in the window that is open now, and hears nothing of the old one.
  front.clients = () => [client({ address: "0xb", title: "budget.ods" })];
  const n = rig({ ask: false, answers: [[press(10, "Save")], done, done, done], things: { "10,10": { name: "Save", does: (s) => s.picture++ } }, clients: [client({ address: "0xb", title: "budget.ods" }), bar] });
  await handle(task, { ...route(task, goal, usual), windows: ["0xb"] }, options, n.tools);
  const { request, corrections } = JSON.parse(n.log.asked[0].raw);
  assert.deepEqual([request, corrections], [goal, undefined]);
  assert.ok(n.log.did.some((d) => d[0] === "click"));
  assert.equal(task.seeing, null);
});
test("a correction in the middle keeps what was asked before, above all what was not to be done", async (t) => {
  const task = { say: (text, o) => ({ text, ...o }) }, status = () => {};
  const goal = "reply to Sam that I can come. Do not send it yet", stop = new AbortController();
  const r = rig({ ask: false, answers: [[press(10, "Reply")], () => (stop.abort(), Promise.reject(stop.signal.reason))], things: { "10,10": { name: "Reply", does: (s) => s.picture++ } } });
  await assert.rejects(handle(task, { type: "see", goal, windows: ["0xa"] }, { signal: stop.signal, status }, r.tools));
  const next = async (words, at = "0xa") => {
    const n = rig({ ask: false, answers: [done, done], clients: [client({ address: at }), bar] });
    await handle(task, { type: "see", goal: words, windows: [at] }, { signal: new AbortController().signal, status }, n.tools);
    return JSON.parse(n.log.asked[0].raw)["before this request"];
  };
  const before = await next("no, tell Sam that I cannot come");
  assert.deepEqual(before["the person asked"], [goal]);
  assert.match(before["done for it"].join(), /Reply/);
  assert.match(before["how it ended"], /interrupted/);
  assert.match(before["what it means"], /not to be done/);
  // The words point nowhere, but they came in the middle and are about the same window. After
  // the work has ended they are a request of their own, whatever became of the first.
  const last = task.asked;
  assert.equal(await next("open the mail from Nora"), undefined);
  task.asked = { ...last, cut: true };
  assert.ok(await next("tell Sam that I cannot come"));
  task.asked = last;
  // In another window only when the words point back.
  assert.equal(await next("turn on dark mode in the settings", "0xb"), undefined);
  task.asked = last;
  assert.ok(await next("put that in the calendar", "0xb"));
  task.asked = last;
  // One more, and the first is still known.
  assert.deepEqual((await next("and thank Sam"))["the person asked"], [goal, "no, tell Sam that I cannot come"]);
  // A correction goes to the same window, whatever its words name.
  const front = require("../live/in-front"), was = front.clients;
  t.after(() => (front.clients = was));
  front.clients = () => [client(), client({ address: "0xb" })];
  const usual = { type: "reason", text: "x" };
  assert.deepEqual(route(task, "no, on Friday", usual).same, ["0xa"]);
  // One of those the work was among.
  for (const words of ["delete the library one", "and open that blue one"]) assert.deepEqual(route(task, words, usual)?.same, ["0xa"], words);
  assert.equal(route(task, "tell me one good joke", usual)?.same, undefined);
  // What was done by sight is undone there, a setting of the app's own by the app.
  const deeds = task.asked.deeds;
  task.asked.deeds = ["typed “pine”"];
  assert.deepEqual(route(task, "undo that", { type: "undo" })?.same, ["0xa"]);
  task.reversal = {};
  assert.equal(route(task, "undo that", { type: "undo" })?.same, undefined);
  task.reversal = null;
  task.asked.deeds = [];
  assert.equal(route(task, "undo that", { type: "undo" })?.same, undefined);
  task.asked.deeds = deeds;
  const route0 = require("../live/see-route"), info = require("../live/hypr-info"), were = [route0.choose, info.read];
  t.after(() => ([route0.choose, info.read] = were));
  info.read = async () => front.clients();
  const went = async (got, clients = [client()]) => {
    route0.choose = async () => got;
    const n = rig({ ask: false, answers: [done, done], clients: [...clients, bar] });
    await handle(task, route(task, "no, on Friday", usual), { signal: new AbortController().signal, status }, n.tools);
    return task.asked.windows;
  };
  assert.deepEqual(await went(null), ["0xa"]);
  assert.deepEqual(await went({ ask: "Which window?" }), ["0xa"]);
  // Unless its words lead to another one.
  assert.deepEqual(await went({ windows: ["0xb"] }, [client({ address: "0xb" })]), ["0xb"]);
  front.clients = () => [client()];
  assert.equal(route(task, "no, on Friday", usual)?.same, undefined);
  // What stays on this computer isn't passed on, whoever asks next.
  await handle(task, { type: "see", goal: "sum this up, keep it on my computer", windows: ["0xa"] }, { signal: new AbortController().signal, status }, rig({ ask: false, answers: [done, done] }).tools);
  assert.equal(task.asked, null);
  assert.equal(await next("now tidy it up"), undefined);
  task.asked.requests = ["keep this on my computer: sum it up"];
  assert.equal(await next("now tidy it up"), undefined);
  await next("now tidy it up");
  // Long ago: it counts no more.
  task.asked.until = 0;
  assert.equal(await next("now tidy it up"), undefined);
});
test("without internet or signed out the card says just that, and nothing else is tried", async (t) => {
  const fast = require("../live/fast-cloud"), route0 = require("../live/see-route"), was = [fast.shared, route0.choose];
  t.after(() => ([fast.shared, route0.choose] = was));
  let cut = "There is no internet connection.", why = "";
  fast.shared = () => ({ unreachable: () => cut, trouble: () => cut || why, client: () => ({ ready: () => true, prepare() {} }) });
  const task = { say: (text, o) => ({ text, ...o }), perform: async () => ({ kind: "usual" }) };
  const go = (route) => handle(task, { type: "see", goal: "tidy up", ...route }, { signal: new AbortController().signal, status() {} });
  assert.match((await go({ windows: ["0xa"] })).text, /^There is no internet connection\. Opening an app.* still work without it\.$/);
  // Work that waited goes on waiting.
  const { run } = rig({ answers: [] });
  assert.equal((await go({ run })).text, cut);
  assert.equal(task.seeing.route.run, run);
  // What the app's own words can do is done all the same, and only the rest gets the message.
  const own = { type: "operator", intent: { kind: "interact" } }, went = [];
  let local = { kind: "thread", text: "Pressed “Save”." };
  task.perform = async (found) => (went.push(found), local);
  assert.equal((await go({ usual: own, found: own })).text, "Pressed “Save”.");
  assert.deepEqual(went, [own]);
  // The large model on this computer stays off for it, and may start again afterwards.
  const reason = {}, seen = [];
  task.brain = { ...task.brain, models: { ...task.brain?.models, reason } };
  task.perform = async (found) => (went.push(found), seen.push(reason.asleep), local);
  await go({ usual: own, found: own });
  assert.deepEqual([seen, reason.asleep], [[true], false]);
  went.length = 1;
  local = { kind: "thread", text: "I can’t tell which window this is for. Bring it to the front." };
  assert.match((await go({ usual: own, found: own })).text, /which window this is for.*There is no internet connection\. Opening an app/);
  // A window by its title and a file by its name need no cloud and no model.
  const plain = require("../live/plain-open"), { act } = plain;
  plain.act = async (_, want, { sure }) => ({ kind: "done", text: `${want.kind} ${want.name} ${sure}` });
  try {
    assert.equal((await go({ goal: "switch to the inbox window", usual: own, found: own })).text, "window inbox false");
    assert.equal((await go({ goal: "open the boiler file", usual: own, found: own })).text, "file boiler file false");
    // Not there: the usual way, and its message.
    plain.act = async () => null;
    assert.match((await go({ goal: "open the boiler file", usual: own, found: own })).text, /There is no internet connection/);
    went.length = 2;
  } finally {
    plain.act = act;
  }
  // Never the large model on this computer, nor what the app's own words hold back.
  for (const found of [{ type: "reason", text: "x" }, { type: "compose" }, { type: "operator", intent: { kind: "sensitive" } }])
    assert.match((await go({ usual: found, found })).text, /^There is no internet connection/);
  assert.equal(went.length, 2);
  cut = "";
  why = "You’re signed out of Claude.";
  route0.choose = async () => null;
  require("../live/hypr-info").read = async () => [client()];
  assert.equal((await go({ usual: { type: "reason", text: "x" }, answer: "x" })).text.startsWith(why), true);
  // It went wrong only while it worked: the picture was refused.
  const { run: mid, tools } = rig({ answers: [], cloud: fast.shared() });
  const later = () => handle(task, { type: "see", goal: "tidy up", run: mid }, { signal: new AbortController().signal, status() {} }, tools);
  mid.go = async () => ({ end: "look", text: "Sharing pictures with Claude is off." });
  const said = await later();
  assert.equal(said.text, why);
  assert.ok(said.steps.some((s) => s?.label === "Continue"));
  why = "";
  assert.match((await later()).text, /Sharing pictures/);
});
test("the window is found first: a question, another way, one to open, and Escape while looking", async (t) => {
  const route0 = require("../live/see-route"), info = require("../live/hypr-info"), fast = require("../live/fast-cloud");
  const was = [route0.choose, info.read, fast.shared];
  t.after(() => ([route0.choose, info.read, fast.shared] = was));
  info.read = async () => [client(), bar];
  fast.shared = () => ({ client: () => ({ ready: () => false }) });
  const asked = [], done1 = [];
  const task = { say: (text, o) => ({ text, ...o }), perform: async (r) => (done1.push(r), { kind: "usual" }) };
  const options = { signal: new AbortController().signal, status() {} };
  const go = (chosen, more = {}) => {
    route0.choose = async (o) => (asked.push(o), typeof chosen === "function" ? chosen(o) : chosen);
    return handle(task, { type: "see", goal: "show it", usual: { type: "reason", text: "tidy up" }, ...more }, options, rig({ answers: [done, done] }).tools);
  };
  assert.equal((await go({ windows: ["0xa"] })).text, "It is saved.");
  assert.equal((await go({ ask: "Notes or Mail?" })).text, "Notes or Mail?");
  // The answer comes back with the first request.
  assert.equal(task.seeing.route.goal, "show it");
  assert.equal((await go({ windows: ["0xa"] }, { ...task.seeing.route, answer: "Notes" })).text, "It is saved.");
  assert.equal(asked.at(-1).answer, "Notes");
  assert.equal(task.seeing, null);
  // Not work in a window: the way it had without the loop.
  assert.deepEqual(await go(null), { kind: "usual" });
  assert.deepEqual(done1.at(-1), { type: "reason", text: "tidy up" });
  // No answer from there: the window in front.
  assert.equal((await go(() => Promise.reject(Error("x")))).text, "It is saved.");
  // A list, or what no app is called, can be a file.
  const plain = require("../live/plain-open"), opener = require("../live/see-open"), before = [plain.toWork, opener.open], named = [];
  t.after(() => ([plain.toWork, opener.open] = before));
  plain.toWork = async (name) => (named.push(name), name === "nothing" ? null : { windows: ["0xa"] });
  opener.open = async () => ({ say: "It isn’t open." });
  assert.equal((await go(null, { goal: "show my shopping list" })).text, "It is saved.");
  assert.equal((await go({ open: "budget" }, { goal: "show my budget" })).text, "It is saved.");
  assert.deepEqual(named, ["shopping list", "budget"]);
  assert.equal((await go({ open: "nothing" }, { goal: "what is in nothing" })).text, "It isn’t open.");
  assert.deepEqual(await go(null), { kind: "usual" });
  // Stop in the middle of it.
  const stop = new AbortController();
  options.signal = stop.signal;
  setTimeout(() => stop.abort(Error("stopped")), 10);
  await assert.rejects(go((o) => new Promise((_, no) => o.signal.addEventListener("abort", () => no(o.signal.reason)))), /stopped/);
});

// ---- The usual way: no cards ----
test("what was asked for is done at once, to the end, without a card", async () => {
  const r = free({ answers: [[press(10, "Delete"), press(20, "Send", { times: 2 })], [press(30, "Buy now")], done], things: { "10,10": { does: (s) => s.picture++ }, "30,10": { does: (s) => s.picture++ } } });
  assert.deepEqual(await r.go(), { end: "done", text: "It is saved." });
  assert.deepEqual(r.log.cards, []);
  assert.deepEqual(r.log.did, [["click", 10], ["click", 20, 2], ["click", 30]]);
  assert.match(r.log.asked[1].whole, /pressed “Delete”/);
});
test("any text the person gives is typed, a password too", async () => {
  const r = free({ answers: [[{ a: "fill", x: 10, y: 10, what: "Password", text: "Tr0ub4dor&3" }, { a: "type", text: "4111 1111 1111 1111\nb" }, { a: "key", keys: ["ctrl+s"] }], done] });
  await r.go();
  assert.deepEqual(r.log.did, [["click", 10], ["key", "CTRL", "a"], ["type", "Tr0ub4dor&3"], ["type", "4111 1111 1111 1111"], ["key", "", "Return"], ["type", "b"], ["key", "CTRL", "s"]]);
});
test("where something else stands by now nothing is pressed, and the model looks again by itself", async () => {
  const r = free({ answers: [[press(10, "Save"), press(20, "Next")], [press(30, "Save")], done] });
  r.state.moved = (p) => p.x === 10;
  assert.equal((await r.go()).end, "done");
  assert.match(r.log.asked[1].text, /Not done: press "Save" at 10,10: it looks different now.*The actions after it were not done either/s);
  assert.deepEqual(r.log.did, [["click", 30]]);
});
test("a place that never stands still is pressed in the end", async () => {
  const r = free({ answers: [[press(10, "Play")], [press(10, "Play")], [press(10, "Play")], done] });
  r.state.moved = () => true;
  await r.go();
  assert.deepEqual(r.log.did, [["click", 10]]);
});
test("the first dialog is looked at, also when it got the address of an own window that closed", async () => {
  const own = { ...bar, address: "0xb", title: "", focusHistoryID: 2 };
  const dialog = client({ address: "0xb", title: "Add", floating: true, focusHistoryID: 0, at: [50, 50], size: [100, 100] });
  const does = (s) => ((s.clients = [dialog, client({ focusHistoryID: 1 }), bar]), (s.front = "0xb"), s.picture++);
  const r = free({ clients: [client(), bar, own], things: { "10,10": { name: "Add", does } }, answers: [[press(10, "Add")], done] });
  // The window under it is raised with it, and has the keyboard for a moment.
  r.tools.raise = async (target) => {
    if (target.address === "0xb") (r.state.clients = [client(), { ...dialog, focusHistoryID: 1 }, bar]), (r.state.front = "0xa");
    return true;
  };
  await r.go();
  assert.match(r.log.asked[1].text, /Open windows: 1 "Notes"; \d+ "Add" \(current\)/);
});
test("a window that a step brings up is worked in, of whatever app", async () => {
  const chooser = client({ address: "0xc", pid: 77, title: "Open a file", focusHistoryID: 0 });
  const does = (s) => ((s.clients = [client(), chooser, { ...bar, focusHistoryID: 2 }]), (s.front = "0xc"), s.picture++);
  const r = free({ answers: [[press(10, "Attach"), press(20, "Next")], done], things: { "10,10": { does } } });
  assert.equal((await r.go()).end, "done");
  assert.match(r.log.asked[1].text, /another window came to the front/);
  assert.match(r.log.asked[1].text, /2 "Open a file" \(current\)/);
  assert.deepEqual(r.log.did, [["click", 10]]);
});
test("a place that was held back and isn't in the picture of the window that came up is said to be another one's", async () => {
  const booked = client({ address: "0xc", title: "Booked", focusHistoryID: 0 });
  const does = (s) => ((s.clients = [client(), booked, { ...bar, focusHistoryID: 2 }]), (s.front = "0xc"), s.picture++, (s.view = { width: 200, place: (x, y) => (x >= 0 && y >= 0 && x < 200 && y < 300 ? { x, y, address: "0xc" } : null) }));
  const run = async (...answers) => {
    const r = free({ answers: [...answers, done], things: { "10,10": { does } } });
    await r.go();
    return r.log.asked.map((a) => a.text);
  };
  const [, one, two] = await run([press(10, "Book ferry"), press(320, "Print slip")], [press(320, "Print slip")]);
  assert.match(one, /Then another window came to the front\. Not tried yet: press "Print slip" at 320,10\. Do that now if it still fits the picture\./);
  assert.match(one, /The place 320,10 is not in this picture\. You named it when window 1 \\?"Notes\\?" was the current one\. If that is still to be done there, begin with \\?"show 1\\?" and look for it there\./);
  assert.match(two, /Not done: press "Print slip" at 320,10: that place is not in the picture of window 2 "Booked"\. You named it first when window 1 "Notes" was the current one\./);
  assert.doesNotMatch(two, /The place 320,10/);
  // What fits into the new window was most often meant for it: nothing is said of another one.
  const [, fits, other] = await run([press(10, "New"), { a: "fill", x: 120, y: 60, what: "Title", text: "Tax talk" }], [press(320, "Save")]);
  assert.match(fits, /Not tried yet: fill Title with "Tax talk"/);
  assert.doesNotMatch(fits, /You named|not in this picture/);
  assert.match(other, /that place is not in the picture of window 2 "Booked"\./);
  assert.doesNotMatch(other, /You named/);
});
test("Stop ends it in the middle of an answer of the model", async () => {
  const stop = new AbortController();
  const r = free({ answers: [(s, signal) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)))] });
  setTimeout(() => stop.abort(Error("stopped")), 20);
  await assert.rejects(r.run.go(r.tools, stop.signal), /stopped/);
  assert.deepEqual(r.log.did, []);
});
test("a window that closes because it was asked is the end of the work, not a pause", async () => {
  const shut = (goal) => {
    const r = free({ answers: [[press(50, "Discard")]], things: { "50,10": { name: "Discard", does: (s) => (s.clients = s.windows = []) } } });
    r.run.goal = goal;
    return r;
  };
  const r = shut("close this window without saving");
  const first = await r.go();
  assert.deepEqual([first.end, first.text], ["done", "Closed it."]);
  assert.equal((await shut("close it and then write to Ann").go()).end, "gone");
});

// ---- Answers as lines ----
test("an answer of action lines is read, with a note first", () => {
  const got = parse('# choose Norway\npress "Country list" 310 95\npick "Norway"\nfill "Name" 212 166 "Ann \\"Bo\\" Lee\\n"\nkey ctrl+s Down*3\nscroll 100 200 up 4\ndrag "Slider" 10 20 30 40\nshow 2\ndone All set.');
  assert.equal(got.note, "choose Norway");
  assert.deepEqual(got.list, [
    { a: "press", x: 310, y: 95, what: "Country list" },
    { a: "pick", what: "Norway" },
    { a: "fill", x: 212, y: 166, what: "Name", text: 'Ann "Bo" Lee\n' },
    { a: "key", keys: ["ctrl+s", "Down", "Down", "Down"] },
    { a: "scroll", x: 100, y: 200, dir: "up", amount: 4 },
    { a: "drag", from: [10, 20], to: [30, 40], what: "Slider" },
    { a: "show", w: 2 },
    { a: "done", text: "All set." },
  ]);
  assert.deepEqual(parse('press "Room 12 14" 30 40').list, [{ a: "press", x: 30, y: 40, what: "Room 12 14" }]);
  assert.equal(parse('right-press "Row" 1 2').list[0].button, "right");
  assert.throws(() => parse("I would press the button now."));
  assert.deepEqual(parse('press "Tab" 0 0').list, [{ a: "key", keys: ["Tab"] }]);
});
test("a button that finishes something is not pressed again because nothing is seen", async () => {
  const again = [press(10, "Submit button")];
  const r = free({ answers: [again, again, done] });
  r.tools.point.tap = async (seen, { x }, { keep }) => (keep({ x: 0, y: 0, w: 1, h: 1, scale: 1 }), r.log.did.push(["click", x]), { ok: true });
  r.tools.point.shot = async () => ({});
  r.tools.point.quiet = async () => r.state.quiet ?? true;
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did, [["click", 10]]);
  assert.match(r.log.asked[1].text, /The click on “Submit button” reached the app/);
  assert.match(r.log.asked[2].text, /was pressed already/);
  // Enter would press it too. Asked for a second time, the work ends with what is known.
  const s = free({ answers: [again, [{ a: "key", keys: ["Return"] }], again] });
  Object.assign(s.tools.point, { tap: r.tools.point.tap, shot: r.tools.point.shot, quiet: r.tools.point.quiet });
  const end = await s.go();
  assert.match(end.text, /I pressed “Submit button” once.*no sign/);
  assert.deepEqual(s.log.did, []);
  // Something else is different since then, but nothing in the form: it stays at one press,
  // unless the window says that something is wrong.
  const more = () => ({ tap: async function (seen, { x }, { keep }) { keep({ x: 0, y: 0, w: 1, h: 1, scale: 1 }); this.log.push(["click", x]); this.state.picture++; return { ok: true }; }, shot: r.tools.point.shot, quiet: async () => false });
  for (const [added, times] of [["Have a nice day", 1], ["That didn't work, please try again", 2]]) {
    const t = free({ answers: [again, again, again, done] });
    Object.assign(t.tools.point, more(), { added: async () => added, log: t.log.did, state: t.state });
    await t.go();
    if (times === 1) assert.match(t.log.asked[2].text, /you changed nothing in the form since/);
    if (times === 1) assert.match(t.log.asked[1].text, /was delivered to the button/);
    assert.equal(t.log.did.length >= times && (times > 1 || t.log.did.length === 1), true, added);
  }
  // What the window complained about was put right: no word about it.
  const u = free({ answers: [again, [{ a: "fill", x: 40, y: 10, what: "Date", text: "4 May" }, press(10, "Submit button")], done] });
  Object.assign(u.tools.point, more(), { added: async () => "Please enter a date", snap: async () => ({ pic: {} }), log: u.log.did, state: u.state });
  await u.go();
  assert.equal(u.log.did.filter((d) => d[0] === "click" && d[1] === 10).length, 2);
});
// A press on "Submit", and what comes up at that moment.
function caught(answers, extra = {}) {
  const r = free({ answers });
  let last;
  Object.assign(r.tools.point, {
    tap: async (seen, { x }, { keep }) => (keep((last = { x: 0, y: 0, w: 1, h: 1, scale: 1 })), r.log.did.push(["click", x]), r.state.picture++, { ok: true }),
    shot: async () => ({}), quiet: async () => true, risen: () => r.log.did.length === 1, altered: (a, b, p) => p?.x !== 10, ...extra,
  });
  return r;
}
test("a press that something may have caught is pressed again, once", async () => {
  const again = [press(10, "Submit button")];
  const r = caught([again, [press(20, "Later")], again, again, done]);
  await r.go();
  assert.match(r.log.asked[1].text, /Right when “Submit button” was pressed, something else in the window came up/);
  assert.match(r.log.asked[1].text, /may have caught the press/);
  assert.deepEqual(r.log.did.map((d) => d[1]), [10, 20, 10]);
  assert.match(r.log.asked[4].text, /that press reached the app/);
  // Put away and called done: asked once whether the press had worked.
  const gone = [{ a: "done", text: "I pressed Submit. The window shows no confirmation." }];
  const s = caught([again, [press(20, "Later")], gone, gone]);
  assert.equal((await s.go()).end, "done");
  assert.match(s.log.asked[3].text, /Not taken yet: "I pressed Submit/);
});
test("a button whose question was answered is not pressed again", async () => {
  const again = [press(10, "Submit button")];
  for (const yes of ["Yes", "Save and submit"]) {
    const r = caught([again, [press(20, yes)], again, done], { quiet: async () => false });
    await r.go();
    assert.deepEqual(r.log.did.map((d) => d[1]), [10, 20], yes);
    assert.match(r.log.asked[3].text, /it asked something, and you answered that/);
  }
});
test("what the window complained about was put right, so the button is pressed again", async () => {
  const again = [press(10, "Submit button")];
  const r = caught([again, [press(20, "OK button")], [{ a: "scroll", dir: "down" }], [press(30, "tick box of Toby")], again, done], { quiet: async () => false });
  await r.go();
  assert.deepEqual(r.log.did.filter((d) => d[0] === "click" && d[1] !== 200).map((d) => d[1]), [10, 20, 30, 10]);
});
test("the next entry at the same place is deleted too", async () => {
  const again = [press(10, "Delete button")], yes = [press(20, "Yes")];
  const r = caught([again, yes, again, yes, done], { quiet: async () => false });
  await r.go();
  assert.deepEqual(r.log.did.map((d) => d[1]), [10, 20, 10, 20]);
});
test("an offer that speaks of what was pressed is a question of that button", async () => {
  const again = [press(10, "Submit button")];
  const r = caught([again, [press(20, "No thanks")], again, done], { added: async () => "One more thing\nAdd a photo before you submit?" });
  await r.go();
  assert.deepEqual(r.log.did.map((d) => d[1]), [10, 20]);
});
test("the words of the button itself, read at another place, are no question about it", async () => {
  const again = [press(10, "Submit button")];
  const r = caught([again, [press(20, "Not now")], again, done], { added: async () => "Submit\nYour last backup is 40 days old." });
  await r.go();
  assert.deepEqual(r.log.did.map((d) => d[1]), [10, 20, 10]);
});
test("what comes up later than the press did not catch it", async () => {
  const again = [press(10, "Submit button")];
  const r = caught([again, [press(20, "Later")], again, done], { risen: () => false });
  await r.go();
  assert.deepEqual(r.log.did.map((d) => d[1]), [10, 20]);
});
test("what comes up after a press that arrived is no reason to doubt it", async () => {
  const again = [press(10, "Submit button")];
  const pic = { x: 0, y: 0, w: 100, h: 100, scale: 1, gray: new Uint8Array(1e4) };
  const run = async (focused) => {
    const r = caught([again, again, done, done], {
      turns: { part: (p) => p, overlay: () => null, back: () => false, sister: () => false, row: async () => null }, snap: async () => ({ pic, bars: [], own: [0, 0, 100, 100] }),
      tap: async (seen, { x }, { keep }) => (keep(pic), r.log.did.push(["click", x]), r.state.picture++, { ok: true }),
    });
    r.tools.reader.read = async () => ({ controls: [{ role: "button", name: "Submit", focused: focused === true ? r.log.did.length > 0 : !!focused, box: [0, 0, 30, 20] }] });
    await r.go();
    return r.log;
  };
  const sure = await run(true);
  assert.match(sure.asked[1].text, /was delivered to the button. Something came up in the window after it/);
  assert.equal(sure.did.length, 1);
  assert.match((await run(false)).asked[1].text, /may have caught the press/);
  // It had the keyboard before, such as after Tab: that says nothing.
  assert.match((await run("always")).asked[1].text, /may have caught the press/);
});
test("who stops at a limit is asked once whether all else is set", async () => {
  const end = [{ a: "done", text: "It is 40 sheets, over 15, so I didn't print." }];
  const r = free({ answers: [[press(20, "Pages")], end, end] });
  r.run.goal = "print pages 4 to 23 double sided, but only if it is 15 sheets at most";
  assert.equal((await r.go()).end, "done");
  assert.match(r.log.asked[2].text, /is every other choice that the request names set/);
  assert.equal(r.log.asked.length, 3);
  // Not when that step was taken, and only the window says nothing of it.
  const t = free({ answers: [[press(20, "Print button")], [{ a: "done", text: "I pressed Print. The window does not confirm it." }], done] });
  t.run.goal = r.run.goal;
  await t.go();
  assert.ok(!t.log.asked.some((q) => /is every other choice/.test(q.text)));
  const s = free({ answers: [[press(20, "Pages")], end] });
  s.run.goal = "print the letter";
  await s.go();
  assert.equal(s.log.asked.length, 2);
});
test("the count in the last words is that of the presses", async () => {
  const again = [press(10, "Submit button")];
  const r = caught([again, [press(20, "Later")], again, [{ a: "done", text: "I pressed Submit once." }]]);
  assert.equal((await r.go()).text, "I pressed Submit twice.");
});
test("what a notice offers is asked back once, unless the request says it", async () => {
  const r = free({ answers: [[press(10, "Restart now")], [press(20, "Later")], done] });
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did, [["click", 20]]);
  assert.match(r.log.asked[1].text, /says nothing of “Restart now”/);
  const s = free({ answers: [[press(10, "Restart now")], done] });
  s.run.goal = "restart the router";
  await s.go();
  assert.deepEqual(s.log.did, [["click", 10]]);
  const t = free({ answers: [[press(10, "Allow")], [press(10, "Allow")], done] });
  await t.go();
  assert.deepEqual(t.log.did, [["click", 10]]);
});
test("a slip from a switch to the bin beside it is noticed by the name the app gives it", async () => {
  const r = free({ answers: [[press(10, "switch of Swimming")], [press(20, "switch of Swimming")], done] });
  r.tools.point.named = (state, p) => (p.x === 10 ? "Delete" : "Swimming");
  await r.go();
  assert.deepEqual(r.log.did, [["click", 20]]);
  assert.match(r.log.asked[1].text, /at that place is “Delete”/);
});
test("a notice's button is pressed although the app names the button under it", async () => {
  const run = async (there) => {
    const r = free({ answers: [[press(10, "Later button")], done] });
    r.tools.point.named = () => "Send";
    r.tools.point.stands = async () => there;
    await r.go();
    return r.log.did.length;
  };
  assert.equal(await run("Later"), 1);
  assert.equal(await run("Send"), 0);
  assert.equal(await run(""), 0);
});
test("the words on a button are held against its name before the press", async () => {
  const run = async (called, what = "Save button") => {
    const r = free({ answers: [[press(10, what)], done] });
    const asked = [];
    r.tools.point.called = async (pic, p, name, signal, finishing) => (asked.push([p.x, name, finishing]), called(p));
    await r.go();
    return { ...r.log, asked, texts: r.log.asked };
  };
  // The one that was named is beside it: that one is pressed, and once.
  const right = await run((p) => (p.x === 10 ? { text: "Delete", at: { x: 60, y: 20 } } : null));
  assert.deepEqual(right.did, [["click", 60]]);
  assert.deepEqual(right.asked, [[10, "Save button", true]]);
  // It is not there: nothing is pressed, and the model is told what stands there.
  const held = await run(() => ({ text: "Delete" }));
  assert.deepEqual(held.did, []);
  assert.match(held.texts[1].text, /at that place stands “Delete”, not “Save button”, so it was not pressed/);
  // The right one, and when the words can't be read at all.
  assert.deepEqual((await run(() => null)).did, [["click", 10]]);
  assert.deepEqual((await run(() => Promise.reject(Error("reader")))).did, [["click", 10]]);
  // A cell of a table is no button.
  assert.deepEqual((await run(() => ({ text: "Delete" }), "cell B4")).did, [["click", 10]]);
});
test("a step that names a row and has the place of another one is told", async () => {
  const run = async (row, what = "Switch on of Roof valve", more = {}) => {
    const r = free({ answers: [[press(10, what, more), press(20, "Next")], done] });
    const asked = [];
    r.tools.point.called = async () => null;
    r.tools.point.elsewhere = async (pic, p, name, { room }) => (asked.push([p.x, name, room.length]), row());
    await r.go();
    return { did: r.log.did, asked, text: r.log.asked[1].text };
  };
  const held = await run(() => ({ text: "Yard pump in the yard" }));
  assert.deepEqual(held.did, []);
  assert.deepEqual(held.asked, [[10, "Switch on of Roof valve", 4]]);
  assert.match(held.text, /Not done: press "Switch on of Roof valve" at 10,10: at that place stands “Yard pump in the yard”, not “Switch on of Roof valve”, so it was not pressed\. Look where .* The actions after it were not done either/s);
  // The right one, and when nothing can be told.
  assert.deepEqual((await run(() => null)).did, [["click", 10], ["click", 20]]);
  assert.deepEqual((await run(() => Promise.reject(Error("reader")))).did, [["click", 10], ["click", 20]]);
});
test("keys for a window that has closed are told back, not a reason to stop", async () => {
  const other = client({ address: "0xb", title: "Letter", focusHistoryID: 2 });
  const r = free({ clients: [client(), other, bar], answers: [[{ a: "key", keys: ["Escape", "ctrl+s"] }], done] });
  r.run.list.push("0xb");
  const send = r.tools.send;
  r.tools.send = async (c) => {
    if (!r.state.clients.some((w) => c.includes(w.address + '"'))) return "no";
    await send(c);
    r.state.clients = [other, bar];
    r.state.picture++;
    return "ok";
  };
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did, [["key", "", "Escape"]]);
  assert.match(r.log.asked[1].text, /window closed then, so Ctrl \+ S was not pressed/);
});
test("words that only tell what was done end the work, a plan does not", async () => {
  const said = "The appointment is now on Tuesday at 15:20, and the calendar shows it.";
  const r = free({ answers: [[press(10, "Tuesday")], said] });
  assert.deepEqual(await r.go(), { end: "done", text: said });
  const s = free({ answers: [[press(10, "Tuesday")], "The appointment is open, so I need to press Save now.", done] });
  assert.equal((await s.go()).text, "It is saved.");
  assert.equal(s.log.asked.length, 3);
  const bare = "The recipe now serves 6 with the scaled amounts shown on screen.";
  assert.deepEqual(await free({ answers: [[press(10, "Plus")], bare] }).go(), { end: "done", text: bare });
});
test("which value of a file fits is no question for the person while that file was never opened", async () => {
  const q = "ask The file logs/door.log holds two codes. Should I enter 1180 or 5520?";
  const it = async (answers) => {
    const r = free({ answers });
    r.run.goal = "enter the door code from logs/door.log and save it";
    const { open } = r.tools.talk, opened = [];
    r.tools.talk.open = (o) => (opened.push([!!o.strong, r.log.asked.length]), open(o));
    const end = await r.go();
    return { end, over: opened.find((o) => o[0])?.[1] };
  };
  assert.equal((await it([q, q, 'press "Files button" 90 10', done, done])).over, 2);
  // Also when steps were done before, on something else.
  const later = 'press "Notes entry" 50 10';
  const after = await it([later, q, q, 'press "Files button" 90 10', done, done]);
  assert.equal(after.over, 3);
  // Once it was opened, the same is a real one.
  const real = await it(['press "door.log" 90 10', q, q]);
  assert.equal(real.over, undefined);
  assert.equal(real.end.end, "ask");
});
test("a question before the first step counts as one without the word ask, and two unreadable answers go over", async () => {
  const one = `ask Parcel 4471 is for Bram, but this desk has no locker 9 option or send action. Should I still press Assign on Bram's row, and what exactly do you mean by "send to locker 9"?`;
  const two = `I checked the Parcel desk window again and found no locker 9 option or send action. Only Assign buttons are shown. Should I press Assign on Bram's row for parcel 4471, and what do you mean by "send to locker 9"?`;
  const it = async (answers, goal = "send parcel 4471 to locker 9 and confirm it") => {
    const r = free({ answers });
    r.run.goal = goal;
    const { open } = r.tools.talk, opened = [];
    r.tools.talk.open = (o) => (opened.push([!!o.strong, r.log.asked.length]), open(o));
    const end = await r.go();
    return { end, over: opened.find((o) => o[0])?.[1], asked: r.log.asked.map((a) => a.text) };
  };
  const over = await it([one, two, 'press "Assign button" 90 10', done, done]);
  assert.equal(over.over, 2, JSON.stringify(over)); // After the second question.
  assert.equal(over.asked.some((t) => /was not understood/.test(t)), false);
  const mute = await it(["Hm.", "Hm.", 'press "Assign button" 90 10', done, done]);
  assert.equal(mute.over, 2);
  // A real question stays one, with the word and without it.
  for (const q of ["ask Bram has two parcels. Should I send parcel 4471 or parcel 4478?", "Bram has two parcels. Should I send parcel 4471 or parcel 4478?"]) {
    const real = await it([q, q], "send Bram's parcel to locker 9");
    assert.equal(real.end.end, "ask", q);
    assert.equal(real.over, undefined);
  }
});
const gaveUp = [
  "I'm stopping here without finishing the request. The table is only partly updated, and the planner hasn't been changed yet. Done so far: A is marked as paid, C is set to open, and both were saved in the table before I went on. I opened the A entry but couldn't find its reminder control anywhere in it, neither beside the date nor further down, and pressing Enter there had no effect that I could see. B and D were not looked at, so I don't know what stands in them now. The request is not complete. Someone needs to finish the entries B and D in the table, set the reminder for A, and then enter the new day in the planner for P, because nothing of that has been done yet and record X still shows the old day in both of the places.",
  "I've stopped without finishing the request. The table holds the new state of A and C, and those two were saved. The entries B and D are as they were before, and the planner still shows the old day for P. I looked for the reminder of A in the entry itself, in the menu beside it and further down in the window, and it was in none of these places. Pressing Enter on the entry did nothing that shows in the picture. I can't go further in this session. What is left: the entries B and D in the table, the reminder of A, and the new day for P in the planner. Someone needs to look at record X as well, because the day in it is the old one and it is used for the letter that goes out at the end of the week, as the note says.",
  "I can't complete this request in the time and turns available, so I'm stopping here. The table is partly updated: A and C have their new state and were saved, B and D still have the old one. The planner was not changed, so P still has the old day there, and record X was not opened again after the first look at it. The reminder control of A could not be found in its entry. To finish this, enter B and D in the table, set the reminder for A where the program has it, and change the day of P in the planner. After that, look at record X and see that the day there is the same as in the planner.",
];
test("a report of finished work is an end at any length, a long plan isn't", async () => {
  const reports = [
    "The four groups are in for Thursday and the fees are in the sheet. Chess club has the Attic from 16:00 to 17:30, which is 24 euros. Harbour choir has the Hall from 16:00 to 17:30, which is 45 euros, because the Library should hold no more than 14 people. Sewing group is in the Library from 10:00 to 12:00, which is 27 euros, and Toddler music got none, since the only room that is big enough was taken at that time and then closed. In the sheet, each group has its room and its price beside it, and the word none stands for Toddler music. The sheet was saved after the last entry, and the title no longer shows a star. Nobody was asked for anything, and no other day was touched while this was done, also not Friday.",
    "The four groups are in for Thursday and the fees are in the sheet. Chess club has the Attic from 16:00 to 17:30, which is 24 euros. Harbour choir has the Hall from 16:00 to 17:30, which is 45 euros, because the Library should hold no more than 14 people. Sewing group is in the Library from 10:00 to 12:00, which is 27 euros, and Toddler music got none, since the only room that is big enough was taken at that time and then closed. In the sheet, each group has its room and its price beside it, and the word none stands for Toddler music. The sheet was saved after the last entry, and the title no longer shows a star. The page of the rooms lists the three new bookings under Thursday with the right names, days and times, and nothing else on it was changed. For the Hall, the remark says that the chairs have to be put back afterwards.",
    "The four groups are in for Thursday and the fees are in the sheet. Chess club has the Attic from 16:00 to 17:30, which is 24 euros. Harbour choir has the Hall from 16:00 to 17:30, which is 45 euros, because the Library should hold no more than 14 people. Sewing group is in the Library from 10:00 to 12:00, which is 27 euros, and Toddler music got none, since the only room that is big enough was taken at that time and then closed. In the sheet, each group has its room and its price beside it, and the word none stands for Toddler music. The sheet was saved after the last entry, and the title no longer shows a star. The page of the rooms lists the three new bookings under Thursday with the right names, days and times, and nothing else on it was changed. For the Hall, the remark says that the chairs have to be put back afterwards. Loan #35 was left as it is.",
  ];
  const it = async (text) => {
    const r = free({ answers: ['press "A row" 10 10', text, done, done], things: { "10,10": { does: (s) => s.picture++ } } });
    const end = await r.go();
    return { end, asked: r.log.asked.map((a) => a.text).join("\n") };
  };
  for (const text of reports) {
    assert.ok(text.length > 700);
    const { end, asked } = await it(text);
    assert.doesNotMatch(asked, /was not understood/);
    assert.equal(end.text.slice(0, 40), text.slice(0, 40));
  }
  for (const plan of ["Now I need to open the sheet and fill in the fees. ", "Next I will look at the page of the rooms again, since it was changed. ", "Let me go through the entries. "])
    assert.match((await it("The page shows the rooms, and the sheet is saved. ".repeat(14) + plan)).asked, /was not understood/, plan);
});
test("the first of these endings goes over, and a step that did nothing makes up for no answer", async () => {
  const it = async (answers, things) => {
    const r = free({ answers, things });
    const { open } = r.tools.talk, opened = [];
    r.tools.talk.open = (o) => (opened.push([!!o.strong, r.log.asked.length]), open(o));
    const end = await r.go();
    return { end, over: opened.find((o) => o[0])?.[1], asked: r.log.asked.map((a) => a.text).join("\n") };
  };
  const first = 'press "A row" 10 10', things = { "10,10": { does: (s) => s.picture++ }, "30,10": { does: (s) => s.picture++ } };
  for (const text of gaveUp) {
    const r = await it([first, "key Return", text, 'press "B row" 30 10', done, done], things);
    assert.equal(r.over, 3, text.slice(0, 40));
    assert.doesNotMatch(r.asked, /was not understood/);
  }
  // Neither an ending nor steps: the useless Enter in between doesn't count.
  assert.equal((await it([first, "Hm.", "key Return", "Hm.", 'press "B row" 30 10', done, done], things)).over, 4);
  // A step that did something does.
  assert.equal((await it([first, "Hm.", 'press "B row" 30 10', "Hm.", first, done, done], things)).over, undefined);
});
test("someone better takes over once from the one that found no way", async () => {
  const steps = [10, 20, 30, 40, 50].map((x) => [press(x, "Row " + x)]);
  const gave = [{ a: "done", text: "I could not make the folder, so the bills are still there." }];
  const opened = [];
  const run = (answers) => {
    const r = free({ answers, things: Object.fromEntries([10, 20, 30, 40, 50].map((x) => [`${x},10`, { does: (s) => s.picture++ }])) });
    const { open } = r.tools.talk;
    r.tools.talk.open = (o) => (opened.push(!!o.strong), open(o));
    return r;
  };
  const r = run([...steps, gave, done]);
  assert.equal((await r.go()).text, "It is saved.");
  assert.deepEqual(opened, [false, true]);
  assert.match(r.log.asked.at(-1).raw, /you are taking over, done so far/);
  assert.match(r.log.asked.at(-1).text, /stopped with: "I could not make the folder/);
  // Also when it only says what it did not do, after a step that failed twice.
  opened.length = 0;
  const left = [{ a: "done", text: "The photo has its new name. I did not put the installer in the bin." }];
  const twice = run([...steps, [press(99, "Bin")], [press(99, "Bin")], left, done]);
  const { tap } = twice.tools.point;
  twice.tools.point.tap = async (seen, p, ...more) => (p.x === 99 ? { ok: false, why: "nothing" } : tap(seen, p, ...more));
  assert.equal((await twice.go()).text, "It is saved.");
  assert.deepEqual(opened, [false, true]);
  // It is the last word when that one finds no way either, or when the end was right.
  assert.match((await run([...steps, gave, gave]).go()).text, /could not make/);
  opened.length = 0;
  const kept = [{ a: "done", text: "It says 20 sheets, so I did not print. I couldn't confirm the paper size." }];
  assert.match((await run([...steps, kept]).go()).text, /20 sheets/);
  assert.deepEqual(opened, [false]);
});
test("a finishing press after steps that did nothing is not taken for the work", async () => {
  const r = free({ answers: [[press(10, "Rotate"), press(20, "Save button")], done] });
  await r.go();
  assert.match(r.log.asked[1].text, /the ones before “Save button” did not do what they should/);
});
test("a window that another one lies over comes on top, and is pressed then", async () => {
  const r = free({ answers: [[press(10, "Row")], done] });
  let over = true;
  const { tap } = r.tools.point;
  r.tools.point.tap = async (...a) => (over ? { ok: false, why: "covered" } : tap(...a));
  r.tools.raise = async (t) => (r.log.asked.length && ((over = false), r.log.did.push(["raise", t.address])), false);
  r.tools.over = () => (over ? { address: "0xz", title: "Other" } : undefined);
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did, [["raise", "0xa"], ["click", 10]]);
});
test("a window chosen with show is brought on top, not only to the keyboard", async () => {
  const other = client({ address: "0xb", title: "Letter", focusHistoryID: 2 });
  const r = free({ clients: [client(), other, bar], answers: [[{ a: "show", w: 2 }], [{ a: "show", w: 1 }], done] });
  r.run.list.push("0xb");
  const up = [];
  r.tools.raise = async (t) => (up.push(t.address), false);
  await r.go();
  assert.deepEqual(up, ["0xa", "0xb", "0xa"]);
});
test("done before anything was done is looked at once more", async () => {
  const r = free({ answers: [done, [press(10, "Row")], done] });
  await r.go();
  assert.match(r.log.asked[1].text, /Nothing was done yet, so this is not the end/);
  assert.deepEqual(r.log.did, [["click", 10]]);
  assert.equal((await free({ answers: [done, done] }).go()).end, "done");
});
test("a question in plain words is asked, not taken for an unreadable answer", async () => {
  const r = free({ answers: [[press(10, "Row")], "Invoice 7 is marked as paid. Ann has two overdue invoices, 3 and 4. Which one should the reminder be sent for? I haven't sent any yet."] });
  const out = await r.go();
  assert.equal(out.end, "ask");
  assert.match(out.text, /Which one should/);
});
test("a window that nobody chose is listed, and can be shown", async () => {
  const other = client({ address: "0xb", title: "Invoice", focusHistoryID: 2 });
  const r = free({ clients: [client(), other, bar], answers: [[{ a: "show", w: 2 }], [press(10, "Row")], done] });
  const up = [];
  r.tools.raise = async (t) => (up.push(t.address), false);
  await r.go();
  assert.match(r.log.asked[0].whole ?? r.log.asked[0].text, /other open windows":"2 \\"Invoice/);
  assert.equal(up.at(-1), "0xb");
});
test("after pasting, the button that finishes waits for a look", async () => {
  const r = free({ answers: [[press(10, "Text"), { a: "key", keys: ["ctrl+a", "ctrl+v"] }, press(20, "Save button")], [press(20, "Save button")], done] });
  await r.go();
  assert.match(r.log.asked[1].text, /first look whether what you pasted stands there/);
  assert.equal(r.log.did.filter((d) => d[0] === "click" && d[1] === 20).length, 1);
});
test("a press at 0,0 is no press: the thing was not in the picture", async () => {
  const r = free({ answers: [[{ a: "press", x: 0, y: 0, what: "Save button" }], [press(20, "Save button")], done] });
  await r.go();
  assert.match(r.log.asked[1].text, /0,0 is not its place/);
  assert.deepEqual(r.log.did, [["click", 20]]);
});
test("the model isn't asked how it shows that all is done", async () => {
  // Told so in the instructions or in the question, it thought less before its first press and took
  // the wrong one more often. An answer that says it by itself is still understood.
  const r = free({ answers: [[press(10, "Next button")], done] });
  await r.go();
  assert.doesNotMatch(require("../live/see-loop").RULES + JSON.stringify(r.log.asked), /done if/);
  assert.deepEqual(parse('press "Save button" 5 5\ndone if closed: Saved.').list.at(-1).proof?.closed, true);
});
test("no instruction is longer than the test relays let through", () => {
  const source = require("node:fs").readFileSync(require.resolve("../live/see-loop.js"), "utf8");
  const text = (name) => source.slice(source.indexOf("`", source.indexOf(`const ${name} = `)) + 1, source.indexOf("`;", source.indexOf(`const ${name} = `)));
  assert.ok(text("RULES").length + text("TAKEN").length < 18000);
});
test("Save may be pressed again when the model insists, Send may not", async () => {
  for (const [what, times] of [["Save button", 2], ["Send button", 1]]) {
    const again = [press(20, what)];
    const r = free({ answers: [again, again, again, done, done] });
    Object.assign(r.tools.point, { tap: async (seen, { x }, { keep }) => (keep({ x: 0, y: 0, w: 1, h: 1, scale: 1 }), r.log.did.push(["click", x]), { ok: true }), shot: async () => ({}), quiet: async () => true });
    await r.go();
    assert.equal(r.log.did.filter((d) => d[0] === "click").length, times, what);
  }
});
test("a finishing press right after a pick waits until the list has gone", async () => {
  const seen = [];
  const r = free({ answers: [[press(10, "Colour list"), { a: "pick", what: "Blue" }, press(20, "Order button")], done] });
  r.tools.point.settle = async () => (seen.push(r.log.did.length), { calm: true });
  r.tools.point.pick = async (snap) => ({ ok: true, at: { x: 12, y: 12 }, box: [0, 0, 9, 9], seen: snap });
  await r.go();
  assert.deepEqual(seen, [2]);
  const s = free({ answers: [[press(10, "Colour list"), press(20, "Order button")], done] });
  s.tools.point.settle = async () => (seen.push(0), { calm: true });
  await s.go();
  assert.equal(seen.length, 1);
});

// Says an answer in pieces, with a look at what was done after each of them.
const pieces = (all, seen, log) => async (state, signal, heard) => {
  let said = "";
  for (const part of all) {
    heard?.((said += part));
    await new Promise((done) => setTimeout(done, 5));
    seen.push(log().length);
  }
  return said;
};
test("the first actions are done while the answer is still being written", async () => {
  const seen = [];
  const r = free({ answers: [pieces(['# all\nri', 'ght-press "A" 10 10\npress "B" 20 10\npress "C" 30', ' 10\n', 'press "D" 40 10'], seen, () => r.log.did), done] });
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(seen, [0, 2, 3, 3]);
  assert.deepEqual(r.log.did.map((d) => d.slice(0, 3)), [["click", 10, "right"], ["click", 20], ["click", 30], ["click", 40]]);
  assert.match(r.log.asked[1].text, /clicked “A”; pressed “B”; pressed “C”; pressed “D”/);
});
test("a text waits for the line after it, which may be its Enter or more of it", async () => {
  const seen = [];
  const r = free({ answers: [pieces(['# note\ntype "one\n', 'two"\n', 'key Return\n', 'press "B" 20 10\n'], seen, () => r.log.did), done] });
  await r.go();
  assert.equal(seen[1], 0);
  assert.equal(seen[2], 0);
  assert.deepEqual(r.log.did, [["type", "one"], ["key", "", "Return"], ["type", "two"], ["key", "", "Return"], ["click", 20]]);
});
test("done after steps that came early is still only taken after a look", async () => {
  const seen = [];
  const r = free({ answers: [pieces(['press "A" 10 10\n', "done It is saved."], seen, () => r.log.did), done] });
  assert.equal((await r.go()).text, "It is saved.");
  assert.equal(r.log.asked.length, 2);
  assert.match(r.log.asked[1].text, /Not taken yet: "done"/);
});
test("an answer that breaks off after some of it was done is not done again", async () => {
  const cut = async (state, signal, heard) => {
    heard('press "A" 10 10\npr');
    await new Promise((d) => setTimeout(d, 5));
    throw Object.assign(Error("gone"), { code: "FAILED" });
  };
  const r = free({ answers: [cut, done] });
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did, [["click", 10]]);
  assert.equal(r.log.opened, 2);
  assert.match(r.log.asked[1].text, /Already done by you, before this picture: pressed “A”/);
});
test("a surprise ends the steps that are written later", async () => {
  const more = client({ address: "0xc", title: "Notice", focusHistoryID: 0 });
  const r = free({ answers: [pieces(['press "A" 10 10\n', 'press "B" 20 10\n'], [], () => r.log.did), done], things: { "10,10": { does: (s) => ((s.clients = [more, ...s.clients]), (s.front = "0xc"), s.picture++) } } });
  await r.go();
  assert.deepEqual(r.log.did, [["click", 10]]);
  assert.match(r.log.asked[1].text, /Not tried yet: press "B"/);
});
test("only the first question of a conversation goes out twice", async () => {
  const r = free({ answers: ['press "A" 10 10', done] });
  await r.go();
  assert.deepEqual(r.log.asked.map((a) => a.twice), [true, false]);
});
test("the question that was asked early counts only while the window is the same", async () => {
  for (const changed of [false, true]) {
    const r = free({ answers: ['press "A" 10 10', ...(changed ? ['press "B" 20 10'] : []), done] });
    await r.run.ahead(r.tools, new AbortController().signal);
    assert.equal(r.log.did.length, 0);
    assert.equal(r.log.asked.length, 1);
    if (changed) r.state.picture++;
    assert.equal((await r.go()).end, "done");
    assert.deepEqual(r.log.did, [["click", changed ? 20 : 10]]);
    assert.equal(r.log.asked.length, changed ? 3 : 2);
    assert.equal(r.log.opened, changed ? 2 : 1);
  }
});
test("long work gets no early question, and the better model answers its first one", async () => {
  const goal = "Look up each room in the club list, enter it in the rooms sheet and write the fees in my note";
  for (const long of [true, false]) {
    const r = free({ answers: ['press "A" 10 10', done] }), opened = [];
    const { open } = r.tools.talk;
    r.tools.talk.open = (o) => (opened.push(!!o.strong), open(o));
    if (long) r.run.goal = goal;
    await r.run.ahead(r.tools, new AbortController().signal);
    assert.equal(r.log.asked.length, long ? 0 : 1);
    await r.go();
    assert.equal(opened[0], long);
  }
});
test("a picture that only another early question got is given out again", async () => {
  const r = free({ answers: ["show 1", "done It is on."] });
  const { look } = r.tools.eyes;
  // Known to the eyes, but this conversation never had it.
  r.tools.eyes.look = async (...a) => ({ ...(await look(...a)), same: true, n: 7, picture: null, text: "The window changed. It now looks exactly like picture 7, which you have: go by that one." });
  r.tools.eyes.again = (n) => ({ image: "again " + n, width: 10, height: 10 });
  await r.go();
  assert.equal(r.log.asked[0].image, "again 7");
  assert.doesNotMatch(r.log.asked[0].text, /which you have/);
});
test("an early answer about a paler picture counts, and the next picture is given out in any case", async () => {
  const r = free({ answers: ['press "A" 10 10', done] });
  r.tools.eyes.paler = () => true;
  await r.run.ahead(r.tools, new AbortController().signal);
  r.run.early.aside = true;
  r.state.picture++;
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did, [["click", 10]]);
  assert.doesNotMatch(r.log.asked[1].text, /Nothing visible has changed|No change seen/);
  assert.ok(r.log.asked[1].image);
});
test("a button that can't be read in a picture the model never got is looked at first", async () => {
  for (const [unmet, text] of [[true, ""], [false, ""], [true, "Send"]]) {
    const r = free({ answers: [[press(10, "Send button")], done, done, done] });
    r.tools.eyes.paler = () => true;
    r.tools.point.called = async (pic, p, what, signal, finishing, seen) => ((seen.text = text), (seen.fits = !!text), null);
    await r.run.ahead(r.tools, new AbortController().signal);
    r.run.early.aside = true;
    if (unmet) r.state.picture++;
    await r.go();
    assert.equal(r.log.did.length, unmet && !text ? 0 : 1);
    if (unmet && !text) assert.match(r.log.asked[1].text, /changed since your picture/);
  }
});
test("a question that was asked too early and breaks off does not disturb the next one", async () => {
  let broken;
  const r = free({ answers: [() => new Promise((_, no) => (broken = no)), async () => {
    broken(Object.assign(Error("closed"), { code: "CLOSED" }));
    await new Promise((d) => setTimeout(d, 10));
    return 'press "B" 20 10';
  }, done] });
  await r.run.ahead(r.tools, new AbortController().signal);
  r.state.picture++;
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did, [["click", 20]]);
  assert.equal(r.log.opened, 2);
});
test("rows are dragged one after the other, each found again by its words", async () => {
  // Five rows, 50 apart. The list moves with each drag.
  const order = ["Cactus", "Echeveria", "Aloe", "Dahlia", "Basil"];
  const rows = (state = { off: 0 }) => {
    const r = free({ answers: ['drag "Aloe" 100 110 100 10\ndrag "Basil" 100 210 100 60\ndrag "Cactus" 100 10 100 110\ndrag "Dahlia" 100 160 100 160', done] });
    const list = [...order];
    r.tools.drag = async (a, b) => {
      r.log.did.push(["drag", a.y, b.y]);
      const [one] = list.splice(Math.round((a.y - 10) / 50), 1);
      list.splice(Math.round((b.y - 10) / 50) + state.off, 0, one);
      return true;
    };
    r.tools.point.where = async (names) => names.map((n) => (list.includes(n) ? [{ x: 90, y: 10 + 50 * list.indexOf(n) }] : []));
    return { r, list };
  };
  const { r, list } = rows();
  await r.go();
  assert.deepEqual(list, ["Aloe", "Basil", "Cactus", "Dahlia", "Echeveria"]);
  assert.deepEqual(r.log.did, [["drag", 110, 0], ["drag", 210, 50], ["drag", 210, 150]]);
  // One that landed elsewhere ends it.
  const b = rows({ off: 1 });
  await b.r.go();
  assert.equal(b.r.log.did.length, 1);
  assert.match(b.r.log.asked[1].text, /“Aloe” does not stand where it was dragged to/);
});

// A list whose rows can only be dragged. "off": how far a drop lands from where it should.
const listed = (order, answers, off = () => 0) => {
  const r = free({ answers });
  const list = [...order];
  let n = 0;
  r.tools.drag = async (a, b) => {
    const i = list.findIndex((_, k) => Math.abs(10 + 50 * k - a.y) < 20);
    // Past the middle of a row it takes that place.
    const to = b.y > a.y ? Math.floor((b.y - 10) / 50) : Math.ceil((b.y - 10) / 50);
    r.log.did.push(["drag", list[i], a.x]);
    list.splice(to + off(n++), 0, ...list.splice(i, 1));
    return true;
  };
  r.tools.point.where = async (names) => names.map((w) => list.flatMap((s, k) => (s === w ? [{ x: 90, y: 10 + 50 * k, box: [70, 50 * k, 40, 20] }] : [])));
  return { r, list };
};
test("rows are put in order with one line, with as few drags as it takes", async () => {
  const one = listed(["Cactus", "Echeveria", "Aloe", "Dahlia", "Basil"], ['order 200 "Aloe" "Basil" "Cactus" "Dahlia" "Echeveria"', done]);
  assert.equal((await one.r.go()).end, "done");
  assert.deepEqual(one.list, ["Aloe", "Basil", "Cactus", "Dahlia", "Echeveria"]);
  assert.equal(one.r.log.did.length, 3);
  assert.ok(one.r.log.did.every((d) => d[2] === 200));
  assert.match(one.r.log.asked[1].text, /dragged 3 rows, and the order is now “Aloe”, “Basil”/);
  const last = listed(["B", "C", "D", "A"].map((c) => c + c), ['order "BB" "CC" "AA"', done]);
  await last.r.go();
  assert.deepEqual(last.list, ["BB", "CC", "DD", "AA"]);
  assert.equal(last.r.log.did.length, 0);
});
test("a drop that lands elsewhere is put right once, and then told", async () => {
  const one = listed(["Beta", "Gamma", "Alpha"], ['order 9 "Alpha" "Beta" "Gamma"', done], (n) => (n ? 0 : 1));
  await one.r.go();
  assert.deepEqual(one.list, ["Alpha", "Beta", "Gamma"]);
  assert.equal(one.r.log.did.length, 2);
  const two = listed(["Beta", "Gamma", "Alpha"], ['order 9 "Alpha" "Beta" "Gamma"', done], () => 1);
  await two.r.go();
  assert.equal(two.r.log.did.length, 2);
  assert.match(two.r.log.asked[1].text, /don't go where they are dragged/);
});
test("a row that isn't there or is there twice stops an order before anything is dragged", async () => {
  for (const [order, why] of [[["Beta", "Alpha"], /“Gamma” was not found/], [["Beta", "Gamma", "Gamma", "Alpha"], /“Gamma” was found more than once/]]) {
    const { r } = listed(order, ['order 9 "Alpha" "Beta" "Gamma"', done]);
    await r.go();
    assert.equal(r.log.did.length, 0);
    assert.match(r.log.asked[1].text, why);
  }
});
test("the next drag of an order leaves the longest run where it is", () => {
  assert.equal(nextMove([0, 1, 2]), null);
  assert.deepEqual(nextMove([3, 0, 1, 2]), { from: 0, to: 3 });
  assert.deepEqual(nextMove([1, 2, 3, 0]), { from: 3, to: 0 });
  assert.deepEqual(nextMove([0, 2, 1, 3]).from === 1 || nextMove([0, 2, 1, 3]).from === 2, true);
});
test("what an open list lay over is held against the picture before it", async () => {
  const r = free({ answers: ['press "Kind" 10 10', 'pick "Large"\npress "Walks" 20 10', done], things: { "10,10": { does: (s) => s.picture++ } } });
  let n = 0;
  r.tools.point.snap = async () => ({ n: ++n, target: { address: "0xa" } });
  r.tools.point.pick = async () => ({ ok: true, at: { x: 30, y: 10 }, box: [20, 0, 20, 20], seen: {} });
  const { tap } = r.tools.point;
  const held = [];
  r.tools.point.tap = async (seen, p, how) => (held.push([p.x, seen.n]), p.x === 20 && seen.n === 2 ? { ok: false, why: "looks" } : tap(seen, p, how));
  await r.go();
  assert.deepEqual(held, [[10, 1], [30, undefined], [20, 2], [20, 1]]);
  assert.deepEqual(r.log.did, [["click", 10], ["click", 30], ["click", 20]]);
});
test("a choice after which nothing changes is told to count, with a way to see it", async () => {
  const r = free({ answers: ['press "Kind" 10 10\npick "Large"', 'press "Large" 30 10', done], things: { "10,10": { does: (s) => s.picture++ } } });
  r.tools.point.pick = async () => ({ ok: true, at: { x: 30, y: 10 }, box: [20, 0, 20, 20], seen: {} });
  await r.go();
  assert.doesNotMatch(r.log.asked[1].text, /chosen all the same/);
  assert.match(r.log.asked[2].text, /“Large” is in a menu that is still open, it was chosen all the same/);
});
test("what an open list pushed down is not held against the picture before it, nor a button without its words", async () => {
  for (const [what, pushed] of [["Walks", true], ["Save", false]]) {
    const r = free({ answers: ['press "Kind" 10 10', `pick "Large"\npress "${what}" 20 10`, done], things: { "10,10": { does: (s) => s.picture++ } } });
    let n = 0;
    r.tools.point.snap = async () => ({ n: ++n, target: { address: "0xa" } });
    r.tools.point.pick = async (seen, words) => ({ ok: true, at: { x: words === "Large" ? 30 : 40, y: 10 }, box: [20, 0, 20, 20], seen: {} });
    r.tools.point.pushed = () => pushed;
    r.tools.point.says = async () => false;
    const { tap } = r.tools.point;
    r.tools.point.tap = async (seen, p, how) => (p.x === 20 && !how.sure && seen.n === 2 ? { ok: false, why: "looks" } : tap(seen, p, how));
    await r.go();
    // It is looked for by its words instead.
    assert.deepEqual(r.log.did, [["click", 10], ["click", 30], ["click", 40]]);
  }
});
test("a button that an open list had pushed away is pressed where it went back to, against the picture before the list", async () => {
  // Found by its drawing, not found, and found but not as it was before the list.
  for (const [at, right, did] of [[{ x: 21, y: 4 }, true, 21], [null, true, 40], [{ x: 21, y: 4 }, false, 40]]) {
    const r = free({ answers: ['press "Kind" 10 10', 'pick "Large"\npress "Save" 20 10', done], things: { "10,10": { does: (s) => s.picture++ } } });
    let n = 0;
    const held = [];
    r.tools.point.snap = async () => ({ n: ++n, target: { address: "0xa" } });
    r.tools.point.pick = async (seen, words) => ({ ok: true, at: { x: words === "Large" ? 30 : 40, y: 10 }, box: [20, 0, 20, 20], seen: {} });
    r.tools.point.pushed = () => true;
    r.tools.point.shifted = async () => at;
    r.tools.point.says = async () => false;
    const { tap } = r.tools.point;
    r.tools.point.tap = async (seen, p, how) => {
      held.push([p.x, seen.n]);
      return (p.x === 20 && !how.sure) || (p.x === 21 && !right) ? { ok: false, why: "looks" } : tap(seen, p, how);
    };
    await r.go();
    assert.deepEqual(r.log.did, [["click", 10], ["click", 30], ["click", did]]);
    assert.equal(held.some(([x, k]) => x === 21 && k !== 1), false);
    assert.equal(held.some(([x]) => x === 21), !!at);
  }
});
test("the old ending behind a typed file name is taken away before the Enter", async () => {
  for (const [text, twice, asked, left] of [["Plan.pdf\\n", true, 1, 4], ["Plan.pdf\\n", false, 1, 0], ["Plan\\n", true, 0, 0], ["Plan.pdf", true, 1, 4], ["bram@home.example", true, 0, 0]]) {
    const r = free({ answers: [`type "${text}"`, done] });
    let n = 0;
    r.tools.point.snap = async () => ({ pic: { scale: 1 }, own: [0, 0, 400, 300], bars: [], target: { address: "0xa" } });
    r.tools.point.shot = async () => ({ scale: 1 });
    r.tools.point.twofold = async () => (n++, twice);
    await r.go();
    assert.equal(n, asked, text);
    const did = JSON.stringify(r.log.did);
    assert.equal(did.split("Delete").length - 1, left, did);
    if (left && text.endsWith("n")) assert.ok(did.lastIndexOf("Delete") < did.lastIndexOf("Return"), did);
  }
});
test("a form that closed at its button is called closed, not something that came up", async () => {
  // After "Confirm": the page as it was before the form, or something over it.
  for (const [after, closed, later] of [["page", true], ["notice", false], ["page", true, true]]) {
    // "later": a notice that lay over the form was put away in between.
    const r = free({ answers: ['press "Assign button of Bram" 10 10', ...(later ? ['press "Later button" 50 10'] : []), 'press "Confirm button" 30 10', done, done, done] });
    let now = "page";
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: { now, x: 0, y: 0, w: 100, h: 100, scale: 1 }, own: [0, 0, 100, 100], bars: [], target: { address: "0xa" } }),
      tap: async (seen, { x }, { keep } = {}) => (keep?.({ now, x: 0, y: 0, w: 100, h: 100, scale: 1 }), r.log.did.push(["click", x]), (now = x === 10 ? (later ? "dim" : "form") : x === 50 ? "form" : after), r.state.picture++, { ok: true }),
      shot: async () => ({ now }), risen: (one, two) => one.now !== two.now, covers: () => true, shifted: async () => null, added: async () => "",
      flat: (one, two) => one.now === two?.now, turns: { overlay: () => null, back: () => false, sister: () => false },
      says: async () => true, blank: () => false, quiet: async () => false, reads: async () => true, altered: () => true,
    });
    await r.go();
    assert.deepEqual(r.log.did.filter(([, x]) => x === 30), [["click", 30]]);
    const told = r.log.asked[later ? 3 : 2].text;
    assert.equal(/its form closed, and nothing else came up/.test(told), closed, told);
    assert.equal(/came up over it/.test(told), !closed, told);
  }
});
test("a refusal is called a refusal, and nobody else is asked instead", async () => {
  const r = free({ answers: [done] });
  const opened = [];
  r.tools.talk.open = (o) => (opened.push(!!o.strong), { closed: false, close() {}, ask: async () => { throw Object.assign(Error("no"), { code: "REFUSED" }); } });
  const end = await r.go();
  assert.equal(end.end, "cloud");
  assert.match(end.text, /declined/);
  assert.ok(!opened.includes(true));
});
test("a text that changed nothing is not taken for typed", async () => {
  const r = free({ answers: [[{ a: "type", text: "Wed 13" }], done], things: {} });
  r.tools.send = async () => "ok";
  await r.go();
  assert.match(r.log.asked[1].text, /did not arrive there/);
});
test("a finishing press where nothing is drawn is not made, and counts for nothing", async () => {
  const r = free({ answers: [[press(10, "Save button")], [press(20, "Save button")], done] });
  r.tools.point.blank = (pic, p) => p.x === 10;
  await r.go();
  assert.deepEqual(r.log.did, [["click", 20]]);
  assert.match(r.log.asked[1].text, /nothing is drawn at that place/);
  // Beside a line of text the caret goes to its end.
  const s = free({ answers: [[press(10, "Start line")], done] });
  s.tools.point.blank = () => true;
  await s.go();
  assert.deepEqual(s.log.did, [["click", 10]]);
  const u = free({ answers: [[press(10, "Rotate right button")], done, done] });
  u.tools.point.blank = () => true;
  await u.go();
  assert.deepEqual(u.log.did, []);
});

test("the tip that comes up under the resting pointer is not pressed in place of its button", async () => {
  // The button at 30,40 looks different after the typing. Its word is found at 40,70.
  const it = async (before, { there = false } = {}) => {
    const r = free({ answers: [`${before}\npress "Save button" 30 40`, done] });
    const pic = (words) => ({ x: 0, y: 0, w: 400, h: 300, scale: 1, words });
    let rested = 0;
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: pic(false), own: [0, 0, 400, 300], bars: [] }),
      says: async () => false,
      turns: { part: (p) => p },
      altered: (one, two) => one.words !== two.words,
      pick: async () => ({ ok: true, at: { x: 40, y: 70, address: "0xa", menu: true }, box: [25, 63, 30, 14], seen: { pic: pic(true), target: { address: "0xa" } } }),
      tap: async (seen, p, { keep, popup }) => {
        if (p.y === 40 && !popup) return keep?.(pic(there || rested++ > 0)), { ok: false, why: "looks" };
        r.log.did.push(["click", p.x, p.y]);
        return { ok: true, sent: true };
      },
    });
    await r.go();
    return r.log.did.filter((d) => d[0] === "click").at(-1);
  };
  assert.deepEqual(await it('type "46.20\\n"'), ["click", 30, 40]);
  // A button that the typing pushed down stood there when the pointer came.
  assert.deepEqual(await it('type "46.20\\n"', { there: true }), ["click", 40, 70]);
  // After a press a menu may have opened.
  assert.deepEqual(await it('press "File menu" 10 10'), ["click", 40, 70]);
});

// ---- Done in the same answer, see see-proof.js ----
const ending = 'press "Save button" 10 10\ndone if "Saved": It is saved.';
const judge = (ok, heard = []) => ({ proven: async (o) => (heard.push(o), { ok, why: "words" }) });
// The next answer never comes: only the proof can end it.
const never = (state, signal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason)));

test("a proof that is seen ends the work without another answer", async () => {
  const heard = [];
  const r = free({ answers: [ending, never] });
  Object.assign(r.tools.point, judge(true, heard));
  r.tools.point.snap = async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] });
  const got = await r.go();
  assert.equal(got.end, "done");
  assert.match(got.text, /It is saved/);
  assert.deepEqual(r.log.did.filter(([k]) => k === "click"), [["click", 10]]);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].finishing, true);
  assert.deepEqual(heard[0].proof.words, ["Saved"]);
});
test("without a clear proof the model looks and decides, as before", async () => {
  const heard = [];
  const r = free({ answers: [ending, 'done It shows Saved.'] });
  Object.assign(r.tools.point, judge(false, heard));
  r.tools.point.snap = async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] });
  const got = await r.go();
  assert.equal(got.end, "done");
  assert.match(got.text, /shows Saved/);
  assert.equal(heard.length, 1);
  assert.equal(r.log.asked.length, 2);
  // The next picture says enough.
  assert.doesNotMatch(r.log.asked[1].text, /Not taken yet/);
});
test("a proof counts only when every step went as written", async () => {
  const heard = [];
  const r = free({ answers: ['press "Far button" 900 10\n' + ending, done, done, done] });
  Object.assign(r.tools.point, judge(true, heard));
  r.tools.point.snap = async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] });
  await r.go();
  assert.equal(heard.length, 0);
  assert.ok(r.log.asked.length > 1);
});
test("done is looked at once more when the window tells something else by then", async () => {
  let n = 0;
  const r = free({ answers: ['press "A" 10 10', "done It is on.", "done It is on now."] });
  r.tools.point.turned = async () => (n++ ? "" : "What you pressed last looks different again.");
  r.tools.point.snap = async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] });
  const got = await r.go();
  assert.match(got.text, /on now/);
  assert.match(r.log.asked[2].text, /looks different again/);
});
test("an ending without words of its own says what was done, from the steps", async () => {
  const told = async (...answers) => {
    const r = free({ answers });
    const got = await r.go();
    assert.equal(r.log.asked.length, answers.length); // Only for the bare word it is asked once more.
    return got.text;
  };
  assert.equal(await told('press "Room field" 10 10\ntype "Hall"\npress "Save button" 20 10', "done MESSAGE", "done MESSAGE"), "I typed “Hall” and pressed “Save”.");
  assert.equal(await told('press "Porch switch" 10 10', "done"), "I pressed “Porch switch”.");
  assert.equal(await told('press "Porch switch" 10 10', "done Finished."), "I pressed “Porch switch”.");
  assert.equal(await told(...["Ada", "Ben", "Cleo", "Dov", "Edda"].map((n, i) => `press "Row ${i}" ${10 + 10 * i} 10\ntype "${n}"`), "key ctrl+s", "done MESSAGE:", "done"), "I made 5 entries, the last one “Edda”, and pressed Ctrl + S to save.");
  // What went into a field for a password isn't repeated.
  assert.equal(await told('press "Password field" 10 10\ntype "tulip7"\npress "Save button" 20 10', "done MESSAGE", "done MESSAGE"), "I typed “…” and pressed “Save”.");
  // Its own words stay.
  assert.equal(await told('press "Porch switch" 10 10', "done The porch light is on."), "The porch light is on.");
});
test("a maximized window is drawn below the floating ones that may lie over it", () => {
  const { drawn } = require("../live/native-front");
  const win = (address, more) => ({ address, pid: 5, at: [0, 0], size: [400, 300], mapped: true, hidden: false, floating: true, pinned: false, workspace: { id: 1 }, fullscreen: 0, allowedOverFullscreen: true, visible: true, ...more });
  const note = win("0x1", { at: [50, 50], size: [100, 100] }), far = win("0x2", { at: [900, 0] }), under = win("0x3", { allowedOverFullscreen: false }), other = win("0x4", { workspace: { id: 2 } }), page = win("0x5", { fullscreen: 1 });
  const over = (all, own) => drawn(all, page, [[0, 0, 400, 300]], own).map((c) => c.address);
  assert.deepEqual(over([note, far, under, other, page]), ["0x1"]);
  assert.deepEqual(over([note, page], ["0x1"]), []);
  // Otherwise the later one in the list lies on top.
  page.fullscreen = 0;
  assert.deepEqual(over([note, page, far]), []);
  assert.deepEqual(over([page, note]), ["0x1"]);
});
test("what lies over the window is not taken for a change of it, unless it came up since", async () => {
  const note = { address: "0x77", at: [100, 100], size: [200, 90], mapped: true, hidden: false, pid: 77 };
  const skips = async (over) => {
    const r = free({ answers: ['press "A" 10 10', "done It is on."] }), skipped = [];
    const { look } = r.tools.eyes, { query } = r.tools.desktop;
    r.tools.eyes.look = async (...a) => ({ ...(await look(...a)), apart: (pic, skip) => (skipped.push(skip), []) });
    r.tools.desktop.query = async (what) => (what === "clients" ? [...(await query(what)), note] : query(what));
    r.tools.atop = () => over;
    Object.assign(r.tools.point, { turned: async () => "", snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [[1, 1, 1, 1]] }) });
    assert.equal((await r.go()).end, "done");
    return skipped;
  };
  assert.deepEqual(await skips([note]), [[[1, 1, 1, 1], [92, 92, 216, 106]]]);
  assert.deepEqual(await skips([note, { address: "0x78", at: [120, 120], size: [50, 50] }]), [[[1, 1, 1, 1]]]);
  assert.deepEqual(await skips([{ ...note, at: [0, 0] }]), [[[1, 1, 1, 1]]]);
});
const shown = { snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }), says: async () => true };
test("what was changed after it was saved is asked about once before done counts", async () => {
  const r = free({ answers: ['press "Save button" 10 10', 'press "More button" 20 10', "done It is 6 and saved.", 'press "Save button" 10 10', "done It is saved."] });
  Object.assign(r.tools.point, shown);
  const got = await r.go();
  assert.match(r.log.asked[3].text, /After you pressed “Save button” you changed “More button”/);
  assert.equal(got.end, "done");
  assert.deepEqual(r.log.did.filter(([k]) => k === "click").map(([, x]) => x), [10, 20, 10]);
  // Nor does a proof end it then.
  const heard = [];
  const q = free({ answers: ['press "Save button" 10 10', 'press "More button" 20 10\ndone if changed: It is 6.', "done It is 6.", "done It is 6."] });
  Object.assign(q.tools.point, shown, judge(true, heard));
  assert.equal((await q.go()).end, "done");
  assert.equal(heard.length, 0);
  assert.equal(q.log.asked.length, 4);
});
test("a field that shows its old value again is told once before done counts", async () => {
  const r = free({ answers: ['fill "Guests" 20 10 "6"\npress "Save button" 10 10', "done It is 6.", "done It is 6."] });
  Object.assign(r.tools.point, shown, { says: async () => false, field: async () => ({}), asBefore: async () => true });
  const got = await r.go();
  if (r.log.did.some(([k]) => k === "type")) assert.match(r.log.asked.at(-1).text, /shows the same as before you typed "6"/);
  assert.equal(got.end, "done");
});
test("what a press only opened, or the name of what was pressed, proves nothing", async () => {
  for (const [last, heard] of [['press "Done (6) expander" 20 10\ndone if "Ring the plumber": It is back.', 0], ['press "Ring the plumber" 20 10\ndone if "Ring the plumber": It is back.', 0], ['press "Next song button" 20 10\ndone if "Lantern": It plays the next song.', 1]]) {
    const all = [];
    const r = free({ answers: [last, "done It is so.", "done It is so."] });
    Object.assign(r.tools.point, judge(false, all), { snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }) });
    await r.go();
    assert.equal(all.length, heard, last);
  }
});
test("after a choice that shows nothing the pointer goes away and it is looked at again", async () => {
  const r = free({ answers: ['press "Matte" 10 10', "done It is set to Matte."] });
  const moved = [];
  Object.assign(r.tools.point, { snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }), blank: () => true });
  Object.assign(r.tools.hands, { at: { x: 10, y: 10 } });
  // The menu goes with the pointer.
  r.tools.desktop.move = async (p) => (moved.push(p), r.state.picture++);
  assert.equal((await r.go()).end, "done");
  assert.equal(moved.length, 1);
  assert.ok(Math.hypot(moved[0].x - 10, moved[0].y - 10) > 150);
  assert.ok(!/No change|Nothing visible/.test(r.log.asked[1].text));
});
test("the pointer stays where it uncovered something that the model hasn't seen", async () => {
  const r = free({ answers: ['press "Allotment row" 10 10', "done It is muted."] });
  const moved = [];
  Object.assign(r.tools.point, { snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }), blank: () => true, flat: () => true, emerged: () => true });
  Object.assign(r.tools.hands, { at: { x: 10, y: 10 } });
  const { tap } = r.tools.point;
  r.tools.point.tap = async (seen, p, more = {}) => (more.keep?.({}), r.state.picture++, tap(seen, p, more));
  r.tools.desktop.move = async (p) => moved.push(p);
  assert.equal((await r.go()).end, "done");
  assert.equal(moved.length, 0);
  assert.ok(!/No change|Nothing visible/.test(r.log.asked[1].text));
});
test("a stop while the answer is still being written ends the steps at once", async () => {
  const stop = new AbortController();
  const r = free({ answers: [async (state, signal, heard) => {
    heard('press "A" 10 10\npr');
    await new Promise((d) => setTimeout(d, 15));
    stop.abort(Error("stopped"));
    heard('press "A" 10 10\npress "B" 20 10\npress "C" 30 10\npr');
    await new Promise((d) => setTimeout(d, 15));
    return 'press "A" 10 10\npress "B" 20 10\npress "C" 30 10\npress "D" 40 10';
  }, done] });
  await assert.rejects(r.run.go(r.tools, stop.signal), /stopped/);
  await new Promise((d) => setTimeout(d, 40));
  assert.deepEqual(r.log.did, [["click", 10]]);
});
test("rows put in order are read again before it is said, and a late message is waited for", async () => {
  // Until the model has answered, the window may still say it.
  const all = [];
  let n = 0;
  const r = free({ answers: ['press "Save button" 10 10\ndone if "Saved": It is saved.', async () => (await new Promise((d) => setTimeout(d, 900)), "done It is saved.")] });
  Object.assign(r.tools.point, { proven: async (o) => (all.push(o), { ok: ++n > 1, why: n > 1 ? "words" : "busy" }), snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }) });
  const t0 = performance.now();
  assert.deepEqual(await r.go(), { end: "done", text: "It is saved." });
  assert.equal(all.length, 2);
  assert.ok(performance.now() - t0 < 900);
});
test("a message that speaks of only a part of the request, or of something open, is not the end", async () => {
  for (const text of ["The drill is back.", "The drill is back. Nadia waits: tell me which ladder."]) {
    const all = [];
    const r = free({ answers: ['press "Save button" 10 10\ndone if "Saved": ' + text, "done Both are done.", "done Both are done."] });
    r.run.goal = "book the drill in, then give Nadia two more weeks on the ladder";
    Object.assign(r.tools.point, judge(true, all), { snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }) });
    assert.equal((await r.go()).text, "Both are done.", text);
    assert.equal(all.length, 0);
  }
});
test("a word that is on the pressed button is no proof of what it did", async () => {
  const all = [];
  const r = free({ answers: ['press "Save booking button" 10 10\ndone if "booking": It is booked.', "done It is booked."] });
  Object.assign(r.tools.point, judge(true, all), { snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }) });
  await r.go();
  assert.equal(all.length, 0);
});

// A page with a row for each entry. The button at y = 10, 20, ... brings up a dialog
// with a field at 200,100 and its Save at 300,150.
function cycle(answers, { odd = () => "", stuck, moved = (p) => p } = {}) {
  const r = free({ answers });
  r.run.goal = "Ann 8, Bo 6 and Cy 7";
  let open = null, n = 0;
  const saved = [];
  const state = () => ({ open, n: ++n });
  Object.assign(r.tools.point, {
    snap: async () => ({ pic: state(), own: [0, 0, 400, 300], bars: [] }),
    shot: async () => state(),
    settle: async () => {},
    tap: async (seen, { x, y }, { only }) => {
      if (only) return { ok: true };
      // Beside the dialog, or in one that isn't there.
      if ((x < 100) !== !open) return { ok: false, why: "dimmed" };
      r.log.did.push(["click", x, y]);
      if (x < 100) open = y;
      else if (x === 300 && open !== stuck) saved.push(open), (open = null);
      r.state.picture++;
      return { ok: true, sent: true };
    },
    turns: {
      part: (pic) => pic,
      overlay: (page, now) => (now.open && !page.open ? { box: [100, 50, 250, 150] } : null),
      back: (page, now) => !now.open,
      other: async (point, was, now) => odd(now.open),
      sister: () => true,
      row: async (point, was, now, p) => moved(p),
    },
    proofs: { complains: async () => "" },
  });
  return { r, saved };
}
const rest = 'fill "Hours" 200 100 "8"\npress "Save button" 300 150\npress "Edit button of Bo" 50 20\nfill "Hours" 200 100 "6"\npress "Save button" 300 150\npress "Edit button of Cy" 50 30\nfill "Hours" 200 100 "7"\npress "Save button" 300 150';
test("steps in the same dialog for several rows are all done from one answer", async () => {
  const { r, saved } = cycle(['press "Edit button of Ann" 50 10', rest, done]);
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(saved, [10, 20, 30]);
  assert.equal(r.log.asked.length, 3);
  assert.match(r.log.asked[1].text, /brought up a dialog/);
  assert.deepEqual(r.log.did.filter((d) => d[0] === "type").map((d) => d[1]), ["8", "6", "7"]);
});
// A dialog in a window of its own over the one it belongs to. "dialog" and "page": the field that
// stands at a place there. Its Close is at 300,150.
function over(answers, { page = {}, dialog = { "200,100": [120, 90, 160, 20] }, late = false } = {}) {
  const top = client({ address: "0xd", title: "Find", at: [100, 50], size: [250, 150], floating: true, focusHistoryID: 0 });
  const r = free({ answers, clients: [top, client(), { ...bar, focusHistoryID: 2 }] });
  r.state.front = "0xd";
  const open = () => r.state.clients.includes(top);
  const close = () => ((r.state.clients = [client({ focusHistoryID: 0 }), { ...bar, focusHistoryID: 2 }]), (r.state.front = "0xa"), r.state.picture++);
  let shots = 0;
  const { tap } = r.tools.point;
  Object.assign(r.tools.point, {
    snap: async () => ({ pic: { open: open() }, own: [0, 0, 400, 300], bars: [] }),
    shot: async () => (shots++, { open: open() }),
    settle: async () => {},
    framed: (pic, p) => (pic.open ? dialog : page)[`${p.x},${p.y}`] ?? null,
    tap: async (seen, p, how) => {
      if (late && p.x !== 300 && open()) return close(), { ok: false, why: "window" };
      const got = await tap(seen, p, how);
      if (p.x === 300 && !late) close();
      return got;
    },
  });
  return { r, shots: () => shots, typed: () => r.log.did.filter((d) => d[0] === "type").map((d) => d[1]) };
}
const again = 'fill "Find field" 200 100 "Ann"\npress "Close button" 300 150\nfill "Find field" 200 100 "Bo"\nkey ctrl+s';
test("text for a field of a window that the same answer closed is not typed into the one behind it", async () => {
  for (const late of [false, true]) {
    const a = over([again, done], { late });
    await a.r.go();
    assert.deepEqual(a.typed(), ["Ann"], String(late));
    assert.equal(a.r.log.did.some((d) => d[0] === "key" && d[2] === "s"), false);
    assert.equal(a.r.log.asked.length, 2);
    assert.match(a.r.log.asked[1].text, /Then a window closed\. Not tried yet: fill Find field with "Bo"; key ctrl\+s/);
  }
  // Another field behind it at that very place is not the one that was meant.
  const b = over([again, done], { page: { "200,100": [60, 85, 300, 30] } });
  await b.r.go();
  assert.deepEqual(b.typed(), ["Ann"]);
});
test("an answer that goes on in the window behind a closed one stays whole", async () => {
  // Beside the dialog, and under it where the dialog itself had no field.
  for (const [place, page] of [["50 250", {}], ["200 180", { "200,180": [120, 170, 160, 20] }]]) {
    const a = over([`fill "Find field" 200 100 "Ann"\npress "Close button" 300 150\nfill "Title field" ${place} "Bo"\nkey ctrl+s`, done], { page });
    await a.r.go();
    assert.deepEqual(a.typed(), ["Ann", "Bo"], place);
    assert.equal(a.r.log.did.some((d) => d[0] === "key" && d[2] === "s"), true);
    assert.doesNotMatch(a.r.log.asked[1].text, /Not tried yet/);
  }
  // Nothing is looked at for a press that closes nothing.
  const b = over(['fill "Find field" 200 100 "Ann"\npress "Replace all button" 310 150\nfill "Find field" 200 100 "Bo"', done]);
  await b.r.go();
  assert.deepEqual([b.typed(), b.shots()], [["Ann", "Bo"], 0]);
});
test("nor into the page behind a dialog in the window, and a field of the page is still filled", async () => {
  const it = async (page, y) => {
    const { r, saved } = cycle(['press "Edit button of Ann" 50 10', `fill "Hours" 200 100 "8"\npress "Save button" 300 150\nfill "Hours" 200 ${y} "6"\nkey ctrl+s`, done]);
    const { tap } = r.tools.point;
    Object.assign(r.tools.point, {
      framed: (pic, p) => (pic.open ? { 100: [120, 90, 160, 20] } : page)[p.y] ?? null,
      tap: async (seen, p, how) => (saved.length ? (r.log.did.push(["click", p.x, p.y]), { ok: true, sent: true }) : tap(seen, p, how)),
    });
    await r.go();
    return [r.log.did.filter((d) => d[0] === "type").map((d) => d[1]), r.log.asked[2].text];
  };
  const [typed, told] = await it({}, 100);
  assert.deepEqual(typed, ["8"]);
  assert.match(told, /The window changed\. Not tried yet: fill Hours with "6"; key ctrl\+s/);
  assert.deepEqual((await it({ 130: [120, 120, 160, 20] }, 130))[0], ["8", "6"]);
  assert.deepEqual((await it({}, 280))[0], ["8", "6"]);
});
test("a form that dims nothing: what was typed for it stays out of the page once it is closed", async () => {
  const it = async (field) => {
    const r = free({ answers: ['press "Close button" 300 10\nfill "Name" 200 100 "Bo"', done] });
    let open = true;
    const { tap } = r.tools.point;
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: { open }, own: [0, 0, 400, 300], bars: [] }),
      shot: async () => ({ open }),
      framed: (pic) => (pic.open || field ? [120, 90, 160, 20] : null),
      tap: async (seen, p, how) => (p.x === 300 && (open = false), tap(seen, p, how)),
    });
    await r.go();
    return r.log.did.filter((d) => d[0] === "type").length;
  };
  assert.deepEqual([await it(false), await it(true)], [0, 1]);
});
test("a dialog that is the only one of its kind is no reason to speak of others", async () => {
  const it = async (goal, first = 'press "Edit button of Ann" 50 10') => {
    const { r } = cycle([first, 'fill "Hours" 200 100 "8"\npress "Save button" 300 150', done]);
    r.run.goal = goal;
    await r.go();
    return /brought up a dialog/.test(r.log.asked[1].text);
  };
  for (const goal of ["give Ann 8 hours", "kids room is freezing, set it to 21", "send parcel 4471 to locker 9 and confirm it", "move it to 19:30, please"]) assert.equal(await it(goal), false, goal);
  for (const goal of ["mark all of them as read", "new prices: rye 4.80, bagel 1.90", "remove Tove, Karl and Ines from the club"]) assert.equal(await it(goal), true, goal);
  // Its first answer went on in another row: then there are more.
  assert.equal(await it("do what the letter says", 'press "Edit button of Ann" 50 10\npress "Edit button of Bo" 50 20'), true);
});
test("they end where another dialog comes up, where one stays open, and where a row isn't found", async () => {
  const a = cycle(['press "Edit button of Ann" 50 10', rest, done], { odd: (y) => (y === 20 ? "words" : "") });
  await a.r.go();
  assert.deepEqual(a.saved, [10]);
  assert.match(a.r.log.asked[2].text, /not the same as the last time. Not tried yet: fill Hours with "6"/);
  assert.deepEqual(a.r.log.did.filter((d) => d[0] === "type").map((d) => d[1]), ["8"]);
  const b = cycle(['press "Edit button of Ann" 50 10', rest, done], { stuck: 20 });
  await b.r.go();
  assert.deepEqual(b.saved, [10]);
  assert.match(b.r.log.asked[2].text, /The dialog is still open. Not tried yet: press "Edit button of Cy"/);
  const c = cycle(['press "Edit button of Ann" 50 10', rest, done], { moved: () => null });
  await c.r.go();
  assert.deepEqual(c.saved, [10]);
  assert.match(c.r.log.asked[2].text, /isn't found for sure/);
});
test("a row that moved up is pressed where it is now, and nothing beside an open dialog", async () => {
  const a = cycle(['press "Edit button of Ann" 50 10', rest, done], { moved: (p) => ({ ...p, y: p.y - 5 }) });
  await a.r.go();
  assert.deepEqual(a.saved, [10, 15, 25]);
  const b = cycle(['press "Edit button of Ann" 50 10', 'press "Save button" 300 150\npress "Edit button of Bo" 50 20\npress "Edit button of Cy" 50 30', done]);
  await b.r.go();
  assert.deepEqual(b.r.log.did.filter((d) => d[0] === "click"), [["click", 50, 10], ["click", 300, 150], ["click", 50, 20]]);
  assert.match(b.r.log.asked[2].text, /the dialog is open and has to be finished first/);
});
test("rows held beside their handle are held at it the next time, without a new answer", async () => {
  const names = ["CC", "AA", "BB"];
  const { r, list } = listed(names, ['order 47 "AA" "BB" "CC"', done]);
  const one = r.tools.drag;
  r.tools.point.grips = () => [47, 40];
  const where = r.tools.point.where;
  r.tools.point.where = async (...a) => Object.assign(await where(...a), { pic: {} });
  r.tools.drag = async (a, b, ...more) => (a.x === 40 ? one(a, b, ...more) : (r.log.did.push(["missed", a.x]), true));
  await r.go();
  assert.deepEqual(list, ["AA", "BB", "CC"]);
  assert.equal(r.log.did.filter((d) => d[0] === "missed").length, 1);
});

test("a button on something that this answer brought up is found by its words", async () => {
  const go = async (ok) => {
    const r = free({ answers: ['press "Edit row" 50 10\npress "Save button" 300 150', done] });
    const picked = [];
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }),
      blank: (pic, p) => p.x === 300,
      pick: async (seen, what) => (picked.push(what), ok ? { ok, at: { x: 310, y: 170 }, box: [300, 160, 40, 20], seen: { pic: {}, target: { address: "0xa" } } } : { ok: false, why: "missing" }),
    });
    await r.go();
    return { r, picked };
  };
  const a = await go(true);
  assert.deepEqual(a.picked, ["Save button"]);
  assert.deepEqual(a.r.log.did.filter((d) => d[0] === "click").map((d) => d[1]), [50, 310]);
  const b = await go(false);
  assert.deepEqual(b.r.log.did.filter((d) => d[0] === "click").map((d) => d[1]), [50]);
  assert.match(b.r.log.asked[1].text, /nothing is drawn at that place/);
});
test("an entry of a list that still moves is pressed where it is read in the last look, and never unseen", async () => {
  const go = async (rests) => {
    const r = free({ answers: ['press "State list" 50 10\npick "Back"', done] }), asked = [];
    let n = 0;
    Object.assign(r.tools.point, {
      says: async () => true,
      entry: async (pic, p, box, words) => (asked.push([p.y, words]), p.y === rests),
      pick: async (seen, what, { exact }) => (n++, { ok: true, at: { x: 300 + n, y: 100 + 10 * n }, box: [290, 90 + 10 * n, 40, 20], seen: { target: { address: "0xa" } }, text: "Back", exact }),
    });
    const { tap } = r.tools.point;
    r.tools.point.tap = async (seen, p, how) => (assert.ok(p.x === 50 || (how.entry && how.room && !how.sure)), how.entry && !(await how.entry({}, p)) ? { ok: false, why: "looks" } : tap(seen, p, how));
    await r.go();
    return { asked, clicks: r.log.did.filter((d) => d[0] === "click").map((d) => d[1]) };
  };
  const a = await go(130);
  assert.deepEqual(a.asked, [[110, "Back"], [120, "Back"], [130, "Back"]]);
  assert.deepEqual(a.clicks, [50, 303]);
  assert.deepEqual((await go(0)).clicks, [50]);
});
test("a list that shows another entry than the picked one is told with the next question, once", async () => {
  const go = async (answers, shown) => {
    const r = free({ answers: [...answers, done, done] });
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: { of: "now" }, target: { address: "0xa" }, own: [0, 0, 400, 300], bars: [] }),
      pick: async () => ({ ok: true, at: { x: 300, y: 100 }, box: [290, 90, 40, 20], seen: { pic: { of: "open" }, target: { address: "0xa" } }, names: ["Room 2", "Room 1"] }),
      shows: async (pic, p, what, names) => (assert.equal(p.x, 50), assert.deepEqual(names, ["Room 2", "Room 1"]), shown[pic.of] ?? ""),
    });
    const { tap } = r.tools.point;
    r.tools.point.tap = async (seen, p, how) => (how.keep?.({ of: "press", x: 0, y: 0, w: 1, h: 1, scale: 1 }), tap(seen, p, how));
    await r.go();
    return r.log.asked.map((q) => /“Room list” (?:shows|showed) “Room 2” after you picked “Room 1”/.test(q.text));
  };
  const one = 'press "Room list" 50 10\npick "Room 1"', more = one + '\npress "Keep" 90 10';
  const said = await go([one], { now: "Room 2" });
  assert.deepEqual([said[1], said.filter(Boolean).length], [true, 1]);
  assert.equal((await go([one], {})).some(Boolean), false);
  assert.equal((await go([more], { press: "Room 2" }))[1], true);
  // Not changed yet when the next press came, and another page by now.
  assert.equal((await go([more], { press: "Room 2", open: "Room 2", now: "Room 2" })).some(Boolean), false);
});
test("a tick box that something lay over is not pressed a second time unseen", async () => {
  // The first answer ticks it, then a tip comes up over it. The second closes that.
  for (const [again, clicks] of [['press "Vents tick box" 20 10', [20, 10]], ['press "Fan speed" 30 10', [20, 10, 30]]]) {
    const r = free({ answers: ['press "Vents tick box" 20 10', `press "Got it button" 10 10\n${again}`, done] });
    let n = 0;
    r.tools.point.snap = async () => ({ n: ++n });
    r.tools.point.says = async () => true;
    const { tap } = r.tools.point;
    r.tools.point.tap = async (seen, p, how) => (seen.n === 2 && p.x !== 10 && !how.sure ? { ok: false, why: "looks" } : tap(seen, p, how));
    await r.go();
    assert.deepEqual(r.log.did.filter((d) => d[0] === "click").map((d) => d[1]), clicks);
    assert.equal(/something lay over it/.test(r.log.asked[2].text), clicks.length === 2);
  }
});
test("a fill on a list to choose from takes the entry, and no text is left in the open list", async () => {
  const list = { name: "Bags", role: "combobox", box: [0, 0, 60, 20] };
  const it = (control, found) => {
    const r = free({ answers: ['fill "Bags" 10 10 "2"\npress "Walks" 90 10', done], reader: { read: async () => ({ controls: [control], unnamed: [] }) } });
    r.tools.point.pick = async (seen, what) => (found ? { ok: true, at: { x: 30, y: 50 }, box: [20, 40, 20, 20], seen: {} } : { ok: false, why: "missing" });
    return r.go().then(() => r.log.did);
  };
  assert.deepEqual(await it(list, true), [["click", 10], ["click", 30], ["click", 90]]);
  // Its entries can't be read: what is typed leads to one, and Enter takes it.
  assert.deepEqual(await it(list, false), [["click", 10], ["type", "2"], ["key", "", "Return"], ["click", 90]]);
  // One that can be written in is filled like any field.
  assert.deepEqual(await it({ ...list, editable: true }, true), [["click", 10], ["key", "CTRL", "a"], ["type", "2"], ["click", 90]]);
});
test("a finishing button is pressed once, whatever came up beside it, moved it or emptied the form", async () => {
  // "covers": something lies over the button. "shifted": where the button stands now, when it moved.
  const run = async (label, answers, { risen = true, altered = () => true, covers = false, stayed = false, shifted = null, says = true, added = "", fill } = {}) => {
    const first = [...(fill ? [{ a: "fill", x: 40, y: 10, what: "Name", text: "Ada" }] : []), { a: "press", x: 30, y: 10, what: label }];
    const r = free({ answers: [first, ...answers, done, done, done] });
    const pressed = [];
    let pic = 0;
    Object.assign(r.tools.point, {
      tap: async (seen, p, { keep } = {}) => (keep?.({ x: 0, y: 0, w: 100, h: 100, scale: 1, n: ++pic }), pressed.push([p.x, p.y]), r.state.picture++, { ok: true }),
      pick: async () => ({ ok: true, at: { x: 30, y: 10 }, box: [0, 0, 9, 9], seen: { target: { address: "0xa" } } }),
      shot: async () => ({}), quiet: async () => false, reads: async () => true, took: async () => true, blank: () => false, covers: () => covers, stayed: () => stayed, snap: async () => ({ pic: {} }),
      risen: () => risen && pressed.length === (fill ? 2 : 1), altered, says: async () => says, added: async () => added, shifted: async () => shifted,
    });
    if (label === "Sign up button") r.run.goal = "sign up";
    await r.go();
    return { presses: pressed.filter(([x]) => x === 30).length, told: r.log.asked.filter((q) => /was pressed already/.test(q.text)).length, asked: r.log.asked };
  };
  const again = (label, y = 10) => [{ a: "press", x: 30, y, what: label }];
  for (const label of ["Submit button", "Send request", "Create account button", "Sign up button", "Pin", "Done button", "Apply"]) {
    const once = async (answers, more, why) => {
      const got = await run(label, answers, more);
      assert.equal(got.presses, 1, label + ": " + why);
      assert.ok(got.told, label + ": " + why);
      return got;
    };
    // It wants to again and again, and is told each time.
    // The milder ones once: see the test about "Done" further down.
    const mild = /up|Pin|Done|Apply/.test(label), more = mild ? [] : [again(label)];
    const got = await once([again(label), ...more], {}, "it looks different, such as with a frame around it");
    assert.equal(got.told, mild ? 1 : 2);
    assert.match(got.asked[1].text, /was delivered to the button/);
    assert.doesNotMatch(got.asked[1].text, /may have caught/);
    await once([again(label, 58)], { shifted: { x: 30, y: 58 } }, "a line above it moved it down");
    await once([again(label)], { risen: false, fill: true }, "the form was emptied");
    await once([[{ a: "pick", what: label }]], {}, "found by its words");
    await once([[press(20, "Close")], again(label)], {}, "a notice beside it was put away");
    await once([[press(20, "Yes")], again(label), ...more], { covers: true, altered: (a, b, p) => p?.x !== 30 }, "its question was answered");
    await once([[{ a: "hover", x: 70, y: 70, what: "the card" }], again(label)], {}, "it pointed somewhere");
  }
  const label = "Submit button";
  // It asked something, and that was backed out of to put something right.
  for (const way of ["Not yet button", "Cancel", "Go back"]) assert.equal((await run("Close register button", [[press(20, way)], again("Close register button")], { covers: true, added: "Close register\n2 entries are not set yet. Close the register anyway?" })).presses, 2, way);
  // Something lay over it and was put away: that one had caught the press.
  assert.equal((await run(label, [[press(20, "Later")], again(label)], { covers: true })).presses, 2);
  // It came up beside it, but the caret never left the field: caught too.
  const beside = await run(label, [[press(20, "Got it")], again(label)], { fill: true, stayed: true });
  assert.equal(beside.presses, 2);
  assert.match(beside.asked[1].text, /the caret is still in the field/);
  assert.equal((await run(label, [[press(20, "Got it")], again(label)], { fill: true })).presses, 1);
  // Also when it calls that done: it is asked to look first.
  const over = await run(label, [[press(20, "Later")], [{ a: "done", text: "I sent the form." }], again(label)], { covers: true });
  assert.equal(over.presses, 2);
  assert.match(over.asked[3].text, /Not taken yet: "I sent the form/);
  // The window says what is wrong.
  assert.equal((await run(label, [again(label)], { added: "That could not be sent, try again." })).presses, 2);
  const fixed = [{ a: "fill", x: 40, y: 10, what: "Name", text: "Bo" }, ...again(label)];
  assert.equal((await run(label, [fixed], { added: "Please enter your full name" })).presses, 2);
  // It took the form, and only that was put right since: told, and not sent a second time.
  const right = await run(label, [fixed], { fill: true });
  assert.equal(right.presses, 1);
  assert.match(right.asked.at(-1).text, /“Submit button” went out once already, with “Name” “Ada”/);
  // The same button in another row, which moved up to this place.
  assert.equal((await run("Book button", [again("Book button")], { altered: (a, b, p, row) => !!row })).presses, 2);
  // What may be pressed again and again.
  assert.equal((await run("Add row button", [again("Add row button")])).presses, 2);
  assert.equal((await run("Next button", [again("Next button")])).presses, 2);
});
test("the field that was filled in the same answer tells whether the press arrived, one from before doesn't", async () => {
  const it = async (stays, first = ['fill "Note" 40 10 "at 19:30"\npress "Post button" 30 10']) => {
    const r = free({ answers: [...first, 'press "Got it" 20 10', 'press "Post button" 30 10', done, done] });
    const from = [];
    let n = 0;
    Object.assign(r.tools.point, {
      tap: async (seen, p, { keep } = {}) => (keep?.({ x: 0, y: 0, w: 100, h: 100, scale: 1 }), r.log.did.push(["click", p.x]), r.state.picture++, { ok: true }),
      snap: async () => ({ pic: { n: ++n } }), shot: async () => ({}), quiet: async () => false, blank: () => false, reads: async () => true, took: async () => true, says: async () => true, added: async () => "", shifted: async () => null,
      risen: () => r.log.did.filter(([, x]) => x === 30).length === 1, covers: () => false, altered: () => false, stayed: (zero, one, two, at) => (from.push([zero.n, at.x]), stays),
    });
    await r.go();
    return { posts: r.log.did.filter(([, x]) => x === 30).length, from, asked: r.log.asked };
  };
  const caught = await it(true);
  assert.equal(caught.posts, 2);
  assert.match(caught.asked[1].text, /the caret is still in the field/);
  // Held against the picture from before the field was filled.
  assert.deepEqual(caught.from, [[1, 40]]);
  assert.equal((await it(false)).posts, 1);
  // Much can have happened since: many a window shows nothing at its button.
  const later = await it(true, ['fill "Note" 40 10 "at 19:30"', 'press "Post button" 30 10']);
  assert.deepEqual(later.from, []);
  assert.doesNotMatch(later.asked[2].text, /may not have reached it/);
});
test("a press that was held back doesn't go to the button of a notice over the place", async () => {
  const again = [press(10, "Submit button")];
  for (const [there, times] of [["Got it", 0], ["Submit", 1], ["", 1]]) {
    let n = 0;
    const r = free({ answers: [again, again, done] });
    const { tap } = r.tools.point;
    Object.assign(r.tools.point, { stands: async () => there, tap: async (...a) => (n++ < 2 ? { ok: false, why: "looks" } : tap(...a)) });
    await r.go();
    assert.equal(r.log.did.length, times, there);
    if (!times) assert.match(r.log.asked[2].text, /at that place stands “Got it” now, not “Submit button”/);
  }
});
test("a tick box that has the wanted state already is not pressed", async () => {
  assert.deepEqual(parse('press "Newsletter tick box" 47 240 off\npress "Milk" 10 20 on\npress "Room 12" 5 6\npress "Turn on" 5 6').list.map((a) => a.set), ["off", "on", undefined, undefined]);
  for (const [checked, wanted, times] of [[false, "off", 0], [true, "off", 1], [true, "on", 0], [false, "on", 1], [undefined, "on", 1]]) {
    const box = { name: "Newsletter", role: "checkbox", box: [0, 0, 60, 20], checked };
    const r = free({ answers: [`press "Newsletter tick box" 10 10 ${wanted}`, done], reader: { read: async () => ({ controls: [box], unnamed: [] }) } });
    await r.go();
    assert.equal(r.log.did.length, times, checked + " " + wanted);
    if (!times) assert.match(r.log.asked[1].text, new RegExp("it was " + wanted + " already"));
  }
  // What the app tells of that place belongs to another row: pressed.
  const other = { name: "Present", row: "Priya Nair", role: "checkbox", box: [0, 0, 60, 20], checked: true };
  const r = free({ answers: ['press "Hugo Lam present tick" 10 10 on', done], reader: { read: async () => ({ controls: [other], unnamed: [] }) } });
  await r.go();
  assert.equal(r.log.did.length, 1);
});
test("a tick whose words stand beside it is known by the name that the text reader finds", async () => {
  const run = async (what, { value = "off", checked = false, own = {}, fail, cls, others = [], answers, ...more } = {}) => {
    const box = { name: "", role: "checkbox", box: [0, 0, 20, 20], checked, ...own }, asked = [];
    const r = free({ answers: answers ?? [`press "${what}" 10 10 off`, done], sleep: (ms) => new Promise((d) => setTimeout(d, Math.min(ms, 4))), reader: { read: async () => ({ controls: [], unnamed: [box] }) }, ...(cls && { clients: [{ ...client(), class: cls }, bar] }) });
    r.tools.talk.texts = () => false; // By sight only.
    r.tools.texts = { ask: async (kind, [w], o) => (asked.push(o), fail ? null : { windows: [{ address: w.address, kind: "window", lines: [], things: [{ kind: "tick", name: "Oven", nth: 1, value, box: [0, 0, 20, 20], ...more }, ...others] }] }), close() {} };
    await r.go();
    if (answers) return { pressed: r.log.did.filter((d) => d[0] === "click").length, told: r.log.asked.slice(1).map((q) => q.text) };
    return { pressed: r.log.did.filter((d) => d[0] === "click").length, asked };
  };
  // It is off already, so it stays as it is.
  assert.deepEqual(await run("tick box of Oven"), { pressed: 0, asked: [{ places: true }, { places: true }] });
  assert.match((await run("", { answers: ['press "Oven tick box" 10 10 off', done] })).told[0], /how each box in this window stands now: “Oven” off\./);
  // The box of another one. The one that is meant is right already, or it is told where that stands, once.
  const pump = (value, more) => ({ others: [{ kind: "tick", name: "Garden pump", nth: 1, value, box: [80, 0, 20, 20], ...more }] }), on = 'press "Garden pump tick box" 10 10 on';
  assert.equal((await run("", { ...pump("on"), answers: [on, done] })).pressed, 0);
  const moved = await run("", { ...pump("off"), answers: [on, done, done] });
  assert.equal(moved.pressed, 0);
  assert.match(moved.told[0], /that is the box of “Oven”. The one of “Garden pump” is to the right of it, and it is off now/);
  assert.equal((await run("", { ...pump("off"), answers: [on, on, done] })).pressed, 1);
  assert.equal((await run("", { ...pump("off", { sure: false }), answers: [on, done] })).pressed, 1);
  // It is on: pressed.
  assert.equal((await run("tick box of Oven", { checked: true, value: "on" })).pressed, 1);
  // Another one, not sure, not there, the two don't agree, or no answer: as before, pressed.
  for (const more of [{ name: "Alarm" }, { sure: false }, { box: undefined }, { box: [40, 0, 20, 20] }, { value: "on" }, { fail: true }]) assert.equal((await run("tick box of Oven", more)).pressed, 1, JSON.stringify(more));
  // The app names it itself, or it is a page: nothing more is read.
  assert.deepEqual(await run("Oven tick box", { own: { name: "Oven" } }), { pressed: 0, asked: [] });
  assert.deepEqual(await run("tick box of Oven", { cls: "chromium" }), { pressed: 1, asked: [] });
});
test("what was only chosen is no proof that the form was sent", async () => {
  const go = async (proof) => {
    const r = free({ answers: [`press "Payment list" 10 10\npick "Invoice"\ndone if ${proof}: Signed up by invoice.`, "done Signed up by invoice.", "done Signed up by invoice."] });
    const heard = [];
    r.tools.point.pick = async () => ({ ok: true, at: { x: 30, y: 10 }, box: [20, 0, 20, 20], seen: {} });
    r.tools.point.proven = async ({ proof }) => (heard.push(proof.words), { ok: false, why: "no words" });
    await r.go();
    return heard;
  };
  assert.deepEqual(await go('"Invoice"'), []);
  assert.deepEqual((await go('"Invoice" or "Saved"'))[0] ?? ["Saved"], ["Saved"]);
});
// An app that says what its ticks and lists are, and changes them when they are pressed.
const form = (controls, answers, { goal, stuck = [], entry = () => null } = {}) => {
  const all = controls.map((c, i) => ({ box: [i * 40, 0, 36, 20], ...c }));
  let open = null;
  const r = free({ answers, sleep: (ms) => new Promise((d) => setTimeout(d, Math.min(ms, 4))), reader: { read: async () => ({ controls: all.map((c) => ({ ...c })), unnamed: [] }) } });
  if (goal) r.run.goal = goal;
  const { tap } = r.tools.point;
  const hit = (p) => {
    const c = all.find((c) => p.x >= c.box[0] && p.x < c.box[0] + 36 && p.y < 20);
    if (c && "checked" in c && !stuck.includes(c.name)) c.checked = !c.checked;
    open = c?.role === "combobox" ? c : null;
    r.state.picture++;
  };
  Object.assign(r.tools.point, {
    tap: async (seen, p, o) => (hit(p), tap(seen, p, o)),
    pick: async (seen, what) => (open && !stuck.includes(open.name) && (open.selection = entry(what) ?? what), r.state.picture++, { ok: true, at: { x: 300, y: 50 }, box: [290, 40, 20, 20], seen: { target: { address: "0xa" } } }),
  });
  return { ...r, all, clicks: () => r.log.did.filter((d) => d[0] === "click").map((d) => d[1]) };
};
const size = { name: "Size", role: "combobox", selection: "Medium", choices: ["Small", "Medium", "Large"] };
const news = { name: "Newsletter", role: "checkbox", checked: false };
test("another message is not begun over one that isn't sent yet, where the window can keep it as a draft", async () => {
  const box = { name: "Message", role: "textbox", lines: true, empty: false }, draft = { name: "Save draft", role: "button" }, begin = 'press "New message button" 90 10';
  const run = async (controls, answers) => {
    const r = form(controls, answers, { goal: "send Kim a mail that the studio is free" });
    await r.go();
    return { clicks: r.clicks(), told: r.log.asked.filter((q) => /it would be lost/.test(q.text)).length };
  };
  assert.deepEqual(await run([box, draft], [begin, 'press "Save draft button" 50 10\npress "New message button" 90 10', done, done]), { clicks: [50, 90], told: 1 });
  // Told once: the person may want it thrown away.
  assert.deepEqual((await run([box, draft], [begin, begin, done, done])).clicks, [90]);
  // Nothing written, or a window that has no drafts to save: many keep them by themselves.
  assert.deepEqual(await run([{ ...box, empty: true }, draft], [begin, done, done]), { clicks: [90], told: 0 });
  assert.deepEqual(await run([box], [begin, done, done]), { clicks: [90], told: 0 });
});
test("an end that says something isn't there is sent back while the window goes on further down", async () => {
  const lacks = "# Mobile is in; the locker has no field\n", box = { name: "Mobile", role: "textbox" }, fill = 'fill "Mobile field" 10 10 "555"', down = "scroll 10 10 down 5", end = "done Mobile is in. There is no field for the locker.";
  const run = async (answers, scrolls = ["down"], address = "0xa") => {
    const r = form([box], answers, { goal: "put the mobile and the locker in" }), { read } = r.tools.reader;
    let more = scrolls;
    r.tools.reader.read = async (...a) => ({ ...(await read(...a)), windows: [{ address, scrolls: more }] });
    const got = await r.go();
    return { told: r.log.asked.filter((q) => /goes on further down/.test(q.text)).map((q) => /You wrote: \\?"(.*?)\\?"\./.exec(q.text)?.[1]), asked: r.log.asked.length, text: got.text };
  };
  // In its note, or in its last words. Only what says it is told, and once.
  const noted = await run([lacks + fill, "done Mobile is in.", down, "done The locker isn't there.", done]);
  assert.deepEqual([noted.told.length, noted.text], [1, "The locker isn't there."]);
  assert.match(noted.told[0], /the locker has no field/);
  assert.deepEqual((await run([fill, end, down, end, done])).told, ["There is no field for the locker."]);
  // It only said the same again: told once more, and then taken.
  assert.equal((await run([fill, end, end, end, done])).told.length, 2);
  // Something was found there: then there may be more of it.
  assert.equal((await run([fill, end, down, 'fill "Shoe field" 10 10 "40"', end, down, end, done])).told.length, 2);
  // The app says that this is all, or tells it of another window, or nothing is missing.
  assert.equal((await run([fill, end, done], [])).told.length, 0);
  assert.equal((await run([fill, end, done], ["up"])).told.length, 0);
  assert.equal((await run([fill, end, done], ["down"], "0xb")).told.length, 0);
  assert.equal((await run([fill, "done Mobile is in and saved.", done])).told.length, 0);
});
test("a field below the picture that the request or the note names is told once before the end", async () => {
  const fill = 'fill "Mobile field" 10 10 "555"', end = "done Mobile is in.", down = "scroll 10 10 down 30";
  const thing = (name, more) => ({ kind: "field", name, nth: 1, value: "39", away: true, ...more });
  const run = async (answers, { things = [thing("Shoe size")], lines = ["Mobile 555, shoe size 40"], goal = "put the changes in", scrolls = ["down"], kind = "window", tells = true, proven } = {}) => {
    const r = form([{ name: "Mobile", role: "textbox" }], answers, { goal }), { read } = r.tools.reader, asked = [];
    r.tools.reader.read = async (...a) => ({ ...(await read(...a)), windows: [{ address: "0xa", scrolls }] });
    if (proven) Object.assign(r.tools.point, { proven: async () => ({ ok: true }), snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }) });
    let closed = 0;
    r.tools.talk.texts = () => false; // By sight only.
    r.tools.texts = {
      ask: async (what, windows) => (asked.push([what, windows[0].address]), tells ? { windows: [{ address: "0xa", kind, lines: [], things: [thing("Mobile", { away: undefined, value: "555" }), ...things] }, { address: "0xn", kind: "text", lines, things: [] }] } : null),
      close: () => closed++,
    };
    const got = await r.go();
    assert.equal(closed, asked.length ? 1 : 0);
    return { told: r.log.asked.filter((q) => /nothing was entered there/.test(q.text)).map((q) => q.text), asked: asked.length, text: got.text };
  };
  // Left out without a word. Told once, with its name, and the second end is taken.
  const left = await run([fill, end, down, "done Mobile is in, the shoe size was left out.", done]);
  assert.equal(left.told.length, 1);
  assert.match(left.told[0], /names “Shoe size”/);
  assert.equal(left.text, "Mobile is in, the shoe size was left out.");
  // The request itself names it.
  assert.match((await run([fill, end, end, done], { lines: [], goal: "put mobile 555 and shoe size 40 in" })).told[0], /The request names “Shoe size”/);
  // Also when the last answer said how it shows that all is done, and it does.
  const sure = fill + '\npress "Save button" 90 10\ndone if "Saved": Mobile is in.';
  assert.equal((await run([sure, end, end, done], { proven: true })).told.length, 1);
  assert.equal((await run([sure, end, end, done], { proven: true, things: [] })).told.length, 0);
  // Nobody names it, only a part of its name, or in two lines; it is right already; it isn't sure what it is called.
  for (const more of [{ lines: ["Mobile 555"] }, { lines: ["Mobile 555, size M"] }, { lines: ["new shoe", "size 40"] }, { things: [thing("Shoe size", { value: "40" })] }, { things: [thing("Shoe size", { sure: false })] }, { things: [] }, { kind: "page" }, { tells: false }])
    assert.equal((await run([fill, end, done], more)).told.length, 0, JSON.stringify(more));
  // One above the picture was seen.
  assert.equal((await run([fill, end, done], { things: [thing("Shoe size"), thing("Doctor", { away: undefined })] })).told.length, 0);
  // It was entered.
  assert.equal((await run([fill + '\nfill "Shoe size field" 10 10 "40"', end, done])).told.length, 0);
  // Nothing is read where the window ends with the picture, or where nothing was entered.
  assert.equal((await run([fill, end, done], { scrolls: [] })).asked, 0);
  assert.equal((await run([fill, end, done], { scrolls: ["up"] })).asked, 0);
  assert.equal((await run(['press "Mobile field" 10 10', "done It is open.", "done It is open.", done])).asked, 0);
});
test("the word that only stands for the message is not taken for one", async () => {
  const run = async (answers) => {
    const r = free({ answers });
    const got = await r.go();
    return [got.text, r.log.asked.filter((q) => /had no message in it/.test(q.text)).length];
  };
  const save = press(10, "Save button");
  assert.deepEqual(await run([[save], "done MESSAGE", "done It is saved."]), ["It is saved.", 1]);
  assert.deepEqual(await run([[save], "end MESSAGE", "done It is saved."]).then(([text]) => text), "It is saved.");
  // Asked once: after that the steps have to do.
  const [text, told] = await run([[save], "done MESSAGE", "done MESSAGE"]);
  assert.equal(told, 1);
  assert.doesNotMatch(text, /MESSAGE/);
  // With words of its own it is one, and so is an end without any.
  assert.deepEqual(await run([[save], "done MESSAGE: It is saved."]), ["It is saved.", 0]);
  assert.equal((await run([[save], "done"]))[1], 0);
});
test("a setting on a page with its own Save button is only done once that is pressed", async () => {
  const save = { name: "Save settings", role: "button" }, tick = 'press "Newsletter tick box" 10 10 on';
  const run = async (answers, controls = [news, save], goal = "turn the newsletter on") => {
    const r = form(controls.map((c) => ({ ...c })), answers, { goal });
    await r.go();
    return { clicks: r.clicks(), told: r.log.asked.filter((q) => /it is lost as long as “Save/.test(q.text)).length };
  };
  assert.deepEqual(await run([tick, done, 'press "Save settings button" 50 10', done, done]), { clicks: [10, 50], told: 1 });
  // Told once: the person may want it left.
  assert.deepEqual(await run([tick, done, done, done]), { clicks: [10], told: 1 });
  assert.equal((await run(['press "Newsletter tick box" 10 10 on\npress "Save settings button" 50 10', done, done])).told, 0);
  assert.equal((await run(['press "Size list" 10 10\npick "Large"', done, done], [size, { ...save, name: "Save" }], "set the size to large")).told, 1);
  // No such button, one that can't be pressed, or one for something else.
  for (const other of [news, { ...save, disabled: true }, { ...save, name: "Save as draft" }, { ...save, name: "Save a copy" }]) assert.equal((await run([tick, done, done], [news, other])).told, 0);
});
test("a list that shows the wanted entry already is not opened", async () => {
  const same = form([size], ['press "Size list" 10 10\npick "medium"\npress "Next button" 210 10', done]);
  await same.go();
  assert.deepEqual(same.clicks(), [210]);
  assert.match(same.log.asked[1].text, /left “Size list” closed, it shows “medium” already; pressed “Next button”/);
  assert.doesNotMatch(same.log.asked[1].text, /picked/);
  // Another entry, one that only begins alike, and a list that doesn't tell: opened.
  for (const [control, entry] of [[size, "Large"], [{ ...size, selection: "Medium wide" }, "Medium"], [{ ...size, selection: undefined }, "Medium"], [{ ...size, editable: true }, "Medium"]]) {
    const r = form([control], [`press "Size list" 10 10\npick "${entry}"`, done]);
    await r.go();
    assert.deepEqual(r.clicks(), [10, 300], entry + " " + control.selection);
  }
  // Opened to be looked at.
  const look = form([size], ['press "Size list" 10 10', done, done]);
  await look.go();
  assert.deepEqual(look.clicks(), [10]);
  // A step before it changed what the list shows: what the app says now counts.
  const other = form([size, news], ['press "Newsletter tick box" 50 10 on\npress "Size list" 10 10\npick "Medium"', done]);
  const { tap } = other.tools.point;
  other.tools.point.tap = async (seen, p, o) => (p.x === 50 && (other.all[0].selection = "Small"), tap(seen, p, o));
  await other.go();
  assert.deepEqual(other.clicks(), [50, 10, 300]);
});
test("before a press that finishes, ticks and choices are held against what was wanted, and the difference is told once", async () => {
  const send = [press(210, "Send button")];
  // All as wanted: one answer, no word of it.
  const fine = form([size, news], ['press "Newsletter tick box" 50 10 on\npress "Size list" 10 10\npick "Large"\npress "Send button" 210 10', done]);
  await fine.go();
  assert.deepEqual(fine.clicks(), [50, 10, 300, 210]);
  // The box didn't take it, and the list kept its entry.
  for (const [stuck, words] of [["Newsletter", /“Newsletter” is off, and you wanted it on/], ["Size", /the list “Size” shows “Medium”, and you chose “Large”/]]) {
    const r = form([size, news], ['press "Newsletter tick box" 50 10 on\npress "Size list" 10 10\npick "Large"\npress "Send button" 210 10', send, done], { stuck: [stuck] });
    assert.equal((await r.go()).end, "done");
    assert.match(r.log.asked[1].text, words);
    // Said once: the second press goes through, and nothing counts as failed.
    assert.deepEqual(r.clicks(), [50, 10, 300, 210], stuck);
    assert.doesNotMatch(r.log.asked.map((a) => a.text).join("\n"), /failed twice/);
  }
  // Pressed without a word of what it shall be, and sent in the same answer.
  const flip = form([{ ...news, checked: true }], ['press "Newsletter tick box" 10 10\npress "Send button" 210 10', 'press "Newsletter tick box" 10 10 on\npress "Send button" 210 10', done]);
  await flip.go();
  assert.match(flip.log.asked[1].text, /“Newsletter” was on before your press and is off now/);
  assert.deepEqual(flip.clicks(), [10, 10, 210]);
  // An entry that is written out longer in the list than in the menu is the same.
  const long = form([size], ['press "Size list" 10 10\npick "Large"\npress "Send button" 210 10', done], { entry: (w) => w + " (42)" });
  await long.go();
  assert.deepEqual(long.clicks(), [10, 300, 210]);
});
test("a choice the request names and the form doesn't show is told before the press that finishes", async () => {
  const send = [press(210, "Send button")];
  const it = async (goal, controls) => {
    const r = form(controls, [send, send, done], { goal });
    assert.equal((await r.go()).end, "done");
    assert.equal(r.clicks().filter((x) => x === 210).length >= 1, true, goal);
    return /The app says: (.*?)\. Put right/.exec(r.log.asked[1].text)?.[1] ?? "";
  };
  assert.match(await it("order the shirt in large", [size]), /the list “Size” shows “Medium”, and the request speaks of “large”/);
  assert.match(await it("send it without the newsletter", [{ ...news, checked: true }]), /“Newsletter” is on, and the request says “send it without the newsletter”/);
  assert.match(await it("tick newsletter and send it", [news]), /“Newsletter” is off/);
  // It fits, it isn't named, two are named, or another list shows it.
  for (const [goal, controls] of [
    ["order the medium shirt", [size]], ["order the shirt", [size]], ["small or large, whatever is there", [size]],
    ["a large shirt", [size, { ...size, name: "Cut", selection: "Large" }]], ["send it without the newsletter", [news]],
    // The kind beside each number of a contact: one of the lists has no name.
    ["put in the new large one", [{ ...size, name: "Aled Griffin" }, { ...size, name: "", selection: "Large" }]],
    ["send the newsletter", [news]], ["enlarge it", [size]], ["send it without the newsletter", [{ ...news, checked: true, row: "Ada" }]],
  ]) assert.equal(await it(goal, controls), "", goal);
});
// A shop whose colour list puts the size back, unseen by the first check when "blind".
const shop = (answers, { goal = "order the shirt in large and olive", after = () => {}, before = [], press: hit = () => {}, controls = [size, { name: "Colour", role: "combobox", selection: "White", choices: ["White", "Olive", "Navy"] }] } = {}) => {
  const r = form(controls, answers, { goal });
  const words = [...before], orders = [];
  r.tools.reader.read = async () => ({ windows: [{ address: "0xa", text: [...words] }], controls: r.all.map((c) => ({ ...c, address: "0xa" })), unnamed: [] });
  const { tap } = r.tools.point;
  Object.assign(r.tools.point, {
    tap: async (seen, p, o) => {
      o?.keep?.({ x: 0, y: 0, w: 1, h: 1, scale: 1 });
      if (p.x === 210) orders.push(r.all.map((c) => c.selection ?? c.checked).join(" ")), after(r, words, orders.length);
      else hit(r, words, p.x);
      return tap(seen, p, o);
    },
    shot: async () => ({}), quiet: async () => false, risen: () => false, altered: () => false, says: async () => true, added: async () => "", shifted: async () => null,
  });
  return { ...r, orders, words };
};
const order = 'press "Place order button" 210 10';
const sizes = (to) => `press "Size list" 10 10\npick "${to}"`;
test("an order that went out wrong is not placed a second time, and the person hears what went out", async () => {
  const wrong = (r) => (r.all[0].selection = "Large");
  const r = shop([`press "Colour list" 50 10\npick "Olive"\n${order}`, order, `${sizes("Large")}\n${order}`, order, done]);
  await r.go();
  // It is told before the press, and pressed all the same: once.
  assert.match(r.log.asked[1].text, /the list “Size” shows “Medium”, and the request speaks of “large”/);
  assert.deepEqual(r.orders, ["Medium Olive"]);
  assert.match(r.log.asked[3].text, /“Place order button” went out already, with “Size” “Medium”\. Pressed again it makes a second one/);
  assert.doesNotMatch(r.log.asked.map((a) => a.text).join("\n"), /failed twice/);
  // The end says it, when the model doesn't.
  const s = shop([order, order, `${sizes("Large")}\npress "Colour list" 50 10\npick "Olive"\n${order}`, done]);
  const end = await s.go();
  assert.equal(s.orders.length, 1);
  assert.match(end.text, /^It is saved\. “Place order” went out once, with “Size” “Medium”, “Colour” “White”, not “Large”, “Olive”\. I didn’t send a second one\.$/);
  // It wants to again and again.
  const t = shop([order, order, `${sizes("Large")}\n${order}`, order, order, order, done]);
  const last = await t.go();
  assert.equal(t.orders.length, 1);
  assert.match(last.text, /“Place order” went out once, with “Size” “Medium”, not “Large”/);
  void wrong;
});
test("when the window says that another one went out, the model hears it, uses the way back, and doesn't call it right", async () => {
  const placed = `${sizes("Large")}\npress "Colour list" 50 10\npick "Olive"\n${order}`;
  const undo = { name: "Cancel order", role: "button", box: [80, 0, 36, 20] };
  // The first one goes out small, whatever the list showed.
  const it = async (answers, back) => {
    const r = shop(answers, {
      after: (r, words, n) => (words.splice(0, 9, n === 1 ? "Last order: Small, Olive" : "Last order: Large, Olive"), n === 1 && back && r.all.push({ ...undo })),
      press: (r, words, x) => x === 90 && (words.splice(0, 9, "Order cancelled"), r.all.splice(2)),
    });
    return { ...r, end: await r.go() };
  };
  const good = await it([placed, 'press "Cancel order button" 90 10', order, done], true);
  assert.match(good.log.asked[1].text, /the window says “Last order: Small, Olive” now, but the request wants “large”.*put it right with what the window offers for it: “Cancel order”/);
  assert.equal(good.orders.length, 2);
  assert.equal(good.end.text, "It is saved.");
  // It calls it done: asked once, and then the closing words say it.
  const lazy = await it([placed, done, done, done], true);
  assert.match(lazy.log.asked[2].text, /Not taken yet: "It is saved.*“Cancel order”/);
  assert.equal(lazy.end.text, "After “Place order” the window said “Last order: Small, Olive”, not “large”. It is saved.");
  assert.equal(lazy.orders.length, 1);
  // No way back, and it says so itself: taken at once.
  const said = [{ a: "done", text: "It went out as Small, not Large." }];
  const plain = await it([placed, said, done], false);
  assert.match(plain.log.asked[1].text, /Don't press “Place order button” again, that makes a second one/);
  assert.equal(plain.end.text, said[0].text);
  assert.equal(plain.log.asked.length, 2);
});
test("the end isn't taken when it leaves out what its own note says of what went out", async () => {
  const placed = `${sizes("Large")}\npress "Colour list" 50 10\npick "Olive"\n${order}`;
  const r = shop([placed, "# it shows Small now\ndone The large one is ordered.", "done It went out, but as Small."]);
  assert.equal((await r.go()).text, "It went out, but as Small.");
  assert.match(r.log.asked[2].text, /Your own note speaks of “small”, and the request wants “large”/);
});
test("a form that its button closed and that is opened again is not sent once more", async () => {
  const open = 'press "Assign button of Bram" 90 10', send = 'press "Confirm button" 210 10';
  const locker = { name: "Locker", role: "combobox", selection: "Locker 9", choices: ["Locker 9"] };
  const it = async (goal, answers) => {
    let left = null;
    const r = shop(answers, { goal, controls: [locker], before: ["4471 Bram", "4468 Ines"], after: (r) => (left = r.all.splice(0)), press: (r, w, x) => x !== 210 && left && r.all.push(...left.splice(0)) });
    Object.assign(r.tools.point, { risen: () => r.orders.length === 1, covers: () => true, altered: (a, b, p) => p?.x === 210 });
    await r.go();
    return r;
  };
  const r = await it("send parcel 4471 to locker 9", [`${open}\n${send}`, `${open}\n${send}`, done]);
  assert.equal(r.orders.length, 1);
  // Nothing came up over the button: the press closed what it stood in.
  assert.match(r.log.asked[1].text, /went through: its form closed, and nothing else came up/);
  assert.doesNotMatch(r.log.asked[1].text, /may have caught/);
  // Two of them are asked for.
  const both = await it("send parcels 4471 and 4468 to locker 9", [`press "Assign button of 4471" 90 10\n${send}`, `press "Assign button of 4468" 130 10\n${send}`, done]);
  assert.equal(both.orders.length, 2);
  assert.doesNotMatch(both.log.asked.map((a) => a.text).join("\n"), /went out/);
});
test("a second order goes out when it is another one, when the first was refused, and after the app's own way back", async () => {
  const placed = `press "Size list" 10 10\npick "Large"\npress "Colour list" 50 10\npick "Olive"\n${order}`;
  const two = shop([placed, `press "Size list" 10 10\npick "Small"\npress "Colour list" 50 10\npick "Navy"\n${order}`, done], { goal: "order the shirt in large and olive, and another one in small and navy" });
  await two.go();
  assert.deepEqual(two.orders, ["Large Olive", "Small Navy"]);
  assert.doesNotMatch(two.log.asked.map((a) => a.text).join("\n"), /went out/);
  // The app didn't take it.
  const no = shop([order, order, `${sizes("Large")}\n${order}`, done], { after: (r, words, n) => n === 1 && words.push("Please choose another size, Medium is sold out") });
  await no.go();
  assert.equal(no.orders.length, 2);
  // The very same, as often as the request says, and not once more.
  const same = shop([order, order, order, done, done], { goal: "order the medium white shirt two times" });
  await same.go();
  assert.equal(same.orders.length, 2);
  assert.match(same.log.asked[1].text, /wants the same more than once: so far 1 went out/);
  assert.match(same.log.asked[3].text, /was pressed already/);
  // It was taken back.
  for (const way of ["Undo button", "Cancel order button"]) {
    const back = shop([order, order, `press "${way}" 90 10`, `${sizes("Large")}\n${order}`, done]);
    await back.go();
    assert.equal(back.orders.length, 2, way);
    // The form isn't held against the request before that.
    assert.doesNotMatch(back.log.asked[3].text, /Not done/, way);
  }
});
test("a field that was emptied and a number that jumped back are told before the press that finishes", async () => {
  const name = { name: "Name", role: "textbox", editable: true, empty: true }, count = { name: "Quantity", role: "textbox", editable: true, number: true, now: "1" };
  const r = shop([`fill "Name field" 10 10 "Ada Reyes"\nfill "Quantity field" 50 10 "3"\n${order}`, order, done], { goal: "order 3 mugs for Ada Reyes", controls: [name, count] });
  await r.go();
  assert.match(r.log.asked[1].text, /the field “Name” is empty, and you typed "Ada Reyes"; “Quantity” is 1, and you typed 3/);
  assert.equal(r.orders.length, 1);
  // It has become a token beside the field.
  const s = shop([`fill "Name field" 10 10 "Ada Reyes"\n${order}`, done], { goal: "order mugs for Ada Reyes", controls: [name], before: ["Ada Reyes"] });
  await s.go();
  assert.doesNotMatch(s.log.asked[1].text, /is empty/);
  // Round buttons: another one is chosen than the request names.
  const pick = (selected) => ["Pickup", "Courier"].map((n) => ({ name: n, role: "radio", checked: n === selected }));
  const t = shop([order, order, done], { goal: "order it by courier", controls: pick("Pickup") });
  await t.go();
  assert.match(t.log.asked[1].text, /“Pickup” is chosen, and the request speaks of “Courier”/);
});
test("two people with the first name of the request are noticed, unless it says which one", () => {
  const { people, namesakes } = require("../live/see-loop");
  const rows = ["Garden", "Wheelbarrow · Nadia Farrow · Sat 20 Mar", "Extension ladder, 5 m · Nadia Petrescu · Fri 12 Mar", "Step ladder · Nadia Farrow · Sat 13 Mar"];
  const who = (request, texts = rows) => namesakes(request, people(request, texts)).map(([w, all]) => [w, ...all]);
  assert.deepEqual(who("give nadia another 2 weeks"), [["nadia", "Farrow", "Petrescu"]]);
  assert.deepEqual(who("Extend Nadia's ladder"), [["nadia", "Farrow", "Petrescu"]]);
  for (const said of ["give nadia farrow 2 weeks", "give nadia p. 2 weeks", "Farrow, Nadia: 2 weeks", "give the ladder 2 weeks"]) assert.deepEqual(who(said), [], said);
  assert.deepEqual(who("give nadia 2 weeks", rows.slice(0, 2)), []);
  assert.deepEqual(who("mail jan", ["Jan de Vries", "Jan van den Berg"]), [["jan", "de Vries", "van den Berg"]]);
  // No people: words of windows, days, sentences.
  assert.deepEqual(who("open the new sales file", ["New Folder", "New Window", "Open File", "Open Folder"]), []);
  assert.deepEqual(who("tell nadia", ["Nadia Fri", "Nadia Sat", "Nadia said Hello", "Nadia Farrow is here"]), []);
});
test("a question that leaves a clear part open comes back once, any other one goes to the person", async () => {
  for (const [text, times] of [
    ["The extension ladder or the step ladder? The SDS drill is still to be booked in, and I haven't touched it yet.", 1],
    ["Which Ann? I can't find the invoice, should I look in the other folder?", 1], ["Which one? I can do the rest as soon as you answer.", 1],
    ["Ann has two overdue invoices, 3 and 4. Which one? I haven't sent any yet.", 0], ["Nadia Farrow or Nadia Petrescu?", 0],
  ]) {
    const r = free({ answers: [[press(10, "Row")], [{ a: "ask", text }], [{ a: "ask", text }]] });
    assert.equal((await r.go()).text, text);
    assert.equal(r.log.asked.length, 2 + times, text);
  }
  // A part was done already: what is left open is what it asks about.
  const r = free({ answers: [[press(10, "Book in button")], [{ a: "ask", text: "I haven't touched the ladder yet. Which one?" }]] });
  assert.equal((await r.go()).end, "ask");
  assert.equal(r.log.asked.length, 2);
});
test("a question that only means it can't get at something is a giving up: one more try, then the better model", async () => {
  const it = async (answers, more = {}) => {
    const strong = [];
    const r = free({ answers, ...more });
    const { open } = r.tools.talk;
    r.tools.talk.open = (o) => (strong.push(!!o.strong), open(o));
    const end = await r.go();
    return { end, strong, asked: r.log.asked };
  };
  const row = [press(10, "Row")], ask = (text) => [{ a: "ask", text }], stop = "I can't open the price list from these windows, shall I stop?";
  const r = await it([row, ask(stop), ask(stop), [press(20, "Lists")], done]);
  assert.equal(r.end.text, done[0].text);
  assert.match(r.asked[2].text, /Not asked yet: .*Nothing in your question is for the person.*opened from those that are/);
  assert.match(r.asked[3].text, /The one before you stopped with: "I can't open the price list/);
  assert.deepEqual(r.strong, [false, true]);
  // Nothing was done before: the same.
  const none = await it([ask(stop), ask(stop), [press(20, "Lists")], done]);
  assert.deepEqual([none.end.text, none.strong.at(-1), none.asked.length], [done[0].text, true, 4]);
  // The try helps, or the better one can't do it either: then the person hears it.
  assert.deepEqual((await it([row, ask(stop), [press(20, "Lists")], done])).strong.includes(true), false);
  // Before a step of its own it gets one more try as well, and after one it is believed.
  const both = await it([row, ask(stop), ask(stop), ask(stop), ask(stop)]);
  assert.deepEqual([both.end.end, both.end.text, both.asked.length], ["ask", stop, 5]);
  assert.match(both.asked[4].text, /You did nothing yet to find a way/);
  assert.equal((await it([row, ask(stop), ask(stop), [press(20, "Lists")], ask(stop)])).asked.length, 5);
  const found = await it([row, ask(stop), ask(stop), ask(stop), [press(20, "Lists")], done]);
  assert.deepEqual([found.end.text, found.asked.length], [done[0].text, 6]);
  // Real questions go to the person at once.
  for (const text of ["Which date shall I enter for the return?", "Nadia Farrow or Nadia Petrescu?", "It costs 60, above your limit. Shall I order it all the same?"]) {
    const real = await it([row, ask(text)]);
    assert.deepEqual([real.end.text, real.asked.length, real.strong.includes(true)], [text, 2, false], text);
  }
  // One for a value before the first step: the better one looks too, and may ask the same.
  const date = "Which date shall I enter for the return?", early = await it([ask(date), ask(date), ask(date)]);
  assert.deepEqual([early.end.text, early.asked.length, early.strong.includes(true)], [date, 3, true]);
  const two = await it([ask("Nadia Farrow or Nadia Petrescu?"), ask("Nadia Farrow or Nadia Petrescu?")]);
  assert.deepEqual([two.end.end, two.asked.length, two.strong.includes(true)], ["ask", 2, false]);
});
test("an ending that doesn't fit what happened isn't taken, however it is put", async () => {
  const it = async (goal, answers, more = {}) => {
    const strong = [];
    const r = free({ answers });
    r.run.goal = goal;
    r.run.altering = false;
    Object.assign(r.run, more);
    const { open } = r.tools.talk;
    r.tools.talk.open = (o) => (strong.push(!!o.strong), open(o));
    const end = await r.go();
    return { text: end.text, strong: strong.includes(true), n: r.log.asked.length, asked: r.log.asked.map((a) => a.text) };
  };
  const say = (text) => [{ a: "done", text }], look = [press(10, "More menu")], work = [press(20, "Save button")];
  const honest = "The log holds no reference that is legible.";
  // Nothing was changed: one fresh look, then the better model, whatever the words are.
  const r = await it("enter the reference from the log", [look, say(honest), say(honest), work, say("Entered.")]);
  assert.match(r.asked[2], /Not taken yet: "The log holds.*asks for a change, and nothing was changed so far.*opened from those that are/);
  assert.deepEqual([r.text, r.strong, r.n], ["Entered.", true, 5]);
  // The better one is believed, after one more try when it did nothing itself.
  const both = await it("enter the reference from the log", [look, say(honest), say(honest), say(honest), say(honest)]);
  assert.deepEqual([both.text, both.strong, both.n], [honest, true, 5]);
  // The look was enough.
  assert.equal((await it("enter the reference from the log", [look, say(honest), work, say("Entered.")])).strong, false);
  // Done as asked, only a question or something to look at, or a condition: no extra question.
  for (const [goal, first] of [["save it", work], ["what is the total?", look], ["open the price list", look], ["can you tell me who is on duty", look], ["move the game to six if a court is free", look], ["give the ladder 2 more weeks", [press(10, "2 weeks")]]]) {
    const plain = await it(goal, [first, say("So it is.")]);
    assert.deepEqual([plain.n, plain.text], [2, "So it is."], goal);
  }
  assert.equal((await it("turn the light on", [look, say("The light is on already.")])).n, 2);
  // A press or a choice that nobody knows by its name may have been the change: believed.
  for (const [goal, first] of [["turn the light on", [press(10, "Porch")]], ["stop the podcast by itself in half an hour", [press(10, "30 min button")]], ["stop the podcast by itself in half an hour", [press(10, "Sleep timer button"), { a: "pick", what: "30 min" }]]]) {
    const odd = await it(goal, [first, say("It is set."), say("It is set.")]);
    assert.deepEqual([odd.n, odd.strong], [2, false], goal);
  }
  // Not when its own words say that it didn't get there.
  assert.equal((await it("turn the light on", [[press(10, "Porch")], say("The light can't be reached."), work, say("On.")])).n, 4);
  // A file that the request names was never opened.
  const file = await it("pay Ines what stands in rent.txt", [look, say("Nothing to pay."), work, say("Paid.")]);
  assert.match(file.asked[2], /names “rent.txt”, and it was never opened/);
  assert.equal((await it("pay Ines what stands in rent.txt", [[press(10, "rent.txt")], work, say("Paid.")])).n, 3);
  // Nor is its text for the person to tell then.
  const ask = await it("pay Ines what stands in rent.txt", [look, [{ a: "ask", text: "Can you give me the amount from rent.txt? What amount is it?" }], [press(10, "rent.txt")], work, say("Paid.")]);
  assert.deepEqual([ask.text, ask.n], ["Paid.", 5]);
  // A part is left, by its own words.
  const part = await it("enter all reports and save", [work, say("The first report is entered. The other reports were not reviewed."), work, say("All are entered.")]);
  assert.match(part.asked[2], /By your own words a part/);
  for (const fine of ["It is sent. The window doesn't confirm it.", "Saved, and not sent to anybody.", "The newsletter has no amount, so I did not add a row for it.", "I did not press it a second time."]) assert.equal((await it("save it", [work, say(fine)])).n, 2, fine);
  // A real question at the end is one.
  assert.equal((await it("book it for Ada", [look, say("Ada Kerr or Ada Lund?")])).n, 2);
});
test("I'm stopping here, with nothing finished, brings the better model at the first time", async () => {
  const r = free({ answers: [[press(10, "Row")], "The list can't be opened. I'm stopping here.", [press(20, "Lists")], done] });
  assert.equal((await r.go()).text, done[0].text);
  assert.match(r.log.asked[2].text, /The one before you stopped with: "The list can't be opened/);
  // One that stops because all is done is taken as an ending.
  const s = free({ answers: [[press(10, "Row")], "The window doesn't confirm it, so I stop here.", done] });
  assert.match((await s.go()).text, /so I stop here/);
  assert.equal(s.log.asked.length, 2);
});
test("the model hears once that a name fits two people, and does the rest before it asks", async () => {
  const rows = ["Ladder · Nadia Farrow", "Pole · Nadia Petrescu"];
  const r = free({
    answers: [[press(10, "Ladders")], [{ a: "ask", text: "Which Nadia? Also, I can't find the drill." }], [press(50, "Drill")], [{ a: "ask", text: "Nadia Farrow or Nadia Petrescu?" }]],
    things: { "10,10": { does: (s) => ((s.picture = 2), (s.rows = rows)) }, "50,10": { does: (s) => (s.picture = 3) } },
    reader: { read: async () => ({ windows: [{ text: r.state.rows ?? [] }], controls: [], unnamed: [] }) },
  });
  r.run.goal = "give nadia 2 more weeks and take the drill back";
  const out = await r.go();
  assert.deepEqual([out.end, out.text], ["ask", "Nadia Farrow or Nadia Petrescu?"]);
  const said = r.log.asked.map((a) => /More than one Nadia is here: “Nadia Farrow”, “Nadia Petrescu”\./.test(a.text));
  assert.equal(said.filter(Boolean).length, 1);
  assert.equal(said[0], false);
  assert.match(r.log.asked[2].text, /Not asked yet: .*If a part of the request is still open/);
  assert.equal(r.log.did.length, 2);
});
test("before one of two people of the same name gets a reply, the other one's is looked at, once", async () => {
  const it = async (goal, rows, answers) => {
    const r = free({
      answers: [...answers, done, done, done],
      things: Object.fromEntries([10, 30, 50, 70].map((x) => [`${x},10`, { does: (s) => void s.picture++ }])),
      reader: { read: async () => ({ windows: [{ text: rows }], controls: [], unnamed: [] }) },
    });
    r.run.goal = goal;
    await r.go();
    return { pressed: r.log.did.filter((d) => d[0] === "click").map((d) => d[1]), told: r.log.asked.map((q) => q.text).filter((t) => /only what “Nadia Farrow” has was opened\. Open first what “Nadia Petrescu” has/.test(t)).length };
  };
  const two = ["Ladder · Nadia Farrow", "Ladder · Nadia Petrescu"], goal = "answer nadia that thursday is fine", farrow = [press(10, "Nadia Farrow, Ladder row")], other = [press(30, "Nadia Petrescu, Ladder row")], reply = [press(50, "Reply button")];
  assert.deepEqual(await it(goal, two, [farrow, reply, other, reply]), { pressed: [10, 30, 50], told: 1 });
  // Pressed again it goes through, and nothing is said when both were opened or only one is there.
  assert.deepEqual(await it(goal, two, [farrow, reply, reply]), { pressed: [10, 50], told: 1 });
  assert.deepEqual(await it(goal, two, [farrow, other, reply]), { pressed: [10, 30, 50], told: 0 });
  assert.deepEqual(await it(goal, two.slice(0, 1), [farrow, reply]), { pressed: [10, 50], told: 0 });
  assert.deepEqual(await it("answer nadia farrow that thursday is fine", two, [farrow, reply]), { pressed: [10, 50], told: 0 });
});
test("Done, Apply and the like may be meant twice: told once, and then pressed", async () => {
  for (const [label, times] of [["Done button", 2], ["Pin", 2], ["Submit button", 1]]) {
    let shot = 0;
    const again = [press(30, label)];
    const r = free({ answers: [again, again, again, done, done, done] });
    const pressed = [];
    Object.assign(r.tools.point, {
      tap: async (seen, p, { keep } = {}) => (keep?.({ x: 0, y: 0, w: 100, h: 100, scale: 1, n: ++shot }), pressed.push(p.x), r.state.picture++, { ok: true }),
      shot: async () => ({}), quiet: async () => false, blank: () => false, covers: () => false, stayed: () => false, snap: async () => ({ pic: {} }),
      risen: () => false, altered: () => false, says: async () => true, added: async () => "", shifted: async () => null,
    });
    await r.go();
    assert.equal(pressed.length, times, label);
    assert.match(r.log.asked[2].text, new RegExp(`Not done: press "${label}".*was pressed already`), label);
  }
});
test("a cell is known by its place in the table, not by what stands in it", async () => {
  // Another step of the same answer wrote beside it.
  const it = async (what, placed, n = 1) => {
    let no = 0;
    const r = free({ answers: ['press "cell B2" 10 10\ntype "8"\n' + `press "${what}" 50 10`, done] });
    const { tap } = r.tools.point;
    Object.assign(r.tools.point, { tap: async (seen, p, o) => (p.x === 50 && !seen.fresh ? (no++, { ok: false, why: "row" }) : tap(seen, p, o)), placed: () => placed, snap: async () => ({ pic: {}, fresh: no >= n }) });
    await r.go();
    return r.log.did.filter((d) => d[0] === "click").map((d) => d[1]);
  };
  assert.deepEqual(await it("Reason cell D5", true), [10, 50]);
  assert.deepEqual(await it("start cell of the first row", true), [10, 50]);
  assert.deepEqual(await it("Reason cell D5", false), [10]);
  assert.deepEqual(await it("delete button of row 3", true), [10]);
  // Held back before: what is read there is its content, not another button.
  const r = free({ answers: [[press(10, "start cell of the first row")], [press(10, "start cell of the first row")], done] });
  let n = 0;
  const { tap } = r.tools.point;
  Object.assign(r.tools.point, { stands: async () => "09:30", tap: async (...a) => (n++ < 2 ? { ok: false, why: "looks" } : tap(...a)) });
  await r.go();
  assert.equal(r.log.did.length, 1);
});
// A press that changes something elsewhere in the window, or nothing at all.
const once = async (what, fits, { quiet = false, times = 1 } = {}) => {
  const r = free({ answers: [...Array(times).fill([press(30, what)]), done, done, done] });
  r.run.goal = what;
  Object.assign(r.tools.point, {
    tap: async (seen, p, { keep } = {}) => (keep?.({ x: 0, y: 0, w: 100, h: 100, scale: 1 }), r.log.did.push(["click", p.x]), quiet || r.state.picture++, { ok: true }),
    called: async (pic, p, w, signal, finishing, seen) => ((seen.text = fits ? w : ""), (seen.fits = fits), null),
    shot: async () => ({}), quiet: async () => quiet, blank: () => false, covers: () => false, stayed: () => false, snap: async () => ({ pic: {} }), risen: () => false, altered: () => !quiet, says: async () => true, added: async () => "", shifted: async () => null,
  });
  await r.go();
  return r;
};
test("a press is told as delivered only when the button was read there right before", async () => {
  for (const fits of [true, false]) {
    const r = await once("Send", fits);
    assert.equal(r.log.asked.some((q) => /delivered to the button/.test(q.text)), fits);
    assert.ok(r.log.asked.some((q) => /Don't press it again/.test(q.text)));
  }
});
test("without that and without a change a harmless button is pressed once more, one that sends never", async () => {
  const n = async (...a) => (await once(...a)).log.did.length;
  assert.equal(await n("Save", false, { quiet: true, times: 3 }), 2);
  assert.equal(await n("Send", false, { quiet: true, times: 3 }), 1);
  assert.equal(await n("Delete", false, { quiet: true, times: 3 }), 1);
  assert.equal(await n("Add", false, { quiet: true, times: 3 }), 1);
});
// A press after which the window is as it was right before: a notice may have caught it.
const lost = async (what, { answers, told = [], silent = true, now = {}, quiet = async () => silent } = {}) => {
  const r = free({ answers: answers ?? [[press(30, what)], done, done, done, done] });
  r.run.goal = what;
  const pic = { x: 0, y: 0, w: 100, h: 100, scale: 1, gray: new Uint8Array(1e4) };
  r.tools.reader.read = async () => ({ controls: typeof told === "function" ? told(r.log.did.length) : told });
  r.tools.sleep = (ms, v, o) => require("node:timers/promises").setTimeout(Math.min(ms, 5), v, o);
  Object.assign(r.tools.point, {
    tap: async (seen, p, { keep } = {}) => (keep?.(pic), r.log.did.push(["click", p.x]), r.state.picture++, { ok: true }),
    called: async (pic, p, w, signal, finishing, seen) => ((seen.text = w), (seen.fits = true), null),
    shot: async () => ({ ...pic, ...now }), quiet, blank: () => false, covers: () => false, stayed: () => false, snap: async () => ({ pic, bars: [], own: [0, 0, 100, 100] }), risen: () => false, altered: () => false, says: async () => true, added: async () => "", shifted: async () => null,
    turns: { part: (p) => p, overlay: () => null, back: () => false, sister: () => false, row: async () => null },
  });
  return { r, end: await r.go() };
};
test("a message that was only typed is not taken as sent, once", async () => {
  const run = async (goal, first) => {
    const r = free({ answers: [first, "done: It is sent.", "done: It is sent.", "done: It is sent."] });
    r.run.goal = goal;
    await r.go();
    return r.log.asked.filter((q) => /wants it sent, and so far you only typed/.test(q.text)).length;
  };
  const typed = 'fill "Note" 40 10 "at 19:30"';
  assert.equal(await run("post this note to the choir: at 19:30", typed), 1);
  assert.equal(await run("write a note and send it", typed + '\nkey "Tab"'), 1);
  assert.equal(await run("post this note to the choir: at 19:30", typed + '\npress "Post button" 30 10'), 0);
  assert.equal(await run("post this note to the choir: at 19:30", typed + '\nkey "Return"'), 0);
  assert.equal(await run("change the post title to Harvest", typed), 0);
});
test("a tip elsewhere is no sign that a press arrived, words about it are", async () => {
  const pic = { x: 0, y: 0, w: 100, h: 100, scale: 1, gray: new Uint8Array(1e4) };
  const run = async (added, focused) => {
    const r = free({ answers: ['key "Tab"', 'press "Post button" 30 10', 'press "Got it" 80 10', 'press "Post button" 30 10', done, done] });
    const posts = () => r.log.did.filter(([, x]) => x === 30).length;
    Object.assign(r.tools.point, {
      turns: { part: (p) => p, overlay: () => null, back: () => false, sister: () => false, row: async () => null },
      tap: async (seen, p, { keep } = {}) => (keep?.(pic), r.log.did.push(["click", p.x]), r.state.picture++, { ok: true }),
      snap: async () => ({ pic, bars: [], own: [0, 0, 100, 100] }), shot: async () => pic, quiet: async () => false, blank: () => false, reads: async () => true, took: async () => true, says: async () => true, added: async () => added, shifted: async () => null,
      risen: () => posts() === 1, covers: () => false, altered: () => false, stayed: () => false,
    });
    r.tools.reader.read = async () => ({ controls: [{ role: "button", name: "Post", focused: focused(posts()), box: [20, 0, 30, 20] }] });
    await r.go();
    return { posts: posts(), asked: r.log.asked[2].text };
  };
  // After Tab the button has the keyboard already.
  const tip = await run("Tip: notes can be pinned", () => true);
  assert.match(tip.asked, /nothing shows that the press reached the button/);
  assert.doesNotMatch(tip.asked, /delivered to the button/);
  assert.equal(tip.posts, 2);
  const told = await run("Thank you, your message was sent", () => true);
  assert.match(told.asked, /delivered to the button/);
  assert.equal(told.posts, 1);
  // It got the keyboard only with the press.
  assert.equal((await run("Tip: notes can be pinned", (n) => n > 0)).posts, 1);
});
test("that nothing is different after a press is no sign that it arrived", async () => {
  const send = await lost("Send button");
  assert.ok(send.r.log.asked.some((q) => /not certain that the press on “Send button” arrived/.test(q.text)));
  assert.ok(!send.r.log.asked.some((q) => /delivered to the button|reached the app/.test(q.text)));
  assert.equal(send.r.log.did.length, 1);
  assert.match(send.end.text, /uncertain/);
  // The button has the keyboard now, or the window shows something else.
  for (const how of [{ told: (n) => [{ role: "button", name: "Send", focused: n > 0, box: [20, 0, 30, 20] }] }, { silent: false }]) {
    const sure = await lost("Send button", how);
    assert.ok(sure.r.log.asked.some((q) => /delivered to the button/.test(q.text)));
    assert.doesNotMatch(sure.end.text, /uncertain/);
  }
});
test("a button that had the keyboard from the start and keeps it got the press, when nothing came up", async () => {
  const told = (focused) => (n) => [{ role: "button", name: "Send", focused: focused(n), box: [20, 0, 30, 20] }];
  const kept = await lost("Send button", { told: told(() => true) });
  assert.ok(kept.r.log.asked.some((q) => /delivered to the button/.test(q.text)));
  assert.ok(!kept.r.log.asked.some((q) => /not certain that the press/.test(q.text)));
  assert.doesNotMatch(kept.end.text, /uncertain/);
  assert.equal(kept.r.log.did.length, 1);
  // The keyboard went elsewhere with the press: something else may have been pressed.
  assert.match((await lost("Send button", { told: told((n) => n === 0) })).end.text, /uncertain/);
});
test("a field that lost its caret is no sign, and that it is uncertain is told first", async () => {
  const seen = [], { r, end } = await lost("Send button", { told: [{ role: "textbox", name: "Message", box: [0, 40, 90, 20] }], quiet: (...a) => (seen.push(a[4]), true) });
  assert.ok(seen.some((f) => f.some((q) => q.x === 45 && q.y === 50)));
  assert.match(end.text, /^It is uncertain whether “Send” went through/);
  assert.equal(r.log.did.length, 1);
});
test("a harmless press without a sign is made once more, one that sends isn't", async () => {
  const twice = (what) => ({ answers: [[press(30, what)], [press(30, what)], [press(30, what)], done, done, done] });
  assert.equal((await lost("Save button", twice("Save button"))).r.log.did.length, 2);
  assert.equal((await lost("Send button", twice("Send button"))).r.log.did.length, 1);
  // Called done without it: then the app presses it itself, once.
  const { r } = await lost("Save button", { answers: [[press(30, "Save button")], done, done, done] });
  assert.equal(r.log.did.length, 2);
  assert.equal(r.log.asked.filter((q) => /the computer pressed it once more just now/.test(q.text)).length, 1);
  assert.equal((await lost("Send button", { answers: [[press(30, "Send button")], done, done, done] })).r.log.did.length, 1);
});
test("Enter on a button that sends is a press of it, and none is made twice", async () => {
  const button = { role: "button", name: "Send", focused: true, box: [20, 0, 30, 20] }, field = { role: "textbox", name: "Message", focused: true, box: [0, 40, 90, 20] };
  const key = (...keys) => ({ a: "key", keys }), enters = (r) => r.log.did.filter((d) => d[0] === "key" && ["Return", "space"].includes(d[2])).length;
  const run = async (answers, focused) => (await lost("Send button", { answers: [...answers, done, done, done], told: [focused] })).r;
  // By key and then with the pointer, or by key both times.
  const one = await run([[key("Tab", "Return")], [press(30, "Send button")]], button);
  assert.equal(enters(one), 1);
  assert.equal(one.log.did.filter((d) => d[0] === "click").length, 0);
  assert.ok(one.log.asked.some((q) => /pressed “Send button”/.test(q.text)));
  assert.equal(enters(await run([[key("Tab", "Return")], [key("Return")], [key("space")]], button)), 1);
  // A typed blank is the same key, and Tab may stand in a step of its own.
  const typed = await run([[key("Tab"), { a: "type", text: " " }], [{ a: "type", text: " " }]], button);
  assert.equal(enters(typed), 1);
  assert.equal(typed.log.did.filter((d) => d[0] === "type").length, 0);
  assert.equal(enters(await run([[{ a: "fill", x: 10, y: 10, what: "Message", text: "Hi" }, key("Tab"), key("Return")], [key("Return")]], button)), 1);
  // In a field it is a key as any other.
  assert.equal(enters(await run([[key("Return")], [key("Return")]], field)), 2);
});
test("Tab and then Return on Send counts once, as a press of Send", async () => {
  const it = async (answers, goal) => {
    const sent = [];
    let text = "", at = 0;
    const all = () => [{ name: "Message", role: "textbox", empty: !text, focused: at === 0, box: [0, 0, 36, 20], address: "0xa" }, { name: "Send", role: "button", focused: at === 1, box: [200, 0, 36, 20], address: "0xa" }];
    const r = form(all(), [...answers, done, done, done], { goal });
    const put = () => text && (sent.push(text), (text = ""));
    r.tools.reader.read = async () => ({ windows: [{ address: "0xa", text: ["Choir", ...sent] }], controls: all(), unnamed: [] });
    const { tap } = r.tools.point, { type, send } = r.tools;
    Object.assign(r.tools.point, {
      tap: async (seen, p, o) => ((at = p.x > 100 ? 1 : 0), at && put(), tap(seen, p, o)),
      shot: async () => ({}), quiet: async () => false, risen: () => false, altered: () => false, says: async () => true, added: async () => "", shifted: async () => null, took: async () => true,
    });
    r.tools.type = async (target, t, signal) => ((text += t), type(target, t, signal));
    r.tools.send = async (...a) => {
      const keys = JSON.stringify(a);
      if (/"Tab/.test(keys.replace(/\\/g, ""))) at = 1;
      if (/Return/.test(keys)) put();
      return send?.(...a) ?? "ok";
    };
    await r.go();
    return { sent, asked: r.log.asked.map((a) => a.text).join("\n") };
  };
  const right = "Rehearsal starts at 19:30", tell = "tell the choir that rehearsal starts at 19:30";
  for (const go of ["key Tab Return", "key Tab\nkey Return"]) {
    const say = (t) => `fill "Message field" 10 10 "${t}"\n${go}`;
    const one = await it([say(right)], tell);
    assert.deepEqual(one.sent, [right], go);
    assert.match(one.asked, /pressed “Send button”/);
    assert.doesNotMatch(one.asked, /Return in “Message field” sent/);
    // Neither by key nor by the button once more, and two that are wanted both go out.
    assert.deepEqual((await it([say(right), say(right)], tell)).sent, [right], go);
    assert.deepEqual((await it([say(right), `fill "Message field" 10 10 "${right}"\npress "Send button" 210 10`], tell)).sent, [right], go);
    assert.deepEqual((await it([say("Bring water"), say("Wear black")], 'write to the choir "Bring water" and then a second message "Wear black"')).sent, ["Bring water", "Wear black"], go);
    // Counted by both, the second one would be taken for the third.
    const ok = await it([say("ok"), say("ok"), say("ok")], "send ok twice to the choir");
    assert.deepEqual(ok.sent, ["ok", "ok"], go);
    assert.match(ok.asked, /so far 1 went out/);
  }
});
test("record, update and pin are buttons only where the words name one", async () => {
  // A press on a deciding button is told as delivered.
  const told = async (label) => {
    const r = free({ answers: [[press(30, label)], done, done, done] });
    r.run.goal = label;
    Object.assign(r.tools.point, {
      tap: async (seen, p, { keep } = {}) => (keep?.({ x: 0, y: 0, w: 100, h: 100, scale: 1 }), r.state.picture++, { ok: true }),
      shot: async () => ({}), quiet: async () => false, blank: () => false, covers: () => false, stayed: () => false, snap: async () => ({ pic: {} }), risen: () => false, altered: () => true, says: async () => true, added: async () => "", shifted: async () => null,
    });
    await r.go();
    return r.log.asked.some((q) => /was delivered to the button/.test(q.text));
  };
  for (const label of ["Record", "Pin", "Unpin note", "Update button", "the blue Join button", "Apply", "Done", "the Done button"]) assert.equal(await told(label), true, label);
  for (const label of ["Record 12 link", "Pin code", "medical record", "Latest update", "Done cell of row 3", "Tuning done link", "D5"]) assert.equal(await told(label), false, label);
});
test("a cell that is still open for writing is closed before what keeps, sends or leaves", async () => {
  const it = async (answer, front = {}) => {
    const r = free({ answers: [answer, done, done, done] });
    if (front.class) r.tools.desktop.query = ((q) => async (...a) => { const got = await q(...a); return (Array.isArray(got) ? got : [got]).map((c) => Object.assign(c, front)) && got; })(r.tools.desktop.query);
    r.run.goal = "save it";
    await r.go();
    return r.log.did.map((d) => (d[0] === "click" ? "click " + d[1] : d[0] === "key" ? "key " + d.slice(1).filter(Boolean).join("+") : d[0] + " " + d[1]));
  };
  const cell = press(10, "Count cell of Peat pots", { times: 2 }), type = (text) => ({ a: "type", text }), save = press(90, "Save button");
  const one = (list) => list.filter((d) => d === "key Return").length;
  assert.deepEqual((await it([cell, type("95"), save])).slice(-3), ["type 95", "key Return", "click 90"]);
  assert.equal(one(await it([cell, type("95"), { a: "key", keys: ["ctrl+s"] }])), 1);
  // Called something else at the same place, or opened with a double click.
  assert.equal(one(await it([press(10, "Count cell of Peat pots"), { a: "fill", x: 12, y: 10, what: "Count", text: "95" }, save])), 1);
  assert.equal(one(await it([press(10, "Peat pots", { times: 2 }), type("95"), save])), 1);
  assert.equal(one(await it([press(10, "Count cell"), { a: "fill", x: 70, y: 10, what: "Name", text: "Ann" }, save])), 0);
  // Closed already, or nothing that keeps it, or no cell.
  for (const list of [[cell, type("95\n"), save], [cell, type("95"), { a: "key", keys: ["Tab"] }, save], [cell, type("95"), press(50, "cell B4")], [press(10, "Name field"), type("Ann"), save]]) {
    const did = await it(list);
    assert.ok(!did.slice(0, -1).some((d, i) => d === "key Return" && did[i + 1] === "click 90" && !/\n/.test(list[1].text ?? "")), JSON.stringify(did));
  }
  assert.equal(one(await it([cell, type("95"), save], { class: "chromium" })), 0);
});
test("a cell that is still open when it says done is closed, and looked at once more", async () => {
  for (const [text, times] of [["95", 1], ["95\n", 0]]) {
    const r = free({ answers: [[press(10, "Count cell of Peat pots"), { a: "type", text }], done, done, done] });
    await r.go();
    assert.equal(r.log.asked.filter((q) => /still open for writing, so it wasn't kept/.test(q.text)).length, times);
  }
  // Also when the button is looked for by its words.
  const r = free({ answers: [[press(10, "Count cell of Peat pots"), { a: "type", text: "95" }, { a: "pick", what: "Save" }], done, done] });
  r.tools.point.pick = async () => (r.log.did.push(["picked"]), { ok: true, at: { x: 90, y: 10 }, box: [0, 0, 9, 9], seen: { target: { address: "0xa" } } });
  await r.go();
  const did = r.log.did.map((d) => (d[0] === "key" ? d[2] : d[0]));
  assert.ok(did.indexOf("Return") >= 0 && did.indexOf("Return") < did.indexOf("picked"), String(did));
});
test("a toggle button is left as it is when it is in the wanted state already", async () => {
  for (const [pressed, wanted, presses] of [[true, "on", 0], [false, "off", 0], [true, "off", 1], [false, "on", 1]]) {
    const one = { name: "Wednesday", role: "button", box: [0, 0, 60, 20], pressed };
    const r = free({ answers: [`press "Wednesday button" 10 10 ${wanted}`, done, done], reader: { read: async () => ({ controls: [one], unnamed: [] }) } });
    await r.go();
    assert.equal(r.log.did.filter((d) => d[0] === "click").length, presses, `${pressed} ${wanted}`);
  }
});
test("a greyed out button is said to be one, once", async () => {
  const one = { name: "Merge", role: "button", box: [0, 0, 60, 20], disabled: true };
  const go = async (control) => {
    const r = free({ answers: [[press(10, "Merge button")], [press(10, "Merge button")], done, done], reader: { read: async () => ({ controls: [control], unnamed: [] }) } });
    r.tools.sleep = () => new Promise((f) => setTimeout(f, 5));
    await r.go();
    return r.log;
  };
  const log = await go(one);
  assert.match(log.asked[1].text, /“Merge button” is greyed out now/);
  assert.equal(log.did.filter((d) => d[0] === "click").length, 1);
  assert.equal((await go({ ...one, disabled: false })).did.filter((d) => d[0] === "click").length, 2);
  // Another control that the app places there is no answer about this one.
  assert.equal((await go({ ...one, name: "Split" })).did.filter((d) => d[0] === "click").length, 2);
});
test("refusing what nobody asked for is not held back", async () => {
  for (const [label, held] of [["Don't allow", 0], ["Block", 0], ["Not now, don’t subscribe", 0], ["Allow", 1]]) {
    const r = free({ answers: [[press(10, label)], done, done, done] });
    await r.go();
    assert.equal(r.log.asked.filter((q) => /the request says nothing of/.test(q.text)).length, held, label);
  }
});
test("figures for a date or a time begin in the first box of the field, and the app tells whether it holds them", async () => {
  const run = async (order, first, is, format = "date") => {
    const asked = [], control = { id: 7, name: "Date", role: "textbox", box: [0, 0, 60, 20], format, order };
    const r = free({ answers: [first, done, done], reader: { read: async () => ({ controls: [], unnamed: [], dates: [control] }), check: async (windows, checks) => (asked.push(...checks), [is(asked.length)]) } });
    r.tools.sleep = () => new Promise((f) => setTimeout(f, 5));
    await r.go();
    return { asked, did: r.log.did.filter(([k]) => ["key", "type", "typed"].includes(k)), note: r.log.asked[1].text };
  };
  const day = ["month", "day", "year"], at = (part, match = true) => (n) => ({ found: true, focused: true, part: n === 1 ? part : 0, match });
  const left = (r) => r.did.filter(([, , key]) => key === "Left").length;
  const fill = (text) => [{ a: "fill", x: 10, y: 10, what: "Date field", text }];
  // The press landed in the box of the day, or of the year.
  const good = await run(day, fill("12302026"), at(1));
  assert.equal(left(good), 1);
  assert.equal(good.did.some(([, , key]) => key === "a"), false);
  assert.equal(good.asked.at(-1).expect, "2026-12-30");
  assert.doesNotMatch(good.note, /doesn't show/);
  assert.equal(left(await run(day, fill("12/30/2026"), at(2))), 2);
  assert.equal(left(await run(day, fill("12302026"), at(0))), 0);
  // The app doesn't know which box it is: none is left out.
  assert.equal(left(await run(day, fill("12302026"), () => ({ found: true, focused: true, match: true }))), 2);
  assert.match((await run(day, fill("12302026"), at(1, false))).note, /doesn't show 2026-12-30/);
  // Pressed first and typed then.
  const time = await run(["hour", "minute", "half"], [press(10, "Starts field"), { a: "type", text: "1230PM" }], at(1), "time");
  assert.equal(left(time), 1);
  assert.equal(time.asked.at(-1).expect, "12:30");
  assert.equal((await run(["hour", "minute", "half"], fill("0105am"), at(0), "time")).asked.at(-1).expect, "01:05");
  // Not sure what it would hold: typed all the same, and nothing is claimed.
  const odd = await run(["hour", "minute", "half"], fill("1230"), at(1, false), "time");
  assert.equal(left(odd), 1);
  assert.doesNotMatch(odd.note, /doesn't show/);
  // An ordinary field, or the keyboard elsewhere: as before.
  assert.equal(left(await run(undefined, fill("12302026"), at(1), undefined)), 0);
  assert.equal(left(await run(day, fill("12302026"), () => ({ found: true, focused: false, part: 1 }))), 0);
});
test("a field that holds the text by the app's own word took it, whatever the picture shows", async () => {
  const run = async (is, first = [{ a: "fill", x: 10, y: 10, what: "To hour", text: "06" }]) => {
    const asked = [], control = { id: 7, name: "", role: "textbox", box: [0, 0, 60, 20] };
    const r = free({ answers: [first, done, done], reader: { read: async () => ({ controls: [control], unnamed: [{ ...control, id: 8, box: [0, 0, 400, 300] }] }), check: async (windows, checks) => (asked.push(...checks), [is]) } });
    r.tools.sleep = () => new Promise((f) => setTimeout(f, 5));
    r.tools.point.took = async () => false;
    r.tools.point.snap = async () => ({ pic: {} });
    await r.go();
    return { asked, note: /took nothing of/.test(r.log.asked[1].text) };
  };
  const kept = await run({ found: true, focused: true, match: true });
  assert.equal(kept.note, false);
  assert.deepEqual([kept.asked[0].id, kept.asked[0].expect], [7, "06"]);
  assert.equal((await run({ found: true, focused: true, match: false, like: true })).note, false);
  assert.equal((await run({ found: true, focused: true, match: false, unsettled: true })).note, false);
  assert.equal((await run({ found: true, focused: true, match: true }, [{ a: "fill", x: 10, y: 10, what: "To hour", text: "06\n" }])).asked[0].expect, "06");
  // Another text, or the keyboard elsewhere: then the text went there.
  assert.equal((await run({ found: true, focused: true, match: false })).note, true);
  assert.equal((await run({ found: true, focused: false, match: true })).note, true);
  assert.equal((await run(undefined)).note, true);
  // Pressed first and typed then.
  const typed = [press(10, "To hour field"), { a: "type", text: "06" }];
  assert.equal((await run({ found: true, focused: true, match: true }, typed)).note, false);
  assert.equal((await run({ found: true, focused: true, match: false }, typed)).note, true);
});
test("before the button that finishes, a field that holds the text by the app's own word isn't doubted", async () => {
  const run = async (is, reads = false) => {
    const checks = [], control = { id: 7, name: "", role: "textbox", box: [0, 0, 60, 20] };
    const reader = { read: async () => ({ controls: [control], unnamed: [] }), check: async (windows, all) => (checks.push(...all), [is]) };
    const r = free({ answers: [[{ a: "fill", x: 10, y: 10, what: "Hour", text: "06" }, press(90, "Keep button")], done, done], ...(is !== null && { reader }) });
    r.tools.sleep = () => new Promise((f) => setTimeout(f, 5));
    Object.assign(r.tools.point, { took: async () => true, reads: async () => reads, snap: async () => ({ pic: {} }) });
    await r.go();
    return { checks, note: /first look whether “Hour” took what you typed/.test(r.log.asked[1].text) };
  };
  // Also when the keyboard is in the next field by then.
  assert.equal((await run({ found: true, focused: false, match: true })).note, false);
  assert.equal((await run({ found: true, focused: true, match: false, unsettled: true })).note, false);
  // Another text, no such field, no word from the app, no reader: as before.
  for (const is of [{ found: true, focused: false, match: false }, { found: false }, undefined, null]) assert.equal((await run(is)).note, true, JSON.stringify(is));
  // The picture shows it: the app isn't asked.
  const seen = await run({ found: true, focused: false, match: false }, true);
  assert.deepEqual([seen.note, seen.checks.length], [false, 0]);
});
test("a field that took nothing is called switched off only when the app says so", async () => {
  for (const [control, right, wrong] of [[{ name: "Start", role: "textbox", box: [0, 0, 60, 20], disabled: true }, /it is switched off, and/, /made of parts/], [{ name: "Start", role: "textbox", box: [0, 0, 60, 20] }, /made of parts, such as day, month and year/, /it is switched off, and/]]) {
    const r = free({ answers: [[{ a: "fill", x: 10, y: 10, what: "Start", text: "09:30" }], done, done], reader: { read: async () => ({ controls: [control], unnamed: [] }) } });
    r.tools.sleep = () => new Promise((f) => setTimeout(f, 5));
    r.tools.point.took = async () => false;
    r.tools.point.snap = async () => ({ pic: {} });
    await r.go();
    assert.match(r.log.asked[1].text, right);
    assert.doesNotMatch(r.log.asked[1].text, wrong);
  }
});
test("text that was just typed beside a button doesn't hold back the press on it", async () => {
  for (const [y, presses] of [[10, 1], [200, 0]]) {
    const r = free({ answers: [[{ a: "fill", x: 10, y, what: "Tag", text: "a long tag" }, press(90, "Add button")], done, done] });
    const { tap } = r.tools.point;
    Object.assign(r.tools.point, { reads: async () => true, says: async () => true, tap: async (seen, p, o = {}) => (p.x === 90 && !o.sure ? { ok: false, why: "row" } : tap(seen, p, o)) });
    await r.go();
    assert.equal(r.log.did.filter((d) => d[0] === "click" && d[1] === 90).length, presses, String(y));
  }
});
test("what the line before has just pressed is not looked for again by its words", async () => {
  for (const [first, second, picks] of [["Export menu entry", "Export", 0], ["File menu", "Export", 1], ["Next", "Next", 1]]) {
    let n = 0;
    const r = free({ answers: [[press(10, first), { a: "pick", what: second }], done, done] });
    r.tools.point.pick = async () => (n++, { ok: true, at: { x: 30, y: 10 }, box: [0, 0, 9, 9], seen: { target: { address: "0xa" } } });
    await r.go();
    assert.equal(n, picks, first);
    if (!picks) assert.match(r.log.asked[1].text, /was pressed a moment ago, by the line before this one/);
  }
});
// A chat: Return in its field sends, and so does the button beside it.
// A form that Return sends: it empties its fields and says nothing.
const signup = (answers, { empties = true, says = "", name = "E-mail" } = {}) => {
  const sent = [], now = ["", ""];
  let keys = 0;
  let at = 0;
  const fields = () => ["Name", name].map((n, i) => ({ name: n, role: "textbox", empty: !now[i], focused: i === at, box: [i * 100, 0, 36, 20], address: "0xa" }));
  const r = form(fields(), answers, { goal: "sign Ada up for the newsletter with ada@club.example" });
  r.tools.reader.read = async () => ({ windows: [{ address: "0xa", text: ["Newsletter", ...(sent.length && says ? [says] : [])] }], controls: fields(), unnamed: [] });
  const { tap } = r.tools.point, { type, send } = r.tools;
  const enter = () => now[1] && (sent.push(now.join(" ")), empties && now.fill(""));
  Object.assign(r.tools.point, {
    tap: async (seen, p, o) => ((at = p.x >= 100 ? 1 : 0), tap(seen, p, o)),
    shot: async () => ({}), quiet: async () => false, risen: () => false, altered: () => false, says: async () => true, added: async () => "", shifted: async () => null, took: async () => true,
  });
  r.tools.type = async (target, t, signal) => ((now[at] = t), type(target, t, signal));
  r.tools.send = async (...a) => (/Return/.test(JSON.stringify(a)) && (keys++, enter()), send?.(...a) ?? "ok");
  return r.go().then((end) => ({ end, sent, keys, asked: r.log.asked.map((a) => a.text).join("\n") }));
};
test("a form that Return has sent and emptied is told as taken, and only then", async () => {
  const fill = 'fill "Name" 10 10 "Ada"\nfill "E-mail" 110 10 "ada@club.example"\n', note = /Return in “E-mail” was taken: the field held "ada@club.example" and is empty since/g;
  for (const enter of ['type "\\n"', "key Return"]) {
    const { sent, asked } = await signup([fill + enter, done, done]);
    assert.equal(sent.length, 1, enter);
    assert.equal(asked.match(note)?.length, 1, enter);
    assert.doesNotMatch(asked, /did not arrive/);
  }
  // It still stands there: nothing is claimed.
  assert.doesNotMatch((await signup([fill + "key Return", done, done], { empties: false })).asked, /was taken/);
  // Nothing is held back: another one with the same address may be wanted.
  assert.equal((await signup([fill + "key Return", fill + "key Return", done, done])).sent.length, 2);
  // Return once more, for a question that came up, or on a button after Tab, always gets through.
  for (const more of ["key Return", "key Tab\nkey Return"]) for (const first of ["ada@club.example\"\nkey Return", 'ada@club.example\\n"']) {
    const { asked, keys } = await signup([`fill "Name" 10 10 "Ada"\nfill "E-mail" 110 10 "${first}`, more, done, done]);
    assert.equal(keys, 2, more + first);
    assert.doesNotMatch(asked, /Return was not pressed/);
  }
  // A search field that empties itself sent nothing.
  assert.doesNotMatch((await signup(['fill "Search members" 110 10 "ada"\nkey Return', done, done], { name: "Search members" })).asked, /was taken/);
});
const chat = (answers, { goal = "tell the choir that rehearsal starts at 19:30", takes = true, tells = true, to = null, keeps = false, took = null, misses = 0 } = {}) => {
  const sent = [];
  let text = "";
  const field = { name: "Message", role: "textbox", empty: true, focused: true, box: [0, 0, 36, 20] };
  const r = form([field, { name: "Send", role: "button", box: [200, 0, 36, 20] }], answers, { goal });
  const put = () => text && (sent.push(text), keeps || (text = ""));
  r.tools.reader.read = async () => (tells ? { windows: [{ address: "0xa", text: to ? sent.slice(-1).map((t) => `To ${to.sent[sent.length - 1]}: ${t}`) : ["Choir", ...sent] }], controls: [...(to ? [{ name: "To", role: "combobox", selection: "Choir", choices: ["Kitchen", "Choir", "Office"], box: [400, 0, 36, 20], address: "0xa" }, ...(sent.length ? [{ name: "Unsend", role: "button", box: [300, 0, 36, 20], address: "0xa" }] : [])] : []), { ...field, empty: !text, address: "0xa" }, { name: "Send", role: "button", box: [200, 0, 36, 20], address: "0xa" }], unnamed: [] } : null);
  const { tap } = r.tools.point;
  Object.assign(r.tools.point, {
    tap: async (seen, p, o) => (p.x === 210 && put(), tap(seen, p, o)),
    shot: async () => ({}), quiet: async () => false, risen: () => false, altered: () => false, says: async () => true, added: async () => "", shifted: async () => null, took: took ?? (async () => true),
    ...(took && { proven: async () => ({ ok: false }), snap: async () => ({ pic: {}, own: [0, 0, 400, 300], bars: [] }) }),
  });
  const { type } = r.tools;
  r.tools.type = async (target, t, signal) => (misses-- > 0 || (text += t), type(target, t, signal));
  const { send } = r.tools;
  r.tools.send = async (...a) => {
    const keys = JSON.stringify(a);
    if (/"a"/.test(keys) && /CTRL/i.test(keys)) text = "";
    if (/Return/.test(keys) && takes) put();
    return send?.(...a) ?? "ok";
  };
  return { ...r, sent };
};
test("a message that Return has sent is not sent once more by the button or by Return", async () => {
  const say = (t, end = "\\n") => `fill "Message field" 10 10 "${t}${end}"`, button = 'press "Send button" 210 10';
  const right = "Rehearsal starts at 19:30", wrong = "Rehearsal starts at 18:30";
  const it = async (answers, more) => {
    const r = chat([...answers, done], more);
    const end = await r.go();
    return { sent: r.sent, asked: r.log.asked.map((a) => a.text).join("\n"), end };
  };
  assert.deepEqual((await it([say(right)])).sent, [right]);
  const two = await it([say(right), say(right)]);
  assert.deepEqual(two.sent, [right]);
  assert.match(two.asked, /The message .{1,3}Rehearsal starts at 19:30.{1,3} went out already/);
  assert.deepEqual((await it([say(right), `${say(right, "")}\n${button}`])).sent, [right]);
  assert.deepEqual((await it([`${say(right, "")}\nkey Return`, say(right)])).sent, [right]);
  // Typed where the caret still stands, without a press on the field.
  assert.deepEqual((await it([say(right), `type "${right}"\nkey Return`])).sent, [right]);
  assert.deepEqual((await it([say(right), `${say(right, "")}\npress "Message field" 10 10\nkey Return`])).sent, [right]);
  assert.deepEqual((await it([say(right), `type "${right}\\n"`])).sent, [right]);
  // Return typed by itself, behind a field that was filled in before.
  const apart = 'fill "Message field" 10 10 "Rehearsal starts at 19:30"\ntype "\\n"';
  assert.equal((await it([apart, apart])).sent.length, 1);
  // The model hears that it went out, and nothing that makes it type once more.
  const empty = async (seen, at, signal, text, before) => (before ? "only" : false);
  const heard = await it([say(right)], { took: empty });
  assert.match(heard.asked, /Return in “Message field” sent the message .{1,3}Rehearsal starts at 19:30.{1,3}\. Don't send it again/);
  assert.doesNotMatch(heard.asked, /took nothing|did not arrive/);
  // The app tells nothing of its fields: the picture shows that this one had the text and lost it.
  assert.deepEqual((await it([say(right), say(right)], { tells: false, took: empty })).sent, [right]);
  // The whole window looks different, not only the field: nobody knows where the text went.
  assert.equal((await it([say(right), say(right)], { tells: false, took: async (seen, at, signal, text, before) => !!before })).sent.length, 2);
  // The field has moved, and the text went nowhere: no Return, no claim, and then the right way.
  const moved = await it([say(right), say(right)], { misses: 1 });
  assert.deepEqual((await it([`key Tab\n${say(right)}`, say(right)], { misses: 1 })).sent, [right]);
  assert.deepEqual(moved.sent, [right]);
  assert.match(moved.asked, /the field “Message field” is empty, so "Rehearsal starts at 19:30" is not in it, and Return was not pressed/);
  // Two different ones both go out.
  assert.deepEqual((await it([`${say("Bring water")}\n${say("Wear boots")}`], { goal: 'write "Bring water" and then "Wear boots"' })).sent, ["Bring water", "Wear boots"]);
  // Nothing ever arrived in it.
  assert.match((await it([say(right)], { tells: false, took: async () => false })).asked, /took nothing of/);
  // The field keeps the text. The window shows the message, or Return does nothing and the button is left.
  assert.deepEqual((await it([say(right), say(right)], { keeps: true })).sent, [right]);
  const still = await it([say(right), say(right), button], { takes: false });
  assert.deepEqual(still.sent, [right]);
  assert.match(still.asked, /Return was pressed in “Message field” with this very text already. If a button there sends it, press that/);
  // The same twice is what is wanted, and not three times.
  const ok = await it([say("ok"), say("ok"), say("ok")], { goal: "send ok twice to the choir" });
  assert.deepEqual(ok.sent, ["ok", "ok"]);
  assert.match(ok.asked, /wants the same more than once: so far 1 went out/);
  // A second one with the right time leaves the wrong one standing.
  assert.deepEqual((await it([say(wrong), say(right)])).sent, [wrong]);
  // Return made a new line there: the button is what sends.
  assert.equal((await it([say(right), button], { takes: false })).sent.length, 1);
  // Two that are wanted both go out.
  assert.deepEqual((await it([say("Bring water"), say("Wear black")], { goal: 'write to the choir "Bring water" and then a second message "Wear black"' })).sent, ["Bring water", "Wear black"]);
  // It went to another one: told with the way back, and then it may go out again.
  const other = await it([say(right), `press "Unsend button" 310 10\n${say(right)}`], { to: { sent: ["Kitchen", "Choir"] } });
  assert.match(other.asked, /went out, and the window says “To Kitchen: Rehearsal starts at 19:30” now, but the request wants “choir”.*“Unsend”.*may be sent again/);
  assert.equal(other.sent.length, 2);
  assert.match((await it([say(right), done, done], { to: { sent: ["Kitchen"] } })).end.text, /^After “Send” the window said “To Kitchen: .*not “choir”/);
  // An app that tells nothing: nobody knows whether it went out, so nothing is held back.
  assert.equal((await it([say(right), say(right)], { tells: false })).sent.length, 2);
});
test("a file that is on the disk is called saved, and only then", async (t) => {
  const { settledSave } = require("../live/see-loop"), it = (s) => settledSave(s, "budget.ods");
  assert.equal(it("The costs are emptied. I pressed Ctrl+S, but the window shows no confirmation that the file was saved; please check."), "The costs are emptied. I pressed Ctrl+S. budget.ods is saved.");
  assert.equal(it("Lamp is 61 now. The save is still in progress, so it is not yet confirmed."), "Lamp is 61 now. budget.ods is saved.");
  assert.equal(it("Lamp is 61 now, and I saved the file."), "Lamp is 61 now, and I saved the file.");
  assert.equal(it("Sorted by town and saved. The Total row was left out, and the file shows the save in progress."), "Sorted by town and saved. The Total row was left out.");
  assert.equal(it("The fee is 50, and the file is saved. The window shows no unsaved-changes mark, so the save appears to have gone through."), "The fee is 50, and the file is saved.");
  assert.equal(it("I pressed Save, but the window doesn't confirm it, and Total was left out."), "I pressed Save. Total was left out. budget.ods is saved.");
  assert.equal(it("The window doesn't confirm the save. Lamp is 61."), "Lamp is 61. budget.ods is saved.");
  assert.equal(it("I pressed Ctrl+S, and no dialog appeared, so the file should be saved as budget.ods."), "I pressed Ctrl+S, and no dialog appeared. budget.ods is saved.");
  assert.equal(it('I pressed Ctrl+S. The window shows "Save document", so the save may still be finishing; I did not see a confirmation.'), 'I pressed Ctrl+S. The window shows "Save document". budget.ods is saved.');
  assert.equal(it("Three are gone and I pressed Save. The status bar shows the save in progress, and the file is .ods, so no format dialog was expected."), "Three are gone and I pressed Save. The file is .ods, so no format dialog was expected. budget.ods is saved.");
  assert.equal(it("I left Lamp out because the note doesn't confirm its price. The file is saved."), "I left Lamp out because the note doesn't confirm its price. The file is saved.");
  assert.equal(it("Lamp is 61 now. Tape is not in the list."), "Lamp is 61 now. Tape is not in the list.");
  assert.equal(it("Lamp is 61. I didn't save the file, since you didn't ask for that."), "Lamp is 61. I didn't save the file, since you didn't ask for that.");
  assert.equal(settledSave("I pressed Save, but nothing confirms it.", null), "I pressed Save, but nothing confirms it.");
  const fs = require("node:fs"), dir = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "saved-")), file = dir + "/budget.ods", { brought } = require("../live/plain-open");
  t.after(() => (brought.clear(), fs.rmSync(dir, { recursive: true, force: true })));
  brought.set("0xa", file);
  const run = async (more = [], { writes = true, lock = true } = {}) => {
    fs.writeFileSync(file, "old");
    fs.utimesSync(file, 1, 1);
    fs.rmSync(dir + "/.~lock.budget.ods#", { force: true });
    if (lock) fs.writeFileSync(dir + "/.~lock.budget.ods#", "");
    const r = free({ answers: [[press(10, "Lamp cell B6"), { a: "type", text: "61\n" }, { a: "key", keys: ["ctrl+s"] }, ...more], ...Array(5).fill([{ a: "done", text: "Lamp is 61. The window doesn't confirm the save." }])] });
    for (const c of await r.tools.desktop.query("clients")) if (c.address === "0xa") Object.assign(c, { class: "libreoffice-calc", title: "budget.ods — LibreOffice Calc" });
    const { send } = r.tools;
    r.tools.send = async (s, ...rest) => (writes && /key = "s"/.test(s) && fs.writeFileSync(file, "new"), send(s, ...rest));
    return (await r.go()).text;
  };
  assert.equal(await run(), "Lamp is 61. budget.ods is saved.");
  // Entered and not saved: said, unless the answer does so itself.
  const left = async (text, title = "budget.ods — LibreOffice Calc") => {
    const r = free({ answers: [[press(10, "Cell A7"), { a: "type", text: "Phone\t45\n" }], ...Array(5).fill([{ a: "done", text }])] });
    for (const c of await r.tools.desktop.query("clients")) if (c.address === "0xa") Object.assign(c, { class: "libreoffice-calc", title });
    return (await r.go()).text;
  };
  assert.equal(await left("Phone, 45 is in row 7"), "Phone, 45 is in row 7. budget.ods is not saved yet.");
  assert.equal(await left("Phone, 45 is in row 7. I didn't save the file."), "Phone, 45 is in row 7. I didn't save the file.");
  assert.equal(await left("Phone, 45 is in row 7.", "Untitled 1 — LibreOffice Calc"), "Phone, 45 is in row 7.");
  // Not written, closed or never open here, or changed again after it.
  for (const text of [await run([], { writes: false }), await run([], { lock: false }), await run([press(10, "Sort button")])]) assert.match(text, /doesn't confirm the save/);
});
test("Enter alone in a cell that is to be emptied is told, once", async () => {
  const cell = press(10, "Cost cell of Paint"), enter = { a: "type", text: "\n" }, all = [cell, enter, { a: "key", keys: ["ctrl+s"] }];
  const it = async (goal, answers, front = { class: "libreoffice-calc", title: "Plan.ods — LibreOffice Calc" }) => {
    const r = free({ answers });
    r.run.goal = goal;
    for (const c of await r.tools.desktop.query("clients")) if (c.address === "0xa") Object.assign(c, front);
    await r.go();
    return { keys: r.log.did.filter((d) => d[0] === "key").map((d) => d.slice(1).filter(Boolean).join("+")).join(" "), told: r.log.asked[1]?.text ?? "" };
  };
  const clear = "Empty the cost of Paint, then save it", note = /Enter alone empties no cell: “Cost cell of Paint” still holds what it held/;
  // Nothing is saved before the cell is empty.
  const once = await it(clear, [all, done, done, done]);
  assert.match(once.told, note);
  assert.equal(once.keys, "");
  // Asked for again it is pressed.
  assert.match((await it(clear, [all, all, done, done, done])).keys, /^Return (?:CTRL|ctrl)\+s/);
  // Not with other requests, and not with a text or in another app.
  assert.doesNotMatch((await it("Set the cost of Lamp to 61", [all, done, done, done])).told, note);
  assert.doesNotMatch((await it(clear, [[cell, { a: "type", text: "\n8\n" }], done, done, done])).told, note);
  assert.doesNotMatch((await it(clear, [all, done, done, done], { class: "google-chrome", title: "Plan" })).told, note);
});
test("in LibreOffice Calc an entry stays as it was typed, and nothing else is touched", async () => {
  const it = async (answer, front = { class: "libreoffice-calc", title: "Plan.ods — LibreOffice Calc" }) => {
    const r = free({ answers: [answer, done, done, done] });
    for (const c of r.tools.desktop && (await r.tools.desktop.query("clients"))) if (c.address === "0xa") Object.assign(c, front);
    await r.go();
    return r.log.did.filter((d) => ["key", "type", "click"].includes(d[0])).map((d) => (d[0] === "key" ? d.slice(1).filter(Boolean).join("+") : d[0] === "click" ? "click" : `"${d[1]}"`)).join(" ");
  };
  const cell = press(10, "Driver cell B4"), type = (text) => ({ a: "type", text }), key = (...keys) => ({ a: "key", keys });
  // What the sheet adds is taken away before Enter or Tab keeps it.
  assert.match(await it([cell, type("Jo\tBlue\n\nMart\n")]), /^click "Jo" Delete Tab "Blue" Delete Return Return "Mart" Delete Return/);
  assert.match(await it([cell, type("Jo"), key("Tab"), type("Blue"), key("Down"), type("Al\n")]), /^click "Jo" Delete Tab "Blue" Delete Down "Al" Delete Return/);
  // In a cell that was opened, text may stand behind the caret.
  for (const open of [[press(10, "Driver cell B4", { times: 2 })], [cell, key("F2")]]) assert.match(await it([...open, type("x"), key("Return"), type("Al\n")]), /"x" Return "Al" Delete Return/);
  // Two presses in a row open it too.
  assert.match(await it([cell, cell, type("Jo\n")]), /^click click Escape "Jo" Delete Return/);
  // ctrl+a would mark the whole table.
  assert.match(await it([cell, { a: "fill", x: 10, y: 10, what: "Driver cell B4", text: "Jo\n" }]), /^click click Escape "Jo" Delete Return/);
  assert.match(await it([{ a: "fill", x: 10, y: 10, what: "Driver cell B4", text: "" }]), /^click Escape Delete/);
  assert.match(await it([{ a: "fill", x: 10, y: 10, what: "Find field", text: "Jo" }]), /^click CTRL\+a "Jo"(?! Delete)/);
  // An entry closed by the app itself leaves the caret where it was.
  assert.match(await it([cell, type("Jo"), key("ctrl+s"), type("\tBlue\n")]), /^click "Jo" Delete Tab SHIFT\+Tab (?:CTRL|ctrl)\+s Tab "Blue" Delete Return/);
  // Keys that come while it saves would be lost.
  const waits = async (...steps) => { const slept = [], r = free({ answers: [steps, done, done], sleep: async (ms) => void slept.push(ms) }); for (const c of await r.tools.desktop.query("clients")) if (c.address === "0xa") Object.assign(c, { class: "libreoffice-calc", title: "Plan.ods — LibreOffice Calc" }); await r.go(); return slept.some((ms) => ms > 400 && ms <= 500); };
  assert.equal(await waits(cell, type("Jo\n"), key("ctrl+s"), type("Al\n")), true);
  assert.equal(await waits(cell, type("Jo\n"), type("Al\n"), key("ctrl+s")), false);
  // Everywhere else as before.
  const other = await it([cell, type("Jo\tBlue\n")], { class: "gnumeric" });
  assert.doesNotMatch(other, /Delete|Escape/);
});
test("in LibreOffice Calc the written cells are read back, and one that holds something else is written again", async () => {
  const it = async (answer, replies, front = { class: "libreoffice-calc", title: "Plan.ods — LibreOffice Calc" }) => {
    const asked = [];
    const r = free({ answers: [answer, done, done, done], sleep: async () => {} });
    for (const c of await r.tools.desktop.query("clients")) if (c.address === "0xa") Object.assign(c, front);
    r.tools.reader.cells = async (_, o) => (asked.push(o), replies[Math.min(asked.length, replies.length) - 1]);
    await r.go();
    return { asked, news: r.log.asked.map((a) => a.text).join("\n"), did: r.log.did.filter((d) => ["key", "type"].includes(d[0])).map((d) => (d[0] === "key" ? d.slice(1).filter(Boolean).join("+") : `"${d[1]}"`)).join(" ") };
  };
  const cell = press(10, "Driver cell B4"), type = (text) => ({ a: "type", text });
  const holds = (rows, near = [[], []], caret = true) => ({ first: "B4", rows, near, caret });
  const text = "Jo\t08:00\nAl\t09:00\n", good = [["Jo", "08:00"], ["Al", "09:00"]];
  // All there: which cell it is, one look after it, and nothing more pressed.
  const fine = await it([cell, type(text)], [holds(good)]);
  assert.deepEqual(fine.asked.map(({ at, rows, wide, end }) => [at, rows, wide, end]), [[[10, 10], 1, 1, [0, 0]], ["B4", 2, 2, [2, 0]]]);
  assert.match(fine.did, /"09:00" Delete Return$/);
  assert.doesNotMatch(fine.news, /read the cells back/);
  // It waits until the sheet has caught up, and leaves it when the caret is somewhere else.
  assert.equal((await it([cell, type(text)], [holds(good), holds([["", ""], ["", ""]], undefined, false), holds(good)])).asked.length, 3);
  const lost = await it([cell, type(text)], [holds([["x", ""], ["", ""]], undefined, false)]);
  assert.match(lost.did, /"09:00" Delete Return$/);
  assert.doesNotMatch(lost.news, /read the cells back/);
  // A fill begins a block of its own, wherever something was typed before.
  const two = await it([cell, type("Jo\n"), { a: "fill", x: 90, y: 10, what: "Driver cell C9", text: "Al\n" }], [holds([["Jo"]], [[]]), holds([["Jo"]], [[]]), { ...holds([["Al"]], [[]]), first: "C9" }]);
  assert.deepEqual(two.asked.map((o) => o.at), [[10, 10], "B4", [90, 10], "C9"]);
  assert.equal(two.asked[3].rows, 1);
  // The last cell still open when it is saved is closed and read first.
  const open = await it([cell, type("Jo\t0800"), { a: "key", keys: ["ctrl+s"] }], [holds([["Jo", "800"]], [[], []]), holds([["Jo", "800"]], [[], []]), holds([["Jo", "0800"]], [[], []])]);
  assert.deepEqual(open.asked[1].end, [0, 1]);
  assert.match(open.did, /"0800" Delete Tab SHIFT\+Tab "'0800" Delete Down Up Left Tab (?:CTRL|ctrl)\+s$/);
  // Saving doesn't leave the block.
  const on = await it([cell, type("Jo"), { a: "key", keys: ["ctrl+s"] }, type("\t08:00\nAl\t09:00\n")], [holds([["Jo"]], [[]]), holds([["Jo"]], [[]]), holds(good)]);
  assert.deepEqual(on.asked.map((o) => o.rows), [1, 1, 2]);
  // Changed by the sheet: written once more as text, and the caret goes back.
  const odd = await it([cell, type(text)], [holds(good), holds([["Jo", "08:00:00 AM"], ["Al", "09:00"]], [[], ["07:00"]]), holds(good, [[], ["07:00"]])]);
  assert.match(odd.did, /"09:00" Delete Return Up Up Right "'08:00" Delete Down Down Left$/);
  assert.doesNotMatch(odd.news, /read the cells back/);
  // Typed cell by cell, with a key for each Enter: looked at before it is saved, and not twice.
  const keyed = await it([cell, type("Jo"), { a: "key", keys: ["Delete", "Tab"] }, type("08:00"), { a: "key", keys: ["Return"] }, { a: "key", keys: ["ctrl+s"] }, { a: "key", keys: ["ctrl+s"] }], [holds([["Jo", "08:00"]]), holds([["Jo", "08:00:00 AM"]], [[], ["07:00"]]), holds([["Jo", "08:00"]], [[], ["07:00"]])]);
  // Once more in between: whether the caret is where the arrows were to bring it.
  assert.deepEqual(keyed.asked.map((o) => [o.at, o.wide, o.end]), [[[10, 10], 1, [0, 0]], ["B4", 2, [1, 0]], ["B4", 1, [0, 1]], ["B4", 2, [1, 0]]]);
  assert.match(keyed.did, /Return Up Right "'08:00" Delete Down Left (?:CTRL|ctrl)\+s (?:CTRL|ctrl)\+s$/);
  // Something quite different there: that is only told.
  const other = await it([cell, type(text)], [holds(good), holds([["Jo", "08:00"], ["Al", "Closed"]])]);
  assert.match(other.did, /"09:00" Delete Return$/);
  assert.match(other.news, /C5: you typed "09:00", and it holds "Closed"/);
  // Still wrong: the model is told, and what came after it is left.
  const bad = await it([cell, type(text), { a: "key", keys: ["ctrl+s"] }], [holds([["Johanna", "08:00"], ["Al", "09:00"]])]);
  assert.match(bad.news, /B4: you typed "Jo", and it holds "Johanna"/);
  assert.doesNotMatch(bad.did, /\+s/);
  // Not in other programs, not without an answer from the reader, not in the middle of a row.
  assert.equal((await it([cell, type(text)], [holds(good)], { class: "gnumeric" })).asked.length, 0);
  assert.doesNotMatch((await it([cell, type(text)], [null])).news, /read the cells back/);
  assert.equal((await it([cell, type("Jo\t")], [holds(good)])).asked.length, 1);
});
test("in LibreOffice Calc several cells are typed in one go, a row at a time, and cell by cell where that can't be checked", async () => {
  const it = async (answer, replies, { front = { class: "libreoffice-calc", title: "Plan.ods — LibreOffice Calc" }, stream = () => true, sent = () => true, moves = () => true } = {}) => {
    const asked = [], did = [], carets = [];
    const r = free({ answers: [...answer, done, done, done], sleep: async () => {} });
    for (const c of await r.tools.desktop.query("clients")) if (c.address === "0xa") Object.assign(c, front);
    // Where the caret is gets asked for one cell alone.
    r.tools.reader.cells = async (_, o) => (did.includes("open") && o.rows === 1 && o.wide === 1 ? (carets.push(o.end), { caret: moves(carets.length) }) : (asked.push(o), replies[Math.min(asked.length, replies.length) - 1]));
    r.tools.stream = async (signs) => (stream(signs) ? (did.push("open"), { signs, close: async () => void did.push("close") }) : null);
    r.tools.type = async (_, text, signal, by) => (did.push(by ? text : `"${text}"`), sent(text));
    await r.go();
    return { asked, did, carets, keys: r.log.did.filter((d) => d[0] === "key").map((d) => d.slice(1).filter(Boolean).join("+")).join(" "), news: r.log.asked.map((a) => a.text).join("\n") };
  };
  const cell = press(10, "Driver cell B4"), type = (text) => ({ a: "type", text });
  const holds = (rows, near = [[], []], caret = true) => ({ first: "B4", rows, near, caret });
  const text = "Jo\t08:00\tx\n\tAl\n", good = holds([["Jo", "08:00", "x"], ["", "Al", ""]]), none = holds([["", "", ""], ["", "", ""]]);
  // Delete after each entry. Tab in a cell that stays empty is carried out late by the sheet: it goes alone.
  const fine = await it([[cell, type(text)]], [none, none, good]);
  assert.deepEqual(fine.did, ["open", "Jo\x7f\t08:00\x7f\tx\x7f\n", "Al\x7f\n", "close"]);
  assert.match(fine.keys, /^Tab(?! Tab| Return| Delete)/);
  // It is there before that Tab, and has moved on after it.
  assert.deepEqual(fine.carets, [[1, 0], [1, 1]]);
  assert.equal(fine.asked.length, 3);
  assert.doesNotMatch(fine.news, /read the cells back/);
  // One entry alone, another program, no reader, too many signs, something in a cell that is passed over: as before.
  const slow = ['"Jo"', '"08:00"', '"x"', '"Al"'];
  assert.deepEqual((await it([[cell, type("Jo\n")]], [holds([["Jo"]], [[]])])).did, ['"Jo"']);
  assert.deepEqual((await it([[cell, type(text)]], [none, none, good], { front: { class: "gnumeric" } })).did, slow);
  assert.deepEqual((await it([[cell, type(text)]], [null])).did, slow);
  assert.deepEqual((await it([[cell, type(text)]], [none, none, good], { stream: () => false })).did, slow);
  assert.deepEqual((await it([[cell, type(text)]], [none, holds([["", "", ""], ["7", "", ""]]), good])).did, slow);
  // Something lost: that cell is written alone, and all after it cell by cell.
  const two = "Jo\t08:00\n", row = holds([["Jo", "08:00"]]), more = holds([["Jo", "08:00"], ["Al", "09:00"]]);
  const bad = await it([[cell, type(two), type("Al\t09:00\n")]], [none, none, holds([["o", "08:00"]]), row, more]);
  assert.deepEqual(bad.did, ["open", "Jo\x7f\t08:00\x7f\n", "close", '"Jo"', '"Al"', '"09:00"']);
  assert.doesNotMatch(bad.news, /read the cells back/);
  // The caret isn't after the last cell: back to the first by its name, only what is wrong is
  // written again, a cell that was to stay empty is emptied, and the caret goes where it belongs.
  const shifted = holds([["Jo", "08:00", "x"], ["Al", "", ""]], undefined, false);
  const away = await it([[cell, type(text)]], [none, none, ...Array(15).fill(shifted), { ...shifted, caret: true }, good]);
  assert.deepEqual(away.did.slice(4), ['"B4"', '"Al"']);
  assert.match(away.keys, /^Tab CTRL SHIFT\+t Return Down Right Delete Down Up Left Delete Down$/);
  assert.doesNotMatch(away.news, /read the cells back/);
  // It doesn't move on: the rest isn't typed blindly, and is written when the cells are read back.
  const stuck = await it([[cell, type(text)]], [none, none, ...Array(15).fill({ ...good, rows: [["Jo", "08:00", "x"], ["", "", ""]], caret: false }), holds([["Jo", "08:00", "x"], ["", "", ""]]), good], { moves: (n) => n === 1 || n > 41 });
  assert.deepEqual(stuck.did, ["open", "Jo\x7f\t08:00\x7f\tx\x7f\n", "close", '"B4"', '"Al"']);
  // Somebody went on: nothing is written.
  const gone = await it([[cell, type(two)]], [none, none, holds([["", ""]], undefined, false)]);
  assert.deepEqual(gone.did.slice(3), ['"B4"']);
  // Stopped in the middle: the keys are given back, and the rest isn't sent.
  const cut = await it([[cell, type(text)]], [none, none, good], { sent: () => "cut" });
  assert.deepEqual(cut.did, ["open", "Jo\x7f\t08:00\x7f\tx\x7f\n", "close"]);
  assert.match(cut.news, /only a part of the text was typed/);
});
test("long work goes to the better model from the first answer, with words of its own, short work stays as it was", async () => {
  const it = async (goal, ask = false) => {
    const r = rig({ answers: ['press "A row" 10 10', done, done, done], ask, things: { "10,10": { does: (s) => s.picture++ } } });
    const { open } = r.tools.talk, opened = [], made = [];
    r.tools.talk.open = (o) => (opened.push([!!o.strong, o.system]), open(o));
    r.tools.talk.prepare = (system, strong) => made.push([system, strong]);
    r.run.goal = goal;
    await r.go().catch(() => {});
    return { opened, made };
  };
  const long = await it("The guest list has twelve names. Look up each person's diet in the replies and write the table plan, then add it to the travel note");
  const short = await it("Add milk, eggs and bread to my shopping list");
  assert.equal(long.opened[0][0], true);
  assert.equal(short.opened[0][0], false);
  assert.equal(short.made[0][1] || false, false);
  assert.equal(long.made[0][1], "talk");
  assert.equal(long.made[0][0], long.opened[0][1]);
  // The cloud line picks its model by the instructions.
  assert.notEqual(long.opened[0][1], short.opened[0][1]);
  assert.ok(long.opened[0][1].startsWith(short.opened[0][1]));
  assert.equal((await it("The guest list has twelve names. Look up each person's diet in the replies and write the table plan, then add it to the travel note", true)).opened[0][0], false);
});
// The first look before the press says no, and what is written on the button stands there.
const doubted = async (what, { later = null, again = false, rightful, first = "looks" } = {}) => {
  const r = free({ answers: [`press "${what}" 30 10`, done] }), pressed = [], sure = [];
  const { tap } = r.tools.point;
  Object.assign(r.tools.point, {
    snap: async () => ({ pic: { n: 1 }, own: [0, 0, 400, 300], bars: [], target: { address: "0xa" }, later: Promise.resolve(later) }),
    says: async () => true, ...(rightful === undefined ? {} : { rightful: async () => rightful }),
    tap: async (seen, p, o = {}) => {
      if (!o.sure && !(again && seen.pic === later)) return { ok: false, why: first };
      pressed.push(p.x), sure.push(!!o.sure);
      return tap(seen, p, o);
    },
  });
  await r.go();
  return { pressed: pressed.length, sure: sure[0], did: r.log.did.filter(([k]) => k === "click").length };
};
test("a press that went out against the later picture isn't given a second time", async () => {
  for (const what of ["+1", "Play", "Heating is off", "Attic room"])
    for (const first of ["looks", "row"]) assert.deepEqual(await doubted(what, { later: { n: 2 }, again: true, first }), { pressed: 1, sure: false, did: 1 }, what + " " + first);
  // Still not the same then: its words decide, once.
  assert.deepEqual(await doubted("Play", { later: { n: 2 } }), { pressed: 1, sure: true, did: 1 });
});
test("on a page that a step of the same answer brought, the reading decides at once, and the click is held against what was read", async () => {
  // "says", "row": what the reading of the window as it is now tells. "still": whether that is still so at the click.
  const it = async ({ what = "Boris link", says = true, row = true, still = true, first = "looks" } = {}) => {
    const r = free({ answers: [`press "All guests link" 30 10\npress "${what}" 60 40`, done] }), order = [];
    const { tap } = r.tools.point;
    let shots = 0;
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: { n: ++shots }, own: [0, 0, 400, 300], bars: [], mates: [], target: { address: "0xa" }, later: Promise.resolve(null) }),
      stands: async () => "", says: async (p, w, signal, seen) => (order.push(seen ? "read now" : "read"), says),
      rightful: async (was, p, o) => (order.push(o.seen ? "row now" : "row"), row),
      tap: async (seen, p, o = {}) => {
        if (p.y < 30) return tap(seen, p, o);
        const now = seen.pic?.n > 1;
        order.push(o.sure ? "sure" : now ? "held" : "first");
        return o.sure || (now && still) ? tap(seen, p, o) : { ok: false, why: first };
      },
    });
    await r.go();
    return { order: order.join(", "), did: r.log.did.filter(([k]) => k === "click").length };
  };
  assert.deepEqual(await it(), { order: "first, read now, row now, held", did: 2 });
  // Something changed between the reading and the click: all as before.
  const late = await it({ still: false });
  assert.match(late.order, /^first, read now, row now, held, first, read, row, sure$/);
  assert.equal(late.did, 2);
  // Another row, or other words, stand there: not pressed at all.
  assert.equal((await it({ row: false })).did, 1);
  assert.equal((await it({ says: false })).did, 1);
  // Pressed once, whatever it is.
  for (const what of ["+1", "Play", "Heating switch"]) assert.equal((await it({ what })).did, 2, what);
  // Where the row was refused, nothing is new.
  assert.match((await it({ first: "row" })).order, /^first, first, /);
});
test("the words on a button don't decide when its row is another one and others have the same", async () => {
  for (const first of ["looks", "row"]) {
    assert.equal((await doubted("Switch on of Roof valve", { rightful: false, first })).pressed, 0);
    assert.equal((await doubted("Switch on of Roof valve", { rightful: true, first })).pressed, 1);
    // Nor in the picture that was taken a moment after the model's.
    assert.equal((await doubted("Switch on of Roof valve", { rightful: false, first, later: { n: 2 }, again: true })).pressed, 0);
  }
});
test("a list that went on right after the model's picture isn't pressed", async () => {
  for (const moved of [true, false]) {
    const r = free({ answers: ['press "Ready of Table 4" 30 10', done] }), asked = [];
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: { n: 1 }, own: [0, 0, 400, 300], bars: [], target: { address: "0xa" }, later: Promise.resolve(null) }),
      moved: async (view, pic, p) => (asked.push([typeof view.place, pic.n, p.x]), moved),
    });
    await r.go();
    assert.deepEqual(asked, [["function", 1, 30]]);
    assert.equal(r.log.did.filter(([k]) => k === "click").length, moved ? 0 : 1);
  }
});
test("the button of a row that moved on is pressed where the row stands now, once", async () => {
  // "late": the list moves on once more before the click.
  const it = async ({ early = false, at = { x: 30, y: 50 }, late = 0, touched = [] } = {}) => {
    const r = free({ answers: ['press "Ready of Table 4" 30 10' + (touched.length ? '\npress "Open" 60 40' : ""), done] }), from = [], tapped = [];
    const { tap } = r.tools.point;
    let shots = 0;
    Object.assign(r.tools.point, {
      snap: async () => ({ pic: { n: ++shots }, own: [0, 0, 400, 300], bars: [], target: { address: "0xa" }, later: Promise.resolve(null) }),
      moved: async () => (early ? { n: "model" } : null),
      followed: async (was, now, p) => (from.push([was.n, p.y]), at),
      tap: async (seen, p, o) => (tapped.push(p.y), touched.push(o.touched.length), p.y === 10 || late-- > 0 ? { ok: false, why: "row" } : tap(seen, p, o)),
    });
    await r.go();
    return { from, last: tapped.at(-1), did: r.log.did.filter(([k]) => k === "click").length };
  };
  assert.deepEqual(await it(), { from: [[1, 10]], last: 50, did: 1 });
  assert.deepEqual(await it({ early: true }), { from: [["model", 10]], last: 50, did: 1 });
  assert.deepEqual(await it({ late: 1 }), { from: [[1, 10], [1, 10]], last: 50, did: 1 });
  assert.equal((await it({ late: 2 })).did, 0);
  assert.equal((await it({ at: null })).did, 0);
  assert.equal((await it({ at: null, early: true })).did, 0);
  // For the next step its place is not one that was worked at: another row stood there.
  const touched = [0];
  await it({ touched });
  assert.equal(touched.at(-1), 0);
});
test("a row that moved is followed from the button that was named, not from the one beside it", async () => {
  // The place of "Delete" and the name "Save": the right one is known by its words.
  const r = free({ answers: ['press "Save button of Ann" 30 10', done] }), from = [];
  Object.assign(r.tools.point, {
    snap: async () => ({ pic: { n: 1 }, own: [0, 0, 400, 300], bars: [], target: { address: "0xa" }, later: Promise.resolve(null) }),
    called: async () => ({ text: "Delete", at: { x: 90, y: 10 } }),
    followed: async (was, now, p) => (from.push([p.x, p.y]), null),
    tap: async () => ({ ok: false, why: "row" }),
  });
  await r.go();
  assert.deepEqual(from[0], [90, 10]);
});
test("a press that was held back before is told so, for its row still counts", async () => {
  const r = free({ answers: ['press "Ready of Table 4" 30 10', 'press "Ready of Table 4" 30 10', done] }), how = [];
  r.tools.point.tap = async (seen, p, o) => (how.push([!!o.failed, !!o.easy]), { ok: false, why: "row" });
  await r.go();
  assert.deepEqual(how[0], [false, false]);
  assert.deepEqual(how.at(-1), [true, true]);
});

test("a dialog that the step before brought up is not waited for, what goes away is", async () => {
  // The first press opens a window, the second one was meant for a place under it.
  const run = async (tell) => {
    const r = free({ answers: [[press(10, "Open"), press(20, "Next")], done, done] });
    const { tap } = r.tools.point;
    let n = 0;
    r.tools.point.tap = async (seen, p, o) => (p.x === 20 ? (tell(++n) ?? tap(seen, p, o)) : tap(seen, p, o));
    await r.go();
    return { tries: n, did: r.log.did, told: r.log.asked[1].text };
  };
  for (const why of ["window", "covered"]) {
    const stays = await run(() => ({ ok: false, why, came: "0xd" }));
    assert.equal(stays.tries, 2, why);
    assert.deepEqual(stays.did, [["click", 10]]);
    assert.match(stays.told, /Not done: press "Next"/);
    // One that closes by itself, one after another, and what the app can't tell of.
    assert.deepEqual((await run((n) => (n < 2 ? { ok: false, why, came: "0xd" } : null))).did, [["click", 10], ["click", 20]]);
    assert.equal((await run((n) => (n < 5 ? { ok: false, why, came: "0xd" + n } : null))).tries, 5);
    assert.equal((await run((n) => (n < 5 ? { ok: false, why } : null))).tries, 5);
  }
});

// ---- Several pages of one list in one answer ----
// A browser with a list of three pages. What stands where is drawn as one block for each page.
function pages({ answers, links, opens = () => true, back = true, heavy = true, ...more }) {
  const chrome = client({ class: "google-chrome", title: "Staff" }), other = client({ address: "0xc", pid: 43, title: "Sheet", focusHistoryID: 2 });
  const names = ["Ann", "Ben", "Cleo"], at = (i) => [10, 40 + 30 * i, 60, 16];
  const all = links ?? names.map((name, i) => ({ role: "link", name, address: "0xa", box: at(i), to: `http://x.test/p/${name}`, nav: false }));
  let page = 0;
  const drawn = () => {
    const gray = new Uint8Array(400 * 300).fill(255);
    for (const [x, y, w, h] of page ? [[100, 40 + 30 * page, 90, 16]] : all.map((c) => c.box))
      for (let r = y; r < y + h; r += 2) gray.fill(0, r * 400 + x, r * 400 + x + w);
    return { x: 0, y: 0, w: 400, h: 300, scale: 1, gray };
  };
  const r = free({ answers, clients: [chrome, other, bar], reader: { read: async () => ({ controls: page ? [] : all.map((c) => ({ ...c })), unnamed: [] }) }, ...more });
  r.tools.point.snap = async () => ({ pic: drawn() });
  r.tools.point.tap = async (seen, { x, y }) => {
    if (page) return { ok: false, why: "looks" };
    r.log.did.push(["click", y]);
    const i = all.findIndex((c) => y >= c.box[1] && y < c.box[1] + c.box[3]);
    if (opens(i)) (page = i + 1), (r.state.picture += 1);
    return { ok: true, sent: true };
  };
  const { send } = r.tools;
  r.tools.send = async (command) => {
    if (/ALT.*Left/.test(command) && back) (page = 0), (r.state.picture += 1);
    return send(command);
  };
  const { open } = r.tools.talk;
  r.tools.talk.open = (o) => {
    const session = open(o), { ask } = session;
    return Object.assign(session, { ask: (q) => ((r.sent ??= []).push([q.image ?? []].flat().map(String)), ask.call(session, q)) });
  };
  r.run.heavy = r.run.strong = heavy;
  r.run.list.push("0xc");
  return r;
}
const opening = 'open "Ann link" 40 48\nopen "Ben link" 40 78\nopen "Cleo link" 40 108';
const offers = (r) => r.log.asked.map((q) => /Are there several pages here/.test(q.text));
test("all pages that one answer names are opened from the list and go out together", async () => {
  const r = pages({ answers: [opening, done, done] });
  assert.equal((await r.go()).end, "done");
  assert.deepEqual(r.log.did.filter(([k]) => k !== "begin"), [["click", 48], ["key", "ALT", "Left"], ["click", 78], ["key", "ALT", "Left"], ["click", 108]]);
  assert.deepEqual(r.sent[1], ["p2", "p4", "p6"]);
  assert.match(r.log.asked[1].text, /3 pictures: 1\. the page of “Ann link”, 2\. the page of “Ben link”, 3\. the page of “Cleo link”\. The last one is what X and Y are for/);
  assert.deepEqual(offers(r).slice(0, 2), [true, false]);
});
test("nothing after the pages is done before they were read", async () => {
  const r = pages({ answers: [opening + '\npress "All" 40 48\nkey ctrl+s', done, done] });
  await r.go();
  assert.ok(!r.log.did.some((d) => d[2] === "s"));
  assert.match(r.log.asked[1].text, /What came after the pages was not done yet/);
});
test("it stops at the first link that opens no page, and at one that is none", async () => {
  const still = pages({ answers: [opening, done, done], opens: (i) => i !== 1 });
  await still.go();
  assert.deepEqual(still.log.did.filter(([k]) => k === "click"), [["click", 48], ["click", 78]]);
  assert.match(still.log.asked[1].text, /That opened no new page/);
  // Nothing is pressed that the app doesn't call a link, or that does something by its name.
  for (const [name, role] of [["Ann", "button"], ["Delete Ann", "link"]]) {
    const r = pages({ answers: [`open "${name}" 40 48`, done, done], links: [{ role, name, address: "0xa", box: [10, 40, 60, 16], to: "http://x.test/p/1", nav: false }] });
    await r.go();
    assert.ok(!r.log.did.some(([k]) => k === "click"), name);
    assert.match(r.log.asked[1].text, /Not done: open/);
  }
  // The list doesn't come back: no click at a place of another page.
  const lost = pages({ answers: [opening, done, done], back: false });
  await lost.go();
  assert.equal(lost.log.did.filter(([k]) => k === "click").length, 1);
});
test("only links of the list that the line was about are opened", async () => {
  const link = (name, i, to, nav = false) => ({ role: "link", name, address: "0xa", box: [10, 40 + 30 * i, 60, 16], to, nav });
  const links = [...["Ann", "Ben", "Cleo"].map((n, i) => link(n, i, `http://x.test/p/${n}`)), link("Garden", 3, "http://x.test/cat/garden", true)];
  const r = pages({ answers: ['open "Ann" 40 48\nopen "Garden" 40 138\nopen "Ben" 40 78', done, done], links });
  await r.go();
  assert.deepEqual(r.log.did.filter(([k]) => k === "click"), [["click", 48]]);
  assert.deepEqual(r.sent[1], ["p2"]);
  assert.match(r.log.asked[1].text, /Not done: open "Garden"[^:]*: it is none of that list/);
});
test("a page with two lists: links of both are opened, and none of what is only two", async () => {
  const link = (name, i, to) => ({ role: "link", name, address: "0xa", box: [10, 40 + 30 * i, 60, 16], to, nav: false });
  const links = [...["Ann", "Ben", "Cleo", "Dora"].map((n, i) => link(n, i, `http://x.test/p/${n}`)), ...["Attic", "Hall", "Cellar"].map((n, i) => link(n, i + 4, `http://x.test/room/${n}`)), ...["Old", "New"].map((n, i) => link(n, i + 7, `http://x.test/form/${n}`))];
  const r = pages({ answers: ['open "Attic" 40 168\nopen "Ann" 40 48\nopen "New" 40 258', done, done], links });
  await r.go();
  assert.deepEqual(r.log.did.filter(([k]) => k === "click"), [["click", 168], ["click", 48]]);
  assert.match(r.log.asked[1].text, /Not done: open "New"[^:]*: it is none of that list/);
});
test("the line about several pages comes only at a list, in long work, and once", async () => {
  const link = (name, i, to, nav = false) => ({ role: "link", name, address: "0xa", box: [10, 40 + 30 * i, 60, 16], to, nav });
  const first = async (o) => {
    const r = pages({ answers: [done, done], ...o });
    await r.go();
    return offers(r)[0];
  };
  const list = (of, nav) => ["a", "b", "c"].map((n, i) => link(n.toUpperCase(), i, of(n), nav));
  assert.equal(await first({ links: list((n) => `http://x.test/p/${n}`) }), true);
  assert.equal(await first({ links: list((n) => `http://x.test/show?id=${n}`) }), true);
  assert.equal(await first({ links: list((n) => `http://x.test/p/${n}`, true) }), false);
  assert.equal(await first({ links: list((n) => `http://${n}.test/p`) }), false);
  assert.equal(await first({ links: list((n) => `http://x.test/p#${n}`) }), false);
  assert.equal(await first({ links: list((n) => `http://x.test/p/${n}`).slice(1) }), false);
  assert.equal(await first({ links: list((n) => `http://x.test/p/${n}`), heavy: false }), false);
  const r = pages({ answers: ['key Down', 'key Up', done, done] });
  r.tools.send = async () => (r.state.picture++, "ok");
  await r.go();
  assert.deepEqual(offers(r).slice(0, 3), [true, false, false]);
});
test("a line that only begins with the word open is a note", () => {
  assert.deepEqual(parse('Open "Ann" next\nOpen 9 17\npress "Save" 10 10').list.map((a) => a.a), ["press"]);
  assert.deepEqual(parse('open "Ann link" 10 20').list, [{ a: "open", x: 10, y: 20, what: "Ann link" }]);
});
test("only after a step that brings something up is the picture looked at once more", async () => {
  const seen = async (step, more = {}) => {
    const r = free({ answers: [[step], done, done], ...more }), { look } = r.tools.eyes, rises = [];
    r.tools.eyes.look = async (w, o = {}) => (rises.push(!!o.rises), look(w, o));
    await r.go();
    return rises;
  };
  for (const step of [{ a: "hover", x: 10, y: 10, what: "Clock" }, press(10, "File menu"), press(10, "Colour list of the car"), press(10, "Drill", { button: "right" })]) {
    const rises = await seen(step);
    assert.equal(rises[0], false, step.what); // Nothing was done yet.
    assert.equal(rises[1], true, step.what);
    assert.ok(!rises.slice(2).includes(true), step.what); // Once.
  }
  for (const step of [press(10, "Save button"), { a: "key", keys: ["Tab"] }, { a: "type", text: "ten" }]) assert.ok(!(await seen(step)).includes(true), JSON.stringify(step));
});

test("an answer that only tells the next step doesn't end the work: it is asked once more, and not twice in a row", async () => {
  const plan = "Untick the renewal box, check the summary, then get the permit.\n\n\n<br>";
  const go = async (...answers) => {
    const r = free({ answers });
    return { end: await r.go(), did: r.log.did.map(([, x]) => x), asked: r.log.asked };
  };
  // The next answer does it.
  const one = await go([press(10, "Next button")], plan, [press(20, "Renewal box")], done, done);
  assert.deepEqual(one.did, [10, 20]);
  assert.equal(one.end.text, "It is saved.");
  assert.match(one.asked[2].text, /Answer with action lines only/);
  assert.equal(one.asked.filter((a) => /Answer with action lines only/.test(a.text)).length, 1);
  // Later in the work it is asked for again, but never twice in a row.
  assert.deepEqual((await go([press(10, "Next button")], plan, [press(20, "Renewal box")], plan, [press(30, "Get permit")], done, done)).did, [10, 20, 30]);
  const two = await go([press(10, "Next button")], plan, plan, plan, plan);
  assert.equal(two.end.end, "done");
  assert.match(two.end.text, /^Untick/);
  // A plain answer to a question ends as before, without another one.
  const said = await go([press(10, "Invoice row")], "The invoice from the plumber is for 40 euros.", done);
  assert.equal(said.end.text, "The invoice from the plumber is for 40 euros.");
  assert.ok(!said.asked.some((a) => /Answer with action lines only/.test(a.text)));
});
test("the computer's own settings are set, not explained, when no window is meant", () => {
  const { computers } = require("../live/see-loop"), { Task } = require("../live/task"), task = new Task(), reason = { type: "reason" };
  assert.deepEqual(computers(task, "Please open the settings and turn on dark mode", reason), { type: "scheme", mode: "dark" });
  assert.equal(computers(task, "open settings, then set the volume to 40%", reason).type, "proposal");
  for (const q of ["open the settings and change my signature to Robin", "open the calendar and turn on dark mode", "open the settings"]) assert.equal(computers(task, q, reason), null, q);
});
test("before a word in a text is written over, the app tells whether it is the one that was named", async () => {
  const word = 'double-press "oak word" 10 10\ntype "pine"', end = "done It says pine.";
  const text = ["shelves in oak"];
  const run = async (answers, says, goal = "change oak to pine") => {
    const r = form([], answers, { goal }), asked = [];
    r.tools.texts = { ask: async (what) => (asked.push(what), what === "chosen" ? says(asked.filter((w) => w === "chosen").length) : null), close() {} };
    const got = await r.go();
    return { asked: asked.filter((w) => w === "chosen").length, told: r.log.asked.map((q) => q.text).join("\n"), text: got.text };
  };
  const chosen = (c, more) => ({ found: true, told: true, chosen: c, lines: text, spots: [], ...more });
  const right = await run([word, end, end, done], () => chosen("oak"));
  assert.equal(right.asked, 1);
  assert.doesNotMatch(right.told, /Not done/);
  const other = await run([word, end, end, done], () => chosen("shelves"));
  assert.match(other.told, /Not done: type "pine": the double press selected “shelves”, not “oak”\. Nothing was typed over it/);
  // The app may be a moment late in telling it.
  assert.doesNotMatch((await run([word, end, end, done], (n) => chosen(n < 3 ? "" : "oak"))).told, /Not done/);
  // An app that tells the text only: the wrong word is brought back at once.
  const after = await run([word, end, end, done], (n) => chosen("", { told: false, lines: n === 2 ? ["pine in oak"] : text }));
  assert.match(after.told, /it went over “shelves”, not over “oak”\. That was undone/);
  assert.equal(after.asked, 3);
  assert.doesNotMatch((await run([word, end, end, done], (n) => chosen("", { told: false, lines: n === 2 ? ["shelves in pine"] : text }))).told, /Not done/);
  // One that tells nothing: as before.
  assert.doesNotMatch((await run([word, end, end, done], () => null)).told, /Not done/);
  // A field isn't asked about, and a text isn't emptied by the way.
  assert.equal((await run(['fill "Mobile field" 10 10 "555"', end, end, done], () => chosen(""))).asked, 0);
  const whole = { found: true, told: true, chosen: "", lines: ["Dear Ann,", "shelves in oak", "Robin"], box: [0, 0, 4000, 3000] };
  assert.match((await run(['fill "Letter body" 10 10 "shelves in pine"', end, end, done], () => whole)).told, /Not done: fill .*leaves out “Dear Ann,”, “Robin”/);
  assert.doesNotMatch((await run(['fill "Letter body" 10 10 "Hello"', end, end, done], () => whole, "rewrite the letter")).told, /leaves out/);
});
test("another site is one step with its address, and what comes after it waits for the page", async () => {
  assert.deepEqual(parse("# there\ngo youtube.com/results?search_query=lofi+beats").list, [{ a: "go", url: "youtube.com/results?search_query=lofi+beats" }]);
  assert.deepEqual(parse('go to "nytimes.com"').list, [{ a: "go", url: "nytimes.com" }]);
  assert.throws(() => parse("go back to the list"));
  const web = client({ class: "google-chrome", title: "Weather - Google Chrome" }), been = [];
  const r = free({ clients: [web, bar], answers: ["go example.com\n" + 'press "First" 20 10', done] });
  r.tools.visit = async (w, url) => (been.push([w.address, url]), r.state.picture++, true);
  await r.go();
  assert.deepEqual(been, [["0xa", "https://example.com/"]]);
  assert.ok(!r.log.did.some(([k]) => k === "click"), "the place was in the picture of the page before");
  assert.match(r.log.asked[1].text, /opened example\.com/);
  const notes = free({ answers: ["go example.com", done] });
  notes.tools.visit = async () => assert.fail("no browser");
  await notes.go();
  assert.match(notes.log.asked[1].text, /is no browser/);
});
test("a link that looks different by now is pressed where the page says it is", async () => {
  const web = client({ class: "google-chrome", title: "Videos - Google Chrome" });
  const go = async (what, controls) => {
    const r = free({ clients: [web, bar], answers: [[press(20, what)], done, done, done] });
    r.state.moved = () => true;
    r.tools.sleep = (ms) => new Promise((ok) => setTimeout(ok, ms > 500 ? ms : 0));
    r.tools.reader.read = async () => ({ controls: controls.map(([role, name, x, y = 10, to]) => ({ role, name, box: [x - 8, y - 5, 16, 10], ...(to && { to }) })), unnamed: [] });
    await r.go().catch(() => {});
    return r.log.did.filter(([k]) => k === "click").map(([, x]) => x)[0];
  };
  assert.equal(await go("How volcanoes work", [["link", "How volcanoes work 5 minutes", 20]]), 20, "it is still there");
  assert.equal(await go("How volcanoes work", [["link", "How volcanoes work 5 minutes", 90, 80]]), 90, "it moved");
  assert.equal(await go("How volcanoes work", [["link", "How volcanoes work", 90, 80, "https://a.b/1"], ["link", "How volcanoes work", 190, 80, "https://a.b/2"]]), undefined, "two of them");
  assert.equal(await go("How volcanoes work", [["link", "Something else", 20]]), undefined, "another one stands there");
  // What decides something keeps the strict look.
  assert.equal(await go("Send button", [["button", "Send", 90, 80]]), undefined);
});
