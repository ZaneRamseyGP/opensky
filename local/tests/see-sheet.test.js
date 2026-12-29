"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { block, became, wrong, again, name, told } = require("../live/see-sheet");

test("a typed text becomes cells, and the caret's place after it", () => {
  assert.deepEqual(block("Jo\tBlue\nAl\t\tx\n"), { rows: [["Jo", "Blue", null], ["Al", null, "x"]], wide: 3, end: { row: 2, column: 0 }, open: false });
  assert.deepEqual(block("Jo").end, { row: 0, column: 0 });
  assert.equal(block("Jo").open, true);
  assert.equal(block("\n\n"), null);
  assert.equal(block("a\n".repeat(61)), null);
});

test("what the sheet writes its own way is right when nothing beside it says otherwise", () => {
  for (const [a, b] of [["Jo", "Jo"], ["08:00", "08:00:00 AM"], ["18:30", "06:30:00 PM"], ["10 am", "10:00 AM"], ["1200", "1,200.00"], ["1200", "1.200,00"], ["1234.5", "1.234,50"], ["12.5", "€12.50"], ["12.50", "12.5"], ["12,50", "12,50 €"], ["0.125", "0.13"], ["-7", "-7.00"], ["-7", "(7.00)"], ["1234567", "1.23E+06"], ["12%", "12.00%"], ["0.12", "12%"], ["=A1+B1", "17"], ["2026-12-24", "12/24/26"], ["24 Dec 2026", "12/24/26"], ["12/24/2026", "Thursday, December 24, 2026"], ["1234567", "###"], ["'0077", "0077"], ["true", "TRUE"], ["O'Neil - Ltd", "O’Neil – Ltd"]]) assert.equal(became(a, b), "", `${a} ${b}`);
  for (const [a, b, how] of [["Jo", "Johanna Reik", "lost"], ["Duficukadot", "dot", "lost"], ["Jo", "", "lost"], ["120", "12", "lost"], ["120", "0", "lost"], ["'08:00", "’08:00", "lost"], ["0077", "77", "text"], ["0412 555", "412 555", "lost"], ["3-4", "03/04/26", "odd"], ["08:00", "20:00", "odd"], ["Jo", "Al", "odd"], ["12.5", "125", "odd"]]) assert.equal(became(a, b), how, `${a} ${b}`);
});

test("a new entry looks like its neighbours in the column", () => {
  assert.equal(became("08:00", "08:00:00 AM", ["07:00", "19:00"]), "text");
  assert.equal(became("08:00", "08:00:00 AM", ["07:00:00 AM"]), "");
  assert.equal(became("08:00", "08:00:00 AM", ["Opens"]), "");
  assert.equal(became("2026-12-24", "12/24/26", ["2026-12-01"]), "text");
  assert.equal(became("3-4", "03/04/26", ["1-2", "2-2"]), "text");
  assert.equal(became("0077", "77", ["0311"]), "text");
  assert.equal(became("05", "5", ["3", "4"]), "");
  // A number stays a number, however the column shows it.
  for (const [a, b, near] of [["12", "€12.00", ["€9.50"]], ["12", "12.00", ["9", "14.00"]], ["0.125", "0.13", ["0.5"]], ["1200", "1,200", ["900"]]]) assert.equal(became(a, b, near), "", a);
});

test("only the wrong cells are named, with their place, and figures go in as text", () => {
  const bad = wrong(block("Jo\t08:00\nAl\t09:00\n"), { rows: [["Johanna", "08:00"], ["Al", "09:00:00 AM"]], near: [[], ["07:00"]] });
  assert.deepEqual(bad.map((o) => [o.row, o.column, o.how]), [[0, 0, "lost"], [1, 1, "text"]]);
  assert.deepEqual(bad.map(again), ["Jo", "'09:00"]);
  assert.equal(again({ typed: "0077", how: "lost" }), "0077");
  assert.equal(name("Z9", { row: 1, column: 1 }), "AA10");
  assert.match(told("B4", bad), /2 don't hold .*B4: you typed "Jo", and it holds "Johanna"; C5: /);
});
