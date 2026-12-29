"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { due, clear, program, differs } = require("../live/office-greeting"), { toWork, brought } = require("../live/plain-open"), { beside, open } = require("../live/see-open");
const signal = new AbortController().signal;
const win = (n, title, cls = "libreoffice-calc") => ({ address: "0x" + n, pid: 4000000 + n, title, class: cls, mapped: true, hidden: false, focusHistoryID: n, at: [0, 0], size: [9, 9] });
const tip = win(8, "Tip of the Day: 1/224", "soffice"), hello = win(9, "Welcome to LibreOffice!", "soffice"), sheet = win(2, "budget.ods — LibreOffice Calc"), page = win(1, "Post", "google-chrome");
function home(t, items) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "greet-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.mkdirSync(path.join(dir, "Documents"));
  fs.writeFileSync(path.join(dir, "Documents/budget.ods"), "x");
  if (items) {
    fs.mkdirSync(path.join(dir, ".config/libreoffice/4/user"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".config/libreoffice/4/user/registrymodifications.xcu"), Object.entries(items).map(([k, v]) => `<item oor:path="/x"><prop oor:name="${k}" oor:op="fuse"><value>${v}</value></prop></item>`).join("\n"));
  }
  return dir;
}
const day = 864e5 * 20813 + 5, ran = { ooSetupLastVersion: "26.8", LastTipOfTheDayShown: 20813 };
test("a greeting is due at the first start and at the first one of a day", (t) => {
  assert.equal(due([page], { home: home(t), now: day }), true);
  assert.equal(due([page], { home: home(t, ran), now: day }), false);
  assert.equal(due([page], { home: home(t, ran), now: day + 864e5 }), true);
  assert.equal(due([page], { home: home(t, { ...ran, ShowTipOfTheDay: false }), now: day + 864e5 }), false);
  // It runs already: nothing of the first start, but the tip of a new day.
  assert.equal(due([page, sheet], { home: home(t), now: day }), false);
  assert.equal(due([page, sheet], { home: home(t, ran), now: day + 864e5 }), true);
});
function desk(late, { greeting = hello, stays } = {}) {
  let looks = 0, up = false, shut = false;
  const did = [], list = () => [page, ...(up ? [sheet, ...(!shut && ++looks > late ? [greeting] : [])] : [])];
  const read = async (what) => (what === "clients" ? list() : list().at(-1));
  return { did, read, start: () => (up = true), run: async (_, [, call]) => (did.push(/address:(0x\d+)/.exec(call)[1]), (shut = !stays)), looks: () => looks };
}
test("only the greeting is closed, also when it comes later", async () => {
  for (const greeting of [hello, tip]) {
    const d = desk(4, { greeting });
    d.start();
    assert.equal(await clear({ signal, wait: 800 }, d), true);
    assert.deepEqual(d.did, [greeting.address]);
  }
  const none = desk(1e9);
  none.start();
  assert.equal(await clear({ signal }, none), false);
  assert.deepEqual([none.did, none.looks()], [[], 1]);
});
test("a sheet that is opened to work in has no greeting over it any more", async (t) => {
  const dir = home(t), d = desk(9);
  const got = await toWork("budget spreadsheet", { signal }, { home: dir, read: d.read, focus: async () => {}, run: async () => d.start(), shut: d.run });
  assert.deepEqual([got, d.did], [{ windows: ["0x2"] }, ["0x9"]]);
  // The person didn't have it open, so it is saved at the end.
  assert.ok(brought.has("0x2"));
});
test("a tip over the document that is meant is closed, one that is asked about stays", async () => {
  const go = async (windows) => {
    const d = desk(0, { greeting: tip });
    d.start();
    await beside("add tape to the budget", windows, { clients: [page, sheet, tip], signal, task: {}, status() {} }, { read: d.read, shut: d.run });
    return d.did;
  };
  assert.deepEqual(await go(["0x2"]), ["0x8"]);
  assert.deepEqual(await go(["0x8"]), []);
  assert.deepEqual(await go(["0x1"]), []);
});
test("a sheet the request names is opened, though one without a name is open", async (t) => {
  const dir = home(t, ran), none = win(5, "Untitled 1 — LibreOffice Calc");
  const go = async (goal, windows = ["0x5"], more = []) => {
    let up = false;
    const did = [], open = [page, none, ...more], read = async (what) => { const all = [...open, ...(up ? [sheet] : [])]; return what === "clients" ? all : all.at(-1); };
    const got = await beside(goal, windows, { clients: open, signal, task: {}, status() {} }, { read, home: dir, focus: async () => {}, run: async (_, [, file]) => ((up = true), did.push(path.basename(file))) });
    return [got && got.windows, ...did];
  };
  assert.deepEqual(await go("add tape, 12 euros, to the budget spreadsheet"), [["0x2", "0x5"], "budget.ods"]);
  // Another sheet is open: that one stays, and the named file comes beside it.
  assert.deepEqual(await go("add tape to the budget spreadsheet", ["0x6"], [win(6, "trip.ods — LibreOffice Calc")]), [["0x2", "0x6"], "budget.ods"]);
  // No such file, no name, a page that was chosen, and the sheet itself open.
  for (const q of [["add tape to the holiday spreadsheet"], ["add tape to this spreadsheet"], ["add tape to the spreadsheet"], ["add tape to the budget spreadsheet", ["0x1"]], ["add tape to the budget spreadsheet", ["0x5"], [sheet]]]) assert.deepEqual(await go(...q), [null], q[0]);
});
test("a sheet to work in opens in LibreOffice when a chat app has put itself down for it", async (t) => {
  const dir = home(t, ran), asked = (set) => ({ dir, ask: async (_, [, type]) => ({ stdout: `Default application for “${type}”: ${set}\nRegistered applications:\n\tlibreoffice-calc.desktop\n` }) });
  const calc = path.join(dir, "libreoffice-calc.desktop");
  assert.equal(await program("/x/a.xlsx", signal, asked("chatgpt.desktop")), null);
  fs.writeFileSync(calc, "x");
  assert.deepEqual(await program("/x/a.xlsx", signal, asked("chatgpt.desktop")), ["/usr/bin/gio", ["launch", calc, "/x/a.xlsx"]]);
  assert.equal(await program("/x/a.xlsx", signal, asked("libreoffice-calc.desktop")), null);
  for (const [name, text, sign, names = ""] of [["a.csv", "Item,Cost\nCaf\u00e9,3\n", 44], ["b.csv", "Item;Cost, EUR\nPaint;42,5\n", 59], ["f.csv", "Name,Code,Phone,Cost\n\"Hall, Ms\",0018,+4930,0.5\n", 44, "2/2/3/2"], ["c.tsv", "Item\tCost\n", 9], ["d.csv", Buffer.from("Item,Caf\xe9,Cost\n", "latin1"), 0], ["e.csv", "Item\n", 0]]) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    assert.deepEqual(await program(file, signal, asked("chatgpt.desktop")), sign ? ["/usr/bin/soffice", [`--infilter=CSV:${sign},34,76,1,${names},0,false,false`, "--calc", file]] : ["/usr/bin/gio", ["launch", calc, file]], name);
    assert.deepEqual(await program(file, signal, asked("libreoffice-calc.desktop")), sign ? ["/usr/bin/soffice", [`--infilter=CSV:${sign},34,76,1,${names},0,false,false`, "--calc", file]] : null, name);
  }
  assert.equal(await program("/x/a.xlsx", signal, asked("org.onlyoffice.desktopeditors.desktop")), null);
  assert.equal(await program("/x/a.md", signal, asked("chatgpt.desktop")), null);
  let up = false;
  const did = [], read = async (what) => (what === "clients" ? [page, ...(up ? [sheet] : [])] : up ? sheet : page);
  await toWork("budget spreadsheet", { signal }, { home: dir, read, focus: async () => {}, program: async (file) => ["soffice", ["--calc", file]], run: async (...call) => ((up = true), did.push(call)) });
  assert.deepEqual(did, [["soffice", ["--calc", path.join(dir, "Documents/budget.ods")]]]);
});
test("what saving changes in the other rows of a table is told", async (t) => {
  const dir = home(t, ran), file = path.join(dir, "Documents/costs.csv"), told = (text) => (fs.writeFileSync(file, text), differs(file));
  assert.equal(told("Item,Cost\nPaint,12.50\n"), "Saving writes some numbers of this file in another way, such as 12.50 as 12.5.");
  assert.match(told('Item,Cost\nPaint,"1,234"\n'), /such as 1,234 as 1234\./);
  // Texts, dates, codes in a column of their own, a decimal comma, and numbers that stay.
  for (const s of ["Item,Cost\nPaint,12.5\nTape,0\nGlue,0.25\n", "Day,Code\n2026-12-10,0018\n12.10.2026,1.50\n", "Item;Cost\nPaint;42,50\n", "Item\n"]) assert.equal(told(s), null, s);
  assert.equal(differs(path.join(dir, "Documents/budget.ods")), null);
  let up = false;
  const costs = win(3, "costs.csv — LibreOffice Calc"), read = async (what) => (what === "clients" ? [page, ...(up ? [costs] : [])] : up ? costs : page);
  told("Item,Cost\nPaint,12.50\n");
  assert.match((await toWork("costs spreadsheet", { signal }, { home: dir, read, focus: async () => {}, program: async () => null, run: async () => void (up = true) })).began, /12\.50 as 12\.5/);
});
test("a new sheet is worked in, not the picture LibreOffice shows while it starts", async (t) => {
  let looks = 0, shut = false, up = false;
  const picture = win(7, "LibreOffice", ""), empty = win(3, "Untitled 1 — LibreOffice Calc"), did = [];
  const list = () => (!up ? [page] : ++looks < 6 ? [page, picture] : [page, empty, ...(shut || looks < 9 ? [] : [hello])]), read = async (what) => (what === "clients" ? list() : list().at(-1));
  const task = { usualRoute: () => null, programs: { lookup: () => ({ name: "LibreOffice Calc" }), open: async () => void (up = true) } };
  const got = await open("spreadsheet", { goal: "make a new spreadsheet with my costs", signal, task }, { home: home(t), read, entries: () => [], shut: async (_, [, call]) => (did.push(call.includes("0x9")), (shut = true)) });
  assert.deepEqual([got, did], [{ windows: ["0x3"] }, [true]]);
});
