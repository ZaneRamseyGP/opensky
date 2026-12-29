"use strict";
// What live/see-window.js gives out, without a desktop.
const test = require("node:test");
const assert = require("node:assert/strict");
const { sameShapes, SeeWindow, Places, menuPart, family, alikePictures, COVER } = require("../live/see-window");

// ---- pictures ----
const paper = (width, height, colour = 0xffffff) => ({ px: new Uint32Array(width * height).fill(colour), width, height });
const box = (f, [x, y, w, h], colour = 0) => {
  for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) f.px[r * f.width + c] = colour;
  return f;
};
const client = (more = {}) => ({ address: "0x1", pid: 42, stableId: "a1", class: "org.example.Notes", title: "Notes", at: [100, 100], size: [200, 100], mapped: true, hidden: false, floating: true, workspace: { id: 1 }, monitor: 0, ...more });
const frame = (f) => ({ ...f, raw: Buffer.from(f.px.buffer.slice(0)) });
function rig({ clients = [client()], told = {}, picture = () => box(paper(400, 200), [40, 40, 100, 24], 0x2040a0), ...more } = {}) {
  const taken = [];
  const state = { clients, told: { hidden: [], menus: [], ...told }, picture, sent: [] };
  const see = new SeeWindow({
    read: async (what) => (what === "clients" ? state.clients : what === "monitors" ? [{ id: 0, name: "A", x: 0, y: 0, width: 2000, height: 1600, scale: 2, transform: 0 }] : { A: { levels: {} } }),
    places: { start() {}, close() {}, read: async (w) => w.map(() => state.told) },
    take: async (c) => (taken.push(c.address), frame(state.picture(c))),
    encode: (px, w, h) => (state.sent.push({ px: px.slice(), w, h }), Buffer.from("jpeg")),
    ...more,
  });
  return { see, state, taken };
}
const at = ({ px, w }, x, y) => px[y * w + x];
const grey = COVER[0] | (COVER[1] << 8) | (COVER[2] << 16);

test("only the chosen window is taken, and a password field of the app is covered", async () => {
  const other = client({ address: "0x2", stableId: "b2", title: "Bank" });
  const { see, state, taken } = rig({ clients: [client(), other], told: { hidden: [[118, 118, 60, 16]] } });
  const got = await see.look(["0x1"]);
  assert.equal(got.ok, true);
  assert.deepEqual([...new Set(taken)], ["0x1"]);
  assert.deepEqual([got.width, got.height], [200, 100]);
  assert.equal(at(state.sent[0], 40, 26), grey);
  assert.deepEqual({ ...got.place(5, 5) }, { x: 105, y: 105, address: "0x1", menu: false });
  assert.equal(got.place(400, 5), null);
  got.cut([115, 115, 60, 20]);
  assert.ok(state.sent[1].px.some((p) => p === grey));
});
test("Opensky's own windows are never in a picture", async () => {
  assert.equal((await rig({ clients: [client({ pid: process.pid })] }).see.look(["0x1"])).why, "gone");
});
test("the picture that was given is held against the screen a moment later", async () => {
  const { see } = rig();
  const got = await see.look(["0x1"]);
  // The screen at the same scale: white, with the box at 120,120 on the screen or without it.
  const grey = (boxed, tone = 0) => {
    const pic = { x: 90, y: 90, w: 440, h: 240, scale: 2, gray: new Uint8Array(440 * 240).fill(255 - tone) };
    if (boxed) for (let y = 60; y < 84; y++) for (let x = 60; x < 160; x++) pic.gray[y * 440 + x] = 0.299 * 160 + 0.587 * 64 + 0.114 * 32;
    return pic;
  };
  assert.deepEqual(got.apart(grey(true)), []);
  assert.deepEqual(got.apart(grey(true, 12)), [], "a little darker is no change");
  const odd = got.apart(grey(false));
  assert.ok(odd.length && odd.every(([x, y]) => x > 110 && x < 172 && y > 110 && y < 134), JSON.stringify(odd));
  assert.deepEqual(got.apart(grey(false), [[100, 100, 90, 40]]), [], "not where Opensky's own bar lies");
});

test("the same picture is not given twice, a changed one is, and a blinking caret is no change", async () => {
  const { see, state } = rig();
  const first = await see.look(["0x1"]);
  assert.ok(first.picture && first.n === 1);
  const again = await see.look(["0x1"]);
  assert.deepEqual([again.same, again.picture, again.n], [true, null, 1]);
  assert.match(again.text, /Nothing has changed/);
  assert.equal(state.sent.length, 1);
  state.picture = () => box(box(paper(400, 200), [40, 40, 100, 24], 0x2040a0), [300, 60, 2, 24], 0);
  assert.equal((await see.look(["0x1"])).same, true);
  state.picture = () => box(paper(400, 200), [40, 100, 100, 24], 0x2040a0);
  const other = await see.look(["0x1"]);
  assert.ok(other.picture && other.n === 2);
  assert.equal(alikePictures(paper(4, 4), paper(5, 4)), false);
});
test("two pictures that differ only by a caret are known, however wide it is drawn", async () => {
  const { see, state } = rig();
  const page = (...bars) => () => bars.reduce((f, b) => box(f, b), box(paper(400, 200), [40, 40, 100, 24], 0x2040a0));
  const give = async (picture) => ((state.picture = picture), (await see.look(["0x1"])).n);
  // Pictures come at half the size here.
  const n = { without: await give(page()), caret: await give(page([300, 60, 6, 32])) };
  assert.notEqual(n.without, n.caret);
  assert.deepEqual([see.blinked(n.without, n.caret), see.blinked(n.caret, n.without), see.blinked(n.caret, n.caret)], [true, true, true]);
  // A word, a line, a short letter, two of them, one with a foot, and a tall frame are more than that.
  for (const more of [[[300, 60, 30, 32]], [[300, 60, 60, 4]], [[300, 60, 6, 18]], [[300, 60, 4, 32], [320, 60, 4, 32]], [[300, 60, 4, 32], [300, 88, 10, 4]], [[300, 20, 4, 120]]])
    assert.equal(see.blinked(n.without, await give(page(...more))), false, JSON.stringify(more));
  assert.equal(see.blinked(undefined, n.caret), false);
});
test("no picture for a request that stays local or when sharing is off", async () => {
  const why = async (r, options) => {
    const got = await r.see.look(["0x1"], options);
    assert.equal(got.picture, undefined);
    assert.equal(r.state.sent.length, 0);
    return got.why;
  };
  const local = rig();
  assert.equal(await why(local, { request: "Tidy my notes, but keep this on this computer" }), "local");
  assert.equal(local.taken.length, 0);
  assert.equal(await why(rig({ permitted: () => false })), "off");
  assert.equal(await why(rig({ clients: [client({ address: "0x9" })] })), "gone");
});
test("an app that says nothing or takes too long still gives a picture", async () => {
  for (const read of [async () => null, async () => Promise.reject(Error("no")), () => new Promise(() => {})])
    assert.equal((await rig({ places: { read, start() {}, close() {} } }).see.look(["0x1"])).ok, true);
});
test("a window that is still opening is taken once more", async () => {
  let k = 0;
  const f = box(paper(400, 200), [40, 40, 100, 24], 0x2040a0);
  assert.equal((await rig({ take: async () => { if (!k++) throw Error("not yet"); return frame(f); } }).see.look(["0x1"])).ok, true);
  assert.equal((await rig({ take: async () => { throw Error("not yet"); } }).see.look(["0x1"])).why, "failed");
});
test("a picture after a press waits until the window is at rest", async () => {
  let k = 0;
  const [a, b] = [box(paper(400, 200), [40, 40, 100, 24], 0x2040a0), box(paper(400, 200), [40, 90, 100, 24], 0x2040a0)];
  let rested = false;
  const r = rig({ rest: async () => ((rested = true), true), take: async () => (k++, frame(rested ? b : a)) });
  const shot = await r.see.look(["0x1"], { since: performance.now() });
  assert.equal(shot.ok, true);
  assert.equal(rested, true);
  const same = rig({ take: async () => frame(b) });
  const want = await same.see.look(["0x1"]);
  assert.deepEqual(shot.picture, want.picture);
});

test("no picture when the window keeps moving", async () => {
  let n = 0;
  const moving = rig({ read: async () => [client({ at: [100 + n++, 100] })] });
  assert.equal((await moving.see.look(["0x1"])).why, "moved");
  assert.equal(moving.state.sent.length, 0);
});
test("a person's stop is passed on", async () => {
  const stop = new AbortController();
  stop.abort(Error("stop"));
  await assert.rejects(rig().see.look(["0x1"], { signal: stop.signal }), /stop/);
});
test("of a menu outside the window only its own plain colour is kept", () => {
  const f = paper(300, 300, 0x10c010);
  box(f, [60, 60, 120, 160], 0xf8f8f8);
  box(f, [80, 80, 40, 10], 0x202020);
  // A loud window that lies beside it.
  box(f, [180, 60, 60, 160], 0xff00ff);
  const part = menuPart(f, [0, 0], [56, 56, 130, 170], 1);
  assert.ok(part);
  let bad = 0,
    good = 0;
  part.mask.forEach((m, i) => {
    if (!m) return;
    if (f.px[i] === 0xff00ff || f.px[i] === 0x10c010) bad++;
    else good++;
  });
  assert.equal(bad, 0);
  assert.ok(good > 15000);
});
test("a white menu over a white window is cut out along its own edge", () => {
  const f = paper(300, 300, 0xffffff);
  // What the window behind has written, also right beside the menu.
  for (let y = 10; y < 290; y += 20) box(f, [0, y, 300, 6], 0xff0000);
  box(f, [59, 59, 122, 162], 0x808080);
  box(f, [60, 60, 120, 160], 0xffffff);
  box(f, [80, 80, 40, 10], 0x202020);
  const part = menuPart(f, [0, 0], [50, 50, 140, 180], 1);
  assert.ok(part);
  assert.deepEqual(part.box, [60, 60, 120, 160]);
  part.mask.forEach((m, i) => assert.ok(!m || (i % 300 >= 60 && i % 300 < 180 && i >= 60 * 300 && i < 220 * 300)));
  // Without an edge of its own nothing tells it from what is behind.
  const g = paper(300, 300, 0xffffff);
  box(g, [80, 80, 40, 10], 0x202020);
  assert.equal(menuPart(g, [0, 0], [50, 50, 140, 180], 1), null);
});
test("a dialog that came up on the window belongs to it, other windows of the app don't", () => {
  const all = [client(), client({ address: "0x2", at: [120, 110], size: [80, 40] }), client({ address: "0x3", at: [900, 900] }), client({ address: "0x4", pid: 7, at: [120, 110] }), client({ address: "0x5", at: [110, 110] })];
  assert.deepEqual(family(all, ["0x1"], ["0x1", "0x5"]), ["0x2"]);
});
test("without a session bus the app is not asked", async () => {
  const places = new Places({ env: {}, launch: () => assert.fail("started") });
  assert.equal(await places.read([{}]), null);
});

test("a paler window with the same things in it is the same, one with something else isn't", async () => {
  // Bars of different widths stand for words.
  const page = (ink, ground, rows) => {
    const f = paper(400, 200, ground);
    rows.forEach((seed, i) => {
      for (let x = 30; x < 180; x++) if ((x * seed) % 11 < 5) box(f, [x, 30 + 30 * i, 1, 12], ink);
    });
    return f;
  };
  const strong = page(0x202020, 0xffffff, [1, 2, 3, 7]);
  assert.equal(sameShapes(strong, page(0x909090, 0xf4f4f4, [1, 2, 3, 7])), true);
  assert.equal(sameShapes(strong, page(0x202020, 0xffffff, [1, 3, 7, 2])), false);
  // Whatever comes up is new, also when it takes one line only, or a single small button.
  assert.equal(sameShapes(strong, page(0x202020, 0xffffff, [1, 2, 3, 7, 5])), false);
  const small = page(0x202020, 0xffffff, [1, 2, 3, 7]);
  for (let i = 0; i < 10; i++) box(small, [300 + i, 100 + i, 2, 2], 0x202020), box(small, [310 - i, 100 + i, 2, 2], 0x202020);
  assert.equal(sameShapes(strong, small), false);
  const framed = page(0x909090, 0xf4f4f4, [1, 2, 3, 7]);
  box(framed, [250, 60, 60, 24], 0x1f6f54);
  assert.equal(sameShapes(strong, framed), false);
  // A caret isn't, and neither is the pale example that goes when it comes.
  const caret = page(0x202020, 0xffffff, [1, 2, 3, 7]);
  box(caret, [300, 97, 2, 20], 0x202020);
  assert.equal(sameShapes(strong, caret), true);
  assert.equal(sameShapes(page(0x202020, 0xffffff, [1, 2, 3, 7, 5]), strong), true);
  const { see, state } = rig();
  state.picture = () => page(0x909090, 0xf4f4f4, [1, 2, 3, 7]);
  const early = await see.look(["0x1"]);
  state.picture = () => strong;
  const now = await see.look(["0x1"]);
  assert.notEqual(early.n, now.n);
  assert.equal(see.paler(early.n, now.n), true);
  // For a conversation that never got it.
  assert.deepEqual([see.again(early.n).width, see.again(early.n).height], [early.width, early.height]);
  assert.equal(see.again(99), null);
  state.picture = () => page(0x202020, 0xffffff, [5, 3, 9, 2]);
  assert.equal(see.paler(early.n, (await see.look(["0x1"])).n), false);
});

test("a tip that is still fading in is waited for, and nothing else is", async () => {
  // The picture is taken once, and then again when the window has come to rest.
  const run = async (answers, rest = { calm: true }, looks = 1) => {
    const asked = []; let k = 0;
    const faint = box(paper(400, 200), [40, 40, 100, 24], 0xc0c0c0), full = box(paper(400, 200), [40, 40, 100, 24], 0x202020);
    const r = rig({ rest: async () => rest, agree: async (c) => (asked.push(c.address), answers[asked.length - 1]), take: async () => (k++, frame(asked.length && answers[asked.length - 1]?.changes ? full : faint)) });
    let got;
    for (let i = 0; i < looks; i++) got = await r.see.look(["0x1"], { since: 0, rises: true });
    return { asked: asked.length, taken: k, got, colour: at(r.state.sent.at(-1), 40, 26) & 0xffffff };
  };
  const calm = { calm: true, changes: 0, ms: 9 }, faded = { calm: true, changes: 6, ms: 120 }, never = { calm: false, changes: 14, ms: 250 };
  assert.deepEqual((({ asked, taken, colour }) => [asked, taken, colour])(await run([calm])), [1, 1, 0xc0c0c0]);
  assert.deepEqual((({ asked, taken, colour }) => [asked, taken, colour])(await run([faded])), [1, 2, 0x202020]);
  // Without the helper, and when it could not tell.
  assert.deepEqual((({ asked, taken }) => [asked, taken])(await run([null])), [1, 1]);
  // A film: the wait before it says so already, or two looks do.
  assert.equal((await run([never], { calm: false })).asked, 0);
  assert.equal((await run([never, never, never, never], undefined, 4)).asked, 2);
  // Where nothing was pressed or pointed at, nothing fades in.
  const r = rig({ rest: async () => assert.fail(), agree: async () => assert.fail() });
  assert.equal((await r.see.look(["0x1"], { rises: true })).ok, true);
  // And after a step that brings nothing up, there is no second look.
  const plain = rig({ rest: async () => ({ calm: true }), agree: async () => assert.fail() });
  assert.equal((await plain.see.look(["0x1"], { since: 0 })).ok, true);
});
