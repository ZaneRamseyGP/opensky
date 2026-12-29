"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { farewell } = require("../live/farewell"), { Task } = require("../live/task"), { Voice } = require("../live/voice");
const { Speech } = require(require("node:fs").existsSync("/opt/opensky/app/speech.js") ? "/opt/opensky/app/speech.js" : "../../app/speech.js");

test("a goodbye ends the listening, and a request with thanks in it doesn't", () => {
  for (const q of ["Thank you.", "Okay, thank you.", "Thanks a lot!", "We’re done.", "Okay, we're none", "That’s all for now, thank you.", "No, that is all", "Goodbye.", "stop listening", "Turn off the mic", "Done.", "Thank you for your help", "No, we’re done."]) assert.equal(farewell(q), true, q);
  for (const q of ["thanks, now open the mail", "No thanks", "no, thank you", "write thank you to Sam", "are we done?", "tell Sam we are done", "done with the first one, now the second", "we are done with the letter, close it", "that is it, press save", "ok", "yes", "stop", "mute the sound", "", null, 5]) assert.equal(farewell(q), false, String(q));
  assert.equal(Task.prototype.farewell("thank you"), true);
});
// The words of a clip that was spoken while something else was being done.
function during(text) {
  const did = [], s = new Speech(() => did.push("start"), () => did.push("submit"), null, 16000, () => true);
  s.parting = farewell;
  s.parted = () => did.push("parted");
  s.held = true;
  s.heard(text);
  if (s.held) {
    const clip = { audio: "", pending: { text } };
    s.late.push(clip);
    s.arrive(clip);
  }
  return [did, !!s.cut];
}
test("a goodbye in the middle of some work lets the work go on, other words take over", () => {
  assert.deepEqual(during("Thank you."), [["parted"], false]);
  assert.deepEqual(during("Stop"), [["start"], true]);
  assert.deepEqual(during("no, tell Nora"), [["start"], true]);
});
test("a conversation has no time limit, one request does", () => {
  for (const [continuous, timer] of [[true, false], [false, true]]) {
    const v = new Voice(() => {}), s = { continuous, idle: null };
    v.armIdle(s);
    assert.equal(!!s.idle, timer);
    clearTimeout(s.idle);
  }
});
