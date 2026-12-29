const test = require("node:test"), assert = require("node:assert/strict");
const { named, wrong, lost, wiped } = require("../live/see-word");
const lines = ["Dear Ms Hall,", "", "We would like to go ahead with the shelves in oak.", "Kind regards"];
const got = (chosen, more) => ({ found: true, told: true, chosen, lines, spots: [[571, 271, 24, 16]], ...more });

test("which word of a text a double press names, and when that isn't sure", () => {
  for (const [what, is] of [["oak word", "oak"], ["oak", "oak"], ["the word “oak” in the letter", "oak"], ["Oak word in second line", "oak"], ['"shelves"', "shelves"], ["second oak", "oak"], ["oak. (last word)", "oak"]]) assert.equal(named(what), is, what);
  for (const what of ["Letter body", "Write text area", "Title field", "cell B4", "letter.odt file", "end of the line", "first word", "", undefined, "Budget 2026 sheet"]) assert.equal(named(what), "", String(what));
});
test("nothing is typed over another word than the one that was named, and its place is told", () => {
  const at = ([x, y]) => [x, y];
  assert.equal(wrong(got("oak"), "oak word", at), null);
  assert.equal(wrong(got("oak "), "the word Oak", at), null);
  assert.match(wrong(got("shelves"), "oak word", at), /selected “shelves”, not “oak”.*Nothing was typed.*“oak” stands at 571,271/);
  assert.match(wrong(got(""), "oak word", at), /selected nothing/);
  assert.match(wrong(got("in oak"), "oak word", at), /selected “in oak”/);
  assert.match(wrong(got("shelves", { spots: [] }), "oak word", at), /stands in “We would like/);
  assert.match(wrong(got("Dear", { lines: ["Dear oak", "the oak too"] }), "oak word", at), /stands there 2 times/);
});
test("where it isn't sure, a double press goes on as before", () => {
  assert.equal(wrong(got("shelves"), "pine word"), null); // Not in the text: the model's own name for something.
  assert.equal(wrong(got("shelves"), "Letter body"), null);
  assert.equal(wrong({ found: false }, "oak word"), null);
  assert.equal(wrong(null, "oak word"), null);
  assert.equal(wrong(got("", { told: false }), "oak word"), null);
});
test("where the app tells its text and no selection, the text tells which word is gone", () => {
  const after = (a, b) => lines.map((l) => l.replace(a, b));
  assert.equal(lost(lines, after("oak", "pine"), "oak word", "pine"), null);
  assert.equal(lost(lines, after("shelves", "pine"), "oak word", "pine"), "shelves");
  assert.equal(lost(lines, after("oak", "dark oak"), "oak word", "dark oak"), null);
  assert.equal(lost(lines, null, "oak word", "pine"), null);
  assert.equal(lost(lines, after("oak", "pine"), "Letter body", "pine"), null);
});
test("a fill that would leave out lines of a letter isn't done, unless the request asks for it", () => {
  const all = { found: true, lines: ["Dear Ms Hall,", "", "We would like the shelves in oak.", "Kind regards", "Robin"] };
  assert.match(wiped(all, "We would like the shelves in pine.", "change oak to pine"), /leaves out “Dear Ms Hall,”, “Kind regards”, “Robin”/);
  assert.equal(wiped(all, all.lines.join("\n").replace("oak", "pine"), "change oak to pine"), null);
  assert.match(wiped(all, "We would like the shelves in pine.\nKind regards\nRobin", "change oak to pine"), /“Dear Ms Hall,”/);
  assert.equal(wiped(all, "Hello", "rewrite the letter"), null);
  assert.equal(wiped({ found: true, lines: [""] }, "Hello", "write hello"), null);
  assert.equal(wiped({ found: true, lines: ["milk", "eggs", "tea"] }, "eggs\ntea", "milk can go"), null);
  assert.equal(wiped({ found: false }, "Hello", "x"), null);
  assert.equal(wiped(null, "Hello", "x"), null);
});
test("small words of a request don't let the lines of a note go, and what stays is said", () => {
  const note = { found: true, lines: ["House", "- pay the gas bill", "- window cleaner Thursday at two", "- plumber comes on Monday at ten", "- call Mira about the shelves"] };
  const one = "- window cleaner Friday at two";
  for (const request of [
    "The window cleaner comes on Friday now, change that in my house note and save it. The plumber stays.",
    "window cleaner comes on Friday now, change that in my house note",
    "The window cleaner has a new day, Friday.",
    "replace Thursday with Friday for the window cleaner",
    "just change the window cleaner to Friday, all the best",
    "delete the plumber from my note, the window cleaner comes on Friday",
    "write that the window cleaner comes again on Friday",
    "take Thursday out, the window cleaner comes on Friday. the plumber stays",
  ])
    assert.match(wiped(note, one, request) ?? "", /leaves out .*“- pay the gas bill”/, request);
  assert.match(wiped(note, note.lines.filter((l) => !/plumber/.test(l)).join("\n"), "remove the gas bill, the plumber stays") ?? "", /leaves out “- plumber/);
  // What is asked for is done.
  const less = (r) => note.lines.filter((l) => !r.test(l)).join("\n");
  for (const [request, typed] of [
    ["delete the plumber line", less(/plumber/)],
    ["the gas bill is done, take it off", less(/gas/)],
    ["i already called mira", less(/zzz/)],
    ["clear the note and write only: call Mira", "call Mira"],
    ["write the letter again but shorter", "House\nall fine"],
    ["make it shorter", "House\nall fine"],
    ["Write my garden letter again but much shorter", "House\nall fine"],
    ["wipe my house note", ""],
    ["delete everything but the gas bill", "- pay the gas bill"],
    ["replace the text with hello", "hello"],
    ["rewrite the note", "hello"],
    ["empty my note", ""],
  ])
    assert.equal(wiped(note, typed, request), null, request);
});
