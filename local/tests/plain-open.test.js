"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { wants, search, match, act, absent, missing, named, begins, toWork, route } = require("../live/plain-open");
const signal = new AbortController().signal;
const win = (n, title, cls = "org.x.App") => ({ address: "0x" + n, pid: 7, class: cls, title, mapped: true, hidden: false, focusHistoryID: n });
const desk = [win(0, "Letter to Ann.odt — LibreOffice Writer", "libreoffice-writer"), win(1, "Post – Inbox - Google Chrome", "google-chrome"), win(2, "Post – Settings - Google Chrome", "google-chrome"), win(3, "Calculator", "org.gnome.Calculator")];
// name: age in minutes
function home(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  for (const [name, age] of Object.entries(files)) {
    const file = path.join(dir, name), at = new Date(Date.now() - age * 60000);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "x");
    fs.utimesSync(file, at, at);
  }
  return dir;
}
function rig(clients, dir) {
  const r = { front: clients[0]?.address, ran: [], said: null, clients: [...clients] };
  const task = { say: (text, more) => (r.said = { text, ...more }) };
  const with_ = {
    home: dir, wait: 300, read: async (what) => (what === "clients" ? r.clients : { address: r.front }), focus: async (a) => void (r.front = a),
    run: async (cmd, args) => { r.ran.push(args); if (!r.dead) r.clients.push(win(9, path.basename(args.at(-1)) + " - Editor")), (r.front = "0x9"); },
  };
  r.go = async (q, more) => (await act(task, typeof q === "string" ? wants(q) : q, { signal, ...more }, with_), r);
  return r;
}
test("a file or a window that is asked for by its name, and nothing else", () => {
  for (const [q, name] of [["open boiler-service.txt", "boiler-service.txt"], ["Please open the file Budget 2026.ods.", "Budget 2026.ods"], ["find and open “letter.pdf”", "letter.pdf"], ["can you open up my report.docx please", "report.docx"]])
    assert.deepEqual(wants(q), { kind: "file", name, exact: true }, q);
  assert.deepEqual(wants("open the boiler file"), { kind: "file", name: "boiler file", words: ["boiler"], ends: null, plain: false });
  assert.deepEqual(wants("show me the photo of the garden").words, ["garden"]);
  assert.equal(wants("open budget").plain, true);
  for (const [q, name] of [["switch to the inbox window", "inbox"], ["go to the settings window", "settings"], ["focus the calculator window", "calculator"], ["bring the inbox to the front", "inbox"], ["switch to Chrome", "Chrome"]]) assert.deepEqual([wants(q).kind, wants(q).name], ["window", name], q);
  for (const q of ["open notes.txt and add milk", "open the mail from Nora", "open the file in the mail from Sam", "go to example.com", "open example.com/a.pdf", "switch to the next window", "switch to workspace 3", "open the settings", "open the report.pdf link and print it", "what is in notes.txt?", "open", "close the inbox window"]) assert.equal(wants(q), null, q);
});
test("files are found by name, newest first, and only the whole name counts when nothing says it is a file", async (t) => {
  const dir = home(t, { "Documents/boiler-service.txt": 50, "Downloads/old/Boiler manual.pdf": 5, "Documents/a/b/Budget.ods": 9, "notes.md": 1, ".cache/boiler.txt": 1, "Documents/node_modules/boiler.txt": 1, "Pictures/garden.png": 3, "Documents/garden.txt": 2 });
  const names = async (q) => (await search(wants(q), { home: dir, signal })).map((f) => path.basename(f));
  assert.deepEqual(await names("open Boiler-Service.TXT"), ["boiler-service.txt"]);
  assert.deepEqual(await names("open the boiler file"), ["Boiler manual.pdf", "boiler-service.txt"]);
  assert.deepEqual(await names("open the boiler pdf"), ["Boiler manual.pdf"]);
  assert.deepEqual(await names("open boiler"), []);
  assert.deepEqual(await names("open boiler service"), ["boiler-service.txt"]);
  assert.deepEqual(await names("open budget"), ["Budget.ods"]);
  assert.deepEqual(await names("open the photo of the garden"), ["garden.png"]);
  assert.deepEqual(await names("open notes.md"), ["notes.md"]);
  assert.deepEqual([(await search(wants("open notes.md"), { home: dir, signal })).part, (await search(wants("open notes.md"), { home: dir, signal, most: 1 })).part], [false, true]);
});
test("the file is opened, the newest of one name, and different names are asked about", async (t) => {
  const dir = home(t, { "Documents/boiler-service.txt": 50, "Downloads/boiler-service.txt": 5, "Documents/Letter to Ann.odt": 5, "Documents/boiler manual.pdf": 1 });
  let r = await rig(desk, dir).go("open boiler-service.txt");
  assert.deepEqual([r.ran, r.said.text, r.said.done], [[["open", path.join(dir, "Downloads/boiler-service.txt")]], "Opened “boiler-service.txt” from Downloads.", true]);
  // Two of them, while a model can still look: not chosen here.
  r = await rig(desk, dir).go("open boiler-service.txt", { sure: true });
  assert.deepEqual([r.ran, r.said], [[], null]);
  r = await rig(desk, dir).go("open the boiler file");
  assert.deepEqual([r.ran, r.said.text, r.said.steps.map((s) => s.label)], [[], "Which file?", ["boiler manual.pdf", "boiler-service.txt", "Cancel"]]);
  r = await rig(desk, dir).go(r.said.steps[0].want);
  assert.equal(r.said.text, "Opened “boiler manual.pdf” from Documents.");
  // Open already: that window comes to the front.
  r = rig([desk[3], desk[0]], dir);
  await r.go("open Letter to Ann.odt");
  assert.deepEqual([r.ran, r.front, r.said.done], [[], "0x0", true]);
  // Nothing of that name, or nothing that came up: never "Opened".
  r = await rig(desk, dir).go("open missing.txt");
  assert.deepEqual([r.ran, r.said], [[], null]);
  r = rig(desk, dir);
  r.dead = true;
  assert.match((await r.go("open boiler-service.txt")).said.text, /no window came up/);
  assert.ok(!r.said.done);
});
test("a window is brought to the front by its title or its app", async () => {
  for (const [q, at] of [["switch to the inbox window", "0x1"], ["switch to the settings", "0x2"], ["focus the calculator window", "0x3"], ["bring the mail window to the front", "0x1"], ["switch to Chrome", "0x1"]]) {
    const r = rig(desk);
    if (q.endsWith("Chrome")) r.clients.splice(2, 1);
    assert.deepEqual([(await r.go(q)).front, r.said.done], [at, true], q);
  }
  assert.equal((await rig(desk).go("switch to Chrome")).said.text, "Which window?");
  // Of two, the one that isn't in front.
  assert.equal((await rig([win(0, "Inbox"), win(1, "Inbox")]).go("switch to the inbox")).front, "0x1");
  const none = await rig(desk).go("switch to the piano window");
  assert.match(none.said.text, /don’t see a window called “piano”\. Open now: Letter to Ann/);
  assert.deepEqual([none.front, none.said.done], ["0x0", undefined]);
  assert.equal((await rig(desk).go("switch to piano")).said, null);
  // Before an app of that name only a title counts.
  assert.equal((await rig(desk).go("switch to the settings", { sure: true })).front, "0x2");
  assert.equal((await rig(desk).go("switch to the mail", { sure: true })).said, null);
});
test("only a request that ended nowhere takes this way", () => {
  const lookup = { type: "lookup", text: "budget" };
  assert.equal(route("switch to the inbox window", undefined).want.kind, "window");
  for (const found of [lookup, { type: "app", id: "files" }, { type: "see" }, { type: "operator" }, { ...lookup, info: true }]) assert.equal(route("open budget", found), null);
  assert.equal(route("open budget", undefined), null);
});
test("an app that isn't there is looked for among the files, whichever way the request came", async (t) => {
  const { Task } = require("../live/task"), plain = require("../live/plain-open"), { act } = plain, seen = [];
  t.after(() => (plain.act = act));
  plain.act = async (task, want, { sure }) => (seen.push([want.name, !!sure]), want.name.startsWith("boiler") ? { kind: "done", text: "Opened." } : null);
  const task = new Task();
  task.lookup = (text) => ({ kind: "thread", text: "No " + text });
  task.app = async (id) => ({ kind: "done", text: "App " + id });
  task.programs = { lookup: (s) => (s === "piano" ? {} : null) };
  const run = async (route, input) => (await task.perform(route, { input, signal })).text;
  assert.equal(await run({ type: "lookup", text: "boiler-service.txt" }, "open boiler-service.txt"), "Opened.");
  assert.equal(await run({ type: "lookup", text: "budget" }, "open budget"), "No budget");
  assert.equal(await run({ type: "lookup", text: "piano" }, "open piano"), "No piano");
  assert.equal(await run({ type: "lookup", text: "budget", info: true }, "open budget"), "No budget");
  assert.equal(await run({ type: "app", id: "settings" }, "switch to the settings"), "App settings");
  assert.equal(await run({ type: "app", id: "files" }, "open files"), "App files");
  assert.deepEqual(seen, [["boiler-service.txt", false], ["budget", false], ["settings", true]]);
});
test("a file that isn't there is told at once, unless something open may be meant", async (t) => {
  const dir = home(t, { "Documents/boiler-service.txt": 5 });
  const mail = win(1, "Post – Inbox - Google Chrome", "google-chrome"), run = async (q, clients = [mail], lines = ["Sam Okoro", "Dinner on Saturday?"]) => {
    const windows = clients.map(() => ({ lines, things: [] }));
    const got = await missing({ say: (text, more) => ({ text, ...more }) }, wants(q), { signal }, { home: dir, read: async () => clients.map((c) => ({ ...c, at: [0, 0], size: [9, 9] })), texts: { ask: async () => ({ windows }), close() {} } });
    return got && [got.text, got.steps];
  };
  assert.deepEqual(await run("open the garden photo"), ["I don’t find a photo called “garden” in your folders.", undefined]);
  assert.deepEqual(await run("open the file summer.pdf"), ["I don’t find a file called “summer.pdf” in your folders.", undefined]);
  assert.deepEqual(await run("open the garden photo", []), ["I don’t find a photo called “garden” in your folders.", undefined]);
  // A mail that speaks of it, a window that tells nothing, one for photos or files.
  assert.equal(await run("open the garden photo", [mail], ["Attachment: Garden.jpg"]), null);
  assert.equal(await run("open the garden photo", [mail], []), null);
  assert.equal(await run("open the garden photo", [win(1, "Photos", "org.gnome.Photos")]), null);
  assert.equal(await run("open the garden photo", [win(1, "Downloads", "org.gnome.Nautilus")]), null);
  assert.equal(await run("open the boiler file"), null);
  assert.equal(await run("open the spreadsheet with the costs"), null);
  assert.equal(await run("open garden"), null);
});
test("a list or a sheet that is only named is opened to work in, when one file can be meant", async (t) => {
  const dir = home(t, { "Work/shopping.md": 5, "Documents/budget.ods": 6, "Documents/budget.txt": 7, "Documents/plan.txt": 8, "Work/plan.md": 9, "Documents/boiler-service.txt": 4 });
  let at;
  const run = async (name) => {
    let up = false, looks = 0;
    at = null;
    const opened = [], list = () => [win(1, "Post"), ...(up ? [win(2, "Starting"), ...(++looks > 4 ? [win(3, opened[0] + " — Writer")] : [])] : [])];
    const got = await toWork(name, { signal }, { home: dir, read: async (what) => (what === "clients" ? list() : list().at(-1)), focus: async () => {}, keys: async (...a) => void (at = a.slice(0, 2)), run: async (_, [, file]) => ((up = true), opened.push(path.basename(file))) });
    return [got?.windows?.join() ?? null, ...opened];
  };
  assert.deepEqual(await run("shopping list"), ["0x3", "shopping.md"]);
  // What is added goes to the end.
  assert.deepEqual(at, ["End", "0x3"]);
  assert.deepEqual(await run("budget spreadsheet"), ["0x3", "budget.ods"]);
  assert.equal(at, null);
  // A slip in the name of a list. A sheet has to have its name, see "absent".
  assert.deepEqual(await run("shoping list"), ["0x3", "shopping.md"]);
  assert.deepEqual(await run("buget spreadsheet"), [null]);
  assert.deepEqual(await run("plant list"), [null]);
  assert.deepEqual(await run("plan"), [null]);
  assert.deepEqual(await run("guest list"), [null]);
  assert.deepEqual(await run("boiler file"), ["0x3", "boiler-service.txt"]);
  assert.deepEqual(await run("boiler list"), [null]);
  assert.deepEqual(await run("list"), [null]);
});
test("the file is named by the request, and an app that is named goes first", () => {
  assert.equal(named("put lemons on my shopping list", "notes"), "shopping list");
  assert.equal(named("add 12 euros for tape to the budget spreadsheet", "Google Sheets"), "budget spreadsheet");
  assert.equal(named("put lemons on my shopping list in Todoist", "Todoist"), null);
  assert.equal(named("open Spotify", "Spotify"), null);
  assert.equal(named("play some jazz", "music"), "music");
  const open = [win(1, "Post – Inbox"), win(2, "budget.ods — LibreOffice Calc")];
  assert.equal(begins("open the boiler file and tell me when the next service is", open), "boiler file");
  assert.equal(begins("Please find my shopping list and add milk", open), "shopping list");
  assert.equal(begins("make a pdf of the letter", open), "letter");
  assert.equal(begins("turn my letter.odt into a pdf", open), "letter");
  for (const q of ["make a pdf of the budget", "make a pdf of this page", "make a pdf"]) assert.equal(begins(q, open), null, q);
  for (const q of ["open the budget spreadsheet and sort it by cost", "reply to Sam with the guest list", "open the calculator", "send the boiler file to Nora"]) assert.equal(begins(q, open), null, q);
});
test("nothing is written into another file when the one that is named isn't there", async (t) => {
  const dir = home(t, { "Documents/budget.ods": 5, "Documents/boiler-service.txt": 6, "Work/shopping.md": 7, "Work/HolidayPlan.ods": 8 });
  const calc = win(2, "budget.ods — LibreOffice Calc", "libreoffice-calc"), mail = win(1, "Post – Inbox - Google Chrome", "google-chrome"), empty = win(3, "Untitled 1 — LibreOffice Calc", "libreoffice-calc");
  const go = async (goal, got = { open: "spreadsheet" }, clients = [mail], lines = ["1 | Item | Cost"], tabs = [["budget", true]]) =>
    absent(goal, got, { clients: clients.map((c) => ({ ...c, at: [0, 0], size: [9, 9] })), signal }, { home: dir, texts: { ask: async (_, all) => ({ windows: all.map(() => ({ lines, things: [], tabs })) }) } });
  const tape = "add tape, 12 euros, to the workshop costs spreadsheet", open = { windows: ["0x2"] };
  const told = "I don’t find a spreadsheet called “workshop costs”, so I wrote nothing.";
  assert.ok((await go(tape)).startsWith(told));
  assert.ok((await go(tape, open, [mail, calc])).startsWith(told));
  assert.ok((await go(tape, { windows: ["0x1", "0x2"] }, [mail, calc])).startsWith(told));
  assert.ok((await go(tape, { windows: ["0x3"] }, [empty])).startsWith(told));
  assert.match(await go("add tape to the buget spreadsheet"), /The nearest name is “budget\.ods”/);
  assert.match(await go("add tape to the budget costs spreadsheet"), /The nearest name is “budget\.ods”/);
  assert.match(await go("add a line to the garage document", { open: "word processor" }), /^I don’t find a document called “garage”/);
  assert.match(await go("add tape to workshop-costs.ods", open, [calc]), /^I don’t find a spreadsheet called “workshop-costs.ods”/);
  assert.match(await go("add tape to the spreadsheet called workshop costs", open, [calc]), /^I don’t find a spreadsheet called “workshop costs”/);
  // The file is there, a window has the name, the sheet holds it, or the words only describe it.
  for (const [q, ...more] of [
    ["add tape to the budget spreadsheet"], ["add tape to the budget spreadsheet", open, [calc]], ["add milk to the holiday plan spreadsheet"], ["read the boiler file", { open: "files" }], ["put milk on my shopping list", { open: "notes" }],
    ["add tape to the costs spreadsheet", open, [calc]], ["add tape to the march sheet", open, [calc], ["x"], [["March", false]]],
    [tape, { windows: ["0x1"] }, [mail]], [tape, { windows: ["0x2"] }, [calc, win(4, "Workshop costs - Google Sheets - Google Chrome", "google-chrome")]],
    ["reply to Nora about the workshop document", { open: "email" }], ["add tape to the workshop costs spreadsheet in Google Sheets", { open: "Google Sheets" }],
    ["put the total in my spreadsheet", open, [calc]], ["write the date into the file", open, [calc]], ["sort the open spreadsheet by cost", open, [calc]], ["make the workshop costs spreadsheet"], ["put these in a new spreadsheet"], ["put these in a new spreadsheet called workshop"], ["add tape to budget.ods"], ["save it as workshop.ods", open, [calc]], ["add tape to the spreadsheet called budget and save it"],
  ]) assert.equal(await go(q, ...more), null, q);
});
