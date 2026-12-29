"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { plan, score, isolatedRuntime } = require("./track-response");

const a = [4, 8, 50, 50],
  b = [550, 250, 50, 50];

test("no recorder or compiler on an ordinary desktop", () => {
  assert.throws(
    () =>
      isolatedRuntime({
        XDG_RUNTIME_DIR: "/run/user/1000",
        WAYLAND_DISPLAY: "wayland-0",
      }),
    /Run via/,
  );
  assert.throws(
    () =>
      isolatedRuntime({
        XDG_RUNTIME_DIR: "/tmp/opensky-test.ABCDEFGH",
        WAYLAND_DISPLAY: "wayland-0",
        GDK_BACKEND: "wayland",
        SWAYSOCK: "/tmp/opensky-test.ABCDEFGH/sway-ipc.x",
        WAYLAND_SOCKET: "2",
      }),
    /Run via/,
  );
});

test("deterministic changes include disappearance, duplicates and distinct returns", () => {
  for (const style of ["grid", "button"]) {
    const p = plan(style, 42, 4);
    assert.deepEqual(p, plan(style, 42, 4));
    assert.notDeepEqual(p, plan(style, 43, 4));
    assert.equal(p.events.length, 32);
    const recent = [p.selection];
    for (const e of p.events) {
      assert.equal(e.a === null, e.kind === "absent");
      assert.equal(e.b !== null, e.kind === "duplicate");
      assert.equal(e.expected, e.b ? null : e.a);
      for (const box of [e.a, e.b].filter(Boolean)) {
        for (const prior of recent.slice(-6)) assert.notDeepEqual(prior, box);
        const [x, y, w, h] = box;
        assert.ok(x >= 0 && y >= 0 && x + w <= 1280 && y + h <= 800);
        recent.push(box);
      }
    }
  }
});

test("a stale prediction, late output and silence cannot lower the denominator", () => {
  const s = score(
    [
      { kind: "move", at: 100, expected: a },
      { kind: "move", at: 400, expected: b },
      { kind: "move", at: 700, expected: a },
      { kind: "move", at: 1000, expected: b },
    ],
    [
      { at: 99, box: a },
      { at: 400, box: a },
      { at: 425, box: b },
      { at: 920, box: a },
      { at: 1300, box: b },
    ],
    1300,
    b,
  );
  assert.equal(s.locate.changes, 4);
  assert.equal(s.locate.freshCorrect, 2);
  assert.equal(s.locate.correctAtEnd, 3);
  assert.equal(s.locate.silent, 2);
  assert.equal(s.locate.reportedWrongLocation, 1);
  assert.equal(s.locate.within178ms, 1);
  assert.equal(s.locate.within276ms, 2);
  assert.equal(s.locate.freshCorrectMs.mean, 122.5);
  assert.equal(s.locate.freshCorrectMs.p95, 220);
});

test("separate fresh loss, sticky uncertainty, and returning a location while ambiguous", () => {
  const s = score(
    [
      { at: 100, kind: "absent", expected: null },
      { at: 200, kind: "return", expected: b },
      { at: 300, kind: "duplicate", expected: null },
      { at: 400, kind: "return", expected: a },
      { at: 500, kind: "duplicate", expected: null },
    ],
    [
      { at: 110, box: null },
      { at: 410, box: a },
      { at: 515, box: b },
      { at: 540, box: null },
    ],
    600,
    a,
  );
  assert.equal(s.byChange.absent.freshCorrectMs.mean, 10);
  assert.equal(s.byChange.duplicate.silent, 1);
  assert.equal(s.loseOrAmbiguous.correctAtEnd, 3);
  assert.equal(s.loseOrAmbiguous.freshCorrect, 2);
  assert.equal(s.loseOrAmbiguous.reportedWrongLocation, 1);
  assert.equal(s.locate.missed, 1);
  assert.equal(s.locate.correctAtEnd, 1);
});

test("boundary centers are outside and missed trials have no percentile", () => {
  const e = [{ at: 1, kind: "move", expected: a }];
  const s = score(e, [{ at: 2, box: [29, 8, 50, 50] }], 4, b);
  assert.equal(s.locate.freshCorrectMs, null);
  assert.equal(s.locate.reportedWrongLocation, 1);
  assert.throws(() => score(e, [], 1, b), /Unordered/);
});
