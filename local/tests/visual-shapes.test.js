"use strict";
// Node only. Pixels, display bounds, image decoding and the model are simulated.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { request, locate, propose } = require("../live/visual-shapes");
const cases = require("./visual-shapes-study/cases.cjs");

const raw = "click the green square";
const green = [17, 214, 18, 255]; // BGRA
const image = "data:image/png;base64,AAAA";
const display = { x: -160, y: 12, width: 160, height: 100 };
const frame = (width = 320, height = 200) => ({
  width,
  height,
  bitmap: Buffer.alloc(width * height * 4, Buffer.from([21, 20, 23, 255])),
});
function paint(f, x, y, w, h, color = green, include = () => true) {
  const ink = Buffer.from(color);
  for (let i = 0; i < h; i++)
    for (let j = 0; j < w; j++)
      if (include(j, i)) ink.copy(f.bitmap, 4 * ((y + i) * f.width + x + j));
  return f;
}
const square = () => paint(frame(), 40, 20, 40, 40);
const windowAt = (bounds, visible = true, destroyed = false) => ({
  isDestroyed: () => destroyed,
  isVisible: () => visible,
  getBounds: () => bounds,
});
function environment(f = square(), displays = [display], windows = []) {
  return {
    screen: { getAllDisplays: () => displays.map((bounds) => ({ bounds })) },
    BrowserWindow: { getAllWindows: () => windows },
    nativeImage: {
      createFromDataURL: () => ({
        getSize: () => ({ width: f.width, height: f.height }),
        toBitmap: () => f.bitmap,
      }),
    },
  };
}
function messages(text = raw, url = image) {
  return [
    { role: "system", content: "Synthetic task" },
    {
      role: "user",
      content: [
        { type: "image_url", image_url: { url } },
        { type: "text", text },
      ],
    },
  ];
}
function hold(result) {
  const reply = JSON.parse(result);
  assert.deepEqual(Object.keys(reply), ["answer"]);
  assert.ok(reply.answer.trim());
}
const clickAt = (x, y) => ({
  steps: [{ action: "click", x, y, effect: "none" }],
});

test("all 64 independent scenes have the expected point or abstention", () => {
  let found = 0,
    absent = 0;
  const commands = new Set();
  for (const scene of cases()) {
    const point = locate(scene, request(scene.prompt));
    if (!scene.expected) {
      assert.equal(point, null, scene.id);
      absent++;
      continue;
    }
    assert.ok(point, scene.id);
    assert.deepEqual(
      [Math.round(point.x), Math.round(point.y)],
      scene.expected,
      scene.id,
    );
    commands.add(scene.prompt);
    found++;
  }
  assert.deepEqual([found, absent, commands.size], [42, 22, 28]);
});

test("only a direct single colored-shape request opts in", () => {
  assert.deepEqual(request("  Please TAP on the RED rectangle once! "), {
    color: "red",
    shape: "rectangle",
  });
  assert.deepEqual(request("Click blue circle."), {
    color: "blue",
    shape: "circle",
  });
  for (const text of [
    null,
    42,
    [],
    {},
    "",
    "green square",
    "Find the green square",
    "How do I click the green square?",
    "Click the green square?",
    "Do not click the green square",
    "click the green square only if visible",
    "Click the green square and close it",
    "click the green square twice",
    "Click the green square and verify",
    "double-click the green square",
    "right click the green square",
    "click every green square",
    "click a square",
    "click the light green square",
    "click the cyan dot",
    "click the green squares",
    "click the green square on the left",
    "click green or blue square",
    "click the 'green square'",
    "tap the orange triangle\n",
    "click\tthe green square",
    "click the green\u200b square",
    "click the green square\u2028",
    " ".repeat(96) + raw,
  ]) {
    assert.equal(request(text), undefined, String(text));
    assert.equal(propose(messages(), null, text), undefined, String(text));
  }
});

test("BGRA ordering, opacity, saturation, complete buffers and size limits matter", () => {
  const target = request(raw);
  const red = paint(frame(), 30, 35, 50, 50, [0, 0, 255, 255]);
  assert.ok(locate(red, request("click red square")));
  assert.equal(locate(red, request("click blue square")), null);
  for (const color of [
    [25, 28, 23, 255],
    [166, 189, 167, 255],
    [0, 255, 0, 0],
    [0, 255, 0, 125],
  ])
    assert.equal(locate(paint(frame(), 30, 20, 40, 40, color), target), null);
  const f = square();
  for (const patch of [
    { bitmap: new Uint8Array(f.bitmap) },
    { bitmap: f.bitmap.subarray(4) },
    { bitmap: Buffer.concat([f.bitmap, Buffer.alloc(4)]) },
    { bitmap: null },
    { width: 0 },
    { width: 32.2 },
    { height: NaN },
    { width: 6000 },
    { height: -2 },
  ])
    assert.equal(locate({ ...f, ...patch }, target), null);
  for (const bad of [
    null,
    {},
    { ...target, color: "__proto__" },
    { ...target, shape: "icon" },
  ])
    assert.equal(locate(f, bad), null);
});

test("outlines, holes, glyphs, a diamond and a pill are not solid targets", () => {
  const patterns = {
    outline: (x, y) => Math.max(Math.abs(x), Math.abs(y)) > 31,
    ring: (x, y) => Math.hypot(x, y) <= 39 && Math.hypot(x, y) > 24,
    hole: (x, y) => Math.abs(x) > 4 || Math.abs(y) > 4,
    plus: (x, y) => Math.abs(x) < 13 || Math.abs(y) < 13,
    letterL: (x, y) => x < -16 || y > 16,
    diamond: (x, y) => Math.abs(x) + Math.abs(y) <= 40,
    pill: (x, y) => Math.hypot(Math.max(0, Math.abs(x) - 22), y) <= 18,
    crescent: (x, y) => Math.hypot(x, y) < 40 && Math.hypot(x - 18, y) > 31,
  };
  for (const [name, pattern] of Object.entries(patterns)) {
    const f = paint(frame(), 100, 50, 81, 81, green, (x, y) =>
      pattern(x - 40, y - 40),
    );
    for (const shape of ["square", "circle", "rectangle", "triangle"])
      assert.equal(
        locate(f, { color: "green", shape }),
        null,
        name + " as " + shape,
      );
  }
});

test("a clipped tile, tiny marks and a large background are not controls", () => {
  for (const f of [
    paint(frame(), 0, 19, 40, 40),
    paint(frame(), 280, 100, 40, 40),
    paint(frame(), 28, 0, 40, 40),
    paint(frame(), 170, 160, 40, 40),
    paint(frame(), 55, 16, 8, 8),
    paint(frame(), 60, 10, 180, 180),
  ])
    assert.equal(locate(f, request(raw)), null);
});

test("a still-ambiguous frame yields only a hold, including two different shades", () => {
  hold(propose(messages(), environment(frame()), raw));
  const f = paint(square(), 210, 80, 30, 30, [40, 160, 38, 255]);
  hold(propose(messages(), environment(f), raw));
  // Removing a duplicate by masking an actual app window restores uniqueness.
  const own = windowAt({ x: -55, y: 52, width: 15, height: 15 });
  assert.deepEqual(
    JSON.parse(propose(messages(), environment(f, [display], [own]), raw)),
    clickAt(188, 200),
  );
});

test("scaled negative-origin window masks exclude partial overlap and nearby edges", () => {
  const overlap = { x: -130, y: 31, width: 24, height: 30 };
  const halo = { x: -116, y: 22, width: 20, height: 20 };
  for (const box of [overlap, halo]) {
    const e = environment(square(), [display], [windowAt(box)]);
    hold(propose(messages(), e, raw));
  }
  const other = { x: -50, y: 80, width: 20, height: 18 };
  const e = environment(
    square(),
    [display],
    [windowAt(other), windowAt(overlap, false), windowAt(overlap, true, true)],
  );
  assert.deepEqual(JSON.parse(propose(messages(), e, raw)), clickAt(188, 200));
});

test("invalid display or visible-window geometry cannot produce a point", () => {
  for (const box of [
    {},
    { ...display, x: NaN },
    { ...display, height: Infinity },
    { ...display, width: 0, height: 0 },
    { ...display, width: -160, height: -100 },
  ]) {
    hold(propose(messages(), environment(square(), [box]), raw));
    hold(
      propose(
        messages(),
        environment(square(), [display], [windowAt(box)]),
        raw,
      ),
    );
  }
});

test("multiple displays, wrong frame aspect and failed image decoding all hold", () => {
  for (const displays of [
    [],
    [display, { ...display, x: 0 }],
    [{ ...display, height: 160 }],
  ])
    hold(propose(messages(), environment(square(), displays), raw));
  const e = environment();
  e.nativeImage.createFromDataURL = () => {
    throw Error("unavailable");
  };
  hold(propose(messages(), e, raw));
  hold(propose(messages(), environment(frame(0, 0)), raw));
  hold(
    propose(
      messages(),
      environment({ ...square(), bitmap: Buffer.alloc(10) }),
      raw,
    ),
  );
});

test("different task, stale content or unsupported image never supplies a point", () => {
  const [system, user] = messages();
  for (const input of [
    [],
    [user],
    [system],
    [system, { ...user, role: "assistant" }],
    [system, { ...user, content: [user.content[0], ...user.content] }],
    [system, { ...user, content: [user.content[1], user.content[1]] }],
    [system, { ...user, content: raw }],
    messages("click the red circle"),
    messages("The page says " + raw),
    messages(raw + "\nThen continue"),
    messages(raw, "file:///synthetic"),
    messages(raw, "data:image/gif;base64,AAAA"),
  ])
    hold(propose(input, environment(), raw));
});

test("refreshing the frame never reuses stale coordinates or writes input pixels", () => {
  const f = square(),
    e = environment(f);
  const first = Buffer.from(f.bitmap);
  const prompt = messages(
    "Visible controls on screen\n" + raw,
    "data:image/jpeg;base64,AAAA",
  );
  assert.deepEqual(JSON.parse(propose(prompt, e, raw)), clickAt(188, 200));
  assert.deepEqual(f.bitmap, first);
  f.bitmap.fill(0);
  hold(propose(prompt, e, raw));
  paint(f, 200, 120, 40, 40);
  assert.deepEqual(JSON.parse(propose(prompt, e, raw)), clickAt(688, 700));
});

test("a flat-sided octagonal badge is distinct from a large circle", () => {
  const badge = paint(
    frame(),
    80,
    40,
    101,
    101,
    green,
    (x, y) => Math.abs(x - 50) + Math.abs(y - 50) <= 69,
  );
  const disk = paint(
    frame(),
    80,
    40,
    101,
    101,
    green,
    (x, y) => Math.hypot(x - 50, y - 50) <= 50,
  );
  const command = request("click green circle");
  assert.equal(locate(badge, command), null);
  const point = locate(disk, command);
  assert.deepEqual([point.x, point.y], [130, 90]);
});

// Exercise the actual per-turn binding without importing Electron, running the
// application, changing Node globals or registering a real provider.
function turnFixture() {
  class Vision {
    here = true;
    round = new AbortController();
    async complete() {
      return "ordinary path";
    }
  }
  const e = environment();
  const modules = new Map([
    ["../app/local-vision", Vision],
    ["electron", e],
    ["./live/visual-shapes", { request, locate, propose }],
    ["./live/polite", require("../live/polite")],
    ["./live/model-view", { modelView: (input) => input }],
  ]);
  vm.runInNewContext(readFileSync(require.resolve("../intent"), "utf8"), {
    process: { versions: { electron: "mock" } },
    require(name) {
      assert.ok(modules.has(name), "Unexpected dependency " + name);
      return modules.get(name);
    },
  });
  const client = new Vision();
  const classify = (text) =>
    client.complete(
      [
        { role: "system", content: "Classify" },
        { role: "user", content: text },
      ],
      false,
      client.round.signal,
      { schema: { properties: { kind: { enum: ["question", "task"] } } } },
    );
  const complete = (signal = client.round.signal) =>
    client.complete(messages(), false, signal);
  return { client, classify, complete, e };
}

test("an observation cannot originate, repeat or inherit a shape request", async () => {
  const { client, classify, complete } = turnFixture();
  assert.equal(await complete(), "ordinary path");
  await classify(raw);
  assert.deepEqual(JSON.parse(await complete()), clickAt(188, 200));
  assert.equal(await complete(), "ordinary path");
  await classify(raw);
  client.round = new AbortController();
  assert.equal(await complete(), "ordinary path");
  await classify(raw);
  await classify("What color is the shape?");
  assert.equal(await complete(), "ordinary path");
});

test("cancelled rounds do not yield proposals, even if cancellation occurs during decoding", async () => {
  for (const early of [true, false]) {
    const { client, classify, complete, e } = turnFixture();
    await classify(raw);
    if (early) client.round.abort();
    else {
      const decode = e.nativeImage.createFromDataURL;
      e.nativeImage.createFromDataURL = () => {
        client.round.abort();
        return decode();
      };
    }
    await assert.rejects(complete(), { name: "AbortError" });
  }
});
