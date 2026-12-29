"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { names, on, given } = require("../live/see-switch");
const rig = { OPENSKY_PRIVATE_LAB: "yes", HOME: "/sandbox", XDG_RUNTIME_DIR: "/run/w" };
const none = () => false;

// The loop itself and long work by text are on in the product. The user has decided none of the others.
const shipped = (name) => name === "loop" || name === "text";
test("every other switch is off unless the private rig turns it on", () => {
  for (const name of Object.keys(names)) {
    assert.equal(on(name), shipped(name));
    assert.equal(on(name, rig, none), shipped(name));
    assert.equal(on(name, { ...rig, OPENSKY_SEE: "" }, none), false);
    assert.equal(on(name, { ...rig, OPENSKY_SEE: name }, none), true);
    assert.equal(on(name, { ...rig, OPENSKY_SEE: "x" + name }, none), false);
  }
  assert.throws(() => on("everything", rig, none));
});
test("the environment opens nothing on a real computer", () => {
  const all = { ...rig, OPENSKY_SEE: Object.keys(names).join(","), OPENSKY_SEE_GIVEN: '["."]' };
  const w = [{ title: "Mail" }];
  assert.deepEqual(given(w, all, none), w);
  for (const [env, there] of [
    [{ ...all, HOME: "/home/someone" }, none], [{ ...all, XDG_RUNTIME_DIR: "/run/user/1000" }, none], [{ ...all, OPENSKY_PRIVATE_LAB: "" }, none],
    ...["/home", "/run/user", "/dev/input"].map((f) => [all, (x) => x === f]),
  ]) {
    for (const name of Object.keys(names)) assert.equal(on(name, env, there), shipped(name));
    assert.equal(given(w, env, there), null);
  }
});
test("given windows are those of the list and nothing else", () => {
  const w = [{ title: "Clocks" }, { title: "Clocks and more" }, { title: "Mail" }];
  assert.deepEqual(given(w, { ...rig, OPENSKY_SEE_GIVEN: '["^Clocks$"]' }, none), [w[0]]);
  assert.equal(given(w, rig, none), null);
});
