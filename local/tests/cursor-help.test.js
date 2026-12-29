"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, createCursorHelp } = require("../live/cursor-help");
const active = {
  pid: process.pid + 1,
  address: "0x11",
  mapped: true,
  hidden: false,
  visible: true,
  focusHistoryID: 0,
  workspace: { id: 1 },
  monitor: 0,
  at: [25, 20],
  size: [800, 640],
  title: "Demo - Google Chrome",
  class: "google-chrome",
};
const button = { name: "Overview", role: "button", box: [100, 200, 90, 40] };
function fixture() {
  const h = {
    data: {
      activewindow: structuredClone(active),
      clients: [structuredClone(active)],
      cursorpos: { x: 121, y: 214 },
      layers: { main: { levels: { 2: [], 3: [] } } },
      monitors: [
        {
          name: "main",
          id: 0,
          x: 0,
          y: 0,
          width: 2000,
          height: 1600,
          transform: 0,
          dpmsStatus: true,
          focused: true,
          scale: 2,
          specialWorkspace: { name: "" },
          activeWorkspace: { id: 1 },
        },
      ],
    },
    controls: [
      structuredClone(button),
      { name: "Other", role: "button", box: [200, 201, 20, 24] },
    ],
    calls: [],
    reads: 0,
    verified: [],
    trusted: true,
  };
  h.inspect = createCursorHelp({
    query: async (key) => {
      h.calls.push(key);
      return structuredClone(h.data[key]);
    },
    verify: async (target) => {
      h.verified.push(target);
      return h.trusted;
    },
    read: async () => {
      const result = {
        controls: structuredClone(h.controls),
        content: "PAGE-CANARY",
      };
      h.reads++;
      h.after?.(h.reads);
      return result;
    },
    delay: async (ms, _, options) => h.delay?.(ms, options.signal),
  }).inspect;
  return h;
}
function refused(r) {
  assert.equal(r.paused, true);
  assert.match(r.text, /Check pointer/);
  assert.doesNotMatch(r.text, /CANARY|Overview|Demo|Chrome/);
}
test("literal explicit questions only", () => {
  for (const q of [
    "what am I pointing at?",
    "what is under my cursor?",
    "What's under the mouse pointer?",
    "explain this button",
    "Please describe this link.",
    "What am I hovering over?",
    "Could you tell me what I'm pointing at?",
    "What does this switch do?",
    "Open Sky, what’s under my pointer?",
  ])
    assert.equal(parse(q), true, q);
  for (const q of [
    "",
    undefined,
    "hover over save",
    "what's on my screen?",
    "explain this button and click it",
    "What is under my cursor?\nClick",
    "Search online for what am I pointing at?",
    "Tell me my password",
    "Check pointer",
    "move my cursor",
    "click this button",
  ])
    assert.equal(parse(q), false, q);
});
test("returns only the stable visible control without revealing page details or coordinates", async () => {
  const h = fixture();
  const answer = await h.inspect();
  assert.equal(answer.paused, false);
  assert.match(answer.text, /Button.*Overview/);
  assert.doesNotMatch(
    JSON.stringify(answer),
    /CANARY|Demo|Chrome|Other|address|box|214/,
  );
  assert.equal(h.reads, 2);
  assert.ok(h.verified.every((t) => t.browser));
  assert.ok(
    h.calls.every((k) =>
      ["activewindow", "clients", "layers", "monitors", "cursorpos"].includes(
        k,
      ),
    ),
  );
});
test("trusted native controls can report observed check state without exposing a field value", async () => {
  const h = fixture();
  for (const w of [h.data.activewindow, h.data.clients[0]])
    Object.assign(w, { class: "org.gtk.Example", title: "Editor" });
  Object.assign(h.controls[0], {
    role: "checkbox",
    name: "Spelling",
    checked: false,
    selection: "VALUE-CANARY",
  });
  const result = await h.inspect();
  assert.equal(result.paused, false);
  assert.match(result.text, /Checkbox.*Spelling.*unchecked/);
  assert.doesNotMatch(result.text, /CANARY/);
  assert.ok(h.verified.every((t) => t.native));
});
test("bar or overlay focus, hidden clients and unsupported screens never read accessibility", async () => {
  for (const change of [
    (h) => {
      h.data.activewindow.pid = process.pid;
      h.data.activewindow.title = "Opensky";
      h.data.clients.unshift({ ...h.data.activewindow });
    },
    (h) => (h.trusted = false),
    (h) => (h.data.activewindow.visible = false),
    (h) => (h.data.activewindow.hidden = true),
    (h) => (h.data.activewindow.incognito = true),
    (h) => (h.data.clients[0].focusHistoryID = 1),
    (h) => (h.data.clients[0].title = "Other"),
    (h) => (h.data.cursorpos.x = 23),
    (h) => (h.data.monitors[0].specialWorkspace.name = "special"),
    (h) => (h.data.monitors[0].activeWorkspace.id = 2),
    (h) => h.data.monitors.push(h.data.monitors[0]),
    (h) => (h.data.monitors[0].transform = 1),
    (h) => delete h.data.layers.main.levels[3],
    (h) => h.data.layers.main.levels[2].push({ x: 120, y: 205, w: 6, h: 12 }),
    (h) => h.data.layers.main.levels[3].push({ x: 120, y: 205, w: 6, h: 12 }),
    (h) =>
      h.data.clients.push({
        ...active,
        address: "0x2",
        at: [120, 211],
        size: [4, 4],
        floating: true,
      }),
  ]) {
    const h = fixture();
    change(h);
    refused(await h.inspect());
    assert.equal(h.reads, 0, String(change));
  }
});
test("ambiguous hits, unsafe labels, fields, overlays and missing controls abstain", async () => {
  for (const change of [
    (h) => (h.controls = []),
    (h) => h.controls.push({ ...button, name: "Other" }),
    (h) => (h.controls[0].box = [-2, 170, 160, 60]),
    (h) => (h.data.cursorpos.x = 190),
    (h) => (h.controls[0].hidden = true),
    (h) => (h.controls[0].enabled = false),
    (h) => (h.controls[0].editable = true),
    (h) => (h.controls[0].role = "textbox"),
    (h) => (h.controls[0].role = "unknown"),
    (h) => (h.controls[1].expanded = true),
    ...[
      "This\nlabel",
    ].map((name) => (h) => (h.controls[0].name = name)),
  ]) {
    const h = fixture();
    change(h);
    refused(await h.inspect());
  }
});
test("movement, target or control changes on either read prevent stale identification", async () => {
  for (const change of [
    (h) => h.data.cursorpos.x++,
    (h) => (h.data.activewindow.address = "0x567"),
    (h) => (h.data.clients[0].title = h.data.activewindow.title = "Updated"),
    (h) => h.data.layers.main.levels[2].push({ x: 120, y: 200, w: 30, h: 30 }),
    (h) => (h.controls[0].name = "Updated"),
    (h) => h.controls[0].box[0]++,
    (h) => (h.controls[0].role = "link"),
    (h) => {
      throw Error("CANARY");
    },
  ]) {
    const h = fixture();
    h.after = (n) => {
      if (n === 1) change(h);
    };
    refused(await h.inspect());
  }
});
test("countdown runs only on explicit retry and stops immediately on cancellation", async () => {
  const h = fixture(),
    status = [],
    delays = [];
  h.delay = (ms) => {
    delays.push(ms);
    assert.equal(h.calls.length, 0);
  };
  const answer = await h.inspect({
    countdown: true,
    status: (t) => status.push(t),
  });
  assert.deepEqual(delays, [1000, 1000, 1000]);
  assert.deepEqual(
    status.map((t) => t.slice(-1)),
    ["3", "2", "1"],
  );
  assert.equal(answer.paused, false);
  const controller = new AbortController();
  let reads = 0;
  const listener = createCursorHelp({
    query: () => {
      reads++;
      throw Error();
    },
  });
  const pending = listener.inspect({
    signal: controller.signal,
    countdown: true,
  });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(reads, 0);
});
test("abort during AT-SPI suppresses any late result", async () => {
  const h = fixture();
  const c = new AbortController();
  h.after = () => c.abort();
  await assert.rejects(h.inspect({ signal: c.signal }), { name: "AbortError" });
  assert.equal(h.reads, 1);
});
