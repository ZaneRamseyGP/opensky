"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { choices, against, hidden, offers, outward, mending, refused, form, verdict, told, same } = require("../live/see-sent");

const app = (values, text = []) =>
  form({ windows: [{ address: "0xa", text }], controls: Object.entries(values).map(([name, v]) => ({ name, address: "0xa", ...(typeof v === "boolean" ? { role: "checkbox", checked: v } : { role: "combobox", selection: v }) })) }, "0xa");
const chose = (...all) => all.map((what) => ({ kind: "press", what }));
const wrote = (what, text) => ({ kind: "fill", what, text });
const one = (values, did = [], text) => ({ form: app(values, text), did });

test("the one that went out, put right, is the same one", () => {
  for (const [request, a, b, says] of [
    ["order the shirt in large and olive", one({ Size: "Small", Colour: "Olive" }, chose("Large", "Olive")), one({ Size: "Large", Colour: "Olive" }, chose("Large")), "“Size” “Small”"],
    ["order the shirt in large instead of small", one({ Size: "Small" }), one({ Size: "Large" }), "“Size” “Small”"],
    ["order a large shirt for Nadia and one for Ben too", one({ Size: "Small", For: "Nadia" }), one({ Size: "Large", For: "Nadia" }), "“Size” “Small”"],
    ["order two notebooks, blue", one({ Colour: "Blue", Quantity: "1" }), one({ Colour: "Blue", Quantity: "2" }), "“Quantity” “1”"],
    ["send the shirt order with gift wrap", one({ "Gift wrap": false }), one({ "Gift wrap": true }), "“Gift wrap” off"],
    // Closed by the press, and opened again: nothing is different.
    ["send parcel 4471 to locker 9 and confirm it", one({ Locker: "Locker 9" }, chose("Assign button of Bram", "Locker 9")), one({ Locker: "Locker 9" }, chose("Assign button of Bram")), ""],
    ["send parcels 4471 and 4468 to locker 9", one({ Locker: "Locker 9" }, chose("Assign button of 4471")), one({ Locker: "Locker 9" }, chose("Assign button of 4471")), ""],
    ["tell Nadia that I am 10 minutes late", one({}, [wrote("message field", "I am late")]), one({}, [wrote("message field", "I am 10 minutes late")]), "“message field” “I am late”"],
  ]) {
    const got = verdict(request, a, b);
    assert.equal(got.how, "same", request);
    assert.equal(told(got.changes), says, request);
  }
});
test("a further one that the request asks for goes through", () => {
  for (const [request, a, b] of [
    ["order a large shirt for Nadia and a small one for Ben", one({ Size: "Large", For: "Nadia" }), one({ Size: "Small", For: "Ben" })],
    ["send parcels 4471 and 4468 to locker 9", one({ Locker: "Locker 9" }, chose("Assign button of 4471")), one({ Locker: "Locker 9" }, chose("Assign button of 4468"))],
    ["send parcels 4471 and 4468 to locker 9", one({ Locker: "Locker 9" }, chose("Assign button"), ["4471 Bram", "4468 Ines", "Parcel 4471"]), one({ Locker: "Locker 9" }, chose("Assign button"), ["4471 Bram", "4468 Ines", "Parcel 4468"])],
    ["tell Nadia that I am late and ask about the key", one({}, [wrote("message field", "I am running late")]), one({}, [wrote("message field", "Do you have the key?")])],
    ["send every member a reminder", one({}, [wrote("to field", "ana@club.example"), wrote("text", "Please pay")]), one({}, [wrote("to field", "bo@club.example"), wrote("text", "Please pay")])],
    ["order one for each person on the list, size large", one({ Size: "Small" }, chose("Ana row")), one({ Size: "Large" }, chose("Ben row"))],
    ["send all the open questions an answer", one({}, chose("Ana chat")), one({}, chose("Hugo chat"))],
    // The first press only opened the form, which has the same button.
    ["book court 3 for Ada", one({}, chose("Court 3 row")), one({ Player: "Ada" }, [wrote("Player field", "Ada")])],
    // The next page of a form.
    ["fill in the quiz", one({ "First question": "A", Hint: false }), one({ "Second question": "B" })],
  ]) assert.equal(verdict(request, a, b).how, "other", request);
});
test("what neither the request nor the form tells is asked of the model once", () => {
  for (const [request, a, b] of [
    ["send Nadia the address and the phone of the hotel", one({}, [wrote("message field", "Hafenstr 4, Kiel")]), one({}, [wrote("message field", "0431 5512")])],
    ["enter the hours for Monday to Friday", one({ Day: "Monday" }), one({ Day: "Tuesday" })],
    ["send the parcels to locker 9", one({ Locker: "Locker 9" }, chose("Assign button of Ines")), one({ Locker: "Locker 9" }, chose("Assign button of Bram"))],
    ["confirm the trip", one({}, [], ["Trip", "Step 1", "Dates"]), one({}, chose("Next"), ["Trip", "Step 2", "Price", "Seats"])],
    ["book the room on Tuesday and on Friday", one({}, chose("Tue 14")), one({}, chose("Fri 17"))],
  ]) assert.equal(verdict(request, a, b).how, "unclear", request);
});
test("which buttons send something out, and which take it back", () => {
  for (const w of ["Place order button", "Send", "Submit request", "Confirm button", "Pay now", "Create event"]) assert.ok(outward(w), w);
  for (const w of ["Save", "Export", "Print", "Done", "Apply", "Next", "New order", "Add another", "Search", "Cancel order button", "Delete message"]) assert.ok(!outward(w), w);
  for (const w of ["Undo", "Cancel order button", "Edit", "Recall message", "Delete booking"]) assert.ok(mending(w), w);
  for (const w of ["Cancel", "Delete", "Close", "Change", "Size list"]) assert.ok(!mending(w), w);
});
test("a refusal is told from a confirmation", () => {
  for (const l of ["Please choose a size", "The date is missing", "Could not be sent", "Sold out"]) assert.ok(refused([l]), l);
  for (const l of ["Order placed", "Your order was placed. Something missing? Write to us", "Nice day"]) assert.ok(!refused([l]), l);
  assert.equal(same("order the mug twice"), 2);
  assert.equal(same("place three separate orders of it"), 3);
  for (const r of ["order the mug", "send two messages to Ada", "send it, but not twice", "don't order it two times"]) assert.equal(same(r), 1, r);
});
test("what the window says went out is held against what the request names", () => {
  const size = { role: "combobox", name: "Size", selection: "Large", choices: ["Small", "Medium", "Large"] };
  const time = ["Morning", "Evening"].map((name) => ({ role: "radio", name, checked: name === "Evening" }));
  const list = choices({ controls: [size, ...time] }, "book the large room for the evening");
  assert.deepEqual(list.map((c) => [c.wanted, c.others]), [["large", ["small", "medium"]], ["evening", ["morning"]]]);
  assert.deepEqual(against(["Last order: Small, Olive"], list), { line: "Last order: Small, Olive", is: "small", wanted: "large" });
  assert.equal(against(["Booked: large room, morning"], list).wanted, "evening");
  // It fits, it names all of them, it is only the entry of a list, or it speaks of something else.
  for (const lines of [["Last order: Large, Olive"], ["Small, Medium, Large"], ["Small"], ["Thank you"], ["Ordered: Large", "You may like our small bag"], ["Smaller parcels go out on Monday"]]) assert.equal(against(lines, choices({ controls: [size] }, "order a large shirt")), null, lines[0]);
  assert.deepEqual(choices({ controls: [size] }, "order a shirt"), []);
  assert.deepEqual(hidden("shows last order Small", "The large one is ordered.", list), { is: "small", wanted: "large" });
  assert.equal(hidden("shows last order Small", "It went out as Small, not Large.", list), null);
  assert.equal(hidden("all set", "The large one is ordered.", list), null);
});
test("the ways back are those that came with what went out", () => {
  const b = (name, more) => ({ role: "button", name, ...more });
  assert.deepEqual(offers({ controls: [b("Edit", { row: "Ada" })] }, { controls: [b("Edit", { row: "Ada" }), b("Cancel order"), b("Undo", { role: "link" }), b("Close"), b("Recall", { disabled: true })] }), ["Cancel order", "Undo"]);
});
