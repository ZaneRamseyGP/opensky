const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
test("a quoted value with a place for it is a field request, never raw typing", () => {
  for (const candidate of [false, true]) {
    const op = new Operator({ desktop: { candidate: () => candidate }, native: {} });
    const task = new Task({ operator: op });
    for (const input of ['type "32" into Quantity', "Type “32” in Quantity", "type '32' into the Quantity field"]) {
      const r = task.route(input, { step: { action: "type", text: input.slice(5) } });
      assert.equal(r?.type, "operator", input);
      assert.equal(r.intent.request?.action ?? r.intent.action, "type", input);
    }
    for (const input of ["type hello there", 'type "hello"', "type I am in Paris"]) assert.equal(task.route(input, { step: { action: "type", text: input.slice(5) } }), undefined, input);
  }
});
