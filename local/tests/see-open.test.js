"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { open, find, menu, sites, named, beside } = require("../live/see-open");
const signal = new AbortController().signal;
const old = { address: "0xa1", pid: 4000001, title: "Player", mapped: true, focusHistoryID: 0 };
const entries = () => [{ name: "Google Maps", kind: "", file: "/x/Google Maps.desktop" }, { name: "Foot", kind: "Terminal", file: "/x/foot.desktop" }];
function desk({ broken, opens = true } = {}) {
  const did = [];
  let there = [old];
  const appear = () => opens && (there = [{ ...old, focusHistoryID: 1 }, { ...old, address: "0xb1", pid: 4000009, title: "New one", focusHistoryID: 0 }]);
  const task = {
    usualRoute: (s) => ({ "open notes": { type: "app", id: "notes" }, "open email": { type: "app", id: "email" }, "open slack": { type: "app", id: "slack" } })[s] ?? { type: "lookup" },
    programs: { lookup: (n) => (n.toLowerCase() === "pinta" ? { name: "Pinta" } : null), open: async (e) => (did.push("start " + e.name), appear()) },
    brain: { launcher: { inventory: () => [{ id: "notes", name: "Obsidian", installed: true }, { id: "email", name: "Email", installed: true }, { id: "slack", name: "Slack", installed: false }], launch: async (id) => { if (broken) throw Error("x"); did.push("launch " + id); appear(); } } },
  };
  const tools = {
    entries, wait: 200,
    read: async (key) => (key === "clients" ? there : there.find((w) => w.focusHistoryID === 0)),
    browser: () => ({ open: async (p) => (did.push("page " + p.url), appear(), { address: "0xb1" }) }),
    run: async (file, args) => (did.push(path.basename(file) + " " + args.join(" ")), appear()),
  };
  return { did, task, tools, go: (name, goal, more) => open(name, { goal, signal, task, ...more }, tools) };
}
const there = { windows: ["0xb1"] };
test("apps, sites, addresses and anything in the menu open without a question", async () => {
  for (const [name, goal, what, more] of [
    ["notes", "put it in my notes", "launch notes"],
    ["Pinta", "in pinta, draw a circle", "start Pinta"],
    ["Google Maps", "find the library on google maps", "gio launch /x/Google Maps.desktop"],
    ["terminal", "run ls in the terminal", "gio launch /x/foot.desktop"],
    ["Todoist", "add milk to my todoist", "page https://app.todoist.com/", { voice: true }],
    ["calendar", "put lunch in my calendar", "page https://calendar.google.com/"],
    ["example.com", "go to example.com and fill in the form", "page https://example.com/"],
    ["localhost:3000", "open localhost:3000 and click start", "omarchy-launch-browser http://localhost:3000"],
    ["gmail", "star the first mail in gmail", "omarchy-launch-browser https://mail.google.com"],
    ["Marktplaats", "look for a bike on marktplaats", "page https://www.marktplaats.nl/", { site: "https://www.marktplaats.nl/l/fietsen?q=x" }],
  ]) {
    const d = desk();
    assert.deepEqual(await d.go(name, goal, more), there, name);
    assert.deepEqual(d.did, [what], name);
  }
});
test("a whole address the person gave opens as it stands, an invented one doesn't", () => {
  const go = (name, goal, site) => find(name, goal, desk().task, { site, entries: () => [] });
  assert.equal(go("browser", "go to localhost:8000/shop and buy it", "localhost:8000/shop").url, "http://localhost:8000/shop");
  assert.equal(go("browser", "open example.com/form and fill it in", "example.com/form").page.url, "https://example.com/form");
  assert.notEqual(go("browser", "look for a bike", "example.com/l?q=bike").page?.url, "https://example.com/l?q=bike");
});
test("a page that comes as a tab in an open browser window is found", async () => {
  let title = "New Tab - Google Chrome";
  const w = () => ({ address: "0xc1", pid: 4000002, class: "google-chrome", title, mapped: true, focusHistoryID: 0 });
  const got = await open("localhost:3000", { goal: "open localhost:3000", signal, task: desk().task }, {
    entries, wait: 400, read: async (key) => (key === "clients" ? [w()] : w()), run: async () => void (title = "Start - Google Chrome") });
  assert.deepEqual(got, { windows: ["0xc1"] });
});
test("an app that isn't installed falls back to its site, and a failure is told", async () => {
  assert.equal(find("Slack", "tell the team on slack", desk().task, { entries }).page.url, "https://app.slack.com/");
  assert.match((await desk({ broken: true }).go("notes", "put it in my notes")).say, /couldn’t open Obsidian/);
  assert.match((await desk({ opens: false }).go("Google Maps", "open google maps")).say, /couldn’t open Google Maps/);
  assert.match((await desk().go("Frobnicator", "do it in frobnicator")).say, /found no way/);
  assert.match((await desk().go("", "add milk")).say, /which app/);
});
test("the menu is read from its files, hidden entries left out", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "menu-"));
  fs.writeFileSync(path.join(dir, "a.desktop"), "[Desktop Entry]\nType=Application\nName=WhatsApp\nExec=x\n[Desktop Action new]\nName=New\n");
  fs.writeFileSync(path.join(dir, "b.desktop"), "[Desktop Entry]\nType=Application\nName=Hidden one\nNoDisplay=true\n");
  assert.deepEqual(menu([dir, dir + "/none"]).map((e) => e.name), ["WhatsApp"]);
  fs.rmSync(dir, { recursive: true });
});
test("every front page has an address that opens", () => {
  for (const [name, site] of sites) assert.ok(find(name, "", desk().task, { entries: () => [] }).say === undefined && /^[a-z\d.-]+\.[a-z]+(?:\/[a-z]+)*$/.test(site), name);
});
test("a site that is asked for by name opens, an installed app of that name first", async () => {
  const go = async (name) => {
    const d = desk(), said = [];
    d.task.say = (text, more) => (said.push(text), { text, ...more });
    const got = await named(d.task, name, { signal, status() {} }, d.tools);
    return [got && got.text, ...d.did];
  };
  assert.deepEqual(await go("wikipedia"), ["Opened Wikipedia.", "page https://www.wikipedia.org/"]);
  assert.deepEqual(await go("the YouTube website"), ["Opened YouTube.", "page https://www.youtube.com/"]);
  assert.deepEqual(await go("google maps"), ["Opened Google Maps.", "gio launch /x/Google Maps.desktop"]);
  for (const name of ["photos", "my notes", "notes", "the budget", "boiler", "frobnicate"]) assert.deepEqual(await go(name), [null], name);
});
test("a new note or text begins in a program that is ready here, never on a page to sign in", async () => {
  const write = { name: "Write", kind: "Markdown Writer", file: "/x/omawrite.desktop" }, office = { name: "LibreOffice Writer", kind: "Word Processor", file: "/x/libreoffice-writer.desktop" };
  const go = async (name, goal, { list = [write, office], ready = false, fails = [] } = {}) => {
    const d = desk(), run = d.tools.run;
    const got = await open(name, { goal, signal, task: d.task }, { ...d.tools, entries: () => list, ready: () => ready, run: async (file, args) => { if (fails.some((f) => args[1].includes(f))) throw Error("x"); await run(file, args); } });
    if (got.began) d.did.push(got.began);
    return [got.say ?? "there", ...d.did];
  };
  assert.deepEqual(await go("notes", "write the prices in a new note"), ["there", "gio launch /x/omawrite.desktop"]);
  assert.deepEqual(await go("text document", "write a thank you in a new text document"), ["there", "gio launch /x/omawrite.desktop"]);
  assert.deepEqual(await go("Text editor", "write a thank you in a new text document"), ["there", "gio launch /x/omawrite.desktop"]);
  assert.deepEqual(await go("notes", "write it in a new note", { list: [office] }), ["there", "gio launch /x/libreoffice-writer.desktop"]);
  assert.deepEqual(await go("notes", "write it in a new note", { fails: ["omawrite"] }), ["there", "gio launch /x/libreoffice-writer.desktop"]);
  // Obsidian once it has a folder, a program that is named, and nothing at all to write in.
  assert.deepEqual(await go("notes", "write it in a new note", { ready: true }), ["there", "launch notes"]);
  // Not asked for as new: then it is told.
  assert.deepEqual(await go("notes", "add this to my notes"), ["there", "gio launch /x/omawrite.desktop", "This is a new text in Write, not one of your older notes or texts."]);
  assert.equal((await go("files", "make a folder in my files"))[1], undefined);
  assert.deepEqual(await go("google keep", "write it in google keep"), ["there", "page https://keep.google.com/"]);
  assert.deepEqual(await go("notes", "write it in a new note", { list: [] }), ["there", "launch notes"]);
  assert.match((await go("notes", "write it in a new note", { fails: ["omawrite", "libreoffice"] }))[0], /^I couldn’t open Write/);
});
test("my notes are not whatever text is open", async (t) => {
  const write = { name: "Write", kind: "", file: "/x/omawrite.desktop" }, home = fs.mkdtempSync(path.join(os.tmpdir(), "notes-"));
  t.after(() => fs.rmSync(home, { recursive: true }));
  const go = async (goal, title, cls = "omawrite") => {
    const d = desk(), w = { address: "0xa1", pid: 4000001, class: cls, title, mapped: true, focusHistoryID: 0, at: [0, 0], size: [9, 9] };
    const got = await beside(goal, ["0xa1"], { clients: [w], signal, task: d.task, status() {} }, { ...d.tools, home, entries: () => [write], ready: () => false });
    return [got && got.windows, got?.began, ...d.did];
  };
  assert.deepEqual(await go("add to my notes: ring the garage tomorow", "shopping.md - Write"), [["0xb1"], "This is a new text in Write, not one of your older notes or texts.", "gio launch /x/omawrite.desktop"]);
  for (const [goal, title, cls] of [["add to my notes: ring the garage", "notes.md - Write"], ["add eggs to my shopping notes", "shopping.md - Write"], ["put shopping on friday in my notes", "shopping.md - Write"], ["add eggs", "shopping.md - Write"], ["add it to my notes", "Untitled.md - Write"], ["add it to my notes", "Keep - Google Chrome", "google-chrome"]])
    assert.deepEqual((await go(goal, title, cls))[0], null, goal + " " + title);
});
test("a place to write a new note opens beside the page it is read from", async () => {
  const write = { name: "Write", kind: "", file: "/x/omawrite.desktop" };
  const page = { address: "0xa1", pid: 4000001, class: "google-chrome", title: "Harbour Museum", mapped: true, focusHistoryID: 0, at: [0, 0], size: [9, 9] };
  const go = async (goal, { things = [{ kind: "link", name: "Visit" }], lines = ["Please note: closed on Monday"], more = [], ready = false } = {}) => {
    const d = desk();
    const got = await beside(goal, ["0xa1"], { clients: [page, ...more], signal, task: d.task, status() {} }, { ...d.tools, entries: () => [write], ready: () => ready, texts: { ask: async (_, all) => ({ windows: all.map(() => ({ lines, things })) }) } });
    return [got && got.windows, ...d.did];
  };
  const opened = [["0xb1", "0xa1"], "gio launch /x/omawrite.desktop"];
  assert.deepEqual(await go("write the prices of this museum into a new note called museum"), opened);
  assert.deepEqual(await go("put the opening hours in a new text document"), opened);
  for (const goal of ["write the prices in my notes", "open a new tab", "write the prices into a new note in Trello"]) assert.deepEqual(await go(goal), [null], goal);
  // The page has notes itself, a notes window is open, nothing can be read, or Obsidian is set up.
  assert.deepEqual(await go("write a new note", { things: [{ kind: "button", name: "Add note" }] }), [null]);
  assert.deepEqual(await go("write a new note", { more: [{ ...page, address: "0xa2", title: "Notes" }] }), [null]);
  assert.deepEqual(await go("write a new note", { lines: [] }), [null]);
  assert.deepEqual(await go("write a new note", { ready: true }), [null]);
});
