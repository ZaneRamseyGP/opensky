"use strict";
// A made-up desktop for tests of the task loop: windows with real state, a
// reader and hands that work on them, and a model that says what it is told.
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const native = require("../live/native-surface");
const front = require("../live/in-front");

const rect = [0, 0, 800, 600];
let ids = 0;
const control = (role, name, more = {}) => ({ id: ++ids, role, name, ...more });
const field = (name, more) => control("textbox", name, { editable: true, value: "", ...more });
const button = (name, more) => control("button", name, more);
const row = (name, more) => control("row", name, more);
const win = (title, controls, more = {}) => ({ title, controls, text: [], notices: [], class: "org.made.Up", ...more });

// Windows with real state. What a person would see is worked out on each read.
function desk(...wins) {
  const d = { log: [], keys: [], wins: [], cursor: { x: 1, y: 1 }, replies: [], asked: [], reads: 0 };
  d.open = (w, given = {}) => {
    Object.assign(w, { address: "0x" + (0xa00 + ++ids).toString(16), pid: given.pid ?? 4000 + ids, rect });
    d.wins.unshift(w);
    return w;
  };
  d.close = (w) => d.wins.splice(d.wins.indexOf(w), 1);
  for (const w of wins.toReversed()) d.open(w);
  const at = (address) => d.wins.find((w) => w.address === address);
  // One control under the other, each 40 high.
  const box = (w, c) => c.box ?? [20, 20 + 40 * w.controls.indexOf(c), 200, 30];
  const kids = (w) => d.wins.find((x) => x !== w && x.pid === w.pid && x.modal);
  const state = (list) => {
    const windows = [], controls = [], beyond = [], lists = [];
    list.forEach((want, i) => {
      const w = at(want.address);
      if (!w) return windows.push({ address: want.address, missing: true });
      windows.push({
        address: w.address, active: d.wins[0] === w, kit: "gtk4", text: w.text, notices: w.notices, tips: [], secret: w.secret ?? 0,
        password: !!w.password, blocked: !!kids(w), partial: false, unread: [], scrolls: w.scrolls ?? [],
        covers: w.cover ? [{ name: "", text: w.cover, ...(w.held && { held: true }) }] : [],
        odd: !!w.odd, terminal: !!w.terminal,
      });
      const rows = w.controls.filter((c) => c.role === "row" && !c.away).map((c) => c.name);
      if (rows.length) lists.push({ win: i, name: "", rows });
      for (const { value, does, tidies, ...c } of w.controls) {
        if (c.away) beyond.push({ id: c.id, win: i, address: w.address, role: "row", name: c.name, away: c.away });
        else controls.push({ ...c, ...(c.role === "textbox" && { empty: !value }), win: i, address: w.address, box: box(w, w.controls.find((x) => x.id === c.id)), ...(w.cover && !c.onTop && { covered: true }) });
      }
    });
    const digest = require("node:crypto").createHash("sha256").update(JSON.stringify([windows, controls, beyond])).digest("hex").slice(0, 16);
    return structuredClone({ windows, controls, unnamed: [], lists, beyond, others: [], more: false, digest, ms: 1 });
  };
  d.reader = {
    start() {},
    close() { d.shut = true; },
    read: async (list) => (d.reads++, state(list)),
    wait: async (list, digest) => {
      const now = state(list);
      return { ...now, changed: now.digest !== digest };
    },
    check: async (list, wanted) =>
      wanted.map((c) => {
        const w = d.wins.find((x) => x.controls.some((o) => o.id === c.id));
        const it = w?.controls.find((o) => o.id === c.id);
        return { found: !!it, active: true, focused: d.focus === it, covered: false, ...(c.expect !== undefined && {
          match: c.after ? it?.value === (d.had ?? "") + d.gap + c.expect : it?.value === c.expect,
          ...(it?.tidies && it.value === it.tidies(c.expect) && { like: true }),
        }) };
      }),
    atEnd: async () => {
      d.had = d.focus.value;
      d.gap = d.focus.value ? (d.focus.lines ? "\n" : " ") : "";
      return { ready: d.end === true, gap: d.focus.value ? (d.focus.lines ? "line" : "space") : "" };
    },
    selectAll: async () => ({ selected: true }),
  };
  const changed = () => { throw Object.assign(Error("changed"), { code: "CHANGED" }); };
  d.desktop = {
    verify: async () => true,
    idle: async () => {},
    query: async (what) =>
      what === "cursorpos"
        ? { ...d.cursor }
        : d.wins.map((w, i) => ({
            address: w.address, pid: w.pid, title: w.title, class: w.class, initialClass: w.class, mapped: true, hidden: false,
            workspace: { id: 1 }, at: [w.rect[0], w.rect[1]], size: [w.rect[2], w.rect[3]], focusHistoryID: i, floating: !!w.modal,
          })),
    check: async (t) => (d.wins[0]?.address === t.address ? { ...t, title: d.wins[0].title } : changed()),
    pointCheck: async (t) => (d.wins[0]?.address === t.address ? undefined : changed()),
    move: async (p) => void (d.cursor = { ...p }),
    press: async () => {
      const w = d.wins[0];
      const c = w.controls.find((c) => {
        const b = box(w, c);
        return !c.away && d.cursor.x >= b[0] && d.cursor.x < b[0] + b[2] && d.cursor.y >= b[1] && d.cursor.y < b[1] + b[3];
      });
      d.focus = c;
      if (c.role === "textbox") return;
      if (c.scale) {
        const b = box(w, c), [low, , high, by] = c.scale;
        c.scale[1] = low + by * Math.round(((d.cursor.x - b[0]) / b[2]) * (high - low) / by);
        return void d.log.push("press " + c.name);
      }
      d.log.push("press " + c.name);
      if (["row", "tab", "radio"].includes(c.role)) for (const o of w.controls) if (o.role === c.role) o.selected = o === c;
      if (typeof c.checked === "boolean") c.checked = !c.checked;
      c.does?.(w, c);
    },
    exec: async (file, args, signal, text) => {
      if (text !== undefined) {
        d.focus.value = d.end ? d.focus.value + text : (d.focus.tidies?.(text) ?? text);
        d.end = false;
        d.log.push("type " + text + " into " + d.focus.name);
        return "";
      }
      const pressed = /send_shortcut\(\{ mods = "(\w*)", key = "(\w+)"/.exec(args[1] ?? "");
      if (pressed) {
        const [, mods, key] = pressed;
        d.keys.push(mods + key);
        if (key === "End") d.end = true;
        if (mods + key === "SHIFTReturn") d.focus.value += "\n";
        if (d.focus?.scale && /Left|Right/.test(key)) d.focus.scale[1] += (key === "Right" ? 1 : -1) * d.focus.scale[3];
        return "ok";
      }
      if (args[1] === "scroll") {
        d.log.push("scroll " + (Number(args[2]) > 0 ? "down" : "up"));
        d.wins[0].turn?.(d.wins[0], Number(args[2]));
        return "";
      }
      const to = /address:(0x[0-9a-f]+)/.exec(args[1])[1];
      if (/dsp\.focus/.test(args[1])) {
        const w = at(to);
        d.wins.splice(d.wins.indexOf(w), 1);
        d.wins.unshift(w);
        d.log.push("front " + w.title);
      }
      return "ok";
    },
  };
  return d;
}
function lab(d, { free = false, sharing = true, pages = true, replies = [] } = {}) {
  const h = { now: 1000, controller: new AbortController(), asked: [], pictures: 0, vision: 0 };
  const cloud = {
    ready: (scope) => sharing && (scope !== "pages" || pages),
    prepare: () => {},
    open: ({ scope }) => ({
      scope, source: "Claude", close() {},
      async ask({ text, image, signal }) {
        signal?.throwIfAborted();
        h.asked.push({ ...JSON.parse(text), image: !!image });
        let r = replies.shift();
        if (typeof r === "function") r = await r(h.asked.at(-1));
        if (r === undefined) throw Error("offline");
        return typeof r === "string" ? r : JSON.stringify(r);
      },
    }),
  };
  const all = () => d.wins.map((w, i) => ({
    address: w.address, pid: w.pid, title: w.title, class: w.class, initialClass: w.class, mapped: true, hidden: false,
    workspace: { id: 1 }, at: [0, 0], size: [800, 600], focusHistoryID: i,
  }));
  h.operator = new Operator({
    desktop: { candidate: () => false, query: async () => ({ x: 1, y: 1 }), idle: async () => {}, focus: async () => { throw Object.assign(Error("no browser"), { code: "BROWSER" }); } },
    now: () => h.now,
    paths: { list: () => [] },
    research: { provider: () => null },
    native: {}, themes: {},
    tabReader: async () => [],
    planner: { propose: async () => (h.vision++, { kind: "stuck", text: "No next step" }) },
    cloud: () => cloud,
    fields: { warm() {}, close() {}, check: async () => null },
    picture: async () => (h.pictures++, h.onPicture?.(), "data:image/png;base64,AA"),
    look: (input) => front.look(input, all()),
    desk: () => {
      const made = new native.Desk({ desktop: d.desktop, reader: d.reader });
      made.kit.hands.observe = async () => ({ finish: async () => !d.touched, close: async () => {} });
      return (h.desk = made);
    },
  });
  h.task = new Task({
    operator: h.operator,
    now: () => h.now,
    brain: { models: {}, stop() {}, online: { asksEveryStep: () => !free }, launcher: { inventory: () => [], find: () => null }, machine: { parse() {} } },
    work: { clear() {}, parse() {} },
    files: {}, scheme: {},
  });
  h.task.auto = false;
  h.run = (route, input = "") => h.task.handle(route, { input, signal: h.controller.signal, status() {} });
  h.start = (goal) => {
    const route = h.operator.desktopTask(goal);
    assert.ok(route, goal);
    return h.run(route, goal);
  };
  h.press = (r, label) => {
    const b = r.buttons.find((b) => b.label === label);
    assert.ok(b, label + " missing in " + r.text);
    return h.run(h.task.consume(b.id));
  };
  return h;
}
const labels = (r) => r.buttons.map((b) => b.label);
const n = (asked, name) => asked.controls.find((c) => c.label === name).n;
const click = (name) => (a) => ({ do: "click", n: n(a, name) });
const put = (values) => (a) => ({ do: "fill", fields: Object.entries(values).map(([k, value]) => ({ n: n(a, k), value })) });
const done = { do: "done" };

module.exports = { rect, control, field, button, row, win, desk, lab, labels, n, click, put, done };
