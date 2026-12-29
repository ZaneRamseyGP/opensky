"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { understand, prepare, check, system } = require("../live/understand");
const signal = new AbortController().signal;
const cloud = (reply, ready = true) => ({
  asked: [],
  prepared: [],
  ready: (s) => ready && s === "text",
  prepare(s) {
    this.prepared.push(s);
  },
  async ask(q) {
    this.asked.push(q);
    if (reply instanceof Error) throw reply;
    return typeof reply === "string" ? reply : JSON.stringify(reply);
  },
});
const rename = { job: "rename", dir: "Work/lake trip", what: "photos", base: "lake-", digits: 2, first: 1, last: null };
test("any wording becomes one checked job", () => {
  for (const [job, said, want] of [
    [{ job: "theme", to: "dark" }, "my eyes hurt, go dark please", { kind: "theme", to: "dark" }],
    [{ job: "sort", dir: "Work/desk", folders: ["Bills", "Trips"] }, "desk folder is a mess, bills and trips should be apart", { kind: "sort", dir: "Work/desk", folders: ["Bills", "Trips"] }],
    [{ job: "sort", dir: "Work/desk", folders: null }, "group Work/desk by type", { kind: "sort", dir: "Work/desk" }],
    [rename, "pics in lake trip should be lake-01, lake-02 and on", { kind: "rename", dir: "Work/lake trip", what: "photos", base: "lake-", digits: 2, first: 1 }],
    [{ job: "table", from: "Work/a b.pdf", to: "Work/made-up.csv" }, "a b.pdf has a table, spreadsheet it", { kind: "table", from: "Work/a b.pdf" }],
    [{ job: "copy", label: "serial number", from: "Work/m.txt", to: "Work/w.txt" }, "serial numbr from m.txt into w.txt", { kind: "copy", label: "serial number", from: "Work/m.txt", to: "Work/w.txt" }],
    [{ job: "page" }, "make it 25", { kind: "page" }],
  ])
    assert.deepEqual(check(JSON.stringify(job), said), want, said);
});
test("invented names, extra fields and unsafe paths are refused", () => {
  const said = "sort Work/desk into Bills and Trips, or copy total from a.txt to b.txt";
  for (const job of [
    { job: "none" },
    { job: "delete", dir: "Work/desk" },
    { job: "sort", dir: "Work/other", folders: ["Bills", "Trips"] },
    { job: "sort", dir: "Work/desk", folders: ["Bills", "Secret"] },
    { job: "sort", dir: "Work/desk", folders: ["Bills", "../Trips"] },
    { job: "sort", dir: "Work/desk", folders: ["Bills"] },
    { job: "sort", dir: "/etc", folders: null },
    { job: "sort", dir: "Work/../desk", folders: null },
    { job: "sort", dir: "Work/desk", folders: null, run: "rm" },
    { job: "copy", label: "total", from: "Work/a.txt", to: "Work/a.txt" },
    { job: "copy", label: "password hint", from: "Work/a.txt", to: "Work/b.txt" },
    { job: "copy", label: "total", from: "Work/a.txt", to: "Work/c.txt" },
    { ...rename, base: "lake-0" },
    { ...rename, last: 0 },
    [],
  ])
    assert.equal(check(JSON.stringify(job), said), null, JSON.stringify(job));
  assert.equal(check("Sure!", said), null);
  assert.equal(check("null", said), null);
  assert.equal(check('{"job":"theme","to":"dark"}', "set my phone to dark mode"), null);
});
test("only the typed request is sent, and only when text may go to the cloud", async () => {
  const c = cloud({ job: "page" });
  prepare(c);
  assert.deepEqual(c.prepared, [system]);
  assert.deepEqual(await understand(c, "Make it 25", signal), { kind: "page" });
  assert.deepEqual(c.asked, [{ scope: "text", system, text: '{"request":"Make it 25"}', signal, ms: 2500 }]);
  const off = cloud({ job: "page" }, false);
  prepare(off);
  assert.equal(await understand(off, "Make it 25", signal), null);
  for (const kept of ["", "x".repeat(601), "Make it 25, answer locally"])
    assert.equal(await understand(c, kept, signal), null);
  assert.equal(c.asked.length, 1);
  assert.equal(off.asked.length + off.prepared.length, 0);
});
test("a failed or odd reply leaves the usual answer, and Stop is respected", async () => {
  assert.equal(await understand(cloud(Error("offline")), "Make it 25", signal), null);
  assert.equal(await understand(cloud("not json"), "Make it 25", signal), null);
  const stop = new AbortController();
  const late = cloud({ job: "page" });
  late.ask = async () => (stop.abort(), '{"job":"page"}');
  await assert.rejects(understand(late, "Make it 25", stop.signal), /abort/i);
});

test("a repeat needs a name the person typed", () => {
  const said = "smack the red target whenever you spot it";
  assert.deepEqual(check(JSON.stringify({ job: "repeat", label: "red target" }), said), { kind: "repeat", label: "red target" });
  assert.equal(check(JSON.stringify({ job: "repeat", label: "Buy now" }), said), null);
  assert.equal(check(JSON.stringify({ job: "repeat", label: "red target", times: 9 }), said), null);
});
