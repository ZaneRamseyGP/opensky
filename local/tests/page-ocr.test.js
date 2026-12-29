"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const child = require("node:child_process");
const { snapshot } = require("../live/page-ocr");
const target = {
  address: "0xabc123",
  pid: 400000,
  title: "Fixture",
  class: "google-chrome",
  rect: [20, 30, 700, 530],
};
function client(t) {
  return {
    ...t,
    at: t.rect.slice(0, 2),
    size: t.rect.slice(2),
    mapped: true,
    visible: true,
    hidden: false,
    monitor: 0,
    stableId: "56",
    workspace: { id: 2 },
  };
}
const word = (text, x = 5, y = 10, w = 40, confidence = 91) =>
  ["5", "1", "1", "1", "1", "1", x, y, w, 18, confidence, text].join("\t");
function lab(t, scenario = {}) {
  const prev = process.env.HYPRLAND_INSTANCE_SIGNATURE;
  process.env.HYPRLAND_INSTANCE_SIGNATURE = "synthetic";
  t.after(() => {
    if (prev === undefined) delete process.env.HYPRLAND_INSTANCE_SIGNATURE;
    else process.env.HYPRLAND_INSTANCE_SIGNATURE = prev;
  });
  const state = { crops: [], reads: 0, checks: 0, args: [] };
  t.mock.method(child, "execFile", (program, args, opts, done) => {
    let response;
    state.args.push(program);
    if (program === "/usr/bin/hyprctl") {
      if (args[1] === "monitors") state.checks++;
      const win = client(scenario.target || target);
      const data = {
        activewindow: win,
        clients: [structuredClone(win)],
        monitors: [
          {
            name: "WAYLAND-1",
            x: 0,
            y: 0,
            id: 0,
            width: 1600,
            height: 1200,
            transform: 0,
            scale: 2,
            focused: true,
            dpmsStatus: true,
            activeWorkspace: { id: 2 },
            specialWorkspace: { name: "" },
          },
        ],
        layers: { "WAYLAND-1": { levels: [[], [], [], []] } },
      };
      scenario.change?.(data, state.checks);
      response = Buffer.from(JSON.stringify(data[args[1]]));
    } else if (program === "/usr/bin/grim") {
      const box = args[1].split(/[, x]/).map(Number);
      state.crops.push(box);
      const [, , w, h] = box;
      response = Buffer.concat([
        Buffer.from("P6\n" + w + " " + h + "\n255\n"),
        Buffer.alloc(3 * w * h + (scenario.badImage ? 1 : 0)),
      ]);
    } else if (program === "/usr/bin/tesseract") {
      state.reads++;
      response = Buffer.from(
        scenario.tsv ??
          [
            word("Visible"),
            word("label", 50),
            word("Save", 186),
            word("Noise", 241, 0, 25, 15),
          ].join("\n"),
      );
    } else throw Error("No system access");
    return {
      stdin: {
        on() {},
        end(input) {
          if (program === "/usr/bin/tesseract") state.sent = !!input?.length;
          queueMicrotask(() => done(null, response));
        },
      },
    };
  });
  return state;
}
test("target-only logical crop, controls and checks at every boundary", async (t) => {
  const state = lab(t);
  assert.deepEqual(await snapshot(target), {
    source: "ocr",
    content: "Visible label\nSave",
    controls: [
      { role: "text", name: "Visible label", box: [37, 186, 85, 18] },
      { role: "text", name: "Save", box: [218, 186, 40, 18] },
    ],
  });
  assert.deepEqual(state.crops, [[32, 176, 676, 368]]);
  assert.equal(state.checks, 3);
  assert.ok(state.sent);
});
test("clip a pinned companion and top layer before capture", async (t) => {
  const state = lab(t, {
    change(d) {
      d.clients.push({
        ...client(target),
        address: "0xf",
        pid: process.pid,
        title: "Opensky Live",
        class: "electron",
        pinned: true,
        at: [530, 65],
        size: [230, 510],
      });
      d.layers["WAYLAND-1"].levels[3].push({ x: 0, y: 105, w: 800, h: 105 });
    },
  });
  assert.ok(await snapshot(target));
  assert.deepEqual(state.crops, [[32, 222, 486, 322]]);
});
test("full overlay, uncertain layer geometry and inactive windows prevent capture", async (t) => {
  const scenario = {};
  const state = lab(t, scenario);
  for (const change of [
    (d) =>
      d.clients.push({
        ...client(target),
        title: "Opensky Overlay",
        address: "0xd",
        at: [0, 0],
        size: [800, 600],
      }),
    (d) => d.layers["WAYLAND-1"].levels[2].push({ namespace: "unknown" }),
    (d) => (d.monitors[0].specialWorkspace.name = "special"),
    (d) => (d.monitors[0].width = 1200),
    (d) => d.monitors.push({ ...d.monitors[0] }),
    (d) => d.activewindow.pid++,
    (d) => (d.activewindow.address = "0xd"),
    (d) => (d.clients[0].hidden = true),
    (d) => d.clients[0].size[0]++,
    (d) => (d.clients[0].class = "another"),
    (d) => (d.clients[0].title = "changed"),
  ]) {
    scenario.change = change;
    assert.equal(await snapshot(target), null);
  }
  assert.equal(state.crops.length, 0);
});
test("changed title before recognition and changed geometry after recognition discard the read", async (t) => {
  const scenario = {
    change(d, n) {
      if (n === 2) d.activewindow.title = "changed";
    },
  };
  const state = lab(t, scenario);
  assert.equal(await snapshot(target), null);
  assert.equal(state.reads, 0);
  state.checks = 0;
  scenario.change = (d, n) => {
    if (n === 3) d.clients[0].at[0]++;
  };
  assert.equal(await snapshot(target), null);
  assert.equal(state.reads, 1);
});
test("invalid frames and out-of-range OCR results fail closed", async (t) => {
  const scenario = { badImage: true };
  const state = lab(t, scenario);
  assert.equal(await snapshot(target), null);
  assert.equal(state.reads, 0);
  scenario.badImage = false;
  scenario.tsv = word("Invalid", 700);
  assert.equal(await snapshot(target), null);
  scenario.tsv = "";
  assert.equal(await snapshot(target), null);
});
test("app inset requires dedicated class and cancellation never captures", async (t) => {
  const gmail = {
    ...target,
    class: "chrome-mail.google.com__-Default",
    app: true,
  };
  const state = lab(t, { target: gmail });
  assert.equal(await snapshot({ ...target, app: true }), null);
  assert.equal(await snapshot({ ...target, class: "terminal" }), null);
  await assert.rejects(snapshot(target, AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.equal(state.args.length, 0);
  assert.ok(await snapshot(gmail));
  assert.deepEqual(state.crops, [[32, 78, 676, 466]]);
});
