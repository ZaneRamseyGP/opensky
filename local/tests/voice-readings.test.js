"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: turn } = require("node:timers/promises");
const {
  query,
  readings,
  Cues,
  appAndRead,
  progressTopic,
  preview,
  voiceRead,
} = require("../live/voice-cues");
const { revised, policy, quietBlocks } = require("../live/speech-speed");
const { createMachine, topics } = require("../live/machine");
const { Task } = require("../live/task");
const { Brain } = require("../live/brain");

function fixture(overrides = {}) {
  const events = [];
  const forbidden = (name) => () => {
    events.push("forbidden " + name);
    throw new Error("unexpected " + name);
  };
  const machine = {
    topics,
    ...createMachine({
      home: "/private-fake",
      readFile(path) {
        events.push(path);
        if (path === "/proc/meminfo")
          return "MemTotal: 8388608 kB\nMemFree: 1 kB\nMemAvailable: 3670016 kB\n";
        if (path.endsWith("/capacity")) return "65";
        if (path.endsWith("/status")) return "Charging";
        throw Error("no input");
      },
      disk(home, opts) {
        events.push("statfs");
        assert.equal(home, "/private-fake");
        assert.deepEqual(opts, { bigint: true });
        return { bavail: 11n, bsize: 2n ** 30n, blocks: 80n };
      },
      clock() {
        events.push("clock");
        return new Date(2025, 2, 10, 7, 4);
      },
      command: forbidden("command"),
      ...overrides,
    }),
  };
  const brain = new Brain({
    models: { stop() {} },
    machine,
    launcher: {
      inventory: () => [
        { name: "Google Chrome", id: "chrome", installed: true },
      ],
      launch: forbidden("launch"),
    },
    online: {},
    memory: {},
    library: {},
  });
  brain.advise = forbidden("model");
  const task = new Task({ brain, programs: { lookup() {} } });
  function route(input, extra = {}) {
    return task.route(input, { voice: true, ...extra });
  }
  async function finish(input, signal = new AbortController().signal) {
    const r = route(input);
    assert.equal(r?.type, "check", input);
    return task.handle(r, { input, voice: true, signal });
  }
  const cue = new Cues(
    (key, signal) =>
      topics.includes(key)
        ? machine.inspect(key, signal)
        : machine.voiceStatus(key, signal),
    forbidden("launcher"),
  );
  return { machine, events, task, route, finish, cue };
}

test("explicit current values, independent pairs and a concise first result", async () => {
  const f = fixture();
  for (const [text, topic] of [
    ["Check available RAM", "availableRam"],
    ["How much RAM is available?", "availableRam"],
    ["Show my free memory.", "availableRam"],
    ["How much free RAM do I have?", "availableRam"],
    ["What time is it?", "localTime"],
    ["Show the current time", "localTime"],
    ["How much space is left on my home drive?", "homeSpace"],
    ["Check the remaining home storage", "homeSpace"],
  ]) {
    assert.equal(query(text), topic, text);
    assert.deepEqual(f.route(text), { type: "check", topics: [topic] });
    assert.deepEqual(f.route(text, { live: true, speech: true }), {
      type: "check",
      topics: [topic],
    });
  }
  const pair = "Check my available RAM and home storage.";
  assert.deepEqual(readings(pair), ["availableRam", "homeSpace"]);
  assert.deepEqual(readings("What time is it and how much battery is left?"), [
    "localTime",
    "battery",
  ]);
  assert.equal(policy(pair), "read");
  assert.equal(quietBlocks(pair, true), 17);
  assert.equal(
    progressTopic("Check my available RAM and then show the"),
    "availableRam",
  );
  const updates = [];
  await f.cue.read(pair, (x) => updates.push(x));
  assert.deepEqual(updates, [
    "Available RAM 3.5 GiB",
    "Available RAM 3.5 GiB · Home drive available 11.0 GiB",
  ]);
  const answer = await f.finish(pair);
  assert.deepEqual(answer.checks, ["availableRam", "homeSpace"]);
  assert.equal(
    answer.text,
    "Available RAM 3.5 GiB\n\nHome drive available 11.0 GiB",
  );
  assert.deepEqual(f.events, [
    "/proc/meminfo",
    "statfs",
    "/proc/meminfo",
    "statfs",
  ]);
  assert.equal((await f.finish("What time is it?")).text, "Local time 07:04");
  assert.deepEqual(readings("Show available memory and free RAM"), [
    "availableRam",
  ]);
  assert.equal(topics.includes("availableRam"), false);
});
test("an out-of-order second reading waits for the first, including on the final turn", async () => {
  const jobs = [],
    values = [];
  const cues = new Cues(
    (topic, signal) =>
      new Promise((resolve) => jobs.push({ topic, signal, resolve })),
  );
  const phrase = "Check the battery and the local time";
  const p = cues.read(phrase, (value) => values.push(value));
  jobs[1].resolve("Local time 12:34");
  await turn();
  assert.deepEqual(values, []);
  jobs[0].resolve("Battery 51%, discharging.");
  await p;
  assert.deepEqual(values, ["Battery 51% · Local time 12:34"]);
  const f = fixture();
  const inspect = f.machine.inspect;
  f.machine.inspect = async (...args) => {
    await turn();
    return inspect(...args);
  };
  const result = await f.finish(phrase);
  assert.deepEqual(result.checks, ["battery", "localTime"]);
  assert.match(result.text, /^Battery 65%[\s\S]*Local time 07:04$/);
});
test("revised or withdrawn speech discards pending reads and never carries old values forward", async () => {
  const pending = [],
    values = [];
  const cues = new Cues(
    (key, signal) =>
      new Promise((resolve) => pending.push({ key, signal, resolve })),
  );
  const phrase = "Check the free memory and the local time";
  const p = cues.read(phrase, (value) => values.push(value));
  await cues.read(phrase + ", no, wait", (value) => values.push(value));
  for (const [i, job] of pending.entries()) {
    assert.ok(job.signal.aborted);
    job.resolve(i ? "Local time 06:00" : "Available RAM 4.0 GiB");
  }
  await p;
  assert.deepEqual(values, []);
  const f = fixture();
  for (const [raw, expected] of [
    ["Check the battery, no, show available RAM.", "availableRam"],
    [
      "Show the local time, actually check the free space on my home drive.",
      "homeSpace",
    ],
    ["Check available RAM, no, check the battery.", "battery"],
    ["Check home storage, actually show the local time.", "localTime"],
  ]) {
    const text = revised(raw);
    assert.deepEqual(f.route(text).topics, [expected], raw + " => " + text);
  }
  assert.equal(revised("Check available RAM, no, stop."), "Stop");
  assert.equal(revised("Check the local time, no, open Chrome."), "Pause");
  assert.equal(
    progressTopic("Check my available RAM and then don't"),
    undefined,
  );
  assert.equal(progressTopic("Check home storage and actually"), undefined);
  assert.deepEqual(f.events, []);
});
test("missing and malformed measurements fail closed, including abort after the job starts", async () => {
  for (const invalid of [
    "MemTotal: 0 kB\nMemAvailable: 0 kB",
    "MemFree: 938 kB",
    "MemAvailable: 999 kB\nMemTotal: 8 kB",
  ]) {
    const f = fixture({ readFile: () => invalid });
    await f.cue.read("Check available memory", () =>
      assert.fail("invalid memory"),
    );
    assert.equal(
      (await f.finish("Check available RAM")).text,
      "Check unavailable here.",
    );
  }
  for (const disk of [
    { bavail: 8n, bsize: 1n, blocks: 4n },
    { bavail: -1n, bsize: 1n, blocks: 8n },
    { bavail: 1n, bsize: 10n ** 21n, blocks: 8n },
  ]) {
    const f = fixture({ disk: () => disk });
    assert.equal(
      (await f.finish("Show home storage")).text,
      "Check unavailable here.",
    );
  }
  const f = fixture({ clock: () => new Date(NaN) });
  assert.equal(
    (await f.finish("What time is it?")).text,
    "Check unavailable here.",
  );
  assert.equal(preview("localTime", "Local time 24:01"), undefined);
  assert.equal(
    preview("availableRam", "Available RAM 3.4 GiB. SECRET"),
    undefined,
  );
  assert.equal(preview("homeSpace", "Available RAM 2.5 GiB"), undefined);
  const abort = new AbortController();
  const job = f.finish(
    "Check available memory and the local time",
    abort.signal,
  );
  abort.abort();
  await assert.rejects(job, { name: "AbortError" });
});
test("new grammar excludes root disk, unrelated clocks, private text, imperatives and triples", () => {
  for (const text of [
    "What is RAM?",
    "What is time?",
    "What time does the store close?",
    "What time is it in Tokyo?",
    "Show the RAM clock",
    "How much RAM was installed?",
    "Read storage from my mail",
    "Check the root disk space",
    "Check free disk space",
    "How much disk space is left?",
    "Check the time and open Chrome",
    "Type check available RAM and home storage",
    "Check available RAM if I ask",
    "Check available RAM and then check the battery and home storage",
    "Check available RAM and then never mind",
    "Don't show the current time",
    "Check available RAM\n",
    "Check free RAM on this page",
    "Check the CPU usage",
    "Show default browser",
  ])
    assert.equal(voiceRead(text), undefined, text);
  const f = fixture();
  assert.equal(f.route("Check free disk space").intent.kind, "disk");
  assert.equal(f.route("Show root disk space").intent.kind, "disk");
  assert.equal(
    f
      .route("Check available RAM", { step: { action: "type", text: "hi" } })
      ?.topics?.includes("availableRam") || false,
    false,
  );
  assert.equal(
    f
      .route("Check available RAM", { voice: false })
      ?.topics?.includes("availableRam") || false,
    false,
  );
  assert.equal(
    appAndRead("Open Chrome and then check the current time"),
    false,
  );
  assert.equal(
    appAndRead("Open Chrome and then check available memory"),
    false,
  );
  assert.equal(appAndRead("Open Chrome and then show the battery"), true);
});

test("an effect cannot be unblocked by any new status reading", () => {
  const f = fixture();
  for (const text of [
    "Open Chrome and then show my home storage",
    "Open Chrome and then check free memory now",
    "Open Chrome and then check home storage",
    "Open Chrome then how much free RAM do I have",
    "Open Chrome and then check available RAM and battery",
    "Show my home storage and open Chrome",
  ]) {
    const r = f.route(text);
    assert.ok(
      !["app", "sequence", "proposal", "apply", "reviewAgain"].includes(
        r?.type,
      ),
      text + " " + r?.type,
    );
  }
  for (const text of [
    "Open Chrome and check available RAM",
    "Open Chrome and show the battery",
  ]) {
    assert.equal(f.route(text).type, "sequence", text);
  }
  assert.ok(!f.events.length);
});

test("bar shows local values without submitting an action", async () => {
  const f = fixture(),
    view = [];
  const speech = { ...require("../../app/speech") };
  require("../live/speech-speed").install(speech);
  const bar = new speech.Speech(
    () => {},
    () => assert.fail("no submission"),
    undefined,
    16000,
  );
  bar.gate = new (require("../live/voice").ForegroundGate)();
  bar.useLocalTranscription(
    () => assert.fail("no decoder"),
    (text) => view.push(text),
  );
  bar.cues = f.cue;
  bar.active = true;
  bar.onPartial("Show available memory and the current time");
  await turn();
  assert.match(
    view.at(-1),
    /^Available RAM 3\.5 GiB · Local time 07:04 · Show available memory/,
  );
  assert.deepEqual(f.events, ["/proc/meminfo", "clock"]);
  bar.reset();
});

test("Live displays a transient pair and routes only the corrected final read", async (t) => {
  const f = fixture(),
    submitted = [];
  const { Session } = require("../live/session");
  class Silent {
    active = false;
    start() {
      this.active = true;
    }
    stop() {
      this.active = false;
    }
  }
  const session = new Session({
    voice: Silent,
    emit: () => {},
    panel: { isFocused: () => false },
    classify: (text, spoken) => f.route(text, { voice: spoken, live: true }),
    models: { stop() {} },
    actions: {
      busy: () => false,
      onState: () => () => {},
      async discuss(text, spoken, signal, emit) {
        assert.equal(spoken, true);
        submitted.push(text);
        const result = await f.finish(text, signal);
        emit("end", result);
        return true;
      },
    },
  });
  t.after(() => session.dispose());
  session.listen(true);
  session.hear({ type: "speech-start" });
  const before = session.state.transcript;
  const pair = "Show my available RAM and home storage";
  await f.cue.read(pair, (reading) =>
    session.hear({ type: "speech-progress", text: pair, reading }),
  );
  assert.match(
    session.state.status,
    /Available RAM 3\.5 GiB · Home drive available 11\.0 GiB/,
  );
  assert.equal(session.state.transcript, before);
  assert.equal(session.state.result, "");
  assert.deepEqual(submitted, []);
  const corrected = revised(
    "Show my available RAM and home storage, actually show the current time.",
  );
  assert.match(corrected, /^show the current time$/i);
  await session.hear({ type: "transcript", text: corrected });
  assert.deepEqual(submitted, [corrected]);
  assert.equal(session.state.result, "Local time 07:04");
  assert.deepEqual(f.events, ["/proc/meminfo", "statfs", "clock"]);
});

test("Talk can show a first scalar at the early pause while waiting for a second spoken clause", async () => {
  const f = fixture(),
    view = [],
    sent = [];
  const speech = { ...require("../../app/speech") };
  require("../live/speech-speed").install(speech);
  const b = new speech.Speech(
    () => {},
    (_a, p) => sent.push(p),
    undefined,
    16000,
  );
  b.gate = f.task.voiceGate(() => true);
  b.gate.push = b.gate.continuing = (buf) => buf[0] === 1;
  let words = "What time is it?";
  b.useLocalTranscription(
    async () => words,
    (text) => view.push(text),
    () => true,
  );
  b.cues = f.cue;
  const feed = (n, speaking = false) => {
    while (n--) b.push(Buffer.alloc(640, speaking ? 1 : 0));
  };
  feed(20, true);
  feed(8);
  await turn();
  assert.equal(sent.length, 0);
  assert.match(view.at(-1), /Local time 07:04/);
  const earlier = b.pending;
  feed(4);
  assert(!earlier.controller.signal.aborted);
  words = "What time is it and show available RAM";
  feed(12, true);
  feed(8);
  await turn();
  assert(earlier.controller.signal.aborted);
  assert.equal(sent.length, 0);
  assert.match(view.at(-1), /^Local time 07:04 · Available RAM 3.5 GiB · /);
  feed(8);
  assert.equal(sent.length, 0);
  feed(1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, words);
  assert.deepEqual(voiceRead(words), ["localTime", "availableRam"]);
});
test("a late provisional result cannot outlive a new speech fragment", async () => {
  const f = fixture(),
    view = [];
  const speech = { ...require("../../app/speech") };
  require("../live/speech-speed").install(speech);
  const b = new speech.Speech(
    () => {},
    () => assert.fail("unfinished request"),
    undefined,
    16000,
  );
  b.gate = f.task.voiceGate(() => true);
  b.gate.push = b.gate.continuing = (buf) => buf[0] === 1;
  b.useLocalTranscription(
    async () => "Check available RAM",
    (text) => view.push(text),
    () => true,
  );
  let resolve, permission;
  b.cues = new Cues((topic, signal) => {
    permission = signal;
    return new Promise((r) => {
      resolve = r;
    });
  });
  for (let i = 0; i < 20; i++) b.push(Buffer.alloc(640, 1));
  for (let i = 0; i < 9; i++) b.push(Buffer.alloc(640));
  await turn();
  assert.equal(permission.aborted, false);
  b.push(Buffer.alloc(640, 1));
  assert(permission.aborted);
  resolve("Available RAM 9.0 GiB");
  await turn();
  assert.equal(
    view.some((x) => x.includes("9.0 GiB")),
    false,
  );
  b.reset();
});
test("a complete local reading or pair can replace another, never an action chain", () => {
  for (const [raw, corrected] of [
    [
      "Check the battery, actually show available RAM and home storage.",
      "show available RAM and home storage",
    ],
    [
      "Check available RAM and show home storage, actually show the current time.",
      "show the current time",
    ],
    [
      "Check the battery and show the current time. No, show available memory and check my home storage.",
      "show available memory and check my home storage",
    ],
    [
      "Actually, show home storage and the time.",
      "show home storage and the time",
    ],
  ]) {
    assert.equal(revised(raw), corrected, raw);
    assert.deepEqual(voiceRead(revised(raw)), voiceRead(corrected));
    assert.equal(quietBlocks(raw, true), 17);
  }
  for (const raw of [
    "Check the battery and show available RAM, no, open Calculator.",
    "Open Chrome and check the battery, actually show RAM and home storage.",
    "Open Chrome and check the battery, actually show available RAM and home storage.",
    "Check the battery and show home storage, actually click Privacy.",
    "Check the time and show the battery, actually show my free RAM only if charging.",
    "Check the battery, actually show available RAM and open Calculator.",
  ])
    assert.equal(revised(raw), "Pause", raw);
  assert.equal(
    revised("Check the battery and show available RAM, no, stop."),
    "Stop",
  );
  const dictated =
    "Type check the battery and show the time, no, show home storage.";
  assert.equal(revised(dictated), dictated);
});

test("Talk removes a provisional pair on renewed speech, then displays only the corrected result", async () => {
  const f = fixture(),
    view = [],
    submitted = [];
  const speech = { ...require("../../app/speech") };
  require("../live/speech-speed").install(speech);
  const bar = new speech.Speech(
    () => {},
    (audio, pending) => submitted.push({ audio, pending }),
    undefined,
    16000,
  );
  bar.gate = f.task.voiceGate(() => true);
  bar.gate.push = bar.gate.continuing = (buf) => buf[0] === 1;
  let text = "Check the battery and show the time";
  bar.useLocalTranscription(
    async () => text,
    (value) => view.push(value),
    () => true,
  );
  bar.cues = f.cue;
  const feed = (n, speech = 0) => {
    while (n--) bar.push(Buffer.alloc(640, speech));
  };
  feed(16, 1);
  feed(12);
  await turn();
  assert.match(view.at(-1), /^Battery 65% · Local time 07:04/);
  assert.equal(submitted.length, 0);
  const earlier = bar.pending;
  text += ", no, check my available RAM and home storage.";
  feed(1, 1);
  assert.equal(earlier.controller.signal.aborted, true);
  assert.equal(view.at(-1), "");
  feed(11, 1);
  feed(10);
  await turn();
  assert.equal(submitted.length, 0);
  assert.equal(
    view.at(-1),
    "Available RAM 3.5 GiB · Home drive available 11.0 GiB · check my available RAM and home storage",
  );
  feed(7);
  assert.equal(submitted.length, 1);
  const { audio, pending } = submitted[0];
  const final = await bar.transcript(audio, pending.controller.signal, pending);
  assert.equal(final, "check my available RAM and home storage");
  assert.deepEqual((await f.finish(final)).checks, [
    "availableRam",
    "homeSpace",
  ]);
});
test("explicit Live review keeps the selected scalar topics even when the spoken flag is cleared", async () => {
  const f = fixture();
  for (const [input, answer] of [
    ["Check available RAM", "Available RAM 3.5 GiB"],
    [
      "What time is it and show available memory",
      "Local time 07:04\n\nAvailable RAM 3.5 GiB",
    ],
  ]) {
    const route = f.route(input, { speech: false, visual: true });
    assert.equal(route.type, "check");
    const out = await f.task.handle(route, {
      input,
      voice: false,
      signal: new AbortController().signal,
    });
    assert.equal(out.text, answer);
  }
  assert.deepEqual(f.events, ["/proc/meminfo", "clock", "/proc/meminfo"]);
});
