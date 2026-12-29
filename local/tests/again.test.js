"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const again = require("../live/again.js");
const { Watch, wants, called, find, learn } = again;

test("what comes and goes is told from an ordinary request", () => {
  const press = (s) => { const w = wants(s); return w && [w.do, w.what ?? w.when, w.most === 2000 ? "always" : w.most ?? w.then ?? ""]; };
  for (const [s, want] of [
    ["click the red dot every time it appears", ["press", "the red dot", "always"]],
    ["Whenever a new order shows up, press it", ["press", "a new order", "always"]],
    ["press the Accept button as soon as it appears", ["press", "the Accept button", 1]],
    ["click the red dot whenever it moves 5 times", ["press", "the red dot", 5]],
    ["tell me when the download is finished", ["tell", "the download is finished", ""]],
    ["as soon as the price drops below 20, tell me", ["tell", "the price drops below 20", ""]],
    ["when the build is done, open the results page", ["wait", "the build is done", "open the results page"]],
    ["wait until the page has loaded and then click Continue", ["wait", "the page has loaded", "click Continue"]],
  ]) assert.deepEqual(press(s), want, s);
  for (const s of ["click the red button", "tell me when the museum opens", "tell me when my meeting is", "when is my dentist appointment?", "when you are done, close the window", "keep clicking Next until you see the museum", "when it rains, what should I wear?", "open the calculator"]) assert.equal(wants(s), null, s);
  assert.equal(wants("stop watching").do, "quiet");
  assert.deepEqual(["the Accept button", "Accept", "“Save as” link", "the red dot that is next to the large blue square"].map(called), ["Accept", "Accept", "Save as", null]);
});

// A picture with one plain background and filled boxes on it.
function drawn(w, h, ground, boxes) {
  const rgb = Buffer.alloc(w * h * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = ground[i % 3];
  for (const [x, y, bw, bh, c] of boxes) for (let j = y; j < y + bh; j++) for (let i = x; i < x + bw; i++) for (let k = 0; k < 3; k++) rgb[(j * w + i) * 3 + k] = c[k];
  return { w, h, rgb };
}
const red = [220, 30, 30], blue = [30, 60, 220], pale = [244, 244, 240];
test("a thing is found again by its colour and size", () => {
  const known = learn(drawn(400, 300, pale, [[100, 80, 40, 40, red], [200, 200, 90, 20, blue]]), [98, 78, 44, 44], 2);
  assert.equal(known.others, 0);
  const next = drawn(400, 300, pale, [[300, 210, 40, 40, red], [20, 20, 200, 6, red], [200, 100, 40, 40, blue]]);
  const [f] = find(next, known.look).filter((f) => again.fits(f, known.look));
  assert.deepEqual([f.x, f.y], [300, 210]);
  assert.equal(find(next, known.look, [[290, 200, 60, 60]]).filter((f) => again.fits(f, known.look)).length, 0);
  // Grey on white, or something that isn't there, can't be told from the rest.
  assert.equal(learn(drawn(400, 300, pale, [[100, 80, 40, 40, [230, 230, 230]]]), [98, 78, 44, 44], 2), null);
  assert.equal(learn(drawn(400, 300, pale, []), [98, 78, 44, 44], 2), null);
});

function lab({ what = "the red dot", most = 3, keep, names = () => [], say = "box 98 78 44 44", spots, own = [] }) {
  let i = 0, asked = 0;
  const clicks = [], win = { address: "0x1", at: [0, 0], size: [400, 300], title: "Dots" };
  let at = null;
  const hand = {
    shot: async () => drawn(400, 300, pale, spots[i] ? [[...spots[i], 40, 40, red]] : []),
    move: async (p) => ((at = p), true),
    guard: async () => ({}),
    click: async () => (clicks.push([at.x, at.y]), i++, { sent: true }),
  };
  const watch = new Watch({ do: "press", what, most, keep }, {
    cloud: { ask: async () => (asked++, say) }, hand, look: async () => [],
    clients: (all) => [win, ...(all ? own.map((b) => ({ own: true, at: b.slice(0, 2), size: b.slice(2) })) : [])],
    named: () => ({ key: JSON.stringify([win.at, win.size, win.title]), get now() { return names(i); }, close() {} }),
    shoot: (p) => ({ image: Buffer.alloc(1), w: p.w, h: p.h }), limits: { presses: 2000, press: 1500, idle: 200, wait: 1000, asks: 2, between: [5, 10], ms: 100, wide: 1568 },
  });
  return { watch, clicks, asked: () => asked };
}
test("Claude looks once, after that each one is pressed once and at once", async () => {
  const l = lab({ spots: [[100, 80], [300, 40], [20, 200], [200, 100]] });
  assert.equal((await l.watch.press()).text, "I pressed the red dot 3 times.");
  assert.equal(l.asked(), 1);
  assert.deepEqual(l.clicks.map(([x, y]) => [Math.round(x / 10) * 10, Math.round(y / 10) * 10]), [[120, 100], [320, 60], [40, 220]]);
});
test("what stays where it is isn't pressed twice, and nothing under the own bar", async () => {
  const still = lab({ spots: [[100, 80], [100, 80], [100, 80]] });
  assert.match((await still.watch.press()).text, /^I pressed the red dot once\. I stopped/);
  const under = lab({ spots: [[100, 80]], own: [[90, 70, 80, 80]] });
  assert.equal((await under.watch.press()).text.startsWith("I didn’t press"), true);
});
test("a button is found by its name, without waiting for a model", async () => {
  const at = [[10, 10, 80, 30], [200, 100, 80, 30], [50, 200, 80, 30]];
  const l = lab({ what: "the Accept button", say: "none", spots: [], names: (i) => (at[i] ? [{ name: "Accept", role: "button", box: at[i] }] : []) });
  assert.equal((await l.watch.press()).text, "I pressed the Accept button 3 times.");
  assert.deepEqual(l.clicks, [[50, 25], [240, 115], [90, 215]]);
});
test("waiting asks only when something has changed, and can go on beside other work", async () => {
  const looks = [1, 1, 1, 2, 2, 3], questions = [], news = [], said = [];
  const win = { address: "0x2", title: "Build", at: [0, 0], size: [400, 300], class: "chrome" };
  const cloud = { ready: () => true, ask: async (q) => (questions.push(q), questions.length < 3 ? "no: still running" : "yes: All tests passed.") };
  const eyes = { look: async () => ({ ok: true, n: looks.shift() ?? 3, picture: { image: Buffer.alloc(1) } }), again: () => null, close() {} };
  const task = { say: (text, more) => (said.push(text), { text, ...more }) };
  const tools = { cloud, clients: () => [win], window: win, eyes, news: (t) => news.push(t), limits: { wait: 2000, between: [4, 6], ms: 100 } };
  await again.act(task, wants("tell me when the build is finished"), { input: "x" }, () => "other", tools);
  assert.match(said[0], /^I’ll tell you when the build is finished\./);
  for (let i = 0; i < 100 && !news.length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(news, ["All tests passed."]);
  assert.equal(questions.length, 3);
  // The same at once, and what comes after it is carried out.
  looks.push(5); questions.length = 5;
  let next;
  await again.act(task, wants("when the build is finished, open the results"), { input: "x" }, () => "other", { ...tools, next: (t) => (next = t) });
  assert.equal(next, "open the results");
  // A question after all: the ordinary way.
  assert.equal(await again.act(task, wants("tell me when the shop has bread"), { input: "x" }, () => "other", { ...tools, cloud: { ...cloud, ask: async () => "other:" } }), "other");
});
