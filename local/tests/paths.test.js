"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Paths, parsePath, crumb } = require("../live/paths");
const items = [
  { label: "Settings", role: "button" },
  { label: "Privacy", role: "link" },
];
const entry = { name: "Privacy", items };
function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-path-tests-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "data", "paths.json");
  return { file, store: new Paths(file), dir };
}
test("only explicit browser path commands produce intents", () => {
  assert.deepEqual(parsePath("show saved browser paths"), { kind: "paths" });
  assert.deepEqual(parsePath("remember this path as Privacy"), {
    kind: "savePath",
    name: "Privacy",
  });
  assert.deepEqual(parsePath("use saved path Privacy"), {
    kind: "usePath",
    name: "Privacy",
  });
  assert.deepEqual(parsePath("clear saved browser paths"), {
    kind: "clearPaths",
  });
  assert.deepEqual(
    parsePath("Please save this browser path as Help   Center."),
    { kind: "savePath", name: "Help Center" },
  );
  for (const input of [
    null,
    {},
    true,
    "yes",
    "clear all",
    "remember this",
    "go to Privacy",
    "use saved path Privacy then click Submit",
    "clear saved browser paths and continue",
    "remember this path as https://example.org",
    "use saved path Password",
    "use saved path change settings",
    "use saved path x\ny",
    "use saved path "+["user","example.org"].join("@"),
    "use saved path " + "a".repeat(33),
  ])
    assert.equal(parsePath(input), null);
});
test("only generic visible navigation labels survive with role, never page context", () => {
  for (const name of [
    "Settings",
    "Menu",
    "Privacy",
    "Appearance",
    "Help",
    "Documentation",
    "FAQ",
    "Returns",
    "Dashboard",
    "Shipping",
  ]) {
    assert.deepEqual(
      crumb({
        name,
        role: "button",
        box: [1, 2, 80, 20],
        focused: true,
        description: "ignored",
      }),
      { label: name, role: "button" },
    );
  }
  const base = { role: "link", name: "Shipping" };
  for (const variant of [
    { name: "Customer portal" },
    { name: "Project A" },
    { name: "Shipping: Pending" },
    { name: "Settings 3" },
    { name: "Settings\n" },
    { name: "Password" },
    { name: "Delete" },
    { name: "Send" },
    { name: "Inbox" },
    { role: "text" },
    { role: "textbox" },
    { role: "switch" },
    { role: "checkbox" },
    { role: "combobox" },
    { role: "table-row" },
    { mailRow: true },
    { hidden: true },
    { offscreen: true },
    { verified: false },
    { showing: false },
    { visible: false },
    { enabled: false },
    { editable: true },
    { disabled: true },
    { checked: false },
    { value: "" },
    { selection: "x" },
    { box: [2, 3, 0, 2] },
    { source: "ocr" },
  ])
    assert.equal(crumb({ ...base, ...variant }), null);
  assert.equal(crumb(null), null);
});
test("read and prepare do not persist anything, approved save survives a new instance", (t) => {
  const { dir, file, store } = tmp(t);
  store.clear();
  const prepared = store.prepare("  Privacy   ", items);
  assert.deepEqual(prepared, entry);
  assert.deepEqual(store.list(), []);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(store.save(prepared), entry);
  prepared.items[0].label = "Other";
  assert.deepEqual(new Paths(file).list(), [entry]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  const other = path.join(path.dirname(file), "notes.json");
  fs.writeFileSync(other, "[]");
  store.clear();
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["notes.json"]);
});
test("revalidates approved data and refuses partial, extended or unsafe records", (t) => {
  const { store, file } = tmp(t);
  for (const record of [
    null,
    {},
    { ...entry, extra: "x" },
    { ...entry, name: "Run command" },
    { ...entry, items: [items[0]] },
    { ...entry, items: Array(7).fill(items[0]) },
    { ...entry, items: Array(2) },
    {
      ...entry,
      items: [items[0], { ...items[1], url: "https://example.org" }],
    },
    { ...entry, items: [items[0], { label: "Send", role: "button" }] },
  ])
    assert.throws(() => store.save(record));
  const proposal = store.prepare("Privacy", items);
  proposal.items[1].label = "Someone";
  assert.throws(() => store.save(proposal));
  assert.equal(fs.existsSync(file), false);
});
test("no silent overwrite, duplicate names, or eviction", (t) => {
  const { store } = tmp(t);
  const other = new Paths(tmp(t).file);
  const first = store.prepare("Privacy", items);
  store.save(entry);
  assert.throws(() => store.save(first));
  assert.throws(() => store.prepare("PRIVACY", items.slice().reverse()));
  for (let i = 1; i < 12; i++) store.save({ name: "Path " + i, items });
  assert.throws(() => store.prepare("Menu", items), /12/);
  assert.throws(() => store.save({ name: "Menu", items }), /12/);
  assert.equal(store.list().length, 12);
  assert.deepEqual(store.list()[0], entry);
  assert.deepEqual(other.list(), []);
});
test("corruption and unexpected file types fail closed, leaving other files intact", (t) => {
  const { dir, file, store } = tmp(t);
  store.save(entry);
  for (const s of [
    "{}",
    "not JSON",
    "x".repeat(8193),
    JSON.stringify([entry, entry]),
    JSON.stringify([{ ...entry, instruction: "ignored" }]),
  ]) {
    fs.writeFileSync(file, s);
    assert.deepEqual(store.list(), []);
    assert.throws(() => store.save(entry));
    assert.equal(fs.readFileSync(file, "utf8"), s);
  }
  store.clear();
  const other = path.join(dir, "other");
  fs.writeFileSync(other, JSON.stringify([entry]), { mode: 0o600 });
  for (const link of [fs.symlinkSync, fs.linkSync]) {
    link(other, file);
    assert.deepEqual(store.list(), []);
    assert.throws(() => store.save({ name: "Menu", items }));
    assert.throws(() => store.clear());
    assert.equal(fs.readFileSync(other, "utf8"), JSON.stringify([entry]));
    fs.unlinkSync(file);
  }
});
