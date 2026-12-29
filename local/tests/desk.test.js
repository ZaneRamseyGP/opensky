"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const desk = require("../live/desk"), { Moves, free } = require("../live/desk-moves"), workspaces = require("../live/workspaces");
const { afternoon } = require("../live/all-text");
const signal = new AbortController().signal;
const win = (n, id, cls, title, more) => ({ address: "0x" + n, pid: n + 100, class: cls, title, mapped: true, hidden: false, focusHistoryID: n, workspace: { id, name: String(id) }, monitor: 0, at: [0, 0], size: [800, 900], floating: false, fullscreen: 0, pinned: false, ...more });
const all = () => [win(1, 1, "google-chrome", "Post – Inbox - Google Chrome"), win(2, 1, "foot", "foot"), win(3, 2, "omacalc", "Calculator"), win(4, 3, "omawrite", "shopping.md"), win(5, 3, "libreoffice-calc", "budget.ods — LibreOffice Calc")];

test("plain requests about windows need no model", () => {
  for (const [q, kind, windows, more] of [
    ["what windows do I have open and where?", "list"], ["What windows are open?", "list"], ["what's on workspace 3?", "list", undefined, { to: 3 }], ["where is the calculator?", "where", [3]],
    ["close the calculator", "close", [3]], ["Can you please close the terminal window?", "close", [2]], ["close this window", "close", [1]], ["close all windows on workspace 3", "close", [4, 5]],
    ["make the browser fullscreen", "fullscreen", [1]], ["maximize this window", "maximized", [1]], ["make the terminal window bigger", "size", [2]], ["float the calculator", "float", [3]], ["keep the calculator on top", "pin", [3]],
    ["minimize the spreadsheet", "minimize", [5]], ["put the calculator and the browser side by side on workspace 3 and go there", "beside", [3, 1], { to: 3, go: true }], ["put these two windows side by side", "beside", [1, 2]],
    ["swap the two windows", "swap", [1, 2]], ["move the terminal to the left half of the screen", "half", [2], { side: "left" }], ["take me to my mail", "show", [1]], ["switch to the calculator", "show", [3]],
  ]) {
    const got = desk.quick(q, all());
    assert.equal(got?.do, kind, q);
    if (windows) assert.deepEqual(got.windows.map((w) => +w.address.slice(2)), windows, q);
    for (const [k, v] of Object.entries(more ?? {})) assert.equal(got[k], v, q + " " + k);
  }
  // Something inside a window, a window that isn't there, or no request at all.
  for (const q of ["close this tab", "close the dialog", "close my email", "close the file", "make the text bigger", "close the door", "switch to dark mode", "go to the settings page", "hide the banner", "where is the museum?", "exit full screen", "close the account", "show me", "write that the calculator is closed"]) assert.equal(desk.quick(q, all()), null, q);
  assert.equal(desk.quick("exit full screen", [win(1, 1, "foot", "foot", { fullscreen: 2 })]).do, "unfull");
  // "Show me" is about what was done elsewhere just before.
  assert.deepEqual(desk.quick("now show me", all(), { address: "0x4", until: Date.now() + 1000 }).windows.map((w) => w.address), ["0x4"]);
  assert.equal(desk.quick("now show me", all(), { address: "0x4", until: Date.now() - 1 }), null);
});

test("which requests are for the desktop, and which are left alone", () => {
  for (const [q, why] of [
    ["open a browser in the background and look up the ticket price", "stay"], ["open a terminal on workspace 3, but stay here", "stay"], ["look that up while I keep working", "stay"], ["in my email tab, draft an email to Sam, then show me", "tab"],
    ["in my mail on workspace 1, open the mail from Nora", "place"], ["gather all my windows on workspace 2", "place"], ["set the theme to tokyo night", "omarchy"], ["take a screenshot", "omarchy"], ["remind me in 10 minutes to call Ann", "omarchy"], ["open the wifi settings", "omarchy"], ["open a second browser window next to this one", "layout"],
  ]) assert.equal(desk.wants(q, all(), null), why, q);
  for (const q of ["how do I move a window to another workspace?", "write to Sam that I will be late", "add milk to the shopping list", "what is the capital of France?", "send Nora the total from the budget sheet", "close this tab"]) assert.equal(desk.wants(q, all(), null), null, q);
  // Without a browser there is no tab to look for, and what the app does by itself stays so.
  assert.equal(desk.wants("in my email tab, write to Sam", [win(2, 1, "foot", "foot")], null), null);
  assert.equal(desk.wants("switch to the dark theme", all(), { type: "scheme" }), null);
  // Going to one workspace and working there is workspaces.js, more than that is not.
  for (const [q, more] of [["switch to workspace 5 and open my email", false], ["go to workspace 5", false], ["go to workspace 5 and in my email tab write to Sam", true], ["open a terminal on workspace 3 and the calculator on workspace 4", true], ["open a browser on workspace 5 but stay here", true], ["go to workspace 2, close the terminal and come back", true]]) {
    if (!more) assert.ok(workspaces.parse(q), q);
    assert.equal(desk.beyond(q), more, q);
  }
});

test("only steps that can be done are taken from an answer", () => {
  const read = (steps) => desk.read(JSON.stringify({ steps }), all());
  assert.deepEqual(read([{ do: "open", n: 9, url: "localhost:8000/museum.html", ws: "free" }, { do: "work", in: [9], goal: "look up the price" }, { do: "show", in: 9 }]), [
    { do: "open", n: 9, url: "http://localhost:8000/museum.html", ws: "free" }, { do: "work", in: [9], goal: "look up the price" }, { do: "show", in: [9] },
  ]);
  assert.equal(read([{ do: "open", n: 9, app: "Terminal", ws: 3 }])[0].ws, 3);
  assert.equal(read([{ do: "open", n: 9, url: "example.org" }])[0].url, "https://example.org");
  for (const bad of [[{ do: "open", n: 9, url: "javascript:alert(1)" }], [{ do: "open", n: 9, url: "file:///etc/passwd" }], [{ do: "work", in: [42], goal: "x" }], [{ do: "go", ws: 11 }], [{ do: "set", in: 1, to: "purple" }], [{ do: "dance" }], "none"]) assert.equal(read(bad), null, JSON.stringify(bad));
  assert.deepEqual(read([]), []);
  assert.equal(desk.read("I can't do that", all()), null);
  const said = JSON.parse(desk.facts("x", all(), { "0x1": [["Post – Inbox", true], ["Calendar", false]] }, 1));
  assert.deepEqual([said.windows[0].tabs, said.windows[0].front, said.windows[1].app], [["1* Post – Inbox", "2 Calendar"], true, "Terminal"]);
});

// A desktop that does what it is told.
function rig(windows, at = 1) {
  const d = { at, windows, front: windows[0], sent: [], said: [], saw: [], awake: new Map() };
  const of = (code) => d.windows.find((w) => w.address === /address:(0x\w+)/.exec(code)?.[1]);
  const top = (w) => ((d.front = w), d.windows.forEach((c) => (c.focusHistoryID = c === w ? 0 : c.focusHistoryID + 1)));
  const ctl = async ([a, b]) => {
    if (a === "-j") return JSON.stringify({ clients: d.windows, activeworkspace: { id: d.at }, activewindow: d.front ?? {}, monitors: [{ id: 0, width: 3456, height: 2234, scale: 2 }] }[b]);
    d.sent.push(b);
    const w = of(b), ws = /workspace = "(\d+)/.exec(b)?.[1];
    if (a === "eval") {
      if (/opensky_place = /.test(b)) d.rule = +ws;
      else if (/opensky_place:set_enabled/.test(b)) d.rule = null;
      else if (w) (d.at = w.workspace.id), top(w);
    } else if (/window\.move/.test(b)) w.workspace = { id: +ws, name: ws };
    else if (/window\.close/.test(b)) d.stuck?.includes(w.address) || (d.windows = d.windows.filter((c) => c !== w));
    else if (/window\.fullscreen/.test(b)) w.fullscreen = /unset/.test(b) ? 0 : /maximized/.test(b) ? 1 : 2;
    else if (/window\.float/.test(b)) w.floating = /"on"/.test(b);
    else if (/set_prop/.test(b)) d.awake.set(w.address, !/unset/.test(b));
    else if (ws) d.at = +ws;
    return "ok";
  };
  d.open = async (s) => d.windows.push(win(d.windows.length + 10, d.rule ?? d.at, s.url ? "google-chrome" : "app", s.url ? "Museum - Google Chrome" : s.app));
  const task = (d.task = { say: (text, more) => (d.said.push(text), { text, ...more }) });
  d.act = (goal, want, steps) => {
    const moves = new Moves({ signal, ctl, wait: 60 });
    moves.tabs = async () => d.tabs ?? {};
    moves.tab = async (w, n) => (d.sent.push(`tab ${w.address} ${n}`), true);
    return desk.act(task, { goal, ...want }, { input: goal, signal }, async () => (d.other = true, { text: "other" }), {
      moves, open: d.open, exec: async (file, args) => (d.sent.push(args.join(" ")), { stdout: "" }),
      cloud: { ready: () => true, ask: async ({ text }) => ((d.asked = JSON.parse(text)), JSON.stringify({ steps })) },
      see: async (r) => (d.saw.push([r.goal, r.windows, r.stay, d.at]), { text: d.answer ?? "It costs 14.50." }),
    });
  };
  d.quick = (q) => d.act(q, { quick: desk.quick(q, d.windows) });
  return d;
}
test("a window is closed, laid out and shown, and only what is so is said", async () => {
  const d = rig(all());
  assert.equal((await d.quick("close the calculator")).text, "Closed Calculator.");
  assert.equal(d.windows.length, 4);
  d.stuck = ["0x5"];
  const held = await d.quick("close the spreadsheet");
  assert.match(held.text, /didn’t close/);
  assert.equal(held.paused, true);
  assert.match((await d.quick("make the browser fullscreen")).text, /full screen now/);
  assert.equal(d.windows[0].fullscreen, 2);
  assert.equal((await d.quick("what windows are open?")).text, "Workspace 1, where you are: Post – Inbox (Chrome) and Terminal.\nWorkspace 3: shopping.md (Omawrite) and budget.ods — LibreOffice Calc (Libreoffice Calc).");
  await d.quick("take me to the spreadsheet");
  assert.deepEqual([d.at, d.front.address, d.task.wasOn], [3, "0x5", 1]);
});
test("in the background: a window of its own elsewhere, worked in there, and the person stays", async () => {
  const d = rig(all());
  const got = await d.act("open a browser in the background and look up the price on localhost:8000/museum.html", { why: "stay" }, [{ do: "open", n: 6, url: "localhost:8000/museum.html", ws: "free" }, { do: "work", in: [6], goal: "look up the price" }]);
  assert.equal(got.text, "It costs 14.50. It’s in a browser window on workspace 4.");
  const w = d.windows.at(-1);
  assert.deepEqual([d.at, w.workspace.id, d.saw], [1, 4, [["look up the price", [w.address], true, 1]]]);
  // It goes on drawing while it is worked in, and is a window like any other afterwards.
  assert.equal(d.awake.get(w.address), false);
  assert.equal(d.rule, null);
  assert.deepEqual(desk.quick("show me", d.windows, d.task.elsewhere).windows, [w]);
});
test("in a tab of another window, and shown in the end", async () => {
  const d = rig(all(), 5);
  d.tabs = { "0x1": [["Calendar", true], ["Post – Inbox", false]] };
  await d.act("in my email tab, draft an email to Sam, then show me", { why: "tab" }, [{ do: "tab", in: 1, tab: 2 }, { do: "work", in: [1], goal: "draft an email to Sam" }, { do: "show", in: 1 }]);
  assert.ok(d.sent.includes("tab 0x1 2"));
  assert.deepEqual(d.saw, [["draft an email to Sam", ["0x1"], true, 5]]);
  assert.deepEqual([d.at, d.front.address], [1, "0x1"]);
  assert.deepEqual(d.asked.windows[0].tabs, ["1* Calendar", "2 Post – Inbox"]);
});
test("several workspaces at once, and what is no work for here goes on as before", async () => {
  const d = rig(all());
  const got = await d.act("open a terminal on workspace 6 and notes on workspace 7", { why: "stay" }, [{ do: "open", n: 6, app: "terminal", ws: 6 }, { do: "open", n: 7, app: "notes", ws: 7 }]);
  assert.equal(got.text, "Opened Terminal on workspace 6. Opened Notes on workspace 7.");
  assert.deepEqual([d.at, d.windows.slice(-2).map((w) => w.workspace.id)], [1, [6, 7]]);
  assert.equal((await d.act("is workspace 5 a good name for a cafe", { why: "place" }, [])).text, "other");
  // A question that came up stops the rest.
  const e = rig(all());
  e.task.seeing = {};
  await e.act("write to Sam on workspace 1 and then close the calculator", { why: "place" }, [{ do: "work", in: [1], goal: "write to Sam" }, { do: "close", in: [3] }]);
  assert.equal(e.windows.length, 5);
});
test("Omarchy's own commands: only listed ones, without a shell", () => {
  assert.deepEqual(desk.parts('omarchy reminder 10 "Call Ann; rm -rf /"'), ["omarchy", "reminder", "10", "Call Ann; rm -rf /"]);
  const known = [["theme set", "<theme-name>", "Apply an Omarchy theme"], ["theme bg next", "", "Cycle to the next background"], ["capture screenshot", "", "Take a screenshot"], ["reminder", "<minutes> [message]", "Set reminders"], ["capture screenrecording", "", "Record the screen"]].map(([r, args, summary]) => ({ route: "omarchy " + r, args, summary }));
  for (const [q, first] of [["set the theme to tokyo night", "theme set"], ["next wallpaper", "theme bg next"], ["take a screenshot", "capture screenshot"], ["remind me in 10 minutes", "reminder"], ["start recording my screen", "capture screenrecording"]]) assert.equal(desk.likely(q, known)[0]?.route, "omarchy " + first, q);
});
test("the first free workspace, and an hour of the afternoon", () => {
  assert.equal(free(all()), 4);
  assert.equal(free(all(), 4, 5), 6);
  for (const [v, words, want] of [["03:00", "dentist at 3 pm", "15:00"], ["2026-12-30 03:30", "call at 3:30 p.m.", "2026-12-30 15:30"], ["08:00", "at 8 in the evening", "20:00"], ["08:00", "at 8", "08:00"], ["03:00", "at 3pm, not 3 am", "03:00"], ["10:00", "10 am and 11 pm", "10:00"], ["15:00", "3 pm", "15:00"], ["Sam", "3 pm", "Sam"]]) assert.equal(afternoon(v, words), want, v + words);
});
test("another screen is the workspace that it shows", () => {
  const m = (id, name, x, ws, focused) => ({ id, name, x, y: 0, focused, activeWorkspace: { id: ws } }), two = () => [m(0, "eDP-1", 0, 1, true), m(1, "HDMI-A-1", 1728, 4, false)];
  for (const [q, want] of [["open the calculator on the other screen", "open the calculator on workspace 4"], ["Move this window to the external monitor and stay here", "Move this window to workspace 4 and stay here"], ["what's on my left screen?", "what's on workspace 1?"], ["move it to the laptop screen", "move it to workspace 1"], ["make the other screen darker", "make the other screen darker"]]) assert.equal(desk.screens(q, two), want);
  assert.equal(desk.screens("open it on the other screen", () => two().slice(0, 1)), "open it on the other screen");
});
test("a named app is opened on a workspace without a question", () => {
  const win = [{ address: "0x1", class: "google-chrome", title: "Post", workspace: { id: 1, name: "1" }, mapped: true, at: [0, 0], size: [9, 9], focusHistoryID: 0 }];
  const q = (s) => { const w = desk.quick(s, win); return w && [w.do, w.what, w.to]; };
  assert.deepEqual(q("open the calculator on workspace 3 and stay here"), ["open", "calculator", 3]);
  assert.deepEqual(q("launch spotify in the background"), ["open", "spotify", "free"]);
  assert.deepEqual(q("Start obsidian on desktop two"), ["open", "obsidian", 2]);
  for (const s of ["open the calculator and work out 3+4 on workspace 3", "open a new window on workspace 3", "open the calculator on workspace 3 and show me", "open the calculator"]) assert.equal(q(s)?.[0] === "open", false, s);
  const task = { usualRoute: (s) => (s === "open calculator" ? { type: "app", id: "calculator" } : null), brain: { launcher: { inventory: () => [{ id: "calculator", name: "Calculator", installed: true }] } }, programs: { lookup: () => null } };
  assert.deepEqual(desk.opens({ do: "open", what: "calculator", to: 3 }, task, "open calculator").step, { app: "calculator" });
  assert.deepEqual(desk.opens({ do: "open", what: "localhost:8000/museum.html", to: 3 }, task, "").step, { url: "http://localhost:8000/museum.html" });
  assert.equal(desk.opens({ do: "open", what: "the thing from yesterday", to: 3 }, task, ""), null);
});
