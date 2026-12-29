"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { parse, act } = require("../live/file-work");
const signal = new AbortController().signal;
function rig(t, files, clients = [], lines = ["Weather", "Sunny"]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "filework-"));
  t.after(() => fs.rmSync(home, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
    fs.writeFileSync(path.join(home, name), text);
  }
  const r = { said: null, trashed: [], all: () => fs.readdirSync(home, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(home, path.join(e.parentPath, e.name))).sort() };
  const task = { say: (text, more) => (r.said = { text, ...more }) };
  const texts = { ask: async () => ({ windows: [{ lines, things: [] }] }) };
  r.go = async (q) => ((r.said = null), await act(task, typeof q === "string" ? parse(q) : q, { signal, clients }, { home, texts, exec: async (cmd, [how, file]) => (assert.deepEqual([cmd, how], ["/usr/bin/gio", "trash"]), r.trashed.push(path.relative(home, file)), fs.unlinkSync(file)) }), r);
  return r;
}
const page = { address: "0x1", pid: 7, class: "google-chrome", title: "Weather - Google Chrome", mapped: true, hidden: false, focusHistoryID: 0, at: [0, 0], size: [9, 9] };
test("one named file to rename, delete or move, and nothing else", () => {
  for (const [q, how, name, to] of [
    ["rename letter.odt to landlord letter", "name", "letter.odt", "landlord letter"], ["can you pls rename the boiler file to boiler 2026?", "name", "boiler file", "boiler 2026"],
    ["delete the boiler file", "bin", "boiler file"], ["throw away holiday.png", "bin", "holiday.png"], ["put trip.md in the trash", "bin", "trip.md"], ["remove the garden photo please", "bin", "garden photo"],
    ["move holiday.png to my pictures", "move", "holiday.png", "pictures"], ["put the tax pdf in the documents folder", "move", "tax pdf", "documents"],
  ]) {
    const got = parse(q);
    assert.deepEqual([got?.how, got?.want.name, got?.to], [how, name, to], q);
  }
  for (const q of ["delete the library one", "delete the file", "delete it", "delete all files in Downloads", "delete the last photo", "remove milk from the shopping file", "remove milk", "delete the dentist", "delete the mail from Sam", 
    "delete boiler.txt and tell Sam", "put milk on my shopping list", "move the meeting to Friday", "move the dentist to 11", "put the total in the budget file", "rename the folder trips to travel", "delete the old boiler file", "rename the sheet to Costs"])
    assert.equal(parse(q), null, q);
});
test("renamed, moved and thrown away at once, and never over another file", async (t) => {
  const r = rig(t, { "Documents/letter.odt": "a", "Documents/boiler-service.txt": "b", "Documents/taken.odt": "c", "Downloads/holiday.png": "d", "Work/trips/x.md": "e", "Pictures/holiday.png": "other" });
  assert.equal((await r.go("rename letter.odt to taken")).said.paused, true);
  await r.go("rename letter.odt to landlord letter");
  assert.deepEqual([r.said.paused, r.said.text], [undefined, "Renamed “letter.odt” in Documents to “landlord letter.odt”."]);
  assert.ok(r.all().includes("Documents/landlord letter.odt") && !r.all().includes("Documents/letter.odt") && r.all().includes("Documents/taken.odt"));
  // The same name twice: asked, and what was chosen is done.
  await r.go("move holiday.png to trips");
  assert.deepEqual([r.said.paused, r.said.steps.length], [true, 3]);
  await r.go(r.said.steps.find((s) => s.want?.job.path.includes("Downloads")).want.job);
  assert.ok(r.all().includes("Work/trips/holiday.png") && r.all().includes("Pictures/holiday.png"));
  await r.go("delete the boiler file");
  assert.deepEqual([r.trashed, r.said.text], [["Documents/boiler-service.txt"], "Moved “boiler-service.txt” from Documents to the trash."]);
  // Not there: said, nothing touched. No such folder: left to the usual way.
  assert.match((await r.go("delete the garden file")).said.text, /don’t find/);
  assert.equal((await r.go("move x.md to nowhere")).said, null);
  // A part of a file is no file.
  assert.equal((await r.go("delete the third line in x.md")).said, null);
  assert.ok(r.all().includes("Work/trips/x.md"));
});
test("a folder is made, and what is moved next goes in there", async (t) => {
  for (const [q, name, to] of [["make a folder called taxes in documents", "taxes", "documents"], ["create a new taxes folder in my documents folder", "taxes", "documents"], ["make a folder for Dad's trip in Work please", "Dad's trip", "Work"]]) {
    const got = parse(q);
    assert.deepEqual([got?.how, got?.name, got?.to], ["make", name, to], q);
  }
  for (const q of ["make a folder", "make a folder called taxes", "make a list in documents", "create folders for photos and notes in Work"]) assert.equal(parse(q), null, q);
  const r = rig(t, { "Documents/letter.odt": "a", "Downloads/invoice-dec.pdf": "b" });
  assert.equal((await r.go("make a folder called taxes in documents")).said.text, "Made the folder “taxes” in Documents.");
  await r.go("put invoice-dec.pdf in there");
  assert.ok(r.all().includes("Documents/taxes/invoice-dec.pdf"));
  assert.match((await r.go("make a folder called taxes in documents")).said.text, /already/);
  assert.equal((await r.go("make a folder called x in the cellar")).said, null);
  // A page in front that speaks of such a place is meant itself.
  const p = rig(t, { "Documents/a.txt": "a" }, [page], ["My Drive", "Documents"]);
  assert.equal((await p.go("make a folder called taxes in documents")).said, null);
});
test("a page in front that shows such a thing is meant itself", async (t) => {
  const files = { "Documents/boiler-service.txt": "b" };
  let r = await rig(t, files, [page], ["My files", "Boiler notes"]).go("delete the boiler file");
  assert.deepEqual([r.said, r.trashed], [null, []]);
  r = await rig(t, files, [page], []).go("delete the boiler file");
  assert.deepEqual([r.said, r.trashed], [null, []]);
  r = await rig(t, files, [page]).go("delete the boiler file");
  assert.equal(r.trashed.length, 1);
  // Open in an editor: it is told.
  r = await rig(t, files, [{ ...page, class: "editor", title: "boiler-service.txt - Editor" }]).go("rename boiler-service.txt to heating");
  assert.match(r.said.text, /still open/);
});
