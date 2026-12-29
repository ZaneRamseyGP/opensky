"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const dir = path.join(__dirname, "../live/clear");

const fresh = () => {
  delete require.cache[require.resolve("../live/clear")];
  return require("../live/clear");
};
function program() {
  const it = new EventEmitter();
  it.stdout = new EventEmitter();
  it.stdin = new EventEmitter();
  it.stdin.end = () => (it.ended = true);
  it.kill = () => (it.killed = true);
  return it;
}

test("the microphone without the speakers is offered once it is there, and only then", () => {
  const clear = fresh(), it = program();
  clear.start({ run: () => it, file: __filename });
  assert.equal(clear.device(), undefined);
  it.stdout.emit("data", Buffer.from("ready\n"));
  assert.equal(clear.device(), "opensky-clear-mic");
  it.emit("exit", 1);
  assert.equal(clear.device(), undefined);
  clear.stop();
});
test("without the program the usual microphone stays", () => {
  const clear = fresh();
  clear.start({ run: () => assert.fail("nothing to start"), file: "/nowhere" });
  assert.equal(clear.device(), undefined);
});
test("it is started again when the sound service was, but not for ever", async () => {
  const clear = fresh();
  let n = 0;
  const run = () => {
    const it = program();
    n++;
    setImmediate(() => it.emit("exit", 1));
    return it;
  };
  clear.start({ run, file: __filename, again: 1 });
  for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(n, 4);
});
test("words of a video are known by what the speakers played", async () => {
  const { among } = fresh();
  const said = "As many walnut pies as you want. It acts like a broom for your intestines, clearing waste and softening blood vessels. Thank you for watching.";
  for (const text of ["Waste and softening the", "It acts like a room for your intestine", "clearing waste", "Thank you."])
    assert.equal(among(text, said), true, text);
  for (const text of ["Which mails are in the inbox", "Skip ahead 30 seconds", "Pause it", "Open the calculator", "Pause the video and clear my list", "What is it for", ""])
    assert.equal(among(text, said), false, text);
  const clear = fresh(), it = program();
  clear.start({ run: () => it, file: __filename });
  it.stdout.emit("data", Buffer.from("ready\n"));
  let asked = 0;
  const hear = async () => (asked++, said);
  // Nothing played: nothing is compared, and nothing waits.
  assert.equal(await clear.fromSpeakers("clearing waste", 5000, hear), false);
  it.stdout.emit("data", Buffer.alloc(32000));
  assert.equal(await clear.fromSpeakers("clearing waste", 5000, hear), false);
  assert.equal(asked, 0);
  const loud = Buffer.alloc(32000);
  for (let i = 0; i < loud.length; i += 2) loud.writeInt16LE(i % 64 < 32 ? 3000 : -3000, i);
  it.stdout.emit("data", loud);
  assert.equal(await clear.fromSpeakers("clearing waste", 5000, hear), true);
  assert.equal(await clear.fromSpeakers("open the calculator", 5000, hear), false);
  assert.equal(await clear.fromSpeakers("clearing waste", 5000, async () => { throw Error("busy"); }), false);
  assert.equal(asked, 2);
  clear.stop();
});
test("it ends with Opensky", () => {
  const clear = fresh(), it = program();
  clear.start({ run: () => it, file: __filename });
  clear.stop();
  assert.ok(it.ended && it.killed);
});
test("the Live window records from it when it is there", () => {
  const { Voice } = require("../live/voice");
  for (const [device, want] of [["opensky-clear-mic", ["--device=opensky-clear-mic"]], [undefined, []]]) {
    let args;
    const voice = new Voice(() => {}, {
      clear: () => device,
      spawnProcess: (_, a) => {
        args = a;
        throw Error("enough");
      },
    });
    try { voice.start(); } catch {}
    assert.deepEqual(args.filter((a) => a.startsWith("--device")), want);
  }
});

// The filter itself, with sounds that are computed here: speech-like noise from the speakers, which
// comes back with echoes, and somebody who speaks in between.
const cc = spawnSync("cc", ["--version"]).status === 0;
test("it takes off what the speakers play and leaves the voice", { skip: !cc && "no compiler" }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clear-"));
  try {
    fs.writeFileSync(path.join(tmp, "main.c"), `#include "echo.h"
#include <stdio.h>
int main(void) { struct echo *e = echo_new(); float a[320], o[160];
  while (fread(a, 4, 320, stdin) == 320) { echo_run(e, a, a + 160, o, 160); fwrite(o, 4, 160, stdout); } echo_free(e); return 0; }`);
    execFileSync("cc", ["-O2", "-ffast-math", "-I" + dir, path.join(tmp, "main.c"), path.join(dir, "echo.c"), "-o", path.join(tmp, "t"), "-lm"]);
    const rate = 16000, n = rate * 12;
    let seed = 1;
    const noise = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 1073741824 - 1);
    // Syllables: noise that comes and goes, softer in the high notes.
    const talk = (every, pitch) => {
      const x = new Float32Array(n);
      let low = 0;
      for (let i = 0; i < n; i++) {
        low += 0.3 * (noise() - low);
        x[i] = (low + 0.4 * Math.sin((2 * Math.PI * pitch * i) / rate)) * 0.3 * Math.max(0, Math.sin((Math.PI * i) / every)) ** 2;
      }
      return x;
    };
    const video = talk(3100, 190), person = talk(2300, 120), mic = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      for (const [d, g] of [[640, 0.5], [900, -0.25], [1700, 0.15], [3100, 0.08]]) if (i >= d) mic[i] += g * video[i - d];
      // Somebody speaks from the sixth to the eighth second.
      if (i < rate * 6 || i >= rate * 8) person[i] = 0;
      mic[i] += person[i];
    }
    const both = new Float32Array(2 * n);
    for (let i = 0; i < n; i += 160) {
      both.set(mic.subarray(i, i + 160), 2 * i);
      both.set(video.subarray(i, i + 160), 2 * i + 160);
    }
    const run = (input) => {
      const b = execFileSync(path.join(tmp, "t"), { input: Buffer.from(input.buffer), maxBuffer: 1 << 26 });
      return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    };
    const level = (x, from, to) => {
      let s = 0;
      for (let i = from * rate; i < to * rate; i++) s += x[i] ** 2;
      return 10 * Math.log10(s / ((to - from) * rate) + 1e-12);
    };
    const out = run(both), late = 768;
    assert.ok(level(out, 3, 6) < level(mic, 3, 6) - 40, "the video alone is silent");
    assert.ok(level(out, 9, 12) < level(mic, 9, 12) - 25, "and it is again after somebody spoke");
    const rest = out.map((v, i) => v - (i >= late ? person[i - late] : 0));
    assert.ok(level(rest, 6, 8) < level(person, 6, 8) - 10, "what was said comes through as it was");
    // Nothing from the speakers: the microphone as it is.
    const alone = new Float32Array(2 * n);
    for (let i = 0; i < n; i += 160) alone.set(person.subarray(i, i + 160), 2 * i);
    const same = run(alone).map((v, i) => v - (i >= late ? person[i - late] : 0));
    assert.ok(level(same, 6, 8) < level(person, 6, 8) - 40, "without a video nothing changes");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
