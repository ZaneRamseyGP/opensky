"use strict";
// live/see-point.js without a desktop: a painted window, letters that a small
// stand-in can read, and a list of what was really pressed.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SeePoint } = require("../live/see-point");
const sight = require("../live/see-point-read");
const naming = require("../live/see-point-name");

const SCALE = 2;
const [W, H] = [800, 600];
// Letters: an upright bar and nine squares, so that a program can read them.
const signs = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789€.…-/:";
const code = (c) => ((signs.indexOf(c) + 1) * 185) % 511;
const back = new Map([...signs].map((c) => [code(c), c]));
assert.equal(back.size, signs.length);
const [GW, GH, STEP] = [16, 20, 20];
const GAP = 8; // Between two words.
const wide = (t) => [...t].reduce((n, c) => n + (c === " " ? GAP : STEP), 0) / SCALE;

class Screen {
  constructor() {
    this.items = [];
    this.presses = [];
    this.pointer = null;
    this.over = [];
    this.rect = [0, 0, W, H];
    this.controls = [];
    this.enter = null;
  }
  // [x, y, w, h] in desktop places. Later ones lie on top.
  box(rect, shade, key) {
    this.items.push({ rect, shade, key });
    return this;
  }
  text(x, y, text, more = {}) {
    this.items.push({ rect: [x, y, wide(text), GH / SCALE], text, ...more });
    return this;
  }
  // All that is there so far gets darker, as under a dialog.
  darker(much = 0.6) {
    this.items.push({ darker: much, rect: [0, 0, 0, 0] });
    return this;
  }
  button(x, y, text, key = text, w = wide(text) + 24) {
    return this.box([x, y, w, 26], 225, key).text(x + 12, y + 8, text, { key });
  }
  paint() {
    const [w, h] = [W * SCALE, H * SCALE];
    const g = new Uint8Array(w * h).fill(250);
    const fill = (x, y, a, b, v) => {
      for (let j = Math.max(0, y); j < Math.min(h, y + b); j++) g.fill(v, j * w + Math.max(0, x), j * w + Math.min(w, x + a));
    };
    for (const i of this.items) {
      if (i.darker) {
        for (let k = 0; k < g.length; k++) g[k] = Math.round(g[k] * i.darker);
        continue;
      }
      const [x, y, a, b] = i.rect.map((n) => Math.round(n * SCALE));
      if (i.text === undefined) {
        fill(x, y, a, b, 120);
        fill(x + 2, y + 2, a - 4, b - 4, i.shade);
        continue;
      }
      let at = x;
      [...i.text].forEach((c) => {
        const u = at;
        at += c === " " ? GAP : STEP;
        if (c === " ") return;
        const bits = code(c);
        fill(u, y, 2, GH, i.ink ?? 20);
        for (let k = 0; k < 9; k++) if (bits & (1 << k)) fill(u + 4 + 4 * (k % 3), y + 1 + 6 * Math.floor(k / 3), 4, 6, i.ink ?? 20);
      });
    }
    if (this.dim) for (let i = 0; i < g.length; i++) g[i] *= 0.6;
    return g;
  }
  grab([x, y, w, h], scale) {
    const all = this.paint();
    const [l, t, a, b] = [x, y, w, h].map((n) => Math.round(n * scale));
    const head = Buffer.from(`P6\n${a} ${b}\n255\n`);
    const out = Buffer.alloc(head.length + 3 * a * b, 0);
    head.copy(out);
    for (let j = 0; j < b; j++)
      for (let i = 0; i < a; i++) {
        const v = i + l < W * SCALE && j + t < H * SCALE ? all[(j + t) * W * SCALE + i + l] : 0;
        out.fill(v, head.length + 3 * (j * a + i), head.length + 3 * (j * a + i) + 3);
      }
    return out;
  }
  at(p) {
    return this.items.findLast((i) => i.key && sight.holds(i.rect, p))?.key ?? null;
  }
}
// Reads the painted letters back, at one or two times their size.
function read(pgm) {
  const [, w, h] = /^P5\n(\d+) (\d+)\n255\n/.exec(pgm.subarray(0, 30).toString("latin1")).map(Number);
  const g = pgm.subarray(pgm.length - w * h);
  const out = [];
  const taken = new Uint8Array(w * h);
  const dark = (x, y) => x >= 0 && y >= 0 && x < w && y < h && g[y * w + x] < 90;
  for (const z of [2, 1])
    for (let y = 0; y + GH * z <= h; y++)
      for (let x = 0; x + GW * z <= w; x++) {
        if (taken[y * w + x] || !dark(x, y) || dark(x - 1, y) || dark(x, y - 1) || dark(x + 2 * z, y) || dark(x, y + GH * z)) continue;
        let bar = true;
        for (let k = 0; k < GH * z && bar; k++) bar = dark(x, y + k) && dark(x + 2 * z - 1, y + k) && !dark(x + 2 * z, y + k);
        if (!bar) continue;
        let bits = 0;
        for (let k = 0; k < 9; k++) if (dark(x + z * (6 + 4 * (k % 3)), y + z * (4 + 6 * Math.floor(k / 3)))) bits |= 1 << k;
        const c = back.get(bits);
        if (!c) continue;
        for (let j = 0; j < GH * z; j++) taken.fill(1, (y + j) * w + x, (y + j) * w + x + GW * z);
        out.push({ c, x, y, z });
      }
  const rows = new Map();
  for (const o of out) rows.set(o.y, [...(rows.get(o.y) ?? []), o]);
  let line = 0;
  const tsv = [];
  for (const row of [...rows.values()]) {
    row.sort((a, b) => a.x - b.x);
    let word = null;
    const words = [];
    for (const o of row) {
      if (word && o.x - word.end === STEP * o.z) (word.text += o.c), (word.end = o.x);
      else {
        if (!word || o.x - word.end > 2 * STEP * o.z) line++;
        words.push((word = { text: o.c, x: o.x, y: o.y, end: o.x, z: o.z, line }));
      }
    }
    for (const q of words) tsv.push(["5", "1", "1", "1", q.line, "1", q.x, q.y, q.end - q.x + GW * q.z, GH * q.z, "95", q.text].join("\t"));
  }
  return tsv.join("\n");
}
const error = (code) => Object.assign(Error(code), { code });

function rig(screen) {
  const target = () => ({ address: "0x1", pid: 7, title: "Orders", rect: [...screen.rect] });
  const click = (how) => {
    const key = screen.at(screen.pointer);
    screen.presses.push(how ? `${how}:${key}` : key);
    screen.react?.(key, how);
  };
  const desktop = {
    query: async (what) =>
      what === "monitors"
        ? [{ x: 0, y: 0, width: W * SCALE, height: H * SCALE, scale: SCALE, transform: 0 }]
        : what === "clients"
          ? [{ address: "0x1", at: screen.rect.slice(0, 2), size: screen.rect.slice(2), mapped: true, workspace: { id: 1 } }]
          : {},
    check: async () => target(),
    pointCheck: async (_, p) => {
      if (screen.over.some((b) => sight.holds(b, p))) throw error("COVERED");
    },
    move: async (p) => {
      screen.pointer = { ...p };
      screen.enter?.(p);
    },
    press: async () => click(),
    exec: async (_, args) => click(args.at(-1) === "right" ? "right" : ""),
  };
  const reader = {
    read: async () => ({ controls: screen.controls.map((c) => ({ ...c })), plain: [], unnamed: [] }),
    check: async (_, list) => list.map((c) => ({ found: screen.controls.some((o) => o.id === c.id) })),
  };
  const hands = { still: async () => screen.person && Promise.reject(error("USER")), own: async () => {}, at: null };
  return { point: new SeePoint({ desktop, reader, hands, grab: async (b, s) => screen.grab(b, s), read: async (pgm) => read(pgm), wait: async () => {} }), target: target() };
}
// A list where every row has the same button.
const people = [["2041", "Nadia Berg"], ["2042", "Tomas Reyes"], ["2044", "Oskar Lind"], ["2046", "Oskar Lind"]];
function list(screen, rows = people, y = 40) {
  screen.items = [];
  rows.forEach(([no, name], i) => screen.text(40, y + 44 * i + 8, no).text(140, y + 44 * i + 8, name).button(400, y + 44 * i, "Pay", "pay:" + no));
  return screen;
}
const spot = (screen, key) => sight.middle(screen.items.find((i) => i.key === key && !i.text).rect);
async function pointed(screen, key, more) {
  const { point, target } = rig(screen);
  const look = await point.look(target);
  return { point, target, look, found: await point.find(look, typeof key === "string" ? spot(screen, key) : key, more) };
}

test("a stand-in reads what is painted", async () => {
  const s = new Screen().text(50, 50, "Nadia Berg").button(50, 90, "Save");
  const pic = sight.picture(s.grab([0, 0, W, H], 2), { x: 0, y: 0, scale: 2 });
  assert.deepEqual((await sight.words(pic, { read: async (p) => read(p) })).map((l) => l.text), ["Nadia Berg", "Save"]);
});

test("a button is named from the picture, with its row, and pressed once", async () => {
  const s = list(new Screen());
  const { point, found } = await pointed(s, "pay:2044");
  assert.equal(found.name, "Pay");
  assert.match(found.row, /2044/);
  assert.match(found.row, /Oskar Lind/);
  assert.equal(found.another.name, "Pay");
  assert.equal((await point.press(found)).ok, true);
  assert.deepEqual(s.presses, ["pay:2044"]);
  // One approval, one press.
  assert.deepEqual(await point.press(found), { ok: false, why: "used" });
  assert.equal(s.presses.length, 1);
});

test("identical buttons in a list that gained a row: nothing is pressed", async () => {
  const s = list(new Screen());
  const { point, target, found } = await pointed(s, "pay:2044");
  list(s, [["2040", "Tuva Dahl"], ...people]);
  const r = await point.press(found);
  assert.equal(r.ok, false);
  assert.equal(r.why, "row");
  assert.deepEqual(s.presses, []);
  // The same thing at its new place keeps the approval. The other does not.
  const look = await point.look(target);
  assert.equal(point.still(found, await point.find(look, spot(s, "pay:2044"))), true);
  assert.equal(point.still(found, await point.find(look, spot(s, "pay:2046"))), false);
});

test("a row that comes in while the pointer arrives", async () => {
  const s = list(new Screen());
  const { point, found } = await pointed(s, "pay:2042");
  s.enter = () => list(s, [["2040", "Tuva Dahl"], ...people]);
  assert.equal((await point.press(found)).ok, false);
  assert.deepEqual(s.presses, []);
});

test("two rows that look the same are not told apart, so nothing may change", async () => {
  const twins = [["2044", "Oskar Lind"], ["2044", "Oskar Lind"], ["2045", "Ida Holm"]];
  const s = list(new Screen(), twins);
  const { point, target, found } = await pointed(s, { x: 412 + 20, y: 40 + 13 });
  assert.equal(point.still(found, await point.find(await point.look(target), { x: 412 + 20, y: 84 + 13 })), false);
  list(s, [...twins, ["2050", "Lea Roth"]]);
  assert.equal((await point.press(found)).ok, false);
  assert.deepEqual(s.presses, []);
});

test("the light under the pointer is no change, another word there is", async () => {
  const twins = [["2044", "Oskar Lind"], ["2044", "Oskar Lind"], ["2045", "Ida Holm"]];
  for (const word of [null, "Print"]) {
    const s = list(new Screen(), twins).button(400, 400, "Close", "close");
    const { point, target } = rig(s);
    const box = s.items.find((i) => i.key === "close" && !i.text);
    point.hands.at = sight.middle(box.rect);
    box.shade = 205;
    const found = await point.find(await point.look(target), { x: 412 + 20, y: 40 + 13 });
    box.shade = 225;
    if (word) s.items.find((i) => i.key === "close" && i.text).text = word;
    assert.equal((await point.press(found)).ok, !word);
    assert.equal(s.presses.length, word ? 0 : 1);
  }
});

test("the frame of the keyboard comes and goes, the sign inside of it does not", async () => {
  for (const [word, ok] of [["Print", true], ["Remove", false]]) {
    const s = list(new Screen(), [["2044", "Oskar Lind"], ["2045", "Ida Holm"]]).button(400, 400, "Print", "print");
    const { point, target } = rig(s);
    const box = s.items.find((i) => i.key === "print" && !i.text);
    const [x, y, w, h] = box.rect;
    const frame = [[x, y, w, 2], [x, y + h - 2, w, 2], [x, y, 2, h], [x + w - 2, y, 2, h]].map((rect) => ({ rect, shade: 60 }));
    s.items.push(...frame);
    const found = await point.find(await point.look(target), { x: x + w / 2, y: y + h / 2 });
    s.items = s.items.filter((i) => !frame.includes(i));
    s.items.find((i) => i.key === "print" && i.text).text = word;
    assert.equal((await point.press(found)).ok, ok, word);
  }
});
test("one other digit, another word, covered, moved: nothing is pressed", async (t) => {
  const cases = {
    digit: (s) => list(s, people.map(([no, n]) => [no === "2046" ? "2048" : no, n])),
    renamed: (s) => (s.items.find((i) => i.text === "Pay" && i.key === "pay:2046").text = "Del"),
    covered: (s) => s.over.push([380, 0, 200, 400]),
    moved: (s) => list(s, people, 58),
    dialog: (s) => (s.dim = true),
    longer: (s) => list(s, people.map(([no, n]) => [no, no === "2046" ? n + "e" : n])),
    "longer number": (s) => list(s, people.map(([no, n]) => [no === "2046" ? no + "7" : no, n])),
    taken: (s) => (s.items.find((i) => i.key === "pay:2046" && !i.text).shade = 150),
  };
  for (const [name, change] of Object.entries(cases))
    await t.test(name, async () => {
      const s = list(new Screen());
      const { point, found } = await pointed(s, "pay:2046");
      change(s);
      const r = await point.press(found);
      assert.equal(r.ok, false);
      assert.ok(r.why);
      assert.deepEqual(s.presses, []);
    });
});

// A stand-in for the helper that takes a last picture and clicks with the same breath.
function helped(screen, point) {
  const grab = (b) => {
    const p = sight.picture(screen.grab(b, SCALE), { x: b[0], y: b[1], scale: SCALE });
    return { w: p.w, h: p.h, rgb: p.rgb, gray: p.gray };
  };
  let box, seen;
  point.quick = {
    shot: async (b) => grab(b),
    settle: async () => ({ calm: true }),
    move: async () => null,
    guard: async (b) => ((box = b), (seen = grab(b))),
    click: async (button, times, anyway) => {
      screen.before?.();
      const now = grab(box);
      if (!anyway && Buffer.compare(Buffer.from(now.gray), Buffer.from(seen.gray))) return { pic: (seen = now) };
      screen.presses.push(screen.at(screen.pointer));
      return { sent: true, gap: 0 };
    },
  };
}
test("what changes between the last check and the click is still seen", async (t) => {
  const cases = {
    "another row": [(s) => list(s, people.map(([no, n]) => [no === "2046" ? "2048" : no, n])), []],
    longer: [(s) => list(s, people.map(([no, n]) => [no, no === "2046" ? n + "e" : n])), []],
    moved: [(s) => list(s, people, 58), []],
    nothing: [() => {}, ["pay:2046"]],
    "the light under the pointer": [(s) => (s.items.find((i) => i.key === "pay:2046" && !i.text).shade = 215), ["pay:2046"]],
  };
  for (const [name, [change, pressed]] of Object.entries(cases))
    await t.test(name, async () => {
      const s = list(new Screen());
      const { point, found } = await pointed(s, "pay:2046");
      helped(s, point);
      s.before = () => ((s.before = null), change(s));
      const r = await point.press(found);
      assert.deepEqual(s.presses, pressed);
      assert.equal(r.ok, pressed.length > 0, r.why);
    });
});

test("cards beside each other: words at the same height on another card tell nothing", async () => {
  const paint = (s, all) => {
    s.items = [];
    all.forEach(([, name], i) => s.box([30 + 250 * (i % 3), 40 + 120 * Math.floor(i / 3), 230, 100], 240).text(45 + 250 * (i % 3), 52 + 120 * Math.floor(i / 3), name).button(45 + 250 * (i % 3), 100 + 120 * Math.floor(i / 3), "Pay", "pay:" + all[i][0]));
    return s.text(500, 15, new Date().toTimeString().slice(0, 8));
  };
  const all = [["1", "Nadia Berg"], ["2", "Tomas Reyes"], ["3", "Ida Holm"], ["4", "Lea Roth"]];
  const s = paint(new Screen(), all);
  const { point, target, found } = await pointed(s, "pay:2");
  assert.match(found.row, /Tomas Reyes/);
  assert.doesNotMatch(found.row, /Nadia|Ida/);
  paint(s, [["9", "Tuva Dahl"], ...all]);
  assert.equal((await point.press(found)).ok, false);
  assert.deepEqual(s.presses, []);
  assert.equal(point.still(found, await point.find(await point.look(target), spot(s, "pay:2"))), true);
  assert.equal(point.still(found, await point.find(await point.look(target), spot(s, "pay:1"))), false);
});

test("a clock and a change elsewhere do not stop a press", async () => {
  const s = list(new Screen()).text(600, 560, "10:15:01");
  const { point, found } = await pointed(s, "pay:2042");
  s.items.at(-1).text = "10:15:03";
  s.items.find((i) => i.text === "Nadia Berg").text = "Nadia Borg";
  assert.equal((await point.press(found)).ok, true);
  assert.deepEqual(s.presses, ["pay:2042"]);
});

test("a clock read without its colon has to go on counting, the number of a row does not", async () => {
  for (const goes of [true, false]) {
    const s = new Screen().text(200, 408, "114").button(400, 400, "Next", "next").text(200, 508, "120").button(400, 500, "Next", "other");
    const { point, found } = await pointed(s, "next");
    const count = s.items.find((i) => i.text === "114");
    count.text = "115";
    point.wait = async (ms) => void (goes && ms > 1000 && (count.text = "117"));
    assert.equal((await point.press(found)).ok, goes);
    assert.equal(s.presses.length, goes ? 1 : 0);
  }
});

test("the person taking over throws and presses nothing", async () => {
  const s = list(new Screen());
  const { point, found } = await pointed(s, "pay:2042");
  s.person = true;
  await assert.rejects(point.press(found), { code: "USER" });
  assert.deepEqual(s.presses, []);
});

test("outside the window and under another window there is nothing to point at", async () => {
  const s = list(new Screen());
  s.rect = [0, 0, 500, 600];
  const { point, look } = await pointed(s, "pay:2042");
  assert.equal((await point.find(look, { x: 600, y: 60 })).why, "outside");
  s.over.push([300, 0, 200, 600]);
  assert.equal((await point.press(await point.find(look, spot(s, "pay:2042")))).why, "covered");
  assert.deepEqual(s.presses, []);
});

test("the app and the picture name different things: what is drawn on top counts", () => {
  const s = new Screen().box([100, 100, 200, 60], 240).text(120, 124, "Book back in");
  const pic = sight.picture(s.grab([0, 0, W, H], 2), { x: 0, y: 0, scale: 2 });
  const lines = [{ text: "Book back in", sure: 95, box: [120, 124, 120, 10] }];
  const state = { controls: [{ id: "a", role: "button", name: "Belt sander", box: [90, 90, 400, 80] }], plain: [], unnamed: [] };
  const n = naming.name({ state, lines, pic, changed: false }, { x: 150, y: 129 });
  assert.equal(n.name, "Book back in");
  assert.equal(n.by, "picture");
  // An app that says the same is asked for its kind and its row as well.
  state.controls[0].name = "Book back in";
  assert.equal(naming.name({ state, lines, pic, changed: false }, { x: 150, y: 129 }).by, "both");
});

test("a control that has no letters keeps no name, and a tip gives it one", async () => {
  const s = new Screen().box([100, 100, 30, 26], 235, "tool").box([110, 106, 10, 12], 60, "tool").text(300, 300, "Ledger");
  const { point, target, found } = await pointed(s, { x: 115, y: 112 }, { tip: false });
  assert.equal(found.name, "");
  const card = point.card(found);
  assert.equal(card.unknown, true);
  assert.equal(point.proposal(found).item, undefined);
  s.enter = () => s.items.some((i) => i.tip) || s.text(125, 135, "Save a copy", { tip: true });
  const again = await point.find(await point.look(target), { x: 115, y: 112 }, { tip: true });
  assert.equal(again.name, "Save a copy");
  assert.equal(again.by, "tip");
});

test("letters: a mark behind them is no change, another digit is", () => {
  const shot = (text, shade) => sight.picture(new Screen().box([80, 80, 300, 40], shade).text(100, 95, text).grab([0, 0, W, H], 2), { x: 0, y: 0, scale: 2 });
  const box = [98, 93, 90, 14];
  assert.equal(sight.same(shot("2046", 250), shot("2046", 200), box), true);
  assert.equal(sight.same(shot("2046", 250), shot("2047", 250), box), false);
  assert.equal(sight.same(shot("2046", 250), shot("2048", 200), box), false);
  assert.equal(sight.equal("2046", "2047"), false);
  assert.equal(sight.equal("Invoice 2046", "Invoice 2047"), false);
  assert.equal(sight.equal("Save…", "save"), true);
  assert.equal(sight.equal("Send", "Save"), false);
});

test("a yes does not go on under a dialog, or for something ticked meanwhile", async () => {
  const s = list(new Screen());
  s.controls = [{ id: 1, role: "checkbox", name: "Gift", box: [600, 300, 26, 26], checked: false }];
  s.box([600, 300, 26, 26], 230, "gift").text(640, 308, "Gift");
  const { point, target, found } = await pointed(s, "gift");
  assert.equal(found.name, "Gift");
  const again = async () => point.find(await point.look(target), spot(s, "gift"));
  assert.equal(point.still(found, await again()), true);
  s.controls[0].checked = true;
  assert.equal(point.still(found, await again()), false);
  assert.equal((await point.press(found)).why, "state");
  s.controls[0].checked = false;
  s.dim = true;
  assert.equal(point.still(found, await again()), false);
  assert.equal((await point.press(found)).why, "dimmed");
  assert.deepEqual(s.presses, []);
});

test("a clock beside a button is no tip and no name", async () => {
  const s = new Screen().box([100, 100, 30, 26], 235, "tool").box([110, 106, 10, 12], 60, "tool").text(150, 108, "10:15:01");
  s.enter = () => (s.items.at(-1).text = "10:15:04");
  const { found } = await pointed(s, { x: 115, y: 112 });
  assert.equal(found.name, "");
});

test("a filled circle and an empty one, and a sign on a ground that fades", () => {
  const make = (paint) => {
    const [w, h] = [128, 64];
    const g = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = paint(x - 40, y - 32, y);
    return { w, h, scale: 2, x: 0, y: 0, gray: g };
  };
  const box = [0, 0, 64, 32];
  const ring = (fill, line) => make((x, y) => (Math.hypot(x, y) > 18 ? 255 : Math.hypot(x, y) > 14 ? line : fill));
  assert.equal(sight.same(ring(255, 224), ring(255, 224), box), true);
  assert.equal(sight.same(ring(132, 132), ring(255, 224), box), false);
  assert.equal(sight.same(ring(255, 224), ring(132, 132), box), false);
  // A cross on a button that is lighter under the pointer.
  const cross = (top) => make((x, y, v) => (Math.abs(Math.abs(x) - Math.abs(y)) < 5 && Math.abs(x) < 24 ? 100 : top - Math.floor(v / 6)));
  assert.equal(sight.same(cross(250), cross(254), box), true);
});

// ---- Menus. The card closes them, so the app opens them again itself. -----
const entries = ["Mark as paid", "Send reminder", "Delete order"];
function menu(s, key, names = entries, x = 300, y = 60) {
  s.box([x, y, 190, 28 * names.length + 8], 210, "menu");
  names.forEach((e, i) => s.box([x + 4, y + 4 + 28 * i, 182, 28], 210, `${key}>${e}`).text(x + 16, y + 13 + 28 * i, e, { key: `${key}>${e}` }));
}
async function opened(s, names) {
  s.react = (key, how) => {
    if (how === "right") menu(s, key, s.entries ?? names);
    else if (key?.includes(">")) list(s, s.rows ?? people);
  };
  const first = await pointed(s, "pay:2044", { button: "right" });
  assert.equal((await first.point.press(first.found)).ok, true);
  const look = await first.point.look(first.target, { opener: first.found });
  assert.ok(look.menu);
  const found = await first.point.find(look, { x: 340, y: 60 + 13 + 5 });
  s.presses.length = 0;
  return { ...first, found };
}
test("an entry of a menu is named with its path and pressed after the card closed it", async () => {
  const s = list(new Screen());
  const { point, found } = await opened(s, entries);
  assert.equal(found.name, "Mark as paid");
  assert.equal(found.popup, true);
  assert.match(found.path[0], /^Menu of Pay \(.*2044.*\)$/);
  assert.equal(found.path[1], "Mark as paid");
  assert.match(point.card(found).name, /^Menu of .* > Mark as paid$/);
  list(s); // The card came up, and the menu went away.
  const r = await point.press(found);
  assert.equal(r.ok, true);
  assert.equal(r.reopened, true);
  assert.deepEqual(s.presses, ["right:pay:2044", "pay:2044>Mark as paid"]);
});
test("a menu that is still fading in is read again", async () => {
  const s = list(new Screen());
  const { point, found } = await opened(s, entries);
  list(s);
  const grab = point.grab;
  let since; // For so long its words can't be read yet, however busy the computer is.
  point.grab = async (...a) => {
    const up = s.items.filter((i) => i.text && String(i.key).includes(">"));
    if (up.length) since ??= performance.now();
    const ink = performance.now() - since < 300 ? 170 : undefined;
    for (const i of up) i.ink = ink;
    return grab(...a);
  };
  const r = await point.press(found);
  assert.equal(r.ok, true);
  assert.deepEqual(s.presses, ["right:pay:2044", "pay:2044>Mark as paid"]);
});

test("another menu, or the menu of another row: nothing in it is pressed", async (t) => {
  const cases = {
    renamed: (s) => (s.entries = ["Mark as unpaid", "Send reminder", "Delete order"]),
    twice: (s) => (s.entries = ["Mark as paid", "Send reminder", "Mark as paid"]),
    "another column": (s) => (s.entries = ["Mark as paid   Mon", "Send reminder", "Delete order"]),
    row: (s) => (s.rows = [["2040", "Tuva Dahl"], ...people]),
  };
  for (const [name, change] of Object.entries(cases))
    await t.test(name, async () => {
      const s = list(new Screen());
      const { point, found } = await opened(s, entries);
      change(s);
      list(s, s.rows ?? people);
      const r = await point.press(found);
      assert.equal(r.ok, false);
      assert.deepEqual(s.presses.filter((k) => k.includes(">")), []);
    });
});

test("a later step of one answer: what the step before wrote is no surprise", async () => {
  const s = list(new Screen());
  const { point, target, look, found } = await pointed(s, "pay:2044");
  const other = await point.find(look, spot(s, "pay:2042"));
  // The first step changed its own row only.
  s.items.find((i) => i.text === "Tomas Reyes").text = "Tomas Paid";
  let after = await point.look(target);
  assert.equal((await point.press(found, { after, own: [other] })).ok, true);
  assert.deepEqual(s.presses, ["pay:2044"]);
  // It moved everything instead.
  const next = await point.find(await point.look(target), spot(s, "pay:2046"));
  list(s, [["2040", "Tuva Dahl"], ...people]);
  after = await point.look(target);
  assert.equal((await point.press(next, { after, own: [other] })).ok, false);
  assert.equal(s.presses.length, 1);
});

test("the card has the cut-out, the ring, the row and a second one of that name", async () => {
  const s = list(new Screen());
  const { point, found } = await pointed(s, "pay:2044");
  const card = point.card(found);
  assert.equal(card.name, "Pay");
  assert.match(card.row, /2044/);
  assert.equal(card.another, "Pay");
  assert.equal(card.picture.subarray(1, 4).toString(), "PNG");
  assert.ok(card.ring.x > 0 && card.ring.x < card.box[2] && card.ring.y > 0 && card.ring.y < card.box[3]);
  const p = point.proposal(found, { app: { name: "Orders" } });
  assert.match(p.item.name, /^Pay \(.*2044/);
  assert.equal(p.step.action, "click");
});

// ---- Whether the last steps worked, see see-proof.js ----
// A form with a field, a tick box and a button. "after" is what the last press does to it.
function formed(value = "18", on = true) {
  const s = new Screen().text(40, 40, "Degrees").box([40, 60, 200, 30], 254).text(50, 70, value, { key: "value" })
    .box([40, 120, 16, 16], 254, "tick").text(70, 123, "Vents").button(40, 160, "Save");
  return on ? s.box([44, 124, 8, 8], 30) : s;
}
const FULL = [0, 0, W, H];
async function checked(proof, after, { seen = formed("12", false), before, steps, waited, ...more } = {}) {
  if (before === undefined) before = formed();
  const { point } = rig(seen);
  const pic = await point.shot(FULL, undefined, SCALE);
  const right = before && (await rig(before).point.shot(FULL, undefined, SCALE));
  const now = rig(after).point;
  if (waited) now.wait = async () => waited();
  return await now.proven({
    proof: { words: [], all: false, ...proof }, seen: pic, own: FULL, before: right, finishing: true, since: 0,
    steps: steps ?? [
      { kind: "fill", what: "Degrees", text: "18", spot: { x: 140, y: 75 } },
      { kind: "press", what: "Vents tick box", spot: { x: 48, y: 128 } },
      { kind: "press", what: "Save", spot: { x: 70, y: 173 } },
    ], ...more,
  });
}
const saved = { words: ["Saved"] };

test("words that only now stand in the window prove the last press", async () => {
  assert.deepEqual(await checked(saved, formed().text(40, 220, "Saved")), { ok: true, why: "words" });
  // The app says it in its own words.
  assert.deepEqual(await checked({ words: ["Settings stored"] }, formed().text(40, 220, "All saved")), { ok: true, why: "usual" });
  assert.equal((await checked(saved, formed())).why, "nothing");
  // They stood there before.
  const old = () => formed().text(40, 220, "Saved");
  assert.equal((await checked(saved, old().text(40, 260, "Hall"), { before: old() })).ok, false);
  // With "and" all of them are needed.
  const both = { words: ["Saved", "Hall"], all: true };
  assert.equal((await checked(both, formed().text(40, 220, "Saved"))).ok, false);
  assert.equal((await checked(both, formed().text(40, 220, "Saved").text(40, 260, "Hall"))).ok, true);
});

test("a refusal, a draft or a notice is no proof, whatever else is there", async () => {
  for (const line of ["Not saved", "Saved as a draft", "Saving…", "Saved for 0 people only"])
    assert.equal((await checked(saved, formed().text(40, 220, line))).ok, false, line);
  assert.equal((await checked(saved, formed().text(40, 220, "Saved").text(40, 260, "Degrees must be 20"))).why, "trouble");
  const dark = formed().text(40, 220, "Saved");
  dark.dim = true;
  assert.equal((await checked(saved, dark)).why, "dimmed");
});

test("what was typed and ticked has to stand there right before the last press", async () => {
  const after = () => formed().text(40, 220, "Saved");
  assert.equal((await checked(saved, after(), { before: formed("12") })).why, "not typed");
  assert.equal((await checked(saved, after(), { before: formed("18", false) })).why, "not ticked");
});

test("a window that closed proves a press that something didn't catch", async () => {
  const empty = () => formed().text(300, 300, "Garden");
  assert.equal((await checked({ closed: true }, empty(), { gone: true })).ok, true);
  assert.equal((await checked({ closed: true }, empty(), { gone: true, came: true })).ok, false);
  assert.equal((await checked({ closed: true }, formed().text(40, 220, "Garden"))).ok, false);
});

test("a switch has to look different and stay so", async () => {
  const flip = { steps: [{ kind: "press", what: "Vents switch", spot: { x: 48, y: 128 } }], finishing: false };
  // Without a button that would have to take it.
  const lamp = (on) => {
    const s = formed("18", on);
    s.items = s.items.filter((i) => i.key !== "Save" && i.text !== "Save");
    return s;
  };
  const go = (screen) => checked({ changed: true }, screen, { ...flip, seen: lamp(false), before: null, since: performance.now() });
  assert.equal((await go(lamp(true))).ok, true);
  assert.equal((await go(lamp(false))).ok, false);
  // It goes back a moment later.
  const s = lamp(true);
  const paint = s.paint.bind(s);
  let back = false;
  s.paint = () => (back ? lamp(false).paint() : paint());
  const got = await checked({ changed: true }, s, { ...flip, seen: lamp(false), before: null, since: performance.now(), waited: () => (back = true) });
  assert.equal(back, true);
  assert.equal(got.ok, false);
});

test("what comes after the picture that done was said to is noticed", async () => {
  const seen = await rig(formed()).point.shot(FULL, undefined, SCALE);
  const turned = (screen, spot) => rig(screen).point.turned({ seen, own: FULL, spot });
  assert.equal(await turned(formed()), "");
  assert.equal(await turned(formed().text(40, 220, "Garden")), "");
  assert.match(await turned(formed().text(40, 220, "Could not be saved")), /Could not be saved/);
  assert.match(await turned(formed("18", false), { x: 48, y: 128 }), /different again/);
  // A line of the text itself, between two places that changed, that is only read otherwise the second time.
  const page = (more) => { const s = formed().text(300, 300, "Bags must be clear"); return more ? s.text(300, 40, "Garden").text(300, 500, more) : s; };
  const reread = async (more) => {
    const { point } = rig(page(more)), { text } = point;
    let n = 0; // The parts of the first picture are asked for before those of the second.
    point.text = async (...a) => { const i = n++, out = await text(...a); return i < n / 2 ? out.replaceAll("must", "mst") : out; };
    return point.turned({ seen: await rig(page()).point.shot(FULL, undefined, SCALE), own: FULL });
  };
  assert.equal(await reread("Garden"), "");
  assert.match(await reread("Could not be saved"), /Could not be saved/);
  // It was so already in "seen", but not yet in the picture that the model got.
  const late = formed().text(40, 220, "Could not be saved");
  const same = async (apart, spot) => rig(late).point.turned({ seen: await rig(late).point.shot(FULL, undefined, SCALE), own: FULL, spot, apart });
  assert.equal(await same([]), "");
  assert.match(await same([[44, 124, 8, 8]], { x: 48, y: 128 }), /different again/);
  assert.match(await same([...Array(22).keys()].map((i) => [40 + 8 * i, 220, 8, 8]), { x: 48, y: 128 }), /Could not be saved/);
  assert.equal(await same([[320, 40, 8, 8]], { x: 48, y: 128 }), "");
  // A letter here and there in a line that stood there all the time.
  assert.equal(await same([[56, 220, 8, 8], [144, 220, 8, 8]], { x: 48, y: 128 }), "");
});

test("the proof is read from the last line, also without its quotes", () => {
  const { claim } = require("../live/see-proof");
  assert.deepEqual(claim('if "Saved" or "Order placed": Ordered two.'), { proof: { words: ["Saved", "Order placed"], all: false }, text: "Ordered two." });
  assert.equal(claim('if "Saved" and "Hall": It is set.').proof.all, true);
  assert.deepEqual(claim("if Saved: It is saved.").proof.words, ["Saved"]);
  assert.equal(claim("if closed: It is sent.").proof.closed, true);
  assert.equal(claim("if changed: The lamp is on.").proof.changed, true);
  assert.equal(claim("Saved the note: all is well."), null);
  assert.equal(claim("If you want, I can do more."), null);
});
test("a field that took its old value back is known, an emptied one is not blamed", async () => {
  const at = { x: 140, y: 75 };
  const old = rig(formed("12")).point;
  const was = await old.field(await old.shot(FULL, undefined, SCALE), at, "18");
  assert.ok(was);
  assert.equal(await rig(formed("12").text(40, 220, "Saved")).point.asBefore(was), true);
  assert.equal(await rig(formed("18")).point.asBefore(was), false);
  const none = rig(formed("")).point;
  assert.equal(await none.field(await none.shot(FULL, undefined, SCALE), at, "18"), null);
  assert.equal(await old.field(await old.shot(FULL, undefined, SCALE), at, "12"), null);
});
test("an entry of a dialog is picked, not the same words in the window that it dims", async () => {
  const { pick } = require("../live/see-pick");
  const page = () => new Screen().text(40, 100, "Work").text(40, 130, "Iceland");
  const s = page();
  const { point, target } = rig(s);
  const seen = await point.snap([target]);
  s.box([300, 180, 300, 220], 250).text(330, 220, "Home").text(330, 260, "Iceland in Trips");
  // All but the dialog gets darker.
  const plain = s.paint.bind(s);
  s.paint = () => {
    const g = plain();
    for (let y = 0; y < H * SCALE; y++) for (let x = 0; x < W * SCALE; x++) if (x < 600 || x >= 1200 || y < 360 || y >= 800) g[y * W * SCALE + x] *= 0.8;
    return g;
  };
  const got = await pick(point, seen, "Iceland", { target, fresh: async () => null });
  assert.equal(got.ok, true);
  assert.ok(got.at.x > 300, JSON.stringify(got.at));
});
test("a word right beside a button is read by itself", async () => {
  // The reader of whole pictures misses it, as the real one does.
  const { point } = rig(formed());
  const before = await point.shot(FULL, undefined, SCALE);
  const after = rig(formed().text(130, 168, "Saved")).point;
  const one = after.text;
  after.text = async (pgm, signal, how) => (how?.mode === 7 ? one(pgm, signal, how) : (await one(pgm, signal, how)).split("\n").filter((l) => !/Saved$/.test(l)).join("\n"));
  const got = await after.proven({ proof: saved && { words: ["Saved"], all: false }, seen: before, own: FULL, before, finishing: true, since: 0, steps: [{ kind: "press", what: "Save button", spot: { x: 70, y: 173 } }] });
  assert.deepEqual(got, { ok: true, why: "words" });
});
test("an entry that is cut off is no trouble, and an app that is still at it is busy", async () => {
  const { trouble } = require("../live/see-proof");
  for (const t of ["07:00 Bins: recy...", "Something to do…"]) assert.equal(trouble.test(t), false, t);
  for (const t of ["Saving…", "Uploading 3 files...", "Not saved"]) assert.equal(trouble.test(t), true, t);
  assert.equal((await checked(saved, formed().text(40, 220, "Saving…"))).why, "busy");
  assert.equal((await checked(saved, formed().text(40, 220, "Saving…").text(40, 260, "Not saved"))).why, "trouble");
});
test("a chosen entry is proven by its words at another place", async () => {
  const menu = () => new Screen().text(40, 40, "Paper Glossy").text(300, 200, "Matte").text(300, 230, "Glossy");
  const steps = [{ kind: "press", what: "Matte", spot: { x: 320, y: 205 } }];
  const go = (after) => checked({ changed: true }, after, { seen: menu(), before: null, steps, finishing: false });
  assert.deepEqual(await go(new Screen().text(40, 40, "Paper Matte")), { ok: true, why: "shows" });
  // The menu went away and nothing says so.
  assert.equal((await go(new Screen().text(40, 40, "Paper Glossy"))).why === "shows", false);
  assert.equal((await go(new Screen().text(40, 40, "Paper Matte").text(40, 70, "Not saved"))).ok, false);
});
test("a card has to stand in the column it was dragged to", async () => {
  const board = (x) => new Screen().text(40, 40, "Doing").text(340, 40, "Later").text(600, 40, "Done").text(x, 100, "Hedge");
  const steps = [{ kind: "drag", what: "Hedge card", spot: { x: 50, y: 104 }, to: { x: 610, y: 104 } }];
  const go = (after) => checked({ changed: true }, after, { seen: board(40), before: null, steps, finishing: false });
  assert.deepEqual(await go(board(600)), { ok: true, why: "moved" });
  assert.equal((await go(board(340))).ok, false);
  assert.equal((await go(board(40))).ok, false);
  // In a calendar a little beside it is another hour.
  assert.equal((await go(board(600).text(40, 200, "09:00").text(40, 240, "10:00").text(40, 280, "11:00"))).ok, false);
});
test("a number beside plus and minus has to have moved by as much as was pressed", async () => {
  const row = (n) => new Screen().text(40, 40, "Rice").text(300, 40, "7").button(200, 100, "-", "less", 24).text(260, 108, String(n)).text(300, 108, "Peas");
  const steps = [1, 2, 3].map(() => ({ kind: "press", what: "minus button of Peas", spot: { x: 212, y: 113 } }));
  const go = (n) => checked({ changed: true }, row(n), { seen: row(5), before: null, steps, finishing: false });
  assert.deepEqual(await go(2), { ok: true, why: "counted" });
  assert.equal((await go(3)).ok, false);
  assert.equal((await go(5)).ok, false);
});
test("a new name counts once the field it was typed into is closed", async () => {
  const list = (name, open) => {
    const s = new Screen().text(40, 40, "Files");
    if (open) s.box([34, 92, 240, 26], 254);
    return s.text(40, 100, name);
  };
  const steps = [{ kind: "type", what: undefined, text: "Winter\n" }];
  const entered = await rig(list("Winter", true)).point.shot(FULL, undefined, SCALE);
  const go = (after) => checked({ words: ["Winter"] }, after, { seen: list("scan47"), before: null, steps, entered, finishing: false });
  assert.deepEqual(await go(list("Winter")), { ok: true, why: "entered" });
  assert.equal((await go(list("Winter", true))).ok, false);
  assert.equal((await go(list("scan47"))).ok, false);
  assert.equal((await go(list("Winter", true).text(40, 140, "Winter already exists"))).ok, false);
});
test("a file name typed in front of the old ending is no proof, and is noticed before the Enter", async () => {
  const { doubled } = require("../live/see-pick");
  assert.equal(doubled("Winter plan.pdf.pdf", "Winter plan.pdf"), true);
  assert.equal(doubled("Winter plan.pdf .pdf", "Winter plan.pdf"), true);
  assert.equal(doubled("Winter plan.pdf old.pdf", "Winter plan.pdf"), false);
  for (const line of ["Winter plan.pdf|.pdf", "Winter plan.pdfl.pdf", "Winter plan.pdf pdf", "Winter plan.pdf.pdf"]) assert.equal(doubled(line, "Winter plan.pdf", true), true, line);
  for (const line of ["Winter plan.pdf", "Winter plan.pdf old.pdf", "Winter plan.pdf pdfs"]) assert.equal(doubled(line, "Winter plan.pdf", true), false, line);
  assert.equal(doubled("Winter plan.pdf PDF", "Winter plan.pdf"), false);
  for (const [line, name] of [["Winter plan.pdf", "Winter plan.pdf"], ["Winter plan.txt.pdf", "Winter plan.pdf"], ["a.pdf.pdf", "a.pdf.pdf"], ["Winter Winter", "Winter"]]) assert.equal(doubled(line, name), false, line);
  const list = (name) => new Screen().text(40, 40, "Files").text(40, 100, name);
  const steps = [{ kind: "type", what: undefined, text: "Winter.pdf\n" }];
  const entered = await rig(list("Winter.pdf").box([34, 92, 240, 26], 254)).point.shot(FULL, undefined, SCALE);
  const go = (after) => checked({ words: ["Winter.pdf"] }, after, { seen: list("scan47.pdf"), before: null, steps, entered, finishing: false });
  assert.equal((await go(list("Winter.pdf"))).why === "ending twice", false);
  assert.equal((await go(list("Winter.pdf.pdf"))).ok, false);
});
test("what the person is told has to speak of all that was asked", () => {
  const { covers } = require("../live/see-proof");
  const two = "Hello, Fennimore Dental have finally paid, so please mark their invoice as paid. After that send Oskar Lind a reminder about the invoice he still owes us.";
  assert.equal(covers(two, "Fennimore Dental's invoice 2046 is marked as paid"), "Oskar");
  assert.equal(covers(two, "Fennimore Dental's invoice is marked as paid and Oskar Lind got a reminder"), "");
  assert.notEqual(covers("drill's back, book it in first. then can you give nadia another 2 weeks on the ladder", "The drill is booked in"), "");
  assert.equal(covers("change the closing time of the darkroom to 22:30 and save", "The darkroom closes at 22:30 now, saved"), "");
  assert.equal(covers("turn the pond lamp on, not the shed", "The pond lamp is on"), "");
});
test("a choice in a form proves nothing while its button is still waiting", async () => {
  const form = (time, button) => {
    const s = new Screen().text(40, 40, "Time").text(100, 40, time);
    return button ? s.button(40, 160, "Save booking") : s;
  };
  const steps = [{ kind: "press", what: "Time list", spot: { x: 110, y: 45 } }, { kind: "pick", what: "20:00", spot: { x: 110, y: 90 } }];
  const go = (button) => checked({ changed: true }, form("20:00", button), { seen: form("18:00", button).text(100, 85, "20:00"), before: null, steps, finishing: false });
  assert.equal((await go(false)).ok, true);
  assert.deepEqual(await go(true), { ok: false, why: "not taken" });
});
test("a single figure that was chosen counts when the list shows another one", async () => {
  const list = (n, ...more) => more.reduce((s, t, i) => s.text(60, 150 + 30 * i, t), new Screen().text(40, 40, "Walks").box([40, 60, 300, 30], 254).text(50, 70, n)).button(40, 300, "Book");
  // The reader misses figures.
  const blind = (screen) => {
    const point = rig(screen).point, one = point.text;
    point.text = async (...a) => (await one(...a)).split("\n").filter((l) => !/\t\d$/.test(l)).join("\n");
    return point;
  };
  const steps = [{ kind: "press", what: "Walks list", spot: { x: 190, y: 75 } }, { kind: "pick", what: "2", spot: { x: 65, y: 155 } }, { kind: "press", what: "Book button", spot: { x: 70, y: 313 } }];
  const go = async (n) => {
    const [seen, before] = await Promise.all([list("1"), list(n)].map((s) => rig(s).point.shot(FULL, undefined, SCALE)));
    return await blind(list(n).text(140, 308, "Booked")).proven({ proof: { words: ["Booked"], all: false }, seen, own: FULL, before, finishing: true, since: 0, steps });
  };
  assert.equal((await go("2")).ok, true);
  assert.deepEqual(await go("1"), { ok: false, why: "not chosen" });
});

// Rows with a button each, and the dialog that such a button brings up.
const tables = (names, value = () => "2") => names.reduce((s, n, i) => s.text(40, 40 + 44 * i, n).text(150, 40 + 44 * i, value(n)).button(240, 34 + 44 * i, "Edit", "edit " + n), new Screen());
const asked = (page, name, { top = 60, extra, filled = "2" } = {}) => {
  const s = page.darker().box([60, top, 260, 170], 250).text(76, top + 16, "Table " + name).text(76, top + 50, "Guests").box([150, top + 42, 120, 28], 254).text(158, top + 52, filled).button(230, top + 128, "Save");
  return extra ? s.text(76, top + 90, extra) : s;
};
const shot = (screen) => rig(screen).point.shot(FULL, undefined, SCALE);
const turns = require("../live/see-turn");
test("a dialog over a dimmed page is found, and the page is known again without it", async () => {
  const names = ["Ash", "Birch", "Cedar"];
  const [page, open, after] = await Promise.all([tables(names), asked(tables(names), "Birch"), tables(names, (n) => (n === "Birch" ? "3" : "2"))].map(shot));
  const over = turns.overlay(page, open, FULL);
  for (const [i, n] of [60, 60, 260, 170].entries()) assert.ok(Math.abs(over.box[i] - n) <= 4, String(over.box));
  assert.equal(turns.back(page, open, FULL), false);
  assert.equal(turns.back(page, after, FULL), true);
  // What dims nothing is no dialog.
  assert.equal(turns.overlay(page, after, FULL), null);
  assert.equal(turns.overlay(page, await shot(tables(names).box([60, 60, 200, 120], 250)), FULL), null);
});
test("the dialog of the next entry is the same but for its name and what stands in its field", async () => {
  const names = ["Ash", "Birch", "Cedar"];
  const page = await shot(tables(names));
  const like = async (screen, entry = "Edit button of Cedar") => {
    const [one, two] = (await Promise.all([asked(tables(names), "Birch"), screen].map(shot))).map((pic) => ({ pic, over: turns.overlay(page, pic, FULL) }));
    return turns.other(rig(screen).point, one.pic, two.pic, one.over.box, two.over.box, entry);
  };
  assert.equal(await like(asked(tables(names), "Cedar")), "");
  assert.equal(await like(asked(tables(names), "Cedar", { filled: "6" })), "");
  assert.match(await like(asked(tables(names), "Ash")), /^words/);
  assert.notEqual(await like(asked(tables(names), "Cedar", { extra: "Cedar is closed" })), "");
  assert.match(await like(asked(tables(names), "Cedar", { top: 90 })), /^box/);
});
test("a line with details of the entry may name others, but may not say something else", async () => {
  const names = ["Ash", "Birch", "Cedar"];
  const page = await shot(tables(names));
  const like = async (one, two, loose = true) => {
    const [a, b] = (await Promise.all([asked(tables(names), "Birch", { extra: one }), asked(tables(names), "Cedar", { extra: two })].map(shot))).map((pic) => ({ pic, over: turns.overlay(page, pic, FULL) }));
    return turns.other(rig(asked(tables(names), "Cedar", { extra: two })).point, a.pic, b.pic, a.over.box, b.over.box, "Edit button of Cedar", undefined, loose);
  };
  assert.equal(await like("Lent to Ida on 3 May", "Lent to Noor on 11 May"), "");
  assert.notEqual(await like("Lent to Ida on 3 May", "Lent to Noor on 11 May", false), "");
  assert.notEqual(await like("Ida is here on 3 May", "Ida is away on 3 May"), "");
  assert.notEqual(await like("Lent to Ida on 3 May", "Not lent to Ida on 3 May"), "");
});
test("a row is held at the sign beside the place that was named", async () => {
  const pic = await shot(new Screen().box([40, 40, 10, 10], 120).text(70, 40, "Amber"));
  const row = { y: 45, box: [70, 40, wide("Amber"), 10] };
  const { point } = rig(new Screen());
  assert.ok(Math.abs(point.grips(pic, 54, row)[0] - 45) <= 1);
  assert.equal(point.grips(pic, 80, row)[0], 80);
  // Named in the empty middle of the row, with the handle at its far end.
  const far = await shot(new Screen().text(70, 40, "Amber").box([380, 40, 10, 10], 120));
  assert.ok(point.grips(far, 220, row).slice(0, 3).some((x) => Math.abs(x - 385) <= 1));
});
test("a row is found again where it moved to, and only the very same row", async () => {
  const [was, now] = await Promise.all([tables(["Ash", "Birch", "Cedar", "Elm"]), tables(["Ash", "Cedar", "Elm"])].map(shot));
  const at = (i) => ({ x: 262, y: 47 + 44 * i });
  assert.deepEqual(turns.moved(was, now, at(0), FULL), at(0));
  assert.deepEqual(turns.moved(was, now, at(2), FULL), at(1));
  assert.deepEqual(turns.moved(was, now, at(3), FULL), at(2));
  assert.equal(turns.moved(was, now, at(1), FULL), null);
  // Twice the same row: nobody can tell which is meant.
  assert.equal(turns.moved(was, await shot(tables(["Ash", "Oak", "Cedar", "Cedar"].slice(1).concat("Yew").map((n, i) => (i === 0 ? "Cedar" : n)))), at(3), FULL), null);
});
test("a button of the same column and size is one of the same kind", async () => {
  const page = await shot(tables(["Ash", "Birch", "Cedar"]).button(40, 200, "Close"));
  assert.equal(turns.sister(page, { x: 262, y: 47 }, page, { x: 262, y: 91 }), true);
  assert.equal(turns.sister(page, { x: 262, y: 47 }, page, { x: 60, y: 213 }), false);
});
test("a form that closed is held against the page as it was before it opened", async () => {
  // "Waiting room" stood there all the time and is no trouble.
  const page = (value, more) => {
    const s = new Screen().text(40, 30, "Waiting room").text(40, 60, "Celia").text(150, 60, value);
    return more ? s.text(40, 90, more) : s;
  };
  const panel = (s) => s.box([40, 120, 300, 130], 235).text(60, 140, "Seat").box([110, 132, 120, 26], 254).text(118, 140, "12").button(60, 200, "Save");
  const steps = [{ kind: "fill", what: "Seat", text: "12", spot: { x: 160, y: 145 } }, { kind: "press", what: "Save button", spot: { x: 80, y: 213 } }];
  const before = await shot(page("none"));
  const go = (proof, after) => checked(proof, after, { seen: panel(page("none")), before: panel(page("none")), steps, page: before, came: true });
  assert.deepEqual(await go({ closed: true }, page("12")), { ok: true, why: "closed over" });
  // It guessed other words, and the page shows what was entered.
  assert.deepEqual(await go({ words: ["Seat saved"] }, page("12")), { ok: true, why: "closed over" });
  assert.equal((await go({ words: ["Seat saved"] }, page("none"))).ok, false);
  assert.equal((await go({ changed: true }, page("none"))).ok, false);
  assert.deepEqual(await go({ closed: true }, page("none", "The seat was not saved")), { ok: false, why: "trouble" });
  assert.deepEqual(await go({ words: ["Seat saved"] }, page("12", "Connection lost")), { ok: false, why: "trouble" });
  assert.equal((await go({ closed: true }, panel(page("none")))).ok, false);
});
test("a button that the page pushed down is found again by its drawing, one of several is not", () => {
  const { slid } = require("../live/see-pick");
  // "tops": where a button of 100 x 24 with some letters stands. "shade": its colour.
  const page = (tops, shade = 60, scale = 1) => {
    const w = 400 * scale, h = 500 * scale, gray = new Uint8Array(w * h).fill(250);
    for (const top of tops)
      for (let y = 0; y < 24 * scale; y++) for (let x = 0; x < 100 * scale; x++) {
        const [u, v] = [Math.floor(x / scale), Math.floor(y / scale)];
        gray[(top * scale + y) * w + 40 * scale + x] = v > 7 && v < 17 && u > 15 && u < 85 && (u * 7 + (v >> 2) * 5) % 11 < 4 ? 245 : shade;
      }
    return { x: 100, y: 50, w, h, scale, gray };
  };
  for (const scale of [1, 2]) {
    const p = { x: 190, y: 262 };
    assert.deepEqual(slid(page([200], 60, scale), page([244], 60, scale), p), { x: 190, y: 306 });
    // The light that was on it under the pointer has gone.
    assert.equal(slid(page([200], 90, scale), page([170], 50, scale), p).y, 232);
    assert.equal(slid(page([200], 60, scale), page([200], 80, scale), p), null);
    assert.equal(slid(page([200, 240], 60, scale), page([240], 60, scale), p), null);
    assert.equal(slid(page([200], 60, scale), page([], 60, scale), p), undefined);
  }
});
test("the frame of a field tells whether the caret left it at a press", () => {
  const { stayed } = require("../live/see-point-tap");
  const page = (frame, more = false) => {
    const w = 400, h = 300, gray = new Uint8Array(w * h).fill(250);
    const box = (x, y, u, v, shade) => { for (let j = y; j < y + v; j++) for (let i = x; i < x + u; i++) gray[j * w + i] = shade; };
    if (frame) box(48, 58, 204, 34, 30);
    box(50, 60, 200, 30, 120);
    box(51, 61, 198, 28, 255);
    if (more) box(260, 150, 120, 80, 40);
    const rgb = new Uint8Array(3 * w * h);
    gray.forEach((v, i) => rgb.fill(v, 3 * i, 3 * i + 3));
    return { x: 0, y: 0, w, h, scale: 1, gray, rgb };
  };
  const at = { x: 150, y: 75 };
  assert.equal(stayed(page(false), page(true), page(true, true), at), true);
  assert.equal(stayed(page(false), page(true), page(false, true), at), false);
  // A field that shows no frame tells nothing.
  assert.equal(stayed(page(false), page(false), page(false, true), at), false);
});
test("a choice proves nothing while the button of the form waits, also one that is not read with the rest", async () => {
  // "Back" and "Sign up" stand beside each other, the second light on dark.
  const form = (pay, button) => {
    const s = new Screen().text(40, 40, "Payment").box([110, 32, 160, 26], 254).text(118, 40, pay);
    return button ? s.button(40, 90, "Back").button(110, 90, "Sign up") : s;
  };
  const steps = [{ kind: "press", what: "Payment list", spot: { x: 130, y: 45 } }, { kind: "pick", what: "Invoice", spot: { x: 130, y: 90 } }];
  const go = (button) => checked({ changed: true }, form("Invoice", button), { seen: form("Card", button), before: null, steps, finishing: false });
  assert.deepEqual(await go(true), { ok: false, why: "not taken" });
  const { faces } = require("../live/see-proof");
  const all = faces(await rig(form("Card", true)).point.shot(FULL, undefined, SCALE));
  assert.equal(all.length, 3, JSON.stringify(all));
});
test("the place of one button with the name of the one beside it is put right, or held back", async () => {
  const screen = (...all) => {
    const s = new Screen();
    let x = 200;
    for (const t of all) s.button(x, 200, t), (x += wide(t) + 24 + 12);
    return s;
  };
  const ask = async (s, what, { x = 210, y = 213, was = s } = {}) => {
    const { point, target } = rig(was);
    const seen = await point.snap([target]);
    const live = rig(s);
    return live.point.called(seen.pic, { x, y }, what);
  };
  const two = screen("Delete", "Save");
  const got = await ask(two, "Save button");
  assert.equal(got.text, "Delete");
  assert.equal(two.at(got.at), "Save");
  // The right one, a longer name for it, and one that asks for what is there.
  assert.equal(await ask(two, "Delete button"), null);
  assert.equal(await ask(two, "Remove button"), null);
  assert.equal(await ask(screen("Save booking", "Cancel"), "Save button"), null);
  assert.equal(await ask(screen("Send", "Cancel"), "Confirm button"), null);
  // Nothing of that name is near, or it is there twice.
  assert.deepEqual(await ask(screen("Delete", "Cancel"), "Save button"), { text: "Delete" });
  assert.deepEqual(await ask(screen("Delete", "Save", "Save"), "Save button"), { text: "Delete" });
  assert.deepEqual(await ask(screen("Restart now", "Cancel"), "Later button"), { text: "Restart now" });
  assert.deepEqual(await ask(screen("Keep my booking", "Close"), "Cancel this booking"), { text: "Keep my booking" });
  // A name without any such word, on a button that takes something away.
  assert.deepEqual(await ask(screen("Delete", "Close"), "Swimming"), { text: "Delete" });
  // Each row has its own "Edit": which one was meant is not guessed.
  assert.deepEqual(await ask(screen("Delete", "Edit"), "Edit button of Fern"), { text: "Delete" });
  // A field shows its value there, and an icon has no words.
  assert.equal(await ask(two, "Action dropdown"), null);
  assert.equal(await ask(new Screen().box([200, 200, 40, 26], 225, "disk"), "Save button"), null);
  // Something lay there in the picture, and now the right button is there.
  assert.equal(await ask(screen("Save", "Cancel"), "Save button", { was: screen("Delete", "Cancel") }), null);
});
