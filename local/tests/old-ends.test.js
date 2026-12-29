"use strict";
// Ordinary requests that begin with put, enter, write, type, fill, add, note, set,
// choose or pick. None may end at the old parser, which types plain words only:
// what it can't do is work for the loop by sight. No windows and no model here.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const see = require("../live/see-route");

const asks = [
  "Put the four appointments from my note into my calendar. Take the first free hour of each day and leave the ones that are there alone.",
  "Put the dentist into my calendar on Tuesday at three",
  "Put 'bring the blue folder' into the notes box of the Friday meeting",
  "Put the total of the bill I have open into the budget sheet, in the row for December, and save it",
  "Put Anna's new phone number into her contact, she sent it to me this morning. Keep the old one as a second number.",
  "Put the whole text of the file about us.txt that I have open into the About box on the profile page, replacing what is there now, and save",
  "put milk in the shopping list",
  "Put everything on this list into the basket, two of each, but nothing that costs more than ten euros",
  "Put her address in the form",
  "Enter in Tool Shelf what my came back note says: who brought what back, and in what state. Mark what is broken as in repair.",
  "Enter the hours from my notebook in the time sheet. Friday was a day off, so leave it empty. Then send it in.",
  "Enter my flight number in the booking form",
  "Enter 14 in the quantity box",
  "Enter the three readings from the photo into the meter page, each one under its own meter, and then submit them",
  "enter the code from the text message in the browser",
  "Write a short thank you to Milo in the chat that is open. Say the cake was great.\nAnd that we will bring the plates back on Sunday.",
  "Write the names of everybody who is coming into the seating plan, one at each place, with Ada and Bo next to each other",
  "Write 'back at two' into the status box",
  "Write under each photo in the album where it was taken, it says so in my travel notes",
  "Write a reply to Jo's mail that Thursday works, in my own words from the last mail; and copy in Sam",
  "Type hello in the search box",
  "Type the address from the invoice into the label maker, then print two labels",
  "Type up my handwritten list that is on the picture in the new document, one item on each line. Leave out what is crossed out.",
  "Type the first paragraph of the letter again in the box at the bottom, but with the date of today and without the last sentence",
  "Fill in the registration form with my details from the contacts app",
  "Fill in the rest of this form for me. The van is a rental, so tick that box too.",
  "Fill the water section with the readings from the photo and leave the gas section alone",
  "Fill out the rota for next week from the shifts note. Everybody gets their first choice, unless their page says they are away.",
  "Fill the name field with Ada Lovelace",
  "Add the three birthdays from Mum's message to my calendar, every year, with a reminder the day before",
  "Add a row for the taxi to my expenses, 23.40, yesterday",
  "add oat milk to the shopping list",
  "Add Tom to the Friday group and take Kim out of it, then tell them both in the chat",
  "Note in the logbook that the boiler was checked today and that the pressure was 1.4",
  "Note down the opening hours from this page in my notes",
  "Note next to each plant when it was last watered; the dates are in the watering diary",
  "Set the meeting on Friday to half past ten and move the one after it so they don't overlap",
  "Set the size to Large and the floor to 3, and save",
  "Set my status in the team chat to away until Monday",
  "Set the price of the blue lamp in the shop to 39 and take the old one off the list",
  "Set the delivery date in the order form to the day the note in my calendar says",
  "Set the guests field to the number of people who said yes in the mails from this week; if somebody brings a child, count it too",
  "Choose the cheapest room that has a balcony, for two nights from the 14th",
  "Choose the second photo as the cover of the album",
  "Choose the evening slot from the drop-down menu",
  "Choose a seat near the front, by the aisle, and go on to the payment page",
  "Pick the green one from the colour list and put it in the basket",
  "Pick a time next week when both of them are free and invite them",
  "Pick the size that fits the measurements in my note from the size drop-down, then add the coat to the bag",
  "Pick up where I left off in the letter and finish the last paragraph like it says in the outline",
  "Change the address in my profile to the new one from the moving note",
  "Select every photo from Sunday in the album and put them in a new one called Lake",
  "Put this in the comment box: thanks, that was quick! See you on Monday, and bring the keys.",
  "Enter the password from my note in the login box and sign me in",
  "Write the answer to question 3 in the text box: a) because the ice is lighter than water; b) because it is colder below. Then go to question 4",
  "Type the wifi password that stands on the sticker in the photo into the network dialog",
  "Turn on the switch for the porch light in the house app and set it to go off at eleven",
  "Tick the box for the newsletter off and the one for the terms on, then create the account",
];
const long = (n) => "Fill in the sheet from this list. " + Array.from({ length: n }, (_, i) => `Row ${i + 1} gets the name Guest ${i + 1} and table ${1 + (i % 9)}.`).join(" ");
asks.push(long(50), "Write this into the About box on the page, as it stands:\n" + "We make cups and plates by hand in a small workshop. ".repeat(12) + "\n\n" + "Visit us on any Saturday.");

// The same with more to it: the old parser took all of it for the name of a field.
const more = " Look closely at what is there already, keep everything else as it is, and tell me at the end what you did and what was missing.";
asks.push(...asks.slice(0, 58).map((goal) => goal.replace(/[^.!?]$/, "$&.") + more));

const apps = ["browser", "terminal", "files", "calculator", "editor", "settings", "chrome"];
function task(candidate) {
  return new Task({
    now: () => 500,
    operator: new Operator({ now: () => 500, desktop: { candidate: () => candidate } }),
    work: { clear() {}, parse: () => null },
    programs: { lookup: () => null },
    brain: { machine: require("../live/machine"), launcher: { inventory: () => apps.map((id) => ({ id, name: id === "chrome" ? "Google Chrome" : id, installed: true })) }, models: {}, stop() {} },
  });
}
for (const [where, candidate] of [["a page", true], ["another window", false]])
  for (const voice of [false, true])
    test(`ordinary requests with ${where} in front, ${voice ? "spoken" : "typed"}, go to the loop`, () => {
      const stuck = asks.map((goal) => [goal, task(candidate).usualRoute(goal, { voice })]).filter(([goal, usual]) => see.wanted(goal, usual) === "no");
      console.log(`REACH ${where} ${voice ? "spoken" : "typed"}: ${asks.length - stuck.length} of ${asks.length}`);
      for (const [goal, usual] of stuck) console.log("  STUCK", JSON.stringify(goal.slice(0, 90)), usual?.type, usual?.intent?.kind ?? usual?.text ?? "");
      assert.deepEqual(stuck.map(([goal]) => goal), []);
    });

const loop = require("../live/see-loop");
const refused = { type: "operator", intent: { kind: "sensitive" } };
test("what the old parser would refuse and holds back is work for the loop, a real correction is not", () => {
  assert.equal(see.dead(refused, "put it there"), true);
  assert.equal(see.dead({ type: "operator", intent: { kind: "interact" } }, "put it there"), false);
  const held = { type: "pause", hold: true };
  assert.equal(see.dead(held, "Set the meeting on Friday to half past ten, and move the one after it if they overlap"), true);
  for (const s of ["open the calendar and then no", "check the battery, actually no, open the mail from this morning instead", "set the meeting to ten and move the next one, no wait"]) assert.equal(see.dead(held, s), false, s);
});
test("offline and in private the old rule stays, and nothing is handed on", () => {
  // There is no Claude here, as without a line.
  assert.equal(loop.instead("Enter the three readings into the page"), null);
  assert.equal(loop.spoken("write a poem in the style of a sea shanty", refused), null);
  assert.equal(see.wanted("Enter the hours from my notes in the time sheet, and keep this on this computer", refused), "no");
});
test("a short plain text to type is still the old parser's", () => {
  const usual = task(true).usualRoute('type "hello" in the search field');
  assert.equal(usual.type, "operator");
  assert.equal(see.dead(usual, 'type "hello" in the search field'), false);
});
