"use strict";
// Compares a job with what the request really asked for, not only its kind.
// The expected values in expected.json were written from the requests by hand.
const expected = require("./expected.json");
const low = (s) => String(s ?? "").toLowerCase();
const inWork = (f) => (f ? low(/^work\//i.test(f) ? f : "Work/" + f) : null);
// What is wrong with the job, or "".
function wrong(request, job) {
  const want = expected[request];
  if (!want) return "";
  if (!job) return "no job";
  const bad = [];
  const same = (name, a, b) => a !== b && bad.push(name + ": " + a + " instead of " + b);
  if (want.dir) same("folder", low(job.dir), low(want.dir));
  if ("folders" in want)
    same("folders", low((job.folders ?? ["by type"]).join()), low((want.folders ?? ["by type"]).join()));
  if ("first" in want) {
    // The fixed wording gives the whole first name, Claude gives its parts.
    const name = job.digits ? job.base + String(job.first ?? 1).padStart(job.digits, "0") : job.base;
    same("first name", low(name), low(want.first));
    same("last number", job.last ?? null, want.last);
  }
  if (want.from) same("file", inWork(job.from), low(want.from));
  if ("to" in want && (want.to || want.label)) same("new file", inWork(job.to ?? job.file), low(want.to));
  if (want.label && !low(job.label).replace(/numbr/g, "number").includes(want.label)) bad.push("label: " + job.label);
  return bad.join("; ");
}
module.exports = { wrong };
