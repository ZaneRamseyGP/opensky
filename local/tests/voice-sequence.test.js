"use strict";
// These are deterministic intent and cancellation tests. The audio gate
// receives 20 ms marker blocks, and the recognizer returns scripted text.
// All effects are in-memory observations, including a simulated approval.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: turn } = require("node:timers/promises");
const { Task } = require("../live/task");
const { Brain } = require("../live/brain");
const machine = require("../live/machine");
const { Cues } = require("../live/voice-cues");
const { ForegroundGate } = require("../live/voice");
const { revised, install } = require("../live/speech-speed");
const speech = { ...require("../../app/speech") };
install(speech);

function fixture({ failChrome = false } = {}) {
  const effects = [];
  const launcher = {
    inventory: () => [
      { id: "chrome", name: "Google Chrome", installed: true },
      { id: "firefox", name: "Firefox", installed: true },
      { id: "calculator", name: "Calculator", installed: true },
    ],
    async launch(id) {
      effects.push("app " + id);
      return { verified: !(failChrome && id === "chrome") };
    },
  };
  const fake = {
    ...machine,
    async inspect(topic) {
      effects.push("read " + topic);
      return (
        {
          battery: "Battery 72%, discharging.",
          display: "1920×1080 at 60 Hz, 1× scale.",
          audio: "Output volume 50% (unmuted).",
        }[topic] || topic
      );
    },
    async change(p) {
      effects.push("set " + p.kind + " " + p.value);
      return "Simulated only";
    },
  };
  const brain = new Brain({
    models: { stop() {} },
    machine: fake,
    launcher,
    online: {},
    memory: {},
    library: {},
  });
  brain.advise = () => assert.fail("No model calls in these tests");
  const task = new Task({ brain, programs: { lookup() {} } });
  const classify = (text) => task.route(text, { voice: true });
  const execute = async (route, input = "") => {
    const allowed = new Set([
      "check",
      "app",
      "sequence",
      "message",
      "stop",
      "pause",
      "reviewAgain",
      "proposal",
      "apply",
    ]);
    assert.ok(allowed.has(route?.type), "Unexpected handler " + route?.type);
    if (route.type === "sequence") {
      for (const item of route.items)
        assert.ok(["app", "check", "proposal"].includes(item.route.type));
    }
    return task.handle(route, {
      input,
      voice: true,
      signal: new AbortController().signal,
    });
  };
  async function submit(text) {
    task.interruptReview();
    const r = classify(text);
    // An unhandled route is left to the real UI, never to a provider here.
    if (!["reason", "clarify", "asknext", "help"].includes(r?.type))
      await execute(r, text);
    return r;
  }
  return { task, effects, fake, launcher, classify, execute, submit };
}

function bar(text) {
  const previews = [],
    submitted = [];
  const b = new speech.Speech(
    () => {},
    (audio, pending) => submitted.push([audio, pending]),
    undefined,
    16000,
  );
  b.gate = new ForegroundGate();
  b.gate.push = b.gate.continuing = (frame) => !!frame[0];
  b.useLocalTranscription(
    async () => text,
    (value) => previews.push(value),
    () => true,
  );
  b.cues = new Cues(
    async () => "Battery 72%, discharging.",
    () => [{ id: "chrome", name: "Google Chrome", installed: true }],
  );
  function feed(n, speaking = true) {
    for (let i = 0; i < n; i++) b.push(Buffer.alloc(640, speaking ? 1 : 0));
  }
  async function finish() {
    feed(6, false);
    await turn();
    feed(42, false);
    await turn();
    assert.equal(submitted.length, 1, "one final transcript for the turn");
    const [pcm, pending] = submitted[0];
    return b.transcript(pcm, new AbortController().signal, pending);
  }
  return {
    feed,
    finish,
    previews,
    submitted,
    replace: (value) => (text = value),
  };
}

const start = "Open Chrome and then check the battery";
test("A complete launch and independent check surface a provisional read and run once in order", async () => {
  const h = fixture(),
    b = bar(start);
  b.feed(35);
  await turn();
  assert.ok(b.previews.some((s) => s.includes("Battery 72%")));
  assert.equal(b.submitted.length, 0);
  await h.submit(await b.finish());
  assert.deepEqual(h.effects, ["app chrome", "read battery"]);
});

test("Two spoken facts may resolve without launching or queueing a further action", async () => {
  const h = fixture();
  await h.submit(revised("Check my battery and volume."));
  assert.deepEqual(h.effects.sort(), ["read audio", "read battery"]);
  assert.equal(h.task.plan, null);
});

test("A superseded asynchronous read cannot publish on top of a retraction", async () => {
  let done, signal;
  const seen = [];
  const c = new Cues(
    (topic, s) =>
      new Promise((r) => {
        done = r;
        signal = s;
      }),
    () => [],
  );
  const old = c.read(start, (v) => seen.push(v));
  await c.read(start + ", no, don't.", (v) => seen.push(v));
  assert.ok(signal.aborted);
  done("Battery 90%, discharging.");
  await old;
  assert.deepEqual(seen, []);
});

test("Dictation, a literal stop control and a valid one-step correction remain distinct", () => {
  for (const q of [
    "Type Open Chrome, check battery, no, stop",
    "Paste Open Chrome and then check battery, cancel that",
    "Click the Stop button",
    "Click Stop",
  ])
    assert.equal(revised(q), q);
  const h = fixture();
  const q = "Open Chrome, no, open Calculator instead";
  assert.equal(h.classify(revised(q)).correction, "Open Calculator");
});

for (const phrase of [
  start + ", stop.",
  start + ", never mind.",
  "Open Chrome, check battery, no, stop.",
  "Will you open Chrome then check my battery, no, stop.",
  start + ", scratch that.",
  start + ", scratch that, open Calculator.",
  start + ", forget it.",
  start + ", hold up.",
  start + ", but ask me first.",
  start + " only when I say go.",
  start + " provided I nod.",
  start + " at some point tomorrow.",
  "Would you bring up Chrome and check battery, forget that.",
  "Go ahead and open Chrome and check my battery but check with me first.",
  "Check battery tomorrow then open Chrome.",
  "Open Chrome and then check battery if that's OK.",
  "Open Chrome and then check battery when I get home.",
]) {
  test(
    "Revised speech cannot execute a withdrawn or deferred chain — " + phrase,
    async () => {
      const h = fixture(),
        b = bar(start);
      b.feed(35);
      b.feed(6, false);
      await turn();
      b.feed(10, false); // 320 ms after the first clause, before launch.
      assert.equal(b.submitted.length, 0);
      b.replace(phrase);
      b.feed(28);
      const text = await b.finish();
      await h.submit(text);
      assert.deepEqual(h.effects, [], "speech: " + phrase + "  final: " + text);
      assert.equal(h.task.plan, null);
    },
  );
}

test("The bar must not convert a veto into an ordinary pause that preserves an old launch offer", async () => {
  const h = fixture({ failChrome: true });
  await h.submit("Open Chrome and then open Calculator");
  assert.deepEqual(h.effects, ["app chrome"]);
  assert.equal(h.task.follow?.offer, "firefox");
  const b = bar(start + ", no, wait");
  b.feed(34);
  await h.submit(await b.finish());
  const next = h.classify("yes");
  if (next?.type === "app") await h.execute(next, "yes");
  assert.deepEqual(
    h.effects,
    ["app chrome"],
    "A stale fallback or a queued launch survived the retraction",
  );
  assert.equal(h.task.plan, null);
  assert.equal(h.task.follow?.offer, undefined);
});

for (const [tail, want] of [
  ["check battery", ["set volume 30", "read battery"]],
  ["open Calculator", ["set volume 30"]],
]) {
  test(
    "Correcting a setting keeps only a safe pending tail — " + tail,
    async () => {
      const h = fixture();
      await h.submit("Set volume to 20% and then " + tail);
      const apply = () =>
        [...h.task.pending].find(([, v]) => v.step.type === "apply")?.[0];
      const old = apply();
      assert.ok(old);
      await h.submit(revised("No, 30%"));
      assert.equal(h.task.consume(old, "apply"), undefined);
      assert.deepEqual(h.effects, []);
      const next = h.task.consume(apply(), "apply");
      assert.equal(next.proposal.value, 30);
      await h.execute(next);
      assert.deepEqual(h.effects, want);
    },
  );
}

// The secondary Live panel uses Voice.flush and Session.hear, not Speech.
// Capture is a private marker stream, never the desktop microphone.
test("Live must also disarm an earlier app offer when the user retracts a multi-part instruction", async (t) => {
  const { Voice } = require("../live/voice");
  const { Session } = require("../live/session");
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  const h = fixture({ failChrome: true });
  await h.submit("Open Chrome and then open Calculator");
  assert.equal(h.task.follow?.offer, "firefox");
  const mic = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    kill() {
      this.emit("close");
    },
  });
  const events = [];
  class MarkerVoice extends Voice {
    constructor(emit) {
      super(
        (item) => {
          events.push(item);
          emit(item);
        },
        {
          spawnProcess: () => mic,
          request: () => assert.fail("Unexpected network request"),
        },
      );
    }
    start(opts) {
      super.start(opts);
      const s = this.session;
      s.gate.push = s.gate.continuing = (frame) => !!frame[0];
      s.cues = new Cues(h.fake.inspect, h.launcher.inventory);
    }
    async decode() {
      return start + ", no, wait";
    }
  }
  let pause;
  const s = new Session({
    voice: MarkerVoice,
    emit() {},
    panel: { isFocused: () => false },
    models: { stop() {} },
    classify: h.classify,
    actions: {
      onState: () => () => {},
      busy: () => false,
      muteBar() {},
      cancel() {},
      run() {
        assert.fail("Unexpected dispatch");
      },
      interruptRead() {
        h.task.interruptReview();
      },
      pauseTask() {
        // The Live controller forwards a pause button without voice metadata.
        pause = h.task.handle(
          { type: "pause" },
          {
            input: "pause",
            signal: new AbortController().signal,
          },
        );
        return true;
      },
      stopAll() {
        h.task.clear(false);
      },
    },
  });
  s.holdVoice = () => h.task.holdVoice();
  t.after(() => {
    s.dispose();
    mic.stdout.end();
  });
  s.listen(true);
  mic.stdout.write(Buffer.alloc(640 * 10, 1));
  mic.stdout.write(Buffer.alloc(640 * 6));
  await turn();
  mic.stdout.write(Buffer.alloc(640 * 35));
  await turn();
  await pause;
  assert.ok(events.some((x) => x.type === "transcript"));
  assert.equal(h.task.follow?.offer, undefined);
  assert.equal(h.task.plan, null);
  assert.notEqual(h.classify("yes")?.type, "app");
  assert.deepEqual(h.effects, ["app chrome"]);
});

test("A device clarification retires app substitutions, old approvals and continuations without deleting past discussion", async () => {
  for (const prompt of [
    "Open Chrome and then open Calculator",
    "Set volume to 20% and then check battery",
  ]) {
    const h = fixture({ failChrome: true });
    await h.submit(prompt);
    const before = h.effects.slice(),
      history = h.task.turns.slice();
    assert.ok(h.task.pending.size || h.task.follow?.offer);
    const previous = [...h.task.pending.keys()];
    h.task.interruptReview();
    h.task.holdVoice({ repeatReading: true });
    for (const id of previous) assert.equal(h.task.consume(id), undefined);
    assert.equal(h.task.pending.size, 0);
    assert.equal(h.task.plan, null);
    assert.equal(h.task.follow, null);
    assert.equal(h.task.recent, null);
    assert.equal(h.task.goal, "");
    assert.equal(h.task.operator.interrupted ?? null, null);
    assert.deepEqual(h.task.turns, history);
    for (const word of ["yes", "open it", "continue", "No, 30%"]) {
      const next = h.classify(word);
      assert.ok(
        ![
          "apply",
          "proposal",
          "reviewAgain",
          "sequence",
          "app",
          "continue",
        ].includes(next?.type),
        word + " " + next?.type,
      );
      assert.doesNotMatch(
        JSON.stringify(next) || "",
        /firefox|volume to 20|calculator/i,
      );
    }
    assert.deepEqual(h.effects, before);
  }
});
