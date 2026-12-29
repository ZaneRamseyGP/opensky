"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { stayLocal } = require("../live/cloud-text");
const { mayTell } = require("../live/page-plan");
const goes = (goal) => Boolean(mayTell(goal)) && !stayLocal.test(goal);
test("a wish to keep the work on this computer is honoured in many wordings", () => {
  for (const goal of [
    "Process this locally: set the note to blue", "Use the local model and tick the box", "Do not upload anything, just fill in the name",
    "Nothing leaves my computer: set the note to blue", "Without going online, put Ann in the name box",
    "Handle it on device and set the volume field to 3",
    "Tick the box using the AI that's installed here", "Update the note, nothing should be uploaded",
  ]) assert.equal(goes(goal), false, goal);
});
test("ordinary requests with similar words still go", () => {
  for (const goal of [
    "Send the invoice to Alex and don't copy Sam", "Set the visibility to Only me", "Uncheck upload automatically",
    "Set the server field to local", "Change the room to Office at home", "Set the cloud backup switch to off",
    "Don't send the letter yet, just fill in the date", "Change the local time field to 9:30",
  ]) assert.equal(goes(goal), true, goal);
});
