"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { real, stopping, things } = require("../live/see-ask");

test("a question that leaves something to the person is a real one", () => {
  const request = "book it for Ada, at most 50 euros";
  for (const text of [
    "Ada Kerr or Ada Lund?", "Which Ada? The form needs a full name.", "Two rows fit: Ada Kerr, room 12, and Ada Lund, room 14. Which one do you mean?",
    "What amount should I enter for the rent?", "For how many people should I book the table?", "Which date do you want for the appointment?",
    "What is the phone number of Ada Kerr? The form needs one, and no window shows it.", "Where should the parcel be delivered?", "Who should the message go to?",
    "Do you want the blue lamp or the green lamp?", "Should the invite go to the whole team or only to Ada?", "Which account should it be paid from?",
    "The price is 60 euros, above your limit of 50. Should I order it all the same?", "Should I open the account for Ada Kerr or for Ada Lund?",
    "I can't find a drill in the list. Ada Kerr has the step ladder, and Ada Lund has the long ladder. Which Ada, and which ladder?",
    "The 7 Jan payment of 212.50 can belong to bill 2102 or to bill 2105. Which one is it?",
  ]) assert.ok(real(text, request), text);
});
test("one that can't get at something, or wants to be told to go on, is none", () => {
  const request = "send parcel 4471 to locker 9";
  for (const text of [
    "I can't open the price list from these windows, shall I stop?", "The file rent.txt can’t be reached from here. Shall I stop?", "There is no way to get to the settings in this window. How should I go on?",
    "I see only the form. Where do I find the handbook?", "Should I open another window to look for the list?", "Could you open the file contacts.txt for me?", "Is it all right to continue?",
    "What should I do now?", "Which window has the list?", "Can you tell me what the note says? It isn't open.", "The handbook isn't open in these windows. What is the door code?",
    "Parcel 4471 is for Bram, but this desk has no locker option; which action do you want?", "Which parcel is 4471, and where is locker 9? The desk shows only parcels for Ines, Bram and Odette, and no locker option.",
    "Which of these do you mean: should I press Assign for parcel 4468 (Ines) and parcel 4471 (Bram), and where is the locker choice?", "Should I try to fix it, or leave the Small order as it is?", "The window has no Save button. Do you want me to stop here?",
    "The handbook isn't open, and this panel shows no code. Which code should I enter? Please give it to me or open the handbook.",
  ]) assert.equal(real(text, request), false, text);
});
test("a value that stands, by the request, in something that was never opened", () => {
  const { unread } = require("../live/see-ask");
  const request = "enter the gate code from the handbook and save it", ask = "Which handbook holds the gate code? Only the Gate panel is open.";
  assert.equal(unread(ask, request, "Gate panel"), "handbook");
  for (const [text, kind] of [[ask, "value"], ["Which handbook should I take the gate code from? Only the Gate panel is open.", "value"], ["Which log number goes to North, South and East?", "value"], ["Which one is it, bill 2102 or bill 2105?", "choice"], ["Which Ada should I take?", "choice"], ["Should I charge it all the same?", "choice"]]) assert.equal(real(text, request), kind, text);
  assert.equal(unread(ask, request, 'pressed “Help”; Gate panel Handbook - Chrome'), undefined);
  assert.equal(unread("Which Ada?", request, "Gate panel"), undefined);
  assert.equal(unread("Which bill does the payment in the sheet belong to?", "enter the payments from the sheet", "bank january"), undefined);
});
test("what a question names besides the request", () => {
  assert.deepEqual([...things('"Chickpeas, dried" or "Chickpeas"?', "take three chickpeas")], ["chickpeas, dried", "chickpeas"]);
  assert.deepEqual([...things("Should I press Assign for parcel 4471?", "parcel 4471")], []);
});
test("stopping without having finished", () => {
  for (const [text, is] of [["I'm stopping here: the list can't be opened.", true], ["I am stuck.", true], ["The window shows no confirmation, so I stop here.", false], ["I'll stop here so it isn't sent twice.", false], ["The rota ends here.", false]]) assert.equal(stopping(text), is, text);
});
test("what a request wants, and which steps may have done it", () => {
  const { changes, alters, leftOut, already, named } = require("../live/see-ask");
  for (const g of ["pay Ines", "can you please send it", "look up the price and enter it", "Ada's new number is 555 0142, put it in", "tell the choir that it starts at 19:30", "show the list, then delete the last one"]) assert.equal(changes(g), true, g);
  for (const g of ["what is the total?", "can you tell me who is on duty", "please open the price list", "show me Ada and Bram", "is it saved?", "find the invoice of March", "actually, open the calendar and tell me what is on Tuesday", "no wait, show me the letter"]) assert.equal(changes(g), false, g);
  for (const g of ["actually, put it on Tuesday", "wait, first turn on dark mode"]) assert.equal(changes(g), true, g);
  const at = (kind, what, more) => alters({ kind, what, ...more }, "give the ladder 2 more weeks");
  for (const [kind, what] of [["press", "Save button"], ["press", "2 weeks"], ["press", "tick box of Ada row"], ["fill", "Name field"], ["drag", ""], ["pick", "Delete"]]) assert.equal(at(kind, what), true, what);
  for (const [kind, what] of [["press", "Open…"], ["press", "rent.txt"], ["press", "Bram row"], ["fill", "Search field"], ["scroll", ""], ["press", "Recents"]]) assert.equal(at(kind, what), false, what);
  assert.deepEqual([at("key", "", { keys: ["ctrl+f"] }), at("key", "", { keys: ["Escape"] }), at("key", "", { keys: ["ctrl+s"] })], [false, false, true]);
  assert.deepEqual([leftOut("Two are in. I couldn't open the third."), leftOut("The third report could not be read."), leftOut("It is sent without gift wrap."), leftOut("It is ordered. The old tin has to be brought in; I did not change anything about that.")], [true, true, false, false]);
  assert.deepEqual([already("It is on already."), already("I couldn't open it, it is already closed.")], [true, false]);
  assert.deepEqual(named("what stands in Rent.txt, for ines@mail.example"), ["rent.txt"]);
});
test("a file is known by its name, also behind folders and with a rare ending", () => {
  const { named } = require("../live/see-ask");
  for (const [text, ...files] of [
    ["which value in logs/notes.txt fits", "notes.txt"],
    ["copy the last line of server.log into the form", "server.log"],
    ["open ~/work/plans/2027/Rent.ods.", "rent.ods"],
    ["what ./run.sh says, and ../old/run.bak", "run.sh", "run.bak"],
    ["the port in /etc/relay/relay.conf", "relay.conf"],
    ["read (logs/door-2.log), then \"reports/q3.csv\"", "door-2.log", "q3.csv"],
    ["take it from my.plans/übersicht.txt", "übersicht.txt"],
    ["C:\\notes\\todo.txt", "todo.txt"],
    ["put it into data/readings.dat", "readings.dat"],
    ["the totals are in totals.parq", "totals.parq"],
    ["compare 2024.ods with list.v2.ods", "2024.ods", "list.v2.ods"],
    ["fix the title in src/index.js", "index.js"],
  ]) assert.deepEqual(named(text), files, text);
  for (const text of ["open example.com and www.club.org", "go to https://example.com/files/notes.txt", "look at example.com/files/notes.txt", "docs.site.de/help.html", "send it to ines.k@mail.example or ines@post.txt.example", "it costs 3.50 or $12.99", "at 10.30am, 9.30pm or 14.15", "a 3.5mm plug and 2.4ghz", "e.g. tea, i.e. the green one", "at 9 a.m. or 5 p.m.", "version v2.1 or 1.2.3", "It is done.Then save", "write it down.and save", "J.Smith and St.Gallen", "learn node.js", "tea and/or coffee, 80 km/h, 3/4", "Wait... then go"]) assert.deepEqual(named(text), [], text);
});
const gaveUp = [
  "I'm stopping here without finishing the request. The table is only partly updated, and the planner hasn't been changed yet. Done so far: A is marked as paid, C is set to open, and both were saved in the table before I went on. I opened the A entry but couldn't find its reminder control anywhere in it, neither beside the date nor further down, and pressing Enter there had no effect that I could see. B and D were not looked at, so I don't know what stands in them now. The request is not complete. Someone needs to finish the entries B and D in the table, set the reminder for A, and then enter the new day in the planner for P, because nothing of that has been done yet and record X still shows the old day in both of the places.",
  "I've stopped without finishing the request. The table holds the new state of A and C, and those two were saved. The entries B and D are as they were before, and the planner still shows the old day for P. I looked for the reminder of A in the entry itself, in the menu beside it and further down in the window, and it was in none of these places. Pressing Enter on the entry did nothing that shows in the picture. I can't go further in this session. What is left: the entries B and D in the table, the reminder of A, and the new day for P in the planner. Someone needs to look at record X as well, because the day in it is the old one and it is used for the letter that goes out at the end of the week, as the note says.",
  "I can't complete this request in the time and turns available, so I'm stopping here. The table is partly updated: A and C have their new state and were saved, B and D still have the old one. The planner was not changed, so P still has the old day there, and record X was not opened again after the first look at it. The reminder control of A could not be found in its entry. To finish this, enter B and D in the table, set the reminder for A where the program has it, and change the day of P in the planner. After that, look at record X and see that the day there is the same as in the planner.",
];
test("giving up is known at any length, also when it says that nothing is complete", () => {
  const { stopping, halted } = require("../live/see-ask");
  assert.ok(gaveUp[0].length > 700 && gaveUp[1].length > 700);
  for (const text of gaveUp) assert.ok(stopping(text) && halted(text), text.slice(0, 60));
  for (const text of ["The request is not complete yet.", "I couldn't finish the request.", "I stopped before completing it."]) assert.ok(stopping(text), text);
  for (const text of ["The request is complete.", "All four are paid and saved.", "I can't confirm that the request is finished, but the window says sent.", "It comes to 20 sheets, so I did not print and stopped there. The rest is finished.", "The work day is not done in the calendar any more."]) assert.ok(!stopping(text), text);
  // A long plan is no ending.
  assert.ok(!halted("First I read the page. ".repeat(40) + "If it is full, I will stop there and go on with the next."));
});

test("an answer without an action line is an end, a report or giving up, unless it tells its next step", () => {
  const ending = require("../live/see-ask").ending;
  for (const t of [
    "Chickpeas tins went from 5 to 2, as requested.",
    "Moved the list from Work into Trips, and renamed it \"Winter\". It now sits under Trips.",
    "The register is closed. Everyone came except two, both marked ill. The note for the office reads \"moved to the library, hall being painted\".",
    "# all in\nThe note lists the four returns.\n- Loan 31, drill: Back, 6 kept, 34 paid back.\n- Loan 33, cutter: Back, broken, 15 kept.",
    "I pressed Post note once and will not press it again. The window shows no confirmation.",
    "The account is filled in. I'll leave the password to you, as you asked. Type your password into the box to finish.",
  ]) assert.equal(ending(t), "done", t);
  for (const t of [
    "I could not send the message. The field takes no text. Nothing was sent to the team.",
    "I'm not going to continue with this request, so I've made no changes to the sheet.",
    "I can't get a fresh picture of the window, so I have stopped without booking anything.",
    "The handbook isn't there. I haven't entered or saved anything. Please open it, or tell me the code, and I'll enter it.",
  ]) assert.equal(ending(t), "gave", t);
  for (const t of [
    "Two payments are unclear. Please answer these two questions: 1. Is the first for bill 12 or 15? 2. Is the second a part payment? Then I will set them.",
    "Before I order, I need to know the weekend price. Could you tell me the price?",
  ]) assert.equal(ending(t), "ask", t);
  for (const t of [
    "The message is typed; the window shows no send button yet, so I need to find it.",
    "The move worked. Now rename it: right-click Packing list, then Rename.",
    "The note is typed but the window shows no button to post it. Looking for one.",
    "I'm not sure the message was sent, so I'll check the window before doing anything else.",
    "The schedule is set: Sunday, 20:00, keep 6 months. Next. ",
    "# open the pages\nctrl-press \"Amara link\" 128 248\nctrl-press \"Bram link\" 128 279",
    "Back button 45 590", "Unverified", "<br>\n\n<br>\n", "", "# look closer",
  ]) assert.equal(ending(t), "", t);
});

test("long work is known by the request itself, and short requests stay with the quick model", () => {
  const { heavy } = require("../live/see-ask");
  const short = ["Send Mia the message that I'm ten minutes late",
    "Turn on dark mode in the settings",
    "Delete the last three photos",
    "Rename the file budget.ods to budget-2027.ods",
    "Mark all mails from the gym as read",
    "Order two bags of coffee beans, the dark roast",
    "Move my dentist appointment to Friday at 3",
    "Add milk, eggs and bread to my shopping list",
    "What does the note about the boiler say?",
    "Mute the family group chat until Monday",
    "Write a reply to Jonas that Thursday works and send it",
    "Put the picture from the letter into the presentation",
    "Change the price in cell B4 to 12.50 and save",
    "Set an alarm for 6:30 on every weekday",
    "Unsubscribe me from the garden shop newsletter",
    "Book the 9:15 train to York for tomorrow, second class",
    "Sort the table by date, newest first",
    "Fill in the sign-up form with my name and mail address and send it"];
  const long = ["The guest list has twelve names. Look up each person's diet in the replies and write the table plan so that nobody sits beside someone they asked not to",
    "Compare the three quotes in my mail, put them side by side in a spreadsheet and write a short note on which one to take",
    "For every open ticket on the board check the log, set the right state, and add a line to the weekly report",
    "Take the hours from the timesheets of all five helpers, add them up in the wage table, and enter the payments at the bank page",
    "Plan the trip: ferry times are on the website, the hotel is in the mail, and everything should end up in the calendar and in the travel note",
    "Clean up the contacts: merge double ones, correct the numbers from the club list, and mark everybody who left"];
  for (const r of short) assert.equal(heavy(r), false, r);
  for (const r of long) assert.equal(heavy(r), true, r);
});

test("an answer that only tells the next step is no end, and is asked for once more at most", () => {
  const { ending } = require("../live/see-ask");
  for (const t of [
    "Untick the renewal box, check the summary, then get the permit.\n\n\n<br>",
    "The photo is upright. Saving it over the old file with the save button at the top.",
    "The picture still shows 5. Pressing again could take it further, so I'm checking the picture once more instead.",
    "The list is open for Friday; choosing Milan Porter.",
    "Close the notice, then press the button below it.",
  ]) assert.deepEqual([ending(t), ending(t, true)], ["", "done"], t);
  // Reports, answers to a question, and what is left to the person stay what they were.
  for (const t of [
    "The invoice is for 40 euros.", "The invoice from the plumber is for 40 euros.",
    "Cancelling it now costs 15 euros, so I left it booked as you asked.",
    "Saving is shown in the status bar, and the entries are in place.",
    "Pressing the newsletter button is not needed; the form went out.",
    "Clicking and right-clicking the row did nothing visible, so the channel is as it was.",
    "Kayak 2 is entered: tighten the seat, order a new paddle. Both rows are saved.",
    "The account is filled in. Type your password there and press Authenticate.",
    "The booking is still in place, so I'm finished with it.",
  ]) assert.equal(ending(t), ending(t, true), t);
  assert.equal(ending("The invoice from the plumber is for 40 euros."), "done");
});
