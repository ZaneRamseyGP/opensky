"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { drag, keepFocus } = require("../live/pointer");

// Answers like live/pointer/drag, one word at a time, without a display.
function helper({ dies } = {}) {
  const h = { said: [], launched: [], at: { x: 10, y: 10 }, down: false };
  h.launch = (file, args) => {
    const child = new EventEmitter();
    h.launched.push(args);
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = (name) => h.said.push(name);
    const end = (word) => {
      if (word) child.stdout.write(word + "\n");
      setImmediate(() => child.emit("close"));
    };
    if (args.length === 2) {
      h.down = false;
      end();
      return child;
    }
    child.stdin.on("data", (b) => {
      h.said.push(String(b));
      if (String(b) === "P") {
        h.down = true;
        if (dies) return end();
        child.stdout.write("M " + h.at.x + " " + h.at.y + "\n");
      } else if (String(b) === "M") {
        // Four steps down to the end.
        if (h.at.y === Number(args[3])) return child.stdout.write("H\n");
        h.at = { x: h.at.x, y: h.at.y + 20 };
        child.stdout.write("M " + h.at.x + " " + (h.at.y + (h.lies ?? 0)) + "\n");
        h.moved?.();
      } else {
        h.down = false;
        child.dropped = true;
        end("D");
      }
    });
    child.stdin.on("end", () => {
      if (child.dropped || (dies && h.down)) return;
      h.down = false;
      h.at = { x: Number(args[0]), y: Number(args[1]) };
      end("B");
    });
    child.stdin.resume();
    setImmediate(() => child.stdout.write("S\n"));
    return child;
  };
  h.run = (asks = {}, signal = new AbortController().signal) =>
    drag({ x: 10, y: 10 }, { x: 10, y: 90 }, signal, { start: async () => true, end: async () => true, ...asks }, { launch: h.launch });
  return h;
}
test("a drag drops only after both questions and with the pointer in place", async () => {
  const h = helper();
  assert.equal(await h.run(), true);
  assert.deepEqual(h.said, ["P", "M", "M", "M", "M", "M", "G"]);
  assert.deepEqual(h.launched, [["10", "10", "10", "90"]]);
});
test("any doubt before or during a drag puts it back", async () => {
  for (const [asks, said] of [
    [{ start: async () => false }, []],
    [{ start: async () => { throw Error("changed"); } }, []],
    [{ end: async () => false }, ["P", "M", "M", "M", "M", "M"]],
    [{ end: async () => { throw Error("changed"); } }, ["P", "M", "M", "M", "M", "M"]],
  ]) {
    const h = helper();
    assert.equal(await h.run(asks), false);
    assert.deepEqual(h.said, said);
    assert.deepEqual([h.down, h.at], [false, { x: 10, y: 10 }]);
  }
});
test("where the person's hand pushes the pointer doesn't matter: place and button go out together", async () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../live/pointer/drag.c"), "utf8");
  assert.match(source, /static bool button\(bool down, int32_t x, int32_t y\) \{\s*zwlr_virtual_pointer_v1_motion_absolute/);
  assert.match(source, /button\(true, x1, y1\)[^]*good \? button\(false, x2, y2\) : button\(false, x1, y1\)/);
  // A helper that says it is somewhere else is not believed.
  const h = helper();
  h.lies = 7;
  assert.equal(await h.run(), false);
  assert.equal(h.said.includes("G"), false);
});
test("Stop during a drag puts it back and throws", async () => {
  const h = helper();
  const stop = new AbortController();
  await assert.rejects(h.run({ end: async () => (stop.abort(), true) }, stop.signal), { name: "AbortError" });
  assert.equal(h.said.includes("G"), false);
  assert.equal(h.down, false);
});
test("a button that a killed helper left down is let go at the start", async () => {
  const h = helper({ dies: true });
  assert.equal(await h.run(), false);
  assert.deepEqual(h.launched[1], ["10", "10"]);
  assert.equal(h.down, false);
});

function bar({ parked = true, focused = false } = {}) {
  const calls = [];
  class Visibility {
    constructor() {
      Object.assign(this, { parked });
      let can = true;
      this.win = {
        isDestroyed: () => false,
        isFocused: () => focused,
        isFocusable: () => can,
        setFocusable: (v) => calls.push(["focusable", (can = v)]),
      };
    }
    review(visible) {
      calls.push(["review", visible]);
    }
  }
  keepFocus({ Visibility });
  return { bar: new Visibility(), calls };
}
test("a hidden bar can't take the keyboard while a question is up", () => {
  const { bar: b, calls } = bar();
  b.review(true);
  b.review(true);
  b.review(false);
  b.review(false);
  assert.deepEqual(calls, [
    ["focusable", false],
    ["review", true],
    ["review", true],
    ["review", false],
    ["focusable", true],
    ["review", false],
  ]);
});
test("a bar that is open or that somebody uses is left alone", () => {
  for (const options of [{ parked: false }, { focused: true }]) {
    const { bar: b, calls } = bar(options);
    b.review(true);
    b.review(false);
    assert.deepEqual(calls, [["review", true], ["review", false]]);
  }
});
