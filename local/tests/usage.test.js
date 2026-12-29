"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { priceNote, SessionUsage } = require("../live/usage");
const lunar = { kind: "codex", model: "gpt-6-luna" };

test("published credit rates treat cached input as a subset", () => {
  const million = 1000000;
  for (const [model, uncached, cached, output] of [
    ["gpt-6-luna", 2.5, 0.25, 12.5],
    ["gpt-6.1-terra", 25, 1.25, 125],
    ["gpt-6.1-sol", 50, 2.5, 250],
    ["gpt-6.2-sol", 50, 2.5, 250],
    ["gpt-6.3-astra", 200, 10, 1000],
    ["gpt-6.2-astra", 200, 10, 1000],
    ["gpt-6-astra", 250, 25, 1250],
    ["gpt-6-sol", 50, 5, 250],
    ["gpt-5.6-sol", 125, 12.5, 750],
  ]) {
    const profile = { kind: "codex", model };
    assert.match(priceNote(profile), /Paid credits per million/);
    for (const [u, target] of [
      [{ input: million, cached: 0, output: 0 }, uncached],
      [{ input: million, cached: million, output: 0 }, cached],
      [{ input: 0, cached: 0, output: million }, output],
    ]) {
      const meter = new SessionUsage();
      meter.dispatch(profile)(u);
      const s = meter.snapshot();
      assert.equal(s.credits, target);
      assert.equal(s.seconds, (target * 60) / 50);
    }
  }
});

test("an unknown SKU or transport never inherits the selected rate", () => {
  const meter = new SessionUsage();
  for (const profile of [
    { kind: "codex" },
    { kind: "codex", model: "gpt-6-luna-test" },
    { kind: "compatible", model: "gpt-6-luna" },
    { kind: "anthropic", model: "gpt-6-luna" },
    { kind: "loopback", model: "gpt-6-luna" },
    { kind: "codex", model: "constructor" },
  ]) {
    assert.doesNotMatch(priceNote(profile), /Paid credits per million/);
    meter.dispatch(profile)({ input: 8, cached: 0, output: 2 });
  }
  meter.dispatch(lunar)();
  meter.dispatch(lunar)({ input: 0, cached: 0, output: 0 });
  assert.deepEqual(meter.snapshot(), {
    unpriced: 6,
    missing: 2,
    pending: 0,
    priced: 0,
    credits: null,
    average: null,
    seconds: null,
  });
});

test("tiny receipts, mid-flight changes and duplicate completion do not skew the estimate", () => {
  const meter = new SessionUsage();
  const active = { ...lunar };
  const done = meter.dispatch(active);
  assert.equal(meter.snapshot().pending, 1);
  active.model = "gpt-6-astra";
  done({ input: 7780, cached: 6912, output: 9 });
  done({ input: 1, cached: 1, output: 1 });
  const s = meter.snapshot();
  assert.equal(s.priced, 1);
  assert.equal(s.pending, 0);
  assert.equal(s.credits, 0.0040105);
  assert.equal(s.seconds, (0.0040105 * 60) / 50);
  for (let i = 0; i < 1000; i++)
    meter.dispatch(lunar)({ input: 1, cached: 1, output: 0 });
  assert.equal(meter.snapshot().credits, 0.0042605);
  assert.doesNotThrow(() => JSON.stringify(meter.snapshot()));
});
