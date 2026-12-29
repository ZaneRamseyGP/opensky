"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { Voice, ForegroundGate } = require("./voice");
const silence = (n) => Buffer.alloc(640 * n);
// Harmonics with a varying syllable envelope. Constant bytes are DC.
const tone = (n) => {
  const bytes = silence(n);
  for (let i = 0; i < bytes.length / 2; i++) {
    const t = (2 * Math.PI * i) / 16000;
    const gain = 2500 + 1400 * Math.sin(7 * t);
    bytes.writeInt16LE(
      gain *
        (Math.sin(180 * t) + 0.6 * Math.sin(540 * t) + 0.5 * Math.sin(720 * t)),
      2 * i,
    );
  }
  return bytes;
};
const turn = Buffer.concat([tone(20), silence(22)]);
const success = (text) => ({ ok: true, json: async () => ({ text }) });
const tick = () => new Promise((resolve) => setImmediate(resolve));
function fixture(request = async () => success("Hello.")) {
  const events = [],
    mics = [];
  const voice = new Voice((e) => events.push(e), {
    request,
    spawnProcess: (path, args) => {
      assert.equal(path, "/usr/bin/parec");
      assert.ok(args.includes("--rate=16000"));
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        kill() {
          this.killed = true;
          this.emit("close");
        },
      });
      mics.push(child);
      return child;
    },
  });
  const write = (bytes) => mics.at(-1).stdout.write(bytes);
  return { events, mics, voice, write };
}
test("ambient sounds never interrupt a task or start any recognition", async () => {
  let calls = 0;
  const { voice, write, events } = fixture(async () => {
    calls++;
    return success("Wrong command");
  });
  voice.start();
  let seed = 123;
  const noise = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2147483648 - 1;
  const weak = tone(60);
  for (let i = 0; i < weak.length; i += 2)
    weak.writeInt16LE(weak.readInt16LE(i) / 8, i);
  for (const bytes of [weak, Buffer.alloc(640 * 50, 12), tone(5)]) {
    write(bytes);
    write(silence(30));
  }
  for (const sample of [
    () => noise() * 7000,
    (i, t) => (i % 1600 === 0 ? 25000 : 0),
    (i, t) => 4500 * Math.sin(440 * t),
    (i, t) => 4000 * Math.sin(60 * t) + 1000 * Math.sin(120 * t),
    (i, t) =>
      1500 * Math.sin(200 * t) +
      1000 * Math.sin(600 * t) +
      1000 * Math.sin(800 * t),
  ]) {
    const bytes = silence(60);
    for (let i = 0; i < bytes.length / 2; i++)
      bytes.writeInt16LE(sample(i, (2 * Math.PI * i) / 16000), 2 * i);
    write(bytes);
    write(silence(30));
  }
  await voice.finish();
  assert.deepEqual(events, [{ type: "listening" }]);
  assert.equal(calls, 0);
});
test("both PCM rates require a fresh voiced onset after reset", () => {
  for (const rate of [16000, 24000]) {
    const gate = new ForegroundGate(rate);
    const source = tone(20);
    const frames = Array.from({ length: 20 }, (_, n) => {
      const b = Buffer.alloc(rate / 25);
      for (let i = 0; i < b.length / 2; i++)
        b.writeInt16LE(
          source.readInt16LE(n * 640 + 2 * Math.floor((i * 16000) / rate)),
          2 * i,
        );
      return b;
    });
    assert.ok(frames.some((frame) => gate.push(frame)));
    gate.reset();
    assert.equal(gate.push(frames[0]), false);
  }
});
test("single turn releases input before recognition completes and ignores trailing conversation", async () => {
  let resolve,
    calls = 0;
  const { voice, write, events, mics } = fixture(
    () =>
      new Promise((done) => {
        calls++;
        resolve = done;
      }),
  );
  voice.start({ continuous: false });
  write(Buffer.concat([turn, turn]));
  assert.ok(!voice.active && mics[0].killed);
  await tick();
  write(turn);
  resolve(success("Open Google Chrome."));
  await tick();
  assert.equal(calls, 1);
  assert.deepEqual(events.at(-1), {
    type: "transcript",
    text: "Open Google Chrome",
  });
  assert.equal(events.filter((e) => e.type === "speech-start").length, 1);
  assert.equal(voice.active, false);
});
test("single turn can be canceled while muted and empty speech never rearms", async () => {
  let resolve, signal;
  const { voice, write, events } = fixture(
    (_, opts) =>
      new Promise((done) => {
        signal = opts.signal;
        resolve = done;
      }),
  );
  voice.start({ continuous: false });
  write(turn);
  await tick();
  voice.stop();
  assert.ok(signal.aborted);
  resolve(success("Open Google Chrome."));
  voice.start({ continuous: false });
  write(turn);
  await tick();
  resolve(success("[music]"));
  await tick();
  assert.equal(events.at(-1).type, "idle");
  assert.equal(voice.active, false);
  assert.ok(!events.some((e) => e.type === "transcript"));
});
test("a conversation stays open through any silence", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { voice, mics } = fixture();
  voice.start({ continuous: true });
  t.mock.timers.tick(3600000);
  assert.ok(voice.active && !mics[0].killed);
  voice.stop();
  assert.ok(!voice.active && mics[0].killed);
});
test("inactivity mutes a microphone opened for one request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { voice, write, events, mics } = fixture();
  voice.start({ continuous: false });
  t.mock.timers.tick(11000);
  assert.ok(voice.active);
  write(tone(2));
  t.mock.timers.tick(1000);
  assert.ok(!voice.active && mics[0].killed);
  assert.equal(events.at(-1).type, "idle");
});
test("explicit start, arbitrary packet boundaries, two turns and pause", async () => {
  let count = 0;
  const { voice, mics, write, events } = fixture(
    async (url, { body, signal, redirect }) => {
      assert.equal(
        url,
        "http://127.0.0.1:" +
          (process.env.OPENSKY_WHISPER_PORT || 8178) +
          "/inference",
      );
      assert.equal(redirect, "error");
      assert.equal(signal.aborted, false);
      const data = Buffer.from(await body.get("file").arrayBuffer());
      assert.equal(data.toString("ascii", 0, 4), "RIFF");
      assert.equal(data.readUInt32LE(40), data.length - 44);
      return success("Test " + ++count + ".");
    },
  );
  assert.equal(mics.length, 0);
  voice.start();
  voice.start();
  assert.equal(mics.length, 1);
  write(silence(90));
  write(tone(2));
  write(silence(20));
  assert.deepEqual(events, [{ type: "listening" }]);
  for (let i = 0; i < turn.length; i += 751) write(turn.subarray(i, i + 751));
  await tick(); // First response arrives before the second utterance starts.
  write(turn);
  assert.ok(voice.active);
  await voice.finish();
  assert.ok(!voice.active && mics[0].killed);
  assert.deepEqual(
    events.filter((e) => e.type === "transcript").map((e) => e.text),
    ["Test 1", "Test 2"],
  );
});
test("finish flushes current speech without waiting for silence", async () => {
  const { voice, write, events } = fixture();
  voice.start();
  write(tone(20));
  await voice.finish();
  assert.deepEqual(
    events.map((e) => e.type),
    ["listening", "speech-start", "transcribing", "transcript"],
  );
});
test("stop aborts network, drops pending work and late responses after restart", async () => {
  let done,
    signal,
    calls = 0;
  const { voice, write, mics, events } = fixture((url, opts) => {
    signal = opts.signal;
    calls++;
    return new Promise((resolve) => {
      done = resolve;
    });
  });
  voice.start();
  write(turn);
  write(turn);
  await tick();
  voice.stop();
  voice.stop();
  assert.ok(signal.aborted && mics[0].killed);
  voice.start();
  mics[0].stdout.write(turn);
  done(success("stale"));
  await tick();
  voice.stop();
  assert.equal(calls, 1);
  assert.ok(!events.some((e) => ["error", "transcript"].includes(e.type)));
});
test("microphone loss and inference failure both stop capture", async () => {
  const { voice, mics, write, events } = fixture(async () => ({ ok: false }));
  voice.start();
  mics[0].emit("error", Error());
  assert.ok(!voice.active);
  voice.start();
  write(turn);
  await tick();
  assert.ok(!voice.active);
  assert.equal(events.filter((e) => e.type === "error").length, 2);
});
test("long unbroken sound rejected before inference", async () => {
  const { voice, write, events } = fixture();
  voice.start();
  write(tone(1500));
  assert.equal(events.at(-1).type, "error");
  assert.equal(voice.active, false);
});
test(
  "prerecorded speech to resident server",
  { skip: process.env.TEST_SPEECH !== "1" },
  async () => {
    assert.ok(
      process.env.OPENSKY_WHISPER_PORT &&
        process.env.OPENSKY_WHISPER_PORT !== "8178",
    );
    for (const [name, keyword] of [
      ["status", "status"],
      ["color", "color"],
      ["change", "changes"],
      ["locate", "coordinates"],
    ]) {
      const { voice, write, events } = fixture(fetch);
      const wav = readFileSync(
        join(__dirname, "../benchmarks/speech-test", name + ".wav"),
      );
      voice.start();
      write(silence(20));
      write(wav.subarray(wav.indexOf("data") + 8));
      write(silence(20));
      await voice.finish();
      const answers = events
        .filter((e) => e.type === "transcript")
        .map((e) => e.text);
      console.log(name, answers);
      assert.equal(answers.length, 1);
      assert.ok(answers.join(" ").toLowerCase().includes(keyword));
      assert.ok(!events.some((e) => e.type === "error"));
    }
  },
);

test("resumed speech invalidates an early result even after a short pause", async () => {
  let calls = 0;
  const { voice, write, events } = fixture(async () =>
    success(++calls === 1 ? "partial" : "complete"),
  );
  voice.start();
  write(tone(20));
  write(silence(18));
  await tick();
  assert.ok(!events.some((e) => e.type === "transcript"));
  write(turn);
  await voice.finish();
  assert.deepEqual(
    events.filter((e) => e.type === "transcript").map((e) => e.text),
    ["complete"],
  );
});

test("new speech suppresses delayed commands, empty responses and failures", async () => {
  for (const reply of [
    success("Act, open a browser!"),
    success(""),
    success("Thank you."),
    { ok: false },
  ]) {
    let resolve;
    const { voice, write, events } = fixture(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    voice.start();
    write(turn);
    await tick();
    write(tone(20));
    assert.equal(events.at(-1).type, "speech-start");
    const count = events.length;
    resolve(reply);
    await tick();
    assert.equal(events.length, count);
    assert.ok(voice.active);
    const finishing = voice.finish();
    await tick();
    resolve(success("What is 3.14?!"));
    await finishing;
    assert.deepEqual(
      events.filter((e) => e.type === "transcript").map((e) => e.text),
      ["What is 3.14"],
    );
  }
});
test("queued stale work cannot change listening state or issue a non-stop command", async () => {
  for (const text of [
    "Stopwatch",
    "Cancelation",
    "Please stop",
    "Open Sky, please cancel",
    "Think about it",
  ]) {
    let calls = 0;
    const { voice, write, events } = fixture(async () =>
      success(++calls === 1 ? text : "Replacement..."),
    );
    voice.start();
    write(turn);
    write(turn);
    await voice.finish();
    assert.deepEqual(
      events.map((e) => e.type),
      [
        "listening",
        "speech-start",
        "speech-start",
        "transcribing",
        "transcript",
      ],
    );
    assert.equal(events.at(-1).text, "Replacement");
  }
});
test("late stop or cancel wins over a newer direction and prevents its dispatch", async () => {
  for (const text of [
    "Stop.",
    "Stop the house!",
    "CANCEL now?",
    "Open Sky, Stop please!!",
    "Opensky cancel that.",
    "OPEN SKY STOP ALL",
    "Open sky. Cancel now!",
    "Pause.",
    "Never mind.",
  ]) {
    let calls = 0;
    const { voice, write, events } = fixture(async () =>
      success(++calls === 1 ? text : "New command."),
    );
    voice.start();
    write(turn);
    write(turn);
    await tick();
    assert.equal(voice.active, false, text);
    assert.equal(calls, 1, text);
    const transcripts = events.filter((e) => e.type === "transcript");
    assert.equal(transcripts.length, 1, text);
    assert.match(
      transcripts[0].text,
      /^(?:(?:open sky|opensky)[, ]+)?(?:stop|cancel|pause|never mind)\b/i,
    );
    assert.doesNotMatch(transcripts[0].text, /[.!?]$/);
  }
});
// An initial S, 80 ms of vowel, then quiet. Too short for the normal onset.
const clipped = () => {
  const bytes = Buffer.concat([silence(5), silence(8), tone(4), silence(8)]);
  let seed = 7;
  for (let i = 640 * 5; i < 640 * 13; i += 2) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    bytes.writeInt16LE(Math.round((seed / 2147483648 - 1) * 1200), i);
  }
  return bytes;
};
test("a clipped Stop ends listening without opening a turn", async () => {
  for (const text of ["Stop.", "Стоп."]) {
    let calls = 0;
    const { voice, write, events } = fixture(async () => {
      calls++;
      return success(text);
    });
    voice.start();
    write(clipped());
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(calls, 1);
    assert.equal(voice.active, false);
    assert.deepEqual(events, [
      { type: "listening" },
      { type: "transcript", text: "Stop" },
    ]);
  }
});
test("no other clipped word is heard, shown, routed or taken as approval", async () => {
  for (const text of ["Yes.", "Open Chrome", "Don't stop", "Stop sign", ""]) {
    const { voice, write, events } = fixture(async () => success(text));
    voice.start();
    const deadline = voice.session.idle;
    write(clipped());
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(voice.active, true, text);
    assert.equal(voice.session.idle, deadline);
    assert.deepEqual(events, [{ type: "listening" }], text);
    voice.stop();
  }
});
test("a late clipped Stop cannot act after mute or over a new turn", async () => {
  for (const next of ["mute", "speech"]) {
    let resolve;
    const { voice, write, events } = fixture(
      () => new Promise((done) => (resolve ??= done)),
    );
    voice.start();
    write(clipped());
    for (let i = 0; i < 3; i++) await tick();
    if (next === "mute") voice.stop();
    else write(tone(20));
    resolve(success("Stop."));
    for (let i = 0; i < 5; i++) await tick();
    assert.ok(!events.some((e) => e.type === "transcript"), next);
    voice.stop();
  }
});
