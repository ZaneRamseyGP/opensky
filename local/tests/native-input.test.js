"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createKit, Hands, press, fill, slide, choose, hover, reorder, reordered } = require("../live/native-input");
const { aim, uncovered } = require("../live/browser");

const target = { address: "0x12ab", pid: 7, title: "Card", rect: [0, 0, 800, 600], workspace: 1 };
const field = { id: 1, role: "textbox", name: "Line", box: [20, 20, 200, 30], editable: true };
const box = { id: 2, role: "combobox", name: "Menu", box: [20, 80, 120, 30] };

// One made-up window: what the real reader and the real desktop would say.
function screen({ kit = "gtk4", options = ["Amber", "Birch", "Cedar", "Dune"], ...given } = {}) {
  const w = {
    value: "old", focused: false, active: true, picked: false, title: "Card",
    open: false, chosen: 2, at: 2, sent: [], cursor: { x: 0, y: 0 }, ...given,
  };
  const check = () => {
    if (w.gone) throw Object.assign(Error("changed"), { code: "CHANGED" });
  };
  const desktop = {
    query: async () => ({ ...w.cursor }),
    idle: async () => w.sent.push("idle"),
    check: async (t, s) => (s.throwIfAborted(), check(), { ...t, title: w.title }),
    pointCheck: async (t, p, s, placed, popup) => {
      check();
      if (w.covered) throw Object.assign(Error("covered"), { code: "COVERED" });
      if (popup) w.popup = true;
    },
    move: async (p) => {
      w.cursor = { ...p };
      w.sent.push("move " + p.x + "," + p.y);
      w.onMove?.();
    },
    press: async () => {
      w.sent.push("click");
      if (w.dead) return;
      const { y } = w.cursor;
      if (w.open) Object.assign(w, { chosen: Math.floor((y - 110) / 20), open: false });
      else if (y > 70) Object.assign(w, { open: true, at: w.chosen });
      else w.focused = true;
    },
    exec: async (file, args, s, text) => {
      if (text !== undefined) {
        assert.deepEqual([file, args], ["/usr/bin/wtype", ["-"]]);
        w.sent.push("type " + text);
        w.value = w.picked ? text : w.value + text;
        if (w.limit) w.value = w.limit;
        return "";
      }
      const [, key] = /^hl\.dsp\.send_shortcut\(\{ mods = "(?:CTRL)?", key = "(\w+)", window = "address:0x12ab" \}\)$/.exec(args[1]);
      w.sent.push(key);
      if (key === "a") w.picked = !w.stubborn;
      if (key === "Down") w.at++;
      if (key === "Up") w.at--;
      if (key === "Escape") w.open = false;
      if (key === "Return") Object.assign(w, { chosen: w.at, open: false });
      w.onKey?.(key);
      return "ok";
    },
  };
  const reader = {
    read: async () => ({
      windows: [{ address: target.address, active: true, kit }],
      controls: [{
        ...box, expanded: w.open, selection: options[w.chosen], choices: options, placed: kit === "qt",
        ...(w.open && {
          options: options.map((name, i) => ({
            name, at: i === w.at, selected: i === w.chosen,
            ...(kit === "qt" && { box: [20, 110 + 20 * i, 120, 20] }),
          })),
        }),
      }],
      unnamed: [],
    }),
    check: async (windows, [c]) => [{
      found: !w.missing, active: w.active, focused: w.focused,
      ...(c.expect !== undefined && { match: w.value === c.expect }),
    }],
    selectAll: async () => ({ selected: (w.picked ||= !!w.selects) }),
  };
  // Nobody touches anything unless the test says so.
  const hands = new Hands(desktop, { observe: async () => ({ finish: async () => !w.touched, close: async () => {} }) });
  const real = AbortSignal.timeout(20000);
  return { w, kit: createKit({ desktop, reader, hands }), signal: real };
}
test("a value replaces the whole old one, is committed and read back", async () => {
  const { w, kit, signal } = screen({ selects: true });
  assert.deepEqual(await fill(kit, target, field, "new", signal), { ok: true });
  assert.equal(w.value, "new");
  assert.deepEqual(w.sent, ["idle", "move 120,35", "click", "type new", "Tab"]);
  // The second time there is nothing to do, so nothing is touched.
  w.sent.length = 0;
  assert.deepEqual(await fill(kit, target, field, "new", signal), { ok: true, already: true });
  assert.deepEqual(w.sent, []);
});
test("without a confirmed selection nothing is typed", async () => {
  const { w, kit, signal } = screen({ stubborn: true });
  assert.deepEqual(await fill(kit, target, field, "new", signal), { ok: false, why: "select" });
  assert.equal(w.value, "old");
  assert.equal(w.sent.some((s) => s.startsWith("type")), false);
  const other = screen();
  assert.deepEqual(await fill(other.kit, target, field, "new", other.signal), { ok: true });
  assert.ok(other.w.sent.includes("a"));
});
test("a field that never gets the focus, or keeps another value, is not called done", async () => {
  const dead = screen({ dead: true });
  assert.deepEqual(await fill(dead.kit, target, field, "new", dead.signal), { ok: false, why: "focus" });
  assert.equal(dead.w.value, "old");
  const limited = screen({ selects: true, limit: "60" });
  const number = { ...field, number: true };
  assert.deepEqual(await fill(limited.kit, target, number, "77", limited.signal), { ok: false, why: "value" });
});
test("Tab is left out of a text area, where it would be typed", async () => {
  const { w, kit, signal } = screen({ selects: true });
  assert.ok((await fill(kit, target, { ...field, lines: true }, "new", signal)).ok);
  assert.equal(w.sent.includes("Tab"), false);
});
test("odd numbers and control characters are refused before anything happens", async () => {
  for (const [item, value] of [
    [{ ...field, number: true }, "4; 5"],
    [{ ...field, number: true }, "1e9"],
    [{ ...field, editable: false }, "4"],
    [{ ...field, role: "button" }, "4"],
    [field, "a\nb"],
    [field, "\u001b[A"],
    [field, " "],
  ]) {
    const { w, kit, signal } = screen({ selects: true });
    await assert.rejects(fill(kit, target, item, value, signal), { code: "INPUT" }, item.name + value);
    assert.deepEqual(w.sent, []);
  }
});
test("the person's hand stops nothing: it waits for a gap, and the pointer goes to its place again", async () => {
  // The mouse or keyboard was used after the click.
  let s = screen({ selects: true });
  s.w.touched = true;
  assert.deepEqual(await fill(s.kit, target, field, "new", s.signal), { ok: true });
  assert.equal(s.w.value, "new");
  // The pointer isn't where Opensky left it: letters don't need it there.
  s = screen({ selects: true });
  const press = s.kit.desktop.press;
  s.kit.desktop.press = async (x) => (await press(x), (s.w.cursor = { x: 5, y: 5 }));
  assert.deepEqual(await fill(s.kit, target, field, "new", s.signal), { ok: true });
  assert.equal(s.w.value, "new");
});
test("a changed window or a covered control stops before the next input", async () => {
  // The control went away as the pointer arrived.
  let s = screen({ onMove() { this.missing = true; } });
  await assert.rejects(fill(s.kit, target, field, "new", s.signal), { code: "CHANGED" });
  assert.equal(s.w.sent.includes("click"), false);
  s = screen({ covered: true });
  await assert.rejects(fill(s.kit, target, field, "new", s.signal), { code: "COVERED" });
  assert.equal(s.w.sent.includes("click"), false);
});
test("the pointer goes back to where the person had it, unless they have moved it since", async () => {
  for (const moved of [false, true]) {
    const { w, kit, signal } = screen({ cursor: { x: 700, y: 500 } });
    await kit.hands.begin(signal);
    await kit.hands.still(signal);
    await kit.desktop.move({ x: 50, y: 60 });
    await kit.hands.own(signal, { x: 50, y: 60 });
    // A second step of ours in between is not their place.
    await kit.hands.still(signal);
    await kit.desktop.move({ x: 80, y: 90 });
    await kit.hands.own(signal, { x: 80, y: 90 });
    if (moved) w.cursor = { x: 300, y: 300 };
    await kit.hands.back(signal);
    assert.deepEqual(w.cursor, moved ? { x: 300, y: 300 } : { x: 700, y: 500 });
    await kit.hands.rest();
  }
});
test("somebody who never rests is waited for once, and then only a moment before each step", async () => {
  const { kit, signal } = screen(), waits = [];
  kit.desktop.idle = async (s, gap, most) => (waits.push(most), false);
  kit.hands.observe = async () => null;
  for (let i = 0; i < 3; i++) await kit.hands.still(signal);
  assert.deepEqual(waits, [4000, 500, 500]);
  kit.desktop.idle = async (s, gap, most) => (waits.push(most), true);
  await kit.hands.still(signal);
  await kit.hands.still(signal);
  assert.deepEqual(waits.slice(3), [500, 4000], "after a gap it is patient again");
});
test("a list is walked with single keys where its rows are drawn elsewhere", async () => {
  const { w, kit, signal } = screen();
  assert.deepEqual(await choose(kit, target, box, "amber", signal), { ok: true });
  assert.deepEqual(w.sent, ["idle", "move 80,95", "click", "Up", "Up", "Return"]);
  assert.deepEqual(await choose(kit, target, box, "Amber", signal), { ok: true, already: true });
});
test("a list that is drawn where it says is clicked, never left with Return", async () => {
  const { w, kit, signal } = screen({ kit: "qt" });
  assert.deepEqual(await choose(kit, target, box, "Dune", signal), { ok: true });
  assert.deepEqual(w.sent, ["idle", "move 80,95", "click", "move 80,180", "click"]);
  assert.equal(w.popup, true);
});
test("a missing or doubled choice closes the list and says what there is", async () => {
  for (const [options, option, why] of [
    [["Amber", "Birch", "Cedar"], "Nettle", "missing"],
    [["Amber", "Amber", "Cedar"], "Amber", "several"],
  ]) {
    const { w, kit, signal } = screen({ options });
    assert.deepEqual(await choose(kit, target, box, option, signal), { ok: false, why, choices: options });
    assert.deepEqual([w.open, w.chosen], [false, 2]);
    assert.equal(w.sent.at(-1), "Escape");
  }
});
test("a highlight that jumps on its own never leads to another choice", async () => {
  const { w, kit, signal } = screen({ chosen: 0, at: 0 });
  w.onKey = (key) => key === "Down" && w.at++;
  const r = await choose(kit, target, box, "Birch", signal).catch((e) => e);
  assert.notEqual(r.ok, w.chosen !== 1);
  assert.ok([0, 1].includes(w.chosen), "the old one or the right one");
});
test("hovering never presses", async () => {
  const { w, kit, signal } = screen();
  let looks = 0;
  assert.equal((await hover(kit, target, field, signal, { seen: async () => ++looks > 2 })).ok, true);
  assert.deepEqual(await hover(kit, target, field, signal, { seen: async () => false, ms: 50 }), { ok: false, why: "nothing" });
  assert.equal(w.sent.includes("click"), false);
});
test("an order counts only when every other row kept its place", async () => {
  assert.deepEqual(reordered(["a", "b", "c", "d"], "d", "b", "before"), ["a", "d", "b", "c"]);
  assert.deepEqual(reordered(["a", "b", "c", "d"], "a", "c", "after"), ["b", "c", "a", "d"]);
  const row = (id, y) => ({ id, role: "row", name: "r" + id, box: [10, y, 100, 20] });
  const request = (order) => ({ item: row(3, 60), to: row(1, 20), name: "c", beside: "a", side: "before", order });
  let rows = ["a", "b", "c"];
  const { w, kit, signal } = screen();
  const go = (result, dropped = true) => reorder(kit, target, request(async () => rows), signal, async (from, to, s, asks) => {
    assert.deepEqual([from, to], [{ x: 60, y: 70 }, { x: 60, y: 24 }]);
    assert.equal(await asks.start(), true);
    assert.equal(await asks.end(), true);
    rows = result;
    w.cursor = dropped ? to : from;
    return dropped;
  });
  assert.deepEqual(await go(["c", "a", "b"]), { ok: true });
  rows = ["a", "b", "c"];
  assert.deepEqual(await go(["a", "c", "b"]), { ok: false, why: "order", first: ["a", "b", "c"], order: ["a", "c", "b"] });
  rows = ["a", "b", "c"];
  await assert.rejects(go(["a", "b", "c"], false), { code: "CHANGED" });
  // Two rows with one name can't be told apart, and a done order stays.
  const never = async () => assert.fail("moved");
  rows = ["a", "c", "c"];
  assert.equal((await reorder(kit, target, request(async () => rows), signal, never)).why, "several");
  rows = ["c", "a", "b"];
  assert.equal((await reorder(kit, target, request(async () => rows), signal, never)).already, true);
});
test("a number box is pressed near its start, away from its buttons", () => {
  const number = { role: "textbox", number: true, box: [100, 10, 112, 34] };
  assert.deepEqual(aim(number), { x: 116, y: 27 });
  assert.deepEqual(aim({ ...number, number: false }), { x: 156, y: 27 });
  assert.deepEqual(aim({ ...number, number: false, aim: [100, 10, 20, 34] }), { x: 110, y: 27 });
  assert.ok(aim({ ...number, box: [5, 5, 3, 3] }).x <= 7);
});
test("only an open list may be pressed outside its window, and never under another one", () => {
  const over = { address: "0x99", pid: 9, mapped: true, hidden: false, floating: true, workspace: { id: 1 }, at: [780, 590], size: [90, 90], title: "Other", class: "org.example.Other" };
  const out = { x: 790, y: 640 };
  assert.equal(uncovered([], {}, target, out), false);
  assert.equal(uncovered([], {}, target, out, true), true);
  assert.equal(uncovered([over], {}, target, out, true), false);
});

test("the idle wait of a card overlaps its fresh look, and after a touch during it a gap is waited for", async () => {
  const waits = [];
  const make = (clear) => {
    const { w, kit } = screen({ selects: true });
    kit.hands = new Hands(kit.desktop, {
      observe: async (ms) => (waits.push(ms), { finish: async () => clear, close: async () => {} }),
    });
    return { w, kit };
  };
  const signal = AbortSignal.timeout(5000);
  const calm = make(true);
  await calm.kit.hands.begin(signal);
  assert.ok((await fill(calm.kit, target, field, "new", signal)).ok);
  // The whole gap, watched from the approval on. No second wait.
  assert.equal(waits[0], 120);
  assert.equal(calm.w.sent.includes("idle"), false);
  const busy = make(false);
  await busy.kit.hands.begin(signal);
  assert.ok((await fill(busy.kit, target, field, "new", signal)).ok);
  assert.equal(busy.w.sent[0], "idle");
});
test("a look that took too long, or no watcher, waits for idle hands again", async () => {
  let now = 0;
  const { w, kit, signal } = screen({ selects: true });
  kit.hands = new Hands(kit.desktop, { now: () => now, observe: async () => ({ finish: async () => true, close: async () => {} }) });
  await kit.hands.begin(signal);
  now = 1300;
  await kit.hands.still(signal);
  assert.deepEqual(w.sent, ["idle"]);
  kit.hands = new Hands(kit.desktop, { observe: async () => { throw Error("no helper"); } });
  await kit.hands.begin(signal);
  await kit.hands.still(signal);
  assert.deepEqual(w.sent, ["idle", "idle"]);
});
test("what an earlier watcher saw is remembered when the next one takes over", async () => {
  for (const busy of [0, 1, -1]) {
    const { kit, signal } = screen();
    let n = 0;
    const hands = new Hands(kit.desktop, { renew: 5, observe: async () => { const i = ++n; return { finish: async () => i !== busy, close: async () => {} }; } });
    await hands.begin(signal);
    await new Promise((r) => setTimeout(r, 60));
    if (busy === 1) {
      assert.equal(await hands.quiet(signal), false);
      assert.equal(await hands.look(signal), true);
      await hands.still(signal); // It waits for a gap, and stops nothing.
      await hands.own(signal);
      assert.equal(hands.stirred, false, "what was before our own input is over");
    } else {
      assert.ok(n > 2);
      assert.equal(await hands.quiet(signal), true);
      await hands.still(signal);
    }
    await hands.rest();
  }
  // The pointer that is somewhere else, and a watcher nobody hears from.
  const { w, kit, signal } = screen();
  const hands = new Hands(kit.desktop, { observe: async () => ({ finish: async () => true, close: async () => {} }) });
  await hands.begin(signal);
  assert.equal(await hands.quiet(signal), true);
  w.cursor = { x: w.cursor.x + 9, y: w.cursor.y };
  assert.equal(await hands.quiet(signal), false);
  await hands.rest();
  hands.observe = async () => { throw Error("no helper"); };
  await hands.begin(signal);
  assert.equal(await hands.quiet(signal), false);
  await hands.rest();
});
test("a button that serves another row by now is not pressed", async () => {
  const { w, kit, signal } = screen();
  const edit = { id: 5, role: "button", name: "Edit", row: "Quay at dawn", box: [300, 20, 60, 30] };
  let row = edit.row;
  kit.reader.read = async () => ({ windows: [{ address: target.address, active: true, kit: "gtk4" }], controls: [{ ...edit, row }], unnamed: [] });
  // The list changes while the pointer is on its way.
  w.onMove = () => (row = "Lamp room");
  await assert.rejects(press(kit, target, edit, signal), { code: "CHANGED" });
  assert.equal(w.sent.includes("click"), false);
  w.onMove = undefined;
  row = edit.row;
  await press(kit, target, edit, signal);
  assert.ok(w.sent.includes("click"));
});
test("adding types only after the caret is known to be at the end", async () => {
  const go = async (end, item = field) => {
    const { w, kit, signal } = screen();
    kit.reader.atEnd = async () => end;
    // Keys with Shift are fixed ones too.
    const exec = kit.desktop.exec;
    kit.desktop.exec = async (file, args, s, text) => {
      const m = /mods = "(\w*)", key = "(End|Return)"/.exec(args[1] ?? "");
      if (text === undefined && m) return w.sent.push(m[1] + m[2]), (m[2] === "Return" && (w.value += "\n")), "ok";
      return exec(file, args, s, text);
    };
    kit.reader.check = async (list, [c]) => [{ found: true, active: true, focused: w.focused, ...(c.after && { match: w.value.startsWith("old") && w.value.endsWith(c.expect) }) }];
    return { r: await fill(kit, target, item, "new", signal, { add: true }), w };
  };
  let { r, w } = await go({ ready: false, gap: "" });
  assert.deepEqual(r, { ok: false, why: "end" });
  assert.equal(w.value, "old");
  ({ r, w } = await go({ ready: true, gap: "space" }));
  assert.deepEqual([r, w.value], [{ ok: true }, "old new"]);
  ({ r, w } = await go({ ready: true, gap: "line" }, { ...field, lines: true }));
  assert.deepEqual([r, w.value], [{ ok: true }, "old\nnew"]);
  assert.ok(w.sent.includes("CTRLEnd") && w.sent.includes("SHIFTReturn") && !w.sent.includes("Return"));
});
test("a slider stops at its number, and is not called set when it can't hold it", async () => {
  const go = async (value, { by = 5, stuck = false, from = 40 } = {}) => {
    const { w, kit, signal } = screen();
    const item = { id: 7, role: "slider", name: "Level", box: [20, 20, 200, 20], scale: [0, 40, 100, by] };
    let at = from;
    kit.reader.read = async () => ({ windows: [{ address: target.address, active: true, kit: "gtk4" }], controls: [{ ...item, focused: true, scale: [0, at, 100, by] }], unnamed: [] });
    kit.reader.check = async () => [{ found: true, active: true, focused: true }];
    kit.desktop.exec = async (file, args) => {
      const [, k] = /key = "(Left|Right|Home|End)"/.exec(args[1]);
      w.sent.push(k);
      if (stuck) return "ok";
      if (k === "Home" || k === "End") at = k === "End" ? 100 : 0;
      else at += k === "Right" ? by : -by;
      return "ok";
    };
    return { r: await slide(kit, target, item, value, signal), at, w };
  };
  let { r, at, w } = await go("55");
  assert.deepEqual([r, at], [{ ok: true }, 55]);
  ({ r, w } = await go("120"));
  assert.deepEqual([r.ok, r.why, w.sent], [false, "range", []]);
  assert.equal((await go("52")).r.ok, false);
  // The press landed between two steps. Counted from the low end it can be met.
  // It never goes by way of the far end, which would be full volume.
  ({ r, at, w } = await go("55", { from: 52.3 }));
  assert.deepEqual([r, at], [{ ok: true }, 55]);
  assert.ok(!w.sent.includes("End"));
  ({ r, at } = await go("20", { from: 21.7 }));
  assert.deepEqual([r, at], [{ ok: true }, 20]);
  assert.equal((await go("55", { stuck: true })).r.ok, false);
  await assert.rejects(go("loud"), { code: "INPUT" });
});
test("a slider with many steps never passes far beyond its number on the way", async () => {
  // The press sets a value with a fraction, as a GTK scale does, and an arrow
  // key adds one whole step to it.
  const go = async (value, high, { whole = false, frac = 0.4 } = {}) => {
    const { w, kit, signal } = screen();
    const item = { id: 7, role: "slider", name: "Level", box: [20, 20, 200, 20] };
    let at = 10, seen = [];
    const set = (v) => seen.push((at = Math.max(0, Math.min(high, v))));
    const scale = () => [0, at, high, 1];
    kit.reader.read = async () => ({ windows: [{ address: target.address, active: true, kit: "gtk4" }], controls: [{ ...item, focused: true, scale: scale() }], unnamed: [] });
    kit.reader.check = async () => [{ found: true, active: true, focused: true }];
    kit.desktop.press = async () => {
      const v = ((w.cursor.x - 30) / 180) * high;
      set(whole ? Math.round(v) : Math.floor(v) + (w.cursor.x % 3 ? frac : 0));
    };
    kit.desktop.exec = async (file, args) => {
      const [, k] = /key = "(Left|Right|Home|End)"/.exec(args[1]);
      set(k === "End" ? high : k === "Home" ? 0 : at + (k === "Right" ? 1 : -1));
      return "ok";
    };
    const r = await slide(kit, target, { ...item, scale: scale() }, value, signal);
    return { r, at, most: Math.max(...seen) };
  };
  for (const [value, high] of [["55", 100], ["60", 100], ["95", 100], ["520", 1000], ["12", 1000]]) {
    const { r, at, most } = await go(value, high);
    assert.deepEqual([r, at], [{ ok: true }, Number(value)], value + " of " + high);
    assert.ok(most <= Number(value) + high * 0.05, value + " of " + high + " went up to " + most);
  }
  // It can't be met at all. Then the nearest value stays, and is told.
  const { r, at, most } = await go("520.7", 1000, { whole: true });
  assert.deepEqual([r.ok, r.why, r.near], [false, "value", at]);
  assert.ok(Math.abs(at - 520.7) <= 1, String(at));
  assert.ok(most < 600);
});
