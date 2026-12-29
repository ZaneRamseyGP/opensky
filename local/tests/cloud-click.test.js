"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { rules, view, parse, prepare, locate, stop, forget } = require("../live/cloud-click");
const frame = "data:image/jpeg;base64,YWJj";

function desktop({
  width = 1440,
  height = 931,
  displays = 1,
  windows = [{ x: 100, y: 200, width: 300, height: 100 }],
} = {}) {
  const made = [];
  const image = (w, h, data) => ({
    getSize: () => ({ width: w, height: h }),
    toBitmap: () => Buffer.from(data),
    crop: (r) => {
      made.push(["crop", r]);
      return image(r.width, r.height, data);
    },
    resize: ({ width: rw, height: rh }) => {
      const nw = rw ?? Math.round((w * rh) / h);
      const nh = rh ?? Math.round((h * rw) / w);
      made.push(["resize", nw, nh]);
      return image(nw, nh, data);
    },
    toJPEG: () => Buffer.from([0xff, 0xd8, 1]),
  });
  return {
    made,
    screen: {
      getAllDisplays: () =>
        Array.from({ length: displays }, () => ({
          bounds: { x: 0, y: 0, width: 1728, height: 1117 },
        })),
    },
    BrowserWindow: {
      getAllWindows: () =>
        windows.map((b) => ({
          isDestroyed: () => false,
          isVisible: () => b.visible !== false,
          getBounds: () => b,
        })),
    },
    nativeImage: {
      createFromDataURL: () =>
        image(width, height, Buffer.alloc(width * height * 4, 200)),
      createFromBitmap: (data, size) => {
        made.push(["bitmap", data, size]);
        return image(size.width, size.height, data);
      },
    },
  };
}
const cloud = (reply, ready = true) => ({
  asked: [],
  prepared: [],
  ready: (scope) => ready && scope === "screen",
  prepare(system) {
    this.prepared.push(system);
  },
  // Like a real session: any error ends it, and it never opens again.
  opened: [],
  open(options) {
    const session = {
      closed: false,
      busy: false,
      close: () => (session.closed = true),
      ask: async (request) => {
        assert.equal(session.closed, false);
        this.asked.push({ ...options, ...request });
        session.busy = true;
        try {
          if (reply instanceof Error) throw reply;
          const answer = await (typeof reply === "function" ? reply(request) : reply);
          if (session.closed) throw Object.assign(Error("ENDED"), { code: "ENDED" });
          return answer;
        } catch (error) {
          session.close();
          throw error;
        } finally {
          session.busy = false;
        }
      },
    };
    this.opened.push(session);
    return session;
  },
  stopped: 0,
  stop() {
    this.stopped++;
  },
});
const whole = { x: 0, y: 0, width: 1728, height: 1117 };
const scoped = (rect = whole, covers = []) => ({
  id: "0x1,5,1",
  display: whole,
  rect,
  covers,
});
const ask = (c, options = {}, e = desktop(), after = scoped()) =>
  locate(
    {
      frame,
      text: "Click the Save button",
      signal: undefined,
      before: scoped(),
      ...options,
    },
    c,
    e,
    async () => after,
  );

test("nothing is prepared, captured or sent until screen sharing is on", async () => {
  const c = cloud('{"x":1,"y":1}', false);
  const e = desktop();
  prepare(c);
  assert.equal(await ask(c, {}, e), undefined);
  assert.deepEqual([c.asked, c.prepared, e.made], [[], [], []]);
  const broken = {
    ready() {
      throw Error("settings");
    },
  };
  prepare(broken);
  assert.equal(await ask(broken), undefined);
});
test("preparing sends only fixed rules", () => {
  const c = cloud("");
  prepare(c);
  assert.deepEqual(c.prepared, [rules]);
});
test("a position is scaled from the picture that was sent", async () => {
  const c = cloud('{"x":480,"y":310}');
  const p = await ask(c);
  const [q] = c.asked;
  assert.equal(q.scope, "screen");
  assert.equal(q.system, rules);
  assert.equal(q.ms, 2000);
  assert.ok(Buffer.isBuffer(q.image));
  assert.equal(
    q.text,
    "Screenshot is 960x621 pixels. Request: Click the Save button",
  );
  assert.equal(p.x, 500);
  assert.ok(Math.abs(p.y - 499.2) < 0.1);
});
test("Opensky's own windows are covered before a picture leaves", () => {
  const e = desktop({
    windows: [
      { x: 100, y: 200, width: 300, height: 100 },
      { x: 900, y: 700, width: 90, height: 40 },
      { x: 0, y: 0, width: 50, height: 50, visible: false },
    ],
  });
  assert.ok(view(frame, e, scoped()));
  const [, data] = e.made.find(([kind]) => kind === "bitmap");
  const pixel = (x, y) => {
    const s = 1440 / 1728;
    const at = 4 * (Math.floor(y * s) * 1440 + Math.floor(x * s));
    return [...data.subarray(at, at + 4)];
  };
  const hidden = [38, 31, 25, 255];
  for (const [x, y] of [
    [101, 201],
    [250, 250],
    [398, 298],
    [945, 720],
  ])
    assert.deepEqual(pixel(x, y), hidden);
  for (const [x, y] of [
    [20, 20],
    [600, 250],
    [945, 800],
  ])
    assert.deepEqual(pixel(x, y), [200, 200, 200, 200]);
});
test("an uncertain desktop or picture is never sent", async () => {
  for (const options of [
    { displays: 2 },
    { displays: 0 },
    { height: 700 },
    { width: 0 },
    { windows: [{ x: NaN, y: 0, width: 5, height: 5 }] },
    { windows: [{ x: 0, y: 0, width: 0, height: 5 }] },
  ]) {
    const c = cloud('{"x":1,"y":1}');
    assert.equal(await ask(c, {}, desktop(options)), undefined);
    assert.equal(c.asked.length, 0, JSON.stringify(options));
  }
  const c = cloud('{"x":1,"y":1}');
  for (const bad of ["", null, "https://example.com/a.jpg"])
    assert.equal(await ask(c, { frame: bad }), undefined);
  assert.equal(c.asked.length, 0);
});
test("only an exact in-bounds pair or an exact absence is accepted", () => {
  assert.equal(parse('{"x":-1,"y":-1}', 960, 621), null);
  assert.deepEqual(parse('{"x":0,"y":0}', 960, 621), { x: 0, y: 0 });
  for (const reply of [
    "",
    "null",
    "[1,2]",
    "12",
    "The button is at 4, 5",
    '{"x":1}',
    '{"x":"1","y":2}',
    '{"x":1,"y":null}',
    '{"x":-1,"y":5}',
    '{"x":-2,"y":-2}',
    '{"x":960,"y":5}',
    '{"x":5,"y":621}',
    '{"x":1e999,"y":5}',
    '{"x":1,"y":2,"action":"type"}',
  ])
    assert.equal(parse(reply, 960, 621), undefined, reply);
});
test("errors, timeouts and bad replies leave the choice to the local model", async () => {
  for (const code of ["TIMEOUT", "LIMIT", "UNAVAILABLE", "LOCAL_ONLY"])
    assert.equal(
      await ask(cloud(Object.assign(Error(code), { code }))),
      undefined,
    );
  assert.equal(await ask(cloud("Sure!")), undefined);
  assert.equal(await ask(cloud('{"x":-1,"y":-1}')), null);
});
test("a cancelled request returns nothing, even with a late answer", async () => {
  const stop = new AbortController();
  const c = cloud(({ signal }) => {
    assert.equal(signal, stop.signal);
    stop.abort();
    return '{"x":4,"y":4}';
  });
  assert.equal(await ask(c, { signal: stop.signal }), undefined);
});
test("an exact color and shape stays on this computer", async () => {
  const c = cloud('{"x":4,"y":4}');
  assert.equal(await ask(c, { text: "Click the green square" }), undefined);
  assert.equal(c.asked.length, 0);
});
test("only the working window is sent, and its position maps back to the screen", async () => {
  const right = scoped({ x: 864, y: 100, width: 800, height: 600 }, [
    { x: 1500, y: 110, width: 200, height: 80 },
  ]);
  // This window is small enough to send at full size, about 666x500.
  const c = cloud('{"x":333,"y":250}');
  const e = desktop({ windows: [] });
  const p = await ask(c, { before: right }, e, right);
  const [, crop] = e.made.find(([kind]) => kind === "crop");
  const s = 1440 / 1728;
  assert.ok(crop.x >= 864 * s && crop.y >= 100 * (931 / 1117));
  assert.ok(crop.x + crop.width <= 1664 * s);
  assert.ok(crop.y + crop.height <= 700 * (931 / 1117));
  assert.ok(Math.abs((p.x * 1728) / 1000 - 1264) < 2);
  assert.ok(Math.abs((p.y * 1117) / 1000 - 400) < 2);
  const [, data] = e.made.find(([kind]) => kind === "bitmap");
  const at = 4 * (Math.floor(120 * (931 / 1117)) * 1440 + Math.floor(1550 * s));
  assert.deepEqual([...data.subarray(at, at + 4)], [38, 31, 25, 255]);
});
test("an unknown or changed window sends nothing", async () => {
  const moved = scoped({ x: 10, y: 0, width: 900, height: 900 });
  const other = { ...scoped(), id: "0x2,6,1" };
  for (const [before, after] of [
    [undefined, scoped()],
    [null, null],
    [scoped(), null],
    [scoped(), moved],
    [scoped(), other],
    [
      { ...scoped(), display: { ...whole, width: 1000 } },
      { ...scoped(), display: { ...whole, width: 1000 } },
    ],
  ]) {
    const c = cloud('{"x":1,"y":1}');
    assert.equal(await ask(c, { before }, desktop(), after), undefined);
    assert.equal(c.asked.length, 0);
  }
});

// A picture that differs only in its bytes, as after a change on the screen.
const shown = (byte) => {
  const e = desktop();
  const { createFromBitmap } = e.nativeImage;
  e.nativeImage.createFromBitmap = (data, size) => {
    const make = (image) => ({
      ...image,
      crop: (r) => make(image.crop(r)),
      resize: (r) => make(image.resize(r)),
      toJPEG: () => Buffer.from([0xff, 0xd8, byte]),
    });
    return make(createFromBitmap(data, size));
  };
  return e;
};
test("one screen is one session, and another screen is another one", async () => {
  const c = cloud('{"x":480,"y":310}');
  await ask(c, {}, shown(1));
  await ask(c, { text: "Click Cancel" }, shown(1));
  assert.equal(c.opened.length, 1);
  assert.deepEqual(
    c.asked.map((q) => q.text.split("Request: ")[1]),
    ["Click the Save button", "Click Cancel"],
  );
  assert.equal(c.asked[0].state, c.asked[1].state);
  // Something changed in the window.
  await ask(c, {}, shown(2));
  assert.equal(c.opened.length, 2);
  assert.equal(c.opened[0].closed, true);
  assert.notEqual(c.asked[2].state, c.asked[0].state);
  // Another window that looks exactly the same.
  const other = { ...scoped(), id: "0x9,5,1" };
  await ask(c, { before: other }, shown(2), other);
  assert.equal(c.opened.length, 3);
  assert.equal(c.opened[1].closed, true);
  // The next screen finds a process that has only the fixed rules.
  assert.deepEqual(c.prepared, [rules, rules, rules]);
});
test("a session that failed or grew long is not used again", async () => {
  let fail = true;
  const c = cloud(() => {
    if (fail) throw Error("late");
    return '{"x":1,"y":1}';
  });
  assert.equal(await ask(c), undefined);
  fail = false;
  assert.ok(await ask(c));
  assert.equal(c.opened.length, 2);
  for (let i = 0; i < 12; i++) assert.ok(await ask(c));
  assert.equal(c.opened.length, 3);
});
test("Stop lets go of the picture and drops an answer on its way", async () => {
  let answer;
  const c = cloud(() => new Promise((resolve) => (answer = resolve)));
  const late = ask(c);
  while (!answer) await new Promise(setImmediate);
  stop(c);
  assert.equal(c.opened[0].closed, true);
  assert.equal(c.stopped, 1);
  answer('{"x":4,"y":4}');
  assert.equal(await late, undefined);
});
test("a newer question on another screen drops the older answer", async () => {
  const answers = [];
  const c = cloud(() => new Promise((resolve) => answers.push(resolve)));
  const first = ask(c, {}, shown(1));
  while (answers.length < 1) await new Promise(setImmediate);
  const second = ask(c, {}, shown(2));
  while (answers.length < 2) await new Promise(setImmediate);
  answers[0]('{"x":4,"y":4}');
  answers[1]('{"x":480,"y":310}');
  assert.equal(await first, undefined);
  assert.equal((await second).x, 500);
});
test("a scroll or another window drops the picture that was asked about", async () => {
  const c = cloud('{"x":4,"y":4}');
  await ask(c, {}, shown(1));
  assert.ok(!c.opened[0].closed);
  forget();
  assert.equal(c.opened[0].closed, true);
  // Processes that were made ready stay, as nothing was stopped.
  assert.ok(!c.stopped);
  // Even the same picture is a new question then.
  await ask(c, {}, shown(1));
  assert.equal(c.opened.length, 2);
});
