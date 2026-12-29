"use strict";
const assert = require("node:assert/strict");
// Every positive fact changes. Menus and paragraphs reverse so an index or
// previous answer will be wrong. Inputs are separate from navigation policy.
const substitutions = {
  "Juniper Quay": "Plover Junction",
  "8 pm": "6 pm",
  "27 months": "19 months",
  "10:45 am": "11:25 am",
  "7 dollars": "13 dollars",
  "23 days": "17 days",
  870: "940",
  "3.4 miles": "6.5 miles",
  "9 am": "11 am",
  "4 dollars": "8 dollars",
};
function change(c) {
  const needle = c.needle ? substitutions[c.needle] : null;
  if (c.needle) assert.ok(needle && needle !== c.needle);
  const facts = c.facts
    .map((v) =>
      needle
        ? v.replace(c.needle, needle)
        : v.replace(/\d+/g, (n) => String(+n + 1)),
    )
    .reverse();
  if (c.needle)
    assert.ok(
      facts.filter((l) => l.includes(needle)).length === 1 &&
        !facts.some((l) => l.includes(c.needle)),
    );
  return { ...c, path: c.path.map((p) => [...p].reverse()), facts, needle };
}
function sequence(mode, cases) {
  if (mode !== "paths") return cases.map((c) => ({ ...c, mode }));
  return cases
    .map((c) => ({ ...c, mode: "train" }))
    .concat(
      cases.flatMap((c, i) =>
        (i % 2 ? ["memory", "control"] : ["control", "memory"]).map((mode) => ({
          ...change(c),
          mode,
        })),
      ),
    );
}
module.exports = { change, sequence };
