"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createWindows, parse } = require("../live/omarchy-window");
const workspace = (id) => ({ id, type: "normal", name: String(id) });
function fixture() {
  const w = {
    workspace: workspace(1),
    pid: process.pid + 10,
    monitor: 0,
    address: "0xabc",
    stableId: "18000002",
    class: "plain",
    initialClass: "plain",
    title: "Synthetic sample",
    initialTitle: "Untitled",
    mapped: true,
    visible: true,
    acceptsInput: true,
    floating: false,
    hidden: false,
    pinned: false,
    fullscreen: 0,
    fullscreenClient: 0,
    swallowing: "0x0",
    grouped: [],
    at: [10, 10],
    size: [900, 710],
    focusHistoryID: 0,
  };
  const f = {
    w,
    list: [w],
    now: 1,
    path: "/usr/bin/plain",
    calls: [],
    moves: [],
    result: "ok",
    active: { ...workspace(1), monitorID: 0 },
  };
  const exec = async (file, args) => {
    f.calls.push([file, args]);
    if (file === "/usr/bin/qs") return f.result;
    assert.equal(file, "/usr/bin/hyprctl");
    if (args[0] === "dispatch") {
      f.moves.push(args);
      if (f.error) throw Error("synthetic private error");
      if (f.move) f.move();
      return f.result;
    }
    assert.equal(args[0], "-j");
    return JSON.stringify(
      {
        activeworkspace: f.active,
        clients: f.list,
        activewindow: f.focus || f.list[0],
      }[args[1]],
    );
  };
  return Object.assign(
    f,
    createWindows({
      exec,
      exe: async () => f.path,
      now: () => f.now,
      sleep: async () => {},
    }),
  );
}
test("only explicit whole requests and numbered workspaces", () => {
  assert.deepEqual(parse("Could you please open the Omarchy menu?"), {
    type: "omarchyMenu",
  });
  assert.deepEqual(parse("Move this window to workspace 4."), {
    type: "moveWindow",
    workspace: 4,
  });
  assert.equal(
    parse("Send the focused window to workspace 10, please.").workspace,
    10,
  );
  for (const text of [
    null,
    "Open the menu",
    "Don't open the Omarchy menu",
    "If ready open Omarchy menu",
    "Open Omarchy menu then update",
    "Show Omarchy menu?",
    "Move this window to workspace 1 or 2",
    "Move this window to workspace 11",
    "Move this window to workspace 0",
    "Move this window to workspace 01",
    "Move this window to workspace 3\n",
    "Move this window to workspace 2; run it",
    "Switch to workspace 4",
    "Move this window to workspace 2?",
    "Read 'open the Omarchy menu'",
  ])
    assert.equal(parse(text), null, text);
});
test("menu uses only the root summon IPC and requires acknowledgment", async () => {
  const f = fixture();
  assert.match(await f.menu(), /accepted/);
  assert.deepEqual(f.calls, [
    [
      "/usr/bin/qs",
      [
        "ipc",
        "-n",
        "-p",
        "/usr/share/omarchy/shell",
        "call",
        "--",
        "shell",
        "summon",
        "omarchy.menu",
        '{"menu":"root"}',
      ],
    ],
  ]);
  f.result = "unknown";
  await assert.rejects(f.menu(), /plugin/);
  await assert.rejects(
    createWindows({
      exec: async () => {
        throw Error("private information");
      },
    }).menu(),
    /shell did not confirm/,
  );
});
test("skip our own focused panel only, one dispatch addressed to reviewed target, no title exposure", async () => {
  const f = fixture();
  f.w.focusHistoryID = 1;
  f.list.unshift({
    ...f.w,
    address: "0xdef",
    title: "Opensky Live",
    pid: process.pid,
    focusHistoryID: 0,
    pinned: true,
    floating: true,
  });
  const p = await f.preview(4);
  assert.ok(Object.isFrozen(p));
  assert.doesNotMatch(JSON.stringify(p), /Synthetic|0xabc|18000002/);
  await assert.rejects(f.change({ ...p }), /expired/);
  assert.equal(f.moves.length, 0);
  f.move = () => {
    f.w.workspace = workspace(4);
    f.w.visible = false;
  };
  const a = f.change(p);
  await assert.rejects(f.change(p), /expired/);
  assert.equal(await a, "Plain window moved to workspace 4.");
  assert.deepEqual(f.moves, [
    [
      "dispatch",
      'hl.dsp.window.move({ workspace = "4", follow = false, window = "address:0xabc" })',
    ],
  ]);
});
test("no eligibility for overlays, protected windows, private titles, inactive or ambiguous targets", async () => {
  for (const fields of [
    { class: "foot", initialClass: "foot" },
    { pid: process.pid },
    { title: "Private document" },
    { initialTitle: "Incognito" },
    { class: "google-chrome", initialClass: "google-chrome" },
    { hidden: true },
    { visible: false },
    { grouped: ["0xabc", "0xdef"] },
    { fullscreen: 1 },
    { floating: true },
    { pinned: true },
    { acceptsInput: false },
    { address: '0xabc" 2' },
    { monitor: 1 },
    { stableId: "" },
    { workspace: workspace(-99) },
  ]) {
    const f = fixture();
    Object.assign(f.w, fields);
    await assert.rejects(f.preview(4));
    assert.equal(f.moves.length, 0);
  }
  const f = fixture();
  for (const id of [1, 0, 11, -9, "3", null, 1.1])
    await assert.rejects(f.preview(id));
  f.path = "/usr/bin/foot";
  await assert.rejects(f.preview(4), /tiled/);
  f.path = "/usr/bin/plain";
  f.list.push({ ...f.w });
  await assert.rejects(f.preview(4), /verify/);
});
test("expiration, replacement, cancellation, focus or identity change all consume the review", async () => {
  for (const mutate of [
    (f) => (f.now += 30000),
    (f) => (f.focus = { ...f.w, address: "0x123" }),
    (f) => (f.w.stableId = "aaaa"),
    (f) => f.w.pid++,
    (f) => (f.w.title = "new"),
    (f) => f.w.at[0]++,
    (f) => (f.path = "/usr/bin/other"),
    (f) => f.preview(5),
    (_, c) => c.abort(),
  ]) {
    const f = fixture(),
      p = await f.preview(4),
      c = new AbortController();
    await mutate(f, c);
    await assert.rejects(f.change(p, c.signal));
    await assert.rejects(f.change(p), /expired/);
    assert.equal(f.moves.length, 0);
  }
});
test("no success without exact postcondition, no replay after dispatch failure", async () => {
  for (const mutate of [
    (f) => (f.error = true),
    (f) => (f.result = "failed"),
    (f) =>
      (f.move = () => {
        f.w.workspace = workspace(3);
      }),
    (f) =>
      (f.move = () => {
        f.list = [];
      }),
    (f) =>
      (f.move = () => {
        f.w.workspace = workspace(4);
        f.w.pid++;
      }),
    () => {},
  ]) {
    const f = fixture(),
      p = await f.preview(4);
    mutate(f);
    await assert.rejects(f.change(p), /could not verify the move/);
    await assert.rejects(f.change(p), /expired/);
    assert.equal(f.moves.length, 1);
  }
});
