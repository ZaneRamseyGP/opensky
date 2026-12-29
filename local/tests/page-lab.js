"use strict";
// A made-up page with real state, for tests of a whole request.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { same, center } = require("../live/browser");
const taskLoop = require("../live/task-loop");

const box = (y) => [60, y, 200, 30];
const text = (name, y) => ({ role: "textbox", name, box: box(y), editable: true });
const button = (name, y) => ({ role: "button", name, box: box(y) });
const window = {
  browser: true,
  app: false,
  chrome: true,
  class: "google-chrome",
  title: "Stock request - Google Chrome",
  address: "0x123",
  pid: 12345,
  workspace: 1,
  rect: [20, 30, 800, 600],
};
// A small page with real state. Values never leave h.values.
function lab({ controls, content = "Weekly stock", replies, title, sharing = true, screen = false, personal = false, tabs = [], free = false, values = {}, places = [], numbers = {} } = {}) {
  const h = {
    now: 1000,
    events: [],
    values: { ...values },
    asked: [],
    opened: 0,
    covered: new Set(),
    controls: controls ?? [text("Quantity", 100), text("Note", 150), button("Apply", 200)],
    notices: [],
    target: { ...window, ...(title && { title }) },
    controller: new AbortController(),
  };
  const now = (t, s, strict = true) => {
    s.throwIfAborted();
    if (t && !same(t, h.target, strict))
      throw Object.assign(Error("Window changed"), { code: "CHANGED" });
    return structuredClone(h.target);
  };
  // Fields with the same name are kept apart by where they are.
  const at = (c) => h.controls.find((x) => x.role === c.role && x.name === c.name && (!c.box || x.box[1] === c.box[1])) ?? h.controls.find((x) => x.role === c.role && x.name === c.name);
  const slot = (c) => (h.controls.filter((x) => x.role === c.role && x.name === c.name).length > 1 ? c.name + "@" + c.box[1] : c.name);
  h.desktop = {
    candidate: () => true,
    query: async () => h.cursor ?? { x: 1, y: 1 },
    focus: async (s, t) => now(t, s),
    check: async (t, s, strict) => now(t, s, strict),
    idle: async (s) => s.throwIfAborted(),
    snapshot: async (t, s) => {
      now(t, s);
      return { source: "atspi", content: h.content ?? content, title: t.title, controls: structuredClone(h.controls), ...h.site };
    },
    point: async (t, item, s, click, check) => {
      now(t, s);
      h.onPoint?.(item);
      if (check && !(await check()))
        throw Object.assign(Error("The control changed."), { code: "CHANGED" });
      h.focus = item.role === "textbox" ? slot(item) : item.name;
      if (free) h.cursor = center(item);
      h.events.push("click " + item.name);
      h.onClick?.(item);
    },
    exec: async (file, args, s, stdin) => {
      s.throwIfAborted();
      h.onExec?.(args, stdin);
      if (args[0] === "-M" && args[3] === "a") h.cleared = h.focus;
      else if (args.includes("End")) h.end = !h.stuck;
      else if (args.includes("Return")) h.values[h.focus] += "\n";
      else if (args.includes("BackSpace")) h.values[h.focus] = h.cleared === h.focus ? "" : h.values[h.focus];
      else {
        h.values[h.focus] = h.cleared === h.focus ? stdin : (h.values[h.focus] ?? "") + stdin;
        h.cleared = null;
        h.events.push("type " + h.focus);
      }
    },
  };
  const cloud = {
    ready: (scope) =>
      sharing && (scope === "pages" || (scope === "text" ? personal : screen)),
    prepare: () => {},
    open: ({ scope }) => {
      h.opened++;
      return {
        scope,
        source: "Claude",
        close() {
          this.closed = true;
        },
        async ask({ text: body, image, signal }) {
          signal?.throwIfAborted();
          h.asked.push({ ...JSON.parse(body), image: !!image });
          const r = replies.shift();
          if (r === undefined) throw Error("offline");
          return typeof r === "string" ? r : JSON.stringify(r);
        },
      };
    },
  };
  h.operator = new Operator({
    desktop: h.desktop,
    now: () => h.now,
    paths: { list: () => [] },
    research: { provider: () => null },
    native: {},
    themes: {},
    tabReader: async () => tabs,
    planner: { propose: async () => ({ kind: "stuck", text: "No next step" }) },
    cloud: () => cloud,
    fields: {
      warm() {},
      close() {},
      check: async (t, wanted, s, more) => h.blind && wanted.some((c) => c.expect) ? null : ({
        fields: h.extra ?? [],
        notices: h.notices,
        places,
        held: h.controls.filter((c) => c.role === "textbox").map((c) => ({ name: c.name, box: c.box, empty: !h.values[slot(c)], lines: !!c.many, ...(more?.numbers && numbers[c.name] && { now: numbers[c.name] }) })),
        checks: wanted.map((c) => ({
          found: !!at(c),
          covered: h.covered.has(c.name),
          ...(h.onTop?.includes(c.name) && { onTop: true }),
          focused: h.focus === (c.role === "textbox" ? slot(c) : c.name) && !h.unfocused,
          ...(c.tail && { ready: !!h.end, gap: c.lines ? "line" : "space", size: h.values[slot(c)].length, mark: h.values[slot(c)] }),
          ...(c.expect !== undefined && {
            match: c.after ? h.values[slot(c)].startsWith(c.after.mark) && h.values[slot(c)].slice(c.after.size).trim() === c.expect : (h.values[slot(c)] ?? "") === c.expect,
          }),
        })),
      }),
    },
  });
  h.task = new Task({
    operator: h.operator,
    now: () => h.now,
    brain: {
      models: {},
      stop() {},
      online: { asksEveryStep: () => !free },
      launcher: {},
      machine: { parse() {} },
    },
    work: { clear() {}, parse() {} },
    files: {},
    scheme: {},
  });
  h.task.auto = false;
  h.run = (route, input = "") =>
    h.task.handle(route, { input, signal: h.controller.signal, status() {} });
  h.send = (input) => {
    const route = h.task.route(input);
    assert.ok(route?.type, input);
    return h.run(route, input);
  };
  h.press = (r, label) => {
    const b = r.buttons.find((b) => b.label === label);
    assert.ok(b, label + " missing in " + r.text);
    return h.run(h.task.consume(b.id));
  };
  // A used or replaced button leads nowhere.
  h.spent = (r) => {
    for (const b of r.buttons) assert.equal(h.task.consume(b.id), undefined);
  };
  return h;
}
module.exports = { lab, text, button, box, window, taskLoop, Task, Operator };
