"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { wrong } = require("./task-wording/check.cjs");
const expected = require("./task-wording/expected.json");
const requests = require("./task-wording/requests.json");
const { parse } = require("../live/file-jobs");
const browserGoal = require("../live/browser-goal");
test("the wording check compares names and files, not only the kind of job", () => {
  const q = requests.sort[2];
  const right = { kind: "sort", dir: "Work/2026 Q3", folders: ["Reports", "Spreadsheets", "Presentations", "Other"] };
  assert.equal(wrong(q, right), "");
  assert.match(wrong(q, { ...right, folders: ["Reports", "Spreadsheets", "Presentations", "Other pls"] }), /folders/);
  assert.match(wrong(q, { ...right, dir: "Work/2025 Q3" }), /folder/);
  const r = requests.rename[13];
  const take = { kind: "rename", dir: "Work/audio takes", base: "take-", digits: 2, first: 5, last: 19 };
  assert.equal(wrong(r, take), "");
  assert.match(wrong(r, { ...take, first: 1 }), /first name/);
  assert.match(wrong(r, { ...take, last: 20 }), /last number/);
  assert.match(wrong(requests.copy[0], { label: "Total Due", from: "Work/payments.txt", to: "Work/invoice_4471.txt" }), /file/);
  assert.equal(wrong(requests.copy[0], undefined), "no job");
});
test("every fixed wording gives the job that was asked for", () => {
  for (const q of Object.keys(expected)) {
    const job = parse(q);
    if (job) assert.equal(wrong(q, job), "", q);
  }
  assert.deepEqual(parse("sort Work/desk into Bills and Trips pls, thanks!").folders, ["Bills", "Trips"]);
});
test("a file in Work is never taken for a field on the page", () => {
  assert.notEqual(browserGoal.parse(requests.copy[14])?.action, "type");
});
