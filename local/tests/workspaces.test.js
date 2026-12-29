"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { parse, act } = require("../live/workspaces"), here = require("../live/here");
const { lately } = require("../live/task"), text = require("../live/cloud-text");
const signal = new AbortController().signal;

test("a request about a workspace, in numbers and in words, and what else it says", () => {
  for (const [q, want] of [
    ["switch to workspace five", { to: 5 }], ["workspace 3", { to: 3 }], ["Can you take me back to workspace 1 please?", { to: 1 }], ["go to the third workspace", { to: 3 }], ["Switch to workspace for.", { to: 4 }],
    ["switch to workspace five and do stuff", { to: 5, vague: true }],
    ["switch to workspace 5 and open my email and tell me what Sam wants", { to: 5, rest: "open my email and tell me what Sam wants" }],
    ["go to workspace two and open the files app there", { to: 2, rest: "open the files app" }],
    ["open a browser on workspace 5", { to: 5, rest: "open a browser" }], ["on workspace 4, open the terminal", { to: 4, rest: "open the terminal" }],
    ["go to an empty workspace and open a terminal", { to: "empty", rest: "open a terminal" }], ["next workspace", { to: "next" }], ["go back to where I was", { to: "last" }],
    ["move this window to workspace 3", { to: 3, move: "this", stay: true }], ["move the terminal to workspace 2 and go there", { to: 2, move: "terminal" }],
  ]) assert.deepEqual(parse(q), want, q);
  for (const q of ["how do I switch to workspace 5?", "what is on workspace 5?", "which workspace am I on?", "write to Sam that workspace 5 is free", "add workspace five to my notes", "on workspace 5 is my mail", "go back", "back to 1", "move the event to Friday", "change workspace 5 to be called mail", "book desktop 3 for Friday", "open the letter on the desktop"])
    assert.equal(parse(q), null, q);
  // Few words are enough right after it.
  for (const [q, to] of [["now 3", 3], ["back to 1", 1], ["the next one", "next"], ["go back", "last"]]) assert.deepEqual(parse(q, { moved: true }), { to }, q);
  assert.equal(parse("yes", { moved: true }), null);
  assert.deepEqual([parse("back to 1", { lately: true }), parse("now 3", { lately: true }), parse("go back", { lately: true })], [{ to: 1 }, null, null]);
});

const win = (n, id, title = "Window " + n) => ({ address: "0x" + n, pid: 7, class: "org.x.App", title, mapped: true, hidden: false, focusHistoryID: n, workspace: { id } });
function desk(windows, at = 1) {
  const d = { at, was: at, windows, sent: [], said: [], did: [] };
  const ctl = async ([a, b]) => {
    if (a === "-j") return JSON.stringify({ activeworkspace: { id: d.at }, clients: d.windows, workspaces: [...new Set([d.at, ...d.windows.map((w) => w.workspace.id)])].map((id) => ({ id })) }[b]);
    d.sent.push(b);
    const to = /workspace = "(\w+)"/.exec(b)[1], w = /address:(0x\w+)/.exec(b)?.[1];
    if (d.stuck) return "ok";
    if (w) d.windows = d.windows.map((c) => (c.address === w ? { ...c, workspace: { id: +to } } : c));
    else [d.at, d.was] = [to === "previous" ? d.was : +to, d.at];
    return "ok";
  };
  const task = { say: (t, more) => (d.said.push(t), { text: t, ...more }), route: (q) => ({ type: "x", q }), carryOut: async (r, o) => (d.did.push([r.q, o.input, here.at(), here.strict()]), { text: "done" }) };
  d.go = async (q) => act(task, parse(q, { moved: true }), { input: q, signal }, { ctl, wait: 60 });
  return d;
}
test("it goes there, comes back, and says when it could not", async () => {
  const d = desk([win(1, 1), win(2, 3)]);
  assert.equal((await d.go("switch to workspace five")).text, "You’re on workspace 5.");
  assert.equal((await d.go("go back to where I was")).text, "You’re on workspace 1.");
  assert.equal((await d.go("switch to workspace 5 and open a browser")).text, "done");
  assert.deepEqual(d.did, [["open a browser", "open a browser", 5, true]]);
  assert.equal(here.strict(), false);
  assert.match((await d.go("switch to workspace 4 and do stuff")).text, /workspace 4\. What shall I do here\?$/);
  await d.go("go to an empty workspace");
  assert.equal(d.at, 2);
  await d.go("next workspace");
  assert.equal(d.at, 3);
  await d.go("workspace 1");
  assert.match((await d.go("previous workspace")).text, /none before it/);
  d.stuck = true;
  const bad = await d.go("switch to workspace 7 and open a browser");
  assert.deepEqual([bad.text, bad.paused, d.did.length], ["I couldn’t switch to workspace 7.", true, 1]);
});
test("a window is moved, with or without going along", async () => {
  const d = desk([win(1, 1), win(2, 3, "Letter to Ann")]);
  assert.equal((await d.go("move this window to workspace 4")).text, "“Window 1” is on workspace 4 now.");
  assert.deepEqual([d.at, d.windows[0].workspace.id], [1, 4]);
  await d.go("move the letter to Ann to workspace 2 and go there");
  assert.deepEqual([d.at, d.windows[1].workspace.id], [2, 2]);
  assert.match((await d.go("move the budget window to workspace 3")).text, /don’t see a window called “budget”/);
});
test("a window of another workspace is not in front", async () => {
  here.clear();
  const bar = { ...win(0, 1), pid: process.pid, pinned: true }, list = [bar, win(1, 5), win(2, 1)];
  assert.deepEqual(here.seen(list).slice().sort((a, b) => a.focusHistoryID - b.focusHistoryID).map((w) => w.address), ["0x0", "0x2", "0x1"]);
  assert.deepEqual(here.near(list).map((w) => w.address), ["0x0", "0x2"]);
  await here.within(5, async () => assert.deepEqual(here.seen(list).map((w) => w.address), ["0x0", "0x1"]));
  assert.equal(here.at(5), 5);
  assert.equal(here.at(1), null); // The person went elsewhere: it no longer counts.
  assert.equal(here.at(5), null);
});

test("an order to the desktop is no answer to a question that waits", () => {
  const { ordersDesk } = require("../live/see-loop");
  for (const q of ["close this window", "Please close the browser.", "quit this app", "minimize this window"]) assert.equal(ordersDesk(q), true, q);
  assert.equal(ordersDesk("open a browser", { type: "app", id: "browser" }), true);
  for (const q of ["yes", "close it", "the second one", "open the second one", "close the letter without saving", "sam@example.org", "send it"]) assert.equal(ordersDesk(q, { type: "reason" }), false, q);
});
test("what was just talked about goes along, except what was to stay here", () => {
  const t = { now: () => 1000000, turns: [{ user: "old", reply: "x", at: 1 }, { user: "a", reply: "b", at: 999000 }, { user: "c", reply: "d", at: 999500, kept: true }] };
  assert.deepEqual(lately(t).map((x) => x.user), ["a"]);
  assert.deepEqual(lately({}), []);
});
test("one dropped answer is asked once more before anything runs on this computer", async () => {
  const fast = (...answers) => ({ n: 0, ready: () => true, ask: async function () { this.n++; const a = answers.shift(); if (a instanceof Error) throw a; return a; } });
  const lost = (code) => Object.assign(Error(code), { code }), messages = [{ role: "system", content: "s" }, { role: "user", content: "hello" }];
  let f = fast(lost("UNAVAILABLE"), "Hi.");
  assert.deepEqual([await text.ask(f, messages, signal, 300), f.n], ["Hi.", 2]);
  f = fast(lost("UNAVAILABLE"), lost("UNAVAILABLE"), "never");
  assert.deepEqual([await text.ask(f, messages, signal, 300), f.n], [undefined, 2]);
  f = fast(lost("RATE_LIMIT"), "never");
  assert.deepEqual([await text.ask(f, messages, signal, 300), f.n], [undefined, 1]);
});
