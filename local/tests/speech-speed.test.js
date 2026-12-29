"use strict";
// All audio frames are inert markers. No microphones, account, actions,
// network, display, or actual machine readings are used by this test.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: turn } = require("node:timers/promises");
const { PassThrough } = require("node:stream");
const { EventEmitter } = require("node:events");
const {
  Cues,
  query,
  preview,
  progressTopic,
  provisional,
} = require("../live/voice-cues");
const { Voice, ForegroundGate } = require("../live/voice");
const {
  policy,
  install,
  quietBlocks,
  revised,
} = require("../live/speech-speed");
const { Session } = require("../live/session");
const base = require("../../app/speech");
const speech = { ...base };
install(speech);

test("a local phrase can only name one of four fixed live readings", () => {
  for (const [input, topic] of [
    ["Check the battery.", "battery"],
    ["Can you please check the current screen brightness?", "display"],
    ["Check my volume.", "audio"],
    ["Which workspace am I on?", "workspaces"],
    ["What is my display resolution?", "display"],
    ["Show the refresh rate", "display"],
  ]) {
    assert.equal(query(input), topic, input);
  }
  for (const t of [
    null,
    ["check battery"],
    "battery",
    "show battery; whoami",
    "Don't show the volume",
    "read my screen",
    "what is my email",
    "show my battery and launch chrome",
    "Check the battery\n",
    "show my battery unless it is low",
    "set the volume",
    "check battery status for John",
  ])
    assert.equal(query(t), undefined, t);
  assert.equal(progressTopic("Check the battery and then show the"), "battery");
  assert.equal(progressTopic("Check the battery and show the volume"), "audio");
  assert.equal(progressTopic("Check the battery and then don't"), undefined);
  assert.equal(
    progressTopic("Check the battery, actually show the"),
    undefined,
  );
  assert.equal(provisional("Check the map."), "Check the…");
  assert.equal(provisional("This"), undefined);
  assert.equal(provisional("Look\nat this."), undefined);
});
test("interim results have fixed output fields only", () => {
  assert.equal(
    preview("battery", "Battery 45%, discharging. Extra!"),
    "Battery 45%",
  );
  assert.equal(preview("audio", "Output volume 67% (muted)."), "67% (muted)");
  assert.equal(
    preview("workspaces", "Active workspace 3. Numbered workspaces: 2, 3"),
    "Active workspace 3",
  );
  assert.equal(
    preview("display", "1000×900 at 60 Hz, 1× scale. Built-in brightness 77%."),
    "1000×900 at 60 Hz · 77% brightness",
  );
  assert.equal(
    preview("display", "800×400 at 60 Hz. 1200×960 at 60 Hz."),
    undefined,
  );
  assert.equal(preview("display", "unverified"), undefined);
  assert.equal(preview("terminal", "anything"), undefined);
});
test("replaced and stopped previews cannot appear even with identical words", async () => {
  const reads = [],
    done = [];
  const cues = new Cues(
    (topic, signal) =>
      new Promise((resolve) => reads.push({ resolve, signal, topic })),
  );
  const first = cues.read("Check the battery", (v) => done.push(v));
  const next = cues.read("Check the battery", (v) => done.push(v));
  assert.ok(reads[0].signal.aborted);
  reads[1].resolve("Battery 36%.");
  reads[0].resolve("Battery 37%.");
  await Promise.all([first, next]);
  assert.deepEqual(done, ["Battery 36%"]);
  const third = cues.read("Check the battery", (v) => done.push(v));
  cues.clear();
  reads[2].resolve("Battery 99%.");
  await third;
  await cues.read("Launch the terminal", () => assert.fail("must not notify"));
  assert.deepEqual(done, ["Battery 36%"]);
  assert.equal(reads.length, 3);
});
test("only recognized complete phrases shorten silence", () => {
  assert.equal(policy("open Google Chrome."), "launch");
  assert.equal(policy("scroll up"), "direction");
  assert.equal(policy("click Privacy instead"), "review");
  assert.equal(quietBlocks("set the volume to 50%", true), 11);
  assert.equal(quietBlocks("Check the battery", false), 8);
  assert.equal(quietBlocks("Check the battery", true), 17);
  assert.equal(quietBlocks("Open Google Chrome", true), 18);
  assert.equal(quietBlocks("open sky, stop listening", true), 6);
  for (const q of [
    "please",
    "click on the",
    "open Chrome and",
    "open Chrome unless",
    "what is",
    "open Chrome on workspace two",
    "so I want",
    "type Stop",
    "stopwatch",
    "open Chrome\n",
    "click Back on behalf of Joe",
  ]) {
    assert.equal(quietBlocks(q, true), 20, q);
  }
});
test("read-only corrections replace obsolete facts and never convert a suffix into authority", () => {
  for (const q of [
    "Check the battery, actually, show the display resolution.",
    "Check the battery. Actually show the display resolution",
    "Actually, show the display resolution",
    "Open Google Chrome, no, show the display resolution.",
  ])
    assert.equal(revised(q), "show the display resolution", q);
  for (const q of [
    "Stop now",
    "Open Sky, Stop!",
    "Opensky, cancel that.",
    "Open Google Chrome. No, stop.",
    "Open Chrome, actually never mind",
    "Open Chrome, wait",
    "No, stop.",
  ])
    assert.equal(revised(q), "Stop", q);
  for (const q of [
    "So.",
    "Top",
    "Shop",
    "Open Chrome, no open my tax document",
    "Check my volume, actually press enter",
  ])
    assert.equal(revised(q), "Pause", q);
  for (const q of [
    "Type no, stop",
    "search for a shop",
    "I mean no",
    "type open chrome no stop",
    "Send the words 'never mind'",
    "Cancel my subscription",
    "Click Settings then click Help",
    "No, click Privacy instead.",
  ])
    assert.equal(revised(q), q, q);
});
function encoded(voiced) {
  return Buffer.alloc(640, voiced ? 1 : 0);
}
function gate() {
  const g = new ForegroundGate();
  g.push = g.continuing = (b) => b[0] === 1;
  return g;
}
function bar(recognize, fast = true) {
  const partial = [],
    submitted = [];
  const b = new speech.Speech(
    () => {},
    (audio, pending) => submitted.push({ audio, pending }),
    undefined,
    16000,
  );
  if (fast) b.gate = gate();
  b.useLocalTranscription(
    recognize,
    (v) => partial.push(v),
    () => true,
  );
  return {
    b,
    partial,
    submitted,
    feed(n, v = true) {
      for (let i = 0; i < n; i++) b.push(encoded(v));
    },
  };
}
test("bar adaptation is idempotent and scoped to the local gated microphone", async () => {
  const C = speech.Speech;
  install(speech);
  assert.equal(C, speech.Speech);
  assert.notEqual(speech.Speech, base.Speech);
  const h = bar(async () => "So.", false);
  assert.equal(h.b.fast, false);
  assert.equal(await h.b.transcript("", new AbortController().signal), "So.");
});
test("a pending launch retreats on continued speech, including a short interruption", async () => {
  let text = "Open Google Chrome";
  const h = bar(async () => text);
  h.feed(8);
  h.feed(12, false);
  await turn();
  assert.equal(h.submitted.length, 0);
  const old = h.b.pending;
  h.feed(4);
  assert.ok(old.controller.signal.aborted);
  text = "Open Google Chrome, no, stop.";
  h.feed(7, false);
  await turn();
  assert.equal(h.submitted.length, 1);
  const { pending, audio } = h.submitted[0];
  assert.equal(
    await h.b.transcript(audio, pending.controller.signal, pending),
    "Stop",
  );
});
test("a one-shot launch needs the entire window and a foreground voice", async () => {
  const h = bar(async () => "Open Google Chrome");
  h.feed(9, false);
  assert.equal(h.b.active, false);
  h.feed(10);
  h.feed(17, false);
  await turn();
  assert.equal(h.submitted.length, 0);
  h.feed(1, false);
  assert.equal(h.submitted.length, 1);
  assert.equal(h.b.active, false);
});
test("partial actions stay provisional and are aborted on bar reset", async () => {
  let send, signal;
  const h = bar(
    (_, s) =>
      new Promise((resolve) => {
        send = resolve;
        signal = s;
      }),
  );
  h.feed(38);
  assert.ok(send);
  h.b.reset();
  assert.ok(signal.aborted);
  send("Click Settings");
  await turn();
  assert.deepEqual(h.submitted, []);
  assert.deepEqual(h.partial, []);
});
function fixture(
  t,
  {
    inspect = async () => "Battery 41%.",
    decode = async () => "Check the battery",
  } = {},
) {
  const events = [],
    states = [],
    mics = [],
    dispatched = [],
    requests = [],
    reads = [];
  let voice;
  class Mock extends Voice {
    constructor(emit) {
      super(
        (e) => {
          events.push(e);
          emit(e);
        },
        {
          spawnProcess() {
            const m = Object.assign(new EventEmitter(), {
              stdout: new PassThrough(),
              kill() {
                this.killed = true;
                this.emit("close");
              },
            });
            mics.push(m);
            return m;
          },
          request() {
            throw Error("no network");
          },
        },
      );
      voice = this;
    }
    start(options) {
      super.start(options);
      this.session.gate = gate();
      if (this.session.cues)
        this.session.cues = new Cues((topic, signal) => {
          reads.push({ topic, signal });
          return inspect(topic, signal);
        });
    }
    async decode(s, pcm, signal) {
      const request = { size: pcm.length / 640, signal };
      requests.push(request);
      return decode(request, requests.length);
    }
  }
  const session = new Session({
    voice: Mock,
    emit: (state) => states.push(state),
    panel: { isFocused: () => false },
    actions: { busy: () => false, cancel() {}, onState: () => () => {} },
    models: { stop() {} },
    asks: () => true,
  });
  session.redirect = (phrase, spoken) => dispatched.push({ phrase, spoken });
  t.after(() => session.dispose());
  return {
    session,
    states,
    events,
    voice,
    dispatched,
    requests,
    reads,
    mics,
    feed(n, v = true) {
      const frame = encoded(v);
      mics.at(-1).stdout.write(Buffer.concat(Array(n).fill(frame)));
    },
  };
}
test("Talk shows a reading during uninterrupted speech and allows a later correction", async (t) => {
  let text = "Check the battery";
  const f = fixture(t, { decode: async () => text });
  f.session.listen(true);
  f.feed(24);
  await turn();
  assert.equal(f.states.at(-1).conversation, true);
  assert.match(f.states.at(-1).status, /Battery 41%/);
  assert.equal(f.states.at(-1).transcript, undefined);
  assert.deepEqual(f.dispatched, []);
  f.feed(10, false);
  await turn();
  assert.deepEqual(f.dispatched, []);
  const pending = f.requests.at(-1);
  text = "Check the battery, actually show the display resolution";
  f.feed(10);
  assert.ok(pending.signal.aborted);
  f.feed(17, false);
  await turn();
  assert.deepEqual(f.dispatched, [
    { phrase: "show the display resolution", spoken: true },
  ]);
  assert.equal(f.voice.active, true);
  f.session.listen(true);
  assert.equal(f.mics.length, 1);
  assert.ok(f.mics[0].killed);
  assert.equal(f.states.at(-1).conversation, false);
});
test("silence preview can deliver a fast status without a premature commitment", async (t) => {
  const f = fixture(t);
  f.session.listen(true);
  f.feed(9);
  f.feed(6, false);
  await turn();
  assert.equal(f.reads.length, 1);
  assert.equal(f.states.at(-1).status, "Battery 41% · Check the battery");
  assert.deepEqual(f.dispatched, []);
  f.feed(11, false);
  await turn();
  assert.equal(f.dispatched.length, 1);
});
test("one request has no stream and no automatic reactivation", async (t) => {
  const f = fixture(t);
  f.session.listen();
  f.feed(65);
  await turn();
  assert.equal(f.requests.length, 0);
  f.feed(12, false);
  await turn();
  f.feed(40);
  assert.equal(f.requests.length, 1);
  assert.equal(f.reads.length, 0);
  assert.equal(f.voice.active, false);
  assert.equal(f.dispatched.length, 1);
  assert.equal(
    f.events.some((e) => e.type === "speech-progress"),
    false,
  );
});
test("the same words after restart cannot inherit an obsolete reading", async (t) => {
  let old;
  const f = fixture(t, {
    inspect: () => new Promise((resolve) => (old = resolve)),
  });
  f.session.listen(true);
  f.feed(29);
  await turn();
  assert.ok(old);
  f.session.mute();
  assert.ok(f.reads[0].signal.aborted);
  f.session.listen(true);
  f.feed(2);
  const before = f.states.length;
  old("Battery 99%.");
  await turn();
  assert.equal(f.states.length, before);
  assert.equal(
    f.events.some((e) => e.reading),
    false,
  );
  assert.deepEqual(f.dispatched, []);
});
test("a final Stop has priority over in-flight speculative speech", async (t) => {
  let late;
  const f = fixture(t, {
    decode: async (_, n) =>
      n === 1 ? new Promise((resolve) => (late = resolve)) : "Stop listening",
  });
  f.session.listen(true);
  f.feed(80);
  assert.equal(f.requests.length, 1);
  f.feed(6, false);
  await turn();
  assert.ok(f.requests[0].signal.aborted);
  assert.equal(f.voice.active, false);
  assert.ok(f.mics[0].killed);
  const before = f.states.length;
  late("Click the first button");
  f.feed(16);
  await turn();
  assert.equal(f.states.length, before);
  assert.deepEqual(f.dispatched, []);
});
test("a command in an interim hypothesis can never start desktop, planning or cloud work", async (t) => {
  const f = fixture(t, { decode: async () => "Click Settings" });
  f.session.listen(true);
  for (let i = 0; i < 16; i++) {
    f.feed(20);
    await turn();
  }
  assert.ok(f.requests.length > 0 && f.requests.length <= 10);
  assert.deepEqual(f.reads, []);
  assert.equal(f.dispatched.length, 0);
  assert.equal(f.session.state.review, null);
  assert.equal(f.session.state.thinking, false);
  f.session.mute();
  assert.ok(f.mics[0].killed);
});

test("polite interruptions and compound corrections remain local", () => {
  for (const t of [
    "Please stop",
    "Stop, please.",
    "Please cancel that",
    "Stop Stop",
    "stop that",
    "Opensky, stop listening please",
  ])
    assert.equal(revised(t), "Stop", t);
  assert.equal(revised("Pause, please."), "Pause");
  for (const t of [
    "Show the display resolution, no actually check the volume",
    "No, actually check the volume",
  ])
    assert.equal(revised(t), "check the volume", t);
});
test("retry has bounded input and never promotes an alternate to a click or launch", async () => {
  const { retry } = require("../live/second-listen");
  const pcm = encoded(true);
  const sound = Buffer.concat(Array(18).fill(pcm));
  const controller = new AbortController();
  let calls = 0;
  const check = (raw, next, clip = sound) =>
    retry(
      raw,
      clip,
      (alt, signal) => {
        assert.ok(alt.length > sound.length);
        assert.equal(signal.aborted, false);
        calls++;
        return next;
      },
      controller.signal,
    );
  assert.equal(
    await check("Check pneumotomy", "Check the battery."),
    "Check the battery.",
  );
  assert.equal(
    await check("How much bottom is left", "How much battery is left"),
    "How much battery is left",
  );
  assert.equal(await check("Son now", "Stop now"), "Stop");
  for (const alt of [
    "Open Chrome",
    "Click Privacy",
    "Send it",
    "Stop",
    "Show my volume",
    "Check my battery and open Chrome",
  ])
    assert.equal(await check("Check pneumotomy", alt), "Check pneumotomy", alt);
  assert.equal(await check("Top", "Check the battery"), "Top");
  const n = calls;
  for (const raw of [
    "Check the battery",
    "Open Chrome",
    "So what now",
    "do not stop",
    "Don't check battery",
    "Check my email",
    "Check the file",
    "Cancel",
    "Stop",
    "Check if muted",
    "Check battery and show it",
    "Type check the volume",
  ])
    assert.equal(await check(raw, "Stop"), raw, raw);
  assert.equal(
    await check("Check etc", "Check my volume", Buffer.alloc(151 * 640)),
    "Check etc",
  );
  controller.abort();
  assert.equal(await check("Check etc", "Check my volume"), "Check etc");
  assert.equal(calls, n);
});
test("an interrupted second pass loses to a new instruction", async () => {
  const { retry } = require("../live/second-listen");
  const ctl = new AbortController();
  let done;
  const result = retry(
    "Check etc",
    Buffer.alloc(60 * 640),
    () => new Promise((resolve) => (done = resolve)),
    ctl.signal,
  );
  ctl.abort();
  done("Check the volume");
  assert.equal(await result, "Check etc");
});
test("bar retries unclear complete facts only on the final pass", async () => {
  let runs = 0;
  const h = bar(async () =>
    ++runs === 1 ? "Check pneumotomy" : "Check the battery",
  );
  h.feed(10);
  h.feed(6, false);
  await turn();
  assert.equal(runs, 2);
  h.feed(2, false);
  await turn();
  assert.equal(h.submitted.length, 1);
  assert.equal(h.submitted[0].pending.text, "Check the battery");
});

test("a complete correction yields at most a single reviewed step", () => {
  const { replacement } = require("../live/voice-revision");
  for (const [phrase, want] of [
    ["Click Settings, no, Privacy instead.", "Click Privacy"],
    [
      "Click the blue button. Actually click the green button",
      "Click the green button",
    ],
    ["Open Chrome, no open Firefox", "Open Firefox"],
    ["Set volume to 60 percent, sorry, 25 percent", "Set volume to 25%"],
    ["Set brightness to 60%, I meant 80 percent", "Set brightness to 80%"],
  ]) {
    assert.equal(replacement(phrase)?.command, want, phrase);
    assert.equal(revised(phrase), phrase);
    assert.equal(policy(phrase), "review");
  }
  for (const phrase of [
    "Open Chrome no open a folder",
    "Click Settings, no actually approve",
    "Click Settings, sorry then click Save",
    "Type Click Settings, no, Privacy instead",
    "Open my email, actually send a message",
    "Click Help and Home, actually click Privacy",
    "Set volume to 50%, no 200%",
    "Set volume to 50%, no set brightness to 15%",
    "Set brightness to 40%, no 5%",
  ])
    assert.equal(replacement(phrase), undefined, phrase);
});
test("terminal stop phrases pause or stop instead of reaching the action planner", () => {
  for (const q of [
    "Press Tab. Actually, stop.",
    "Click the blue button, no stop",
    "Open a browser, no stop",
    "Check the volume. Stop listening.",
    "Okay, stop",
    "Stop it.",
    "Would you stop listening?",
  ])
    assert.equal(revised(q), "Stop", q);
  for (const q of [
    "Click Stop",
    "Click the Stop button",
    "Type press Tab. Actually, stop.",
    "Type stop please",
    "Search for stop",
  ])
    assert.equal(revised(q), q, q);
});
test("typed takeover discards even a delayed ASR stop", async (t) => {
  for (const stale of ["Open Google Chrome", "Stop"]) {
    let done;
    const f = fixture(t, {
      decode: () => new Promise((resolve) => (done = resolve)),
    });
    f.session.listen(true);
    f.feed(9);
    f.feed(20, false);
    await turn();
    assert.equal(f.session.state.mic, "transcribing");
    let requested = 0;
    f.session.actions.muteBar = () => requested++;
    Session.prototype.redirect.call(f.session, "Open the calculator", false);
    assert.equal(requested, 1);
    assert.equal(f.voice.active, false);
    const fresh = f.session.state.review;
    assert.equal(fresh.command, "Open the calculator");
    done(stale);
    await turn();
    assert.equal(f.session.state.review, fresh);
    assert.deepEqual(f.dispatched, []);
  }
});
test("the second pass cannot override an existing diagnostic or use an old clue to launch", async () => {
  const { retry } = require("../live/second-listen");
  const ctl = new AbortController(),
    pcm = Buffer.alloc(54 * 640);
  let calls = 0;
  const again = async () => {
    calls++;
    return "Check the volume";
  };
  for (const q of [
    "What is my default shell?",
    "What is today's CPU usage?",
    "Check the battery",
    "Check my display",
  ])
    assert.equal(await retry(q, pcm, again, ctl.signal), q, q);
  assert.equal(calls, 0);
  assert.equal(
    await retry("Unrecognized", pcm, again, ctl.signal, "Check the…"),
    "Unrecognized",
  );
  assert.equal(
    await retry("Unrecognized", pcm, again, ctl.signal, "Check the"),
    "Check the volume",
  );
  assert.equal(
    await retry(
      "Unrecognized",
      pcm,
      async () => "Open Chrome",
      ctl.signal,
      "Check the",
    ),
    "Unrecognized",
  );
  assert.equal(
    await retry("Unrecognized", pcm, again, ctl.signal, "Check the file"),
    "Unrecognized",
  );
});

test("retractions hold the original rather than muting a mid-sentence correction", async () => {
  for (const q of [
    "Click Settings, no.",
    "No",
    "Actually",
    "Set volume to 40%, I meant",
    "Open Google Chrome, sorry",
  ]) {
    assert.equal(quietBlocks(q, true), 32, q);
    assert.notEqual(revised(q), "Stop");
  }
  for (const q of [
    "Click Privacy instead",
    "Click No",
    "Click Stop",
    "No, click privacy instead",
    "Click Settings no click Privacy instead",
  ])
    assert.notEqual(quietBlocks(q, true), 32, q);
  const { after } = require("../live/voice-revision");
  assert.equal(
    after("Click Settings", "No, click privacy instead").command,
    "Click privacy",
  );
  assert.equal(after("Click Settings", "Go ahead"), undefined);
  let text = "Click settings, no.";
  const h = bar(async () => text);
  h.feed(9);
  h.feed(18, false);
  await turn();
  assert.equal(h.submitted.length, 0);
  h.feed(6);
  text = "Click Settings, no, Click Privacy instead";
  h.feed(16, false);
  await turn();
  assert.equal(h.submitted.length, 1);
  assert.equal(h.submitted[0].pending.text, text);
});
test("Live revokes the first review on hearing and proposes only the corrected named button", async (t) => {
  const f = fixture(t);
  f.session.redirect = Session.prototype.redirect.bind(f.session);
  f.session.listen(true);
  f.session.preview("Click Settings");
  const old = f.session.state.review;
  f.session.hear({ type: "speech-start" });
  assert.equal(f.session.state.review, null);
  f.session.hear({ type: "transcript", text: "No, click Privacy instead" });
  const next = f.session.state.review;
  assert.equal(next.command, "Click Privacy");
  assert.notEqual(next.id, old.id);
  await f.session.confirm(old.id);
  assert.equal(f.session.state.review, next);
});

test("a correction right after a command that was already done names the new one", async (t) => {
  const f = fixture(t);
  const ran = [];
  f.session.asks = () => false;
  f.session.actions.run = async (command) => void ran.push(command);
  f.session.redirect = Session.prototype.redirect.bind(f.session);
  f.session.listen(true);
  f.session.preview("Click Settings");
  f.session.hear({ type: "speech-start" });
  f.session.hear({ type: "transcript", text: "No, click Privacy instead" });
  assert.deepEqual(ran, ["Click Settings", "Click Privacy"]);
});

test("while speaking only independent reads and static launcher checks can get ahead", async () => {
  const { readings } = require("../live/voice-cues");
  const pair = "Check my battery and then show the display resolution.";
  assert.deepEqual(readings(pair), ["battery", "display"]);
  assert.equal(policy(pair), "read");
  assert.deepEqual(readings("Check my battery and volume."), [
    "battery",
    "audio",
  ]);
  assert.deepEqual(readings("Show brightness and resolution."), ["display"]);
  for (const x of [
    "Open Chrome and check the battery",
    "Check volume then mute the speakers",
    "Check battery and then actually show brightness",
    "Check my battery and then show volume if low",
    "Check battery and show volume and show resolution",
    "Type check battery and show the display resolution",
  ])
    assert.equal(readings(x), undefined, x);
  const reads = [],
    updates = [];
  const c = new Cues(
    async (t) => {
      reads.push(t);
      return "Battery 48%.";
    },
    () => {
      reads.push("inventory");
      return [
        { id: "chrome", installed: true, name: "Google Chrome" },
        { id: "firefox", installed: false, name: "Firefox" },
      ];
    },
  );
  for (const text of [
    "Open Google Chrome and then show the",
    "Open Google Chrome and then check battery.",
  ])
    await c.read(text, (s) => updates.push(s));
  assert.deepEqual(updates, ["Found Google Chrome", "Current · Battery 48%"]);
  for (const t of [
    "Open Chrome and then actually check battery",
    "Type Open Chrome and check battery",
    "Set volume to 50% and check the volume",
    "Open Firefox and then check my volume",
    "Check battery and then never mind",
  ])
    await c.read(t, () => assert.fail(t));
  assert.deepEqual(reads, ["inventory", "battery", "inventory"]);
  assert.equal(
    progressTopic("Open Chrome and then show the current workspace"),
    undefined,
  );
});

test("a named app with a complete following read can settle early and still be vetoed", async () => {
  const full = "Open Google Chrome and then show the display resolution.";
  assert.equal(policy(full), "launchRead");
  assert.equal(quietBlocks(full, true), 21);
  assert.equal(
    quietBlocks("Open Google Chrome, then check the battery, no", true),
    32,
  );
  for (const t of [
    "Open Google Chrome and then",
    "Open Chrome and then set volume to 50%",
    "Open Chrome and then click Help",
    "Open Chrome and then check the battery unless low",
  ])
    assert.notEqual(policy(t), "launchRead");
  const h = bar(async () => full);
  h.feed(177);
  h.feed(6, false);
  await turn();
  assert.equal(h.b.pending.text, full);
  const sig = h.b.pending.controller.signal;
  h.feed(13, false);
  assert.equal(h.submitted.length, 0);
  h.feed(6);
  assert.ok(sig.aborted);
  assert.equal(h.submitted.length, 0);
  h.feed(6, false);
  await turn();
  h.feed(15, false);
  assert.equal(h.submitted.length, 1);
});

test("exact spoken page directions can reach review early only in an active browser Talk session", async () => {
  for (const [text, active, fast] of [
    ["Scroll down.", true, true],
    ["Scroll up", true, true],
    ["Scroll down", false, false],
    ["No, up instead.", true, true],
    ["No, up instead.", false, false],
    ["Go back", true, false],
    ["Scroll right", true, false],
    ["Open Google Chrome", true, false],
    ["Scroll down until you find home", true, false],
  ]) {
    const h = bar(async () => text);
    let count = 0;
    h.b.gate.canOfferPage = () => {
      count++;
      return active;
    };
    h.feed(18);
    h.feed(7, false);
    await turn();
    h.feed(3, false);
    assert.equal(h.submitted.length, 0, text);
    h.feed(1, false);
    assert.equal(h.submitted.length, fast ? 1 : 0, text);
    if (!fast) h.feed(5, false);
    assert(count <= 1);
  }
});
test("page reversals are narrow and never parse dictation, notes or multi-step requests", () => {
  const { page } = require("../live/voice-revision");
  assert.equal(page("Scroll up. No, down instead."), "pageDown");
  assert.equal(page("No, up instead.", "pageDown"), "pageUp");
  for (const text of [
    "no, up",
    "up",
    "Turn it down",
    "Scroll down, no, down",
    "press up",
    "type scroll down no up",
    "Scroll down, no, click Buy",
    "Scroll up and then scroll down",
    "Scroll up. Actually, down and send it",
    "Scroll down, no, press up",
    "Scroll down, no, up\n",
  ]) {
    assert.equal(page(text), undefined, text);
  }
});

// An uncertain name is a reason to ask for fresh speech. It is never authority
// to choose a device or run one side of the request.
const unclear =
  "Check the battery. Actually, check available memory and phone storage.";
const fixedPair = "Check available memory and the free space on my home drive";
const { repeatReading } = require("../live/voice-cues");
test("conflicting system readings can prompt a repeat without guessing", () => {
  for (const text of [
    unclear,
    unclear.replace("phone", "comb"),
    unclear.replace("phone", "foam"),
    unclear.replace("battery", "matter"),
    unclear.replace("the battery", "pneumatomy"),
    "Check the battery. Actually, check available memory and the free space on my phone.",
    "Check the battery, no, check speaker battery and my output volume.",
    "Actually, check available memory and phone storage.",
    "Show the current time, I meant check my phone storage.",
  ]) {
    assert.match(repeatReading(text), /^Say the checks again/, text);
    assert.equal(quietBlocks(text, true), 17, text);
  }
  assert.match(repeatReading(unclear), /free space on my home drive/i);
  assert.equal(revised(unclear), "Pause");
  assert.equal(quietBlocks(unclear, false), 6);
  assert.equal(revised("Check the battery, actually, " + fixedPair), fixedPair);
  assert.equal(
    repeatReading("Check the battery, actually, " + fixedPair),
    undefined,
  );
});
test("a control word, action, dictation or condition cannot opt in to clarification", () => {
  for (const text of [
    false,
    null,
    {},
    "Actually",
    "Pause",
    "Stop listening",
    "So",
    "Check phone storage",
    "Check the battery",
    fixedPair,
    "Open Chrome. Actually, check available memory and phone storage.",
    "Check the battery. Actually, launch Chrome and check phone storage.",
    "Type " + unclear,
    unclear + " Stop listening.",
    "Don't " + unclear,
    ...[
      "stop",
      "pause",
      "cancel",
      "wait",
      "mute",
      "delete",
      "no",
      "without",
      "if",
      "home",
      "phone\n",
      "phone\u202E",
      "x".repeat(128),
    ].map((t) => unclear.replace("phone", t)),
    unclear.replace("Actually", "wait"),
    "Check battery and then open Chrome, actually, check phone storage",
    "Check battery, actually check available memory and phone storage and stop",
    "Check a secret email, actually check phone storage",
    "Check battery, actually check available memory and phone storage if I say yes",
    "Check battery. Actually, check phone storage, then click OK",
    "Check battery, actually check available memory, wait, check phone storage",
  ])
    assert.equal(repeatReading(text), undefined, String(text));
});
test("continuous bar keeps an unclear check replaceable then consumes the prompt once", async () => {
  let text = unclear;
  const f = bar(async () => text);
  f.b.gate.continuous = () => true;
  f.feed(11);
  f.feed(6, false);
  await turn();
  f.feed(9, false);
  assert.equal(f.submitted.length, 0);
  f.feed(2, false);
  assert.equal(f.submitted.length, 1);
  const { audio, pending } = f.submitted[0],
    sig = pending.controller.signal;
  assert.equal(await f.b.transcript(audio, sig, pending), "");
  assert.match(f.b.takeReadingPrompt(sig), /^Say the checks again/);
  assert.equal(f.b.takeReadingPrompt(sig), undefined);
  text = fixedPair;
  f.feed(9);
  f.feed(6, false);
  await turn();
  f.feed(11, false);
  assert.equal(f.submitted.length, 2);
  const p = f.submitted[1];
  assert.equal(
    await f.b.transcript(p.audio, p.pending.controller.signal, p.pending),
    fixedPair,
  );
});
test("one-shot and Scroll mode never use the conversation clarification path", async () => {
  const f = bar(async () => unclear),
    sig = new AbortController().signal;
  assert.equal(await f.b.transcript("", sig), "Pause");
  assert.equal(f.b.takeReadingPrompt(sig), undefined);
  f.b.gate.continuous = () => true;
  f.b.gate.scrollOnly = () => true;
  assert.equal(await f.b.transcript("", sig), unclear);
  assert.equal(f.b.takeReadingPrompt(sig), undefined);
});
test("bar cannot replay a prompt on another, aborted, muted or reset turn", async () => {
  const f = bar(async () => unclear);
  f.b.gate.continuous = () => true;
  for (const mode of ["different", "abort", "reset", "mute"]) {
    const c = new AbortController();
    assert.equal(await f.b.transcript("", c.signal), "");
    if (mode === "different")
      assert.equal(
        f.b.takeReadingPrompt(new AbortController().signal),
        undefined,
      );
    if (mode === "abort") c.abort();
    if (mode === "reset") f.b.reset();
    if (mode === "mute") f.b.gate.continuous = () => false;
    assert.equal(f.b.takeReadingPrompt(c.signal), undefined, mode);
  }
});
test("Live asks for fresh speech, keeps the same mic and inactivity deadline and honors Stop", async (t) => {
  let text = unclear,
    disarmed = 0;
  const f = fixture(t, { decode: async () => text });
  const say = async () => {
    f.feed(10);
    f.feed(6, false);
    await turn();
    f.feed(19, false);
    await turn();
  };
  f.session.holdVoice = (options) => {
    assert.equal(options?.repeatReading, true);
    disarmed++;
  };
  f.session.listen(true);
  Object.assign(f.session.state, {
    result: "Battery 77%",
    goal: "Old goal",
    review: { command: "Open Calculator" },
    transcript: "Previous",
  });
  f.feed(10);
  f.feed(6, false);
  const timer = f.voice.session.idle;
  await turn();
  f.feed(10, false);
  assert.equal(disarmed, 0);
  f.feed(1, false);
  await turn();
  assert.equal(disarmed, 1);
  assert.equal(f.voice.session.idle, timer);
  const state = f.session.state;
  assert.equal(state.mic, "listening");
  assert.equal(f.session.speechOrigin, null);
  for (const key of ["result", "goal", "transcript"])
    assert.equal(state[key], "");
  assert.equal(state.review, null);
  assert.equal(state.readingPrompt, true);
  assert.match(state.status, /^Say the checks again/);
  assert.deepEqual(f.dispatched, []);
  assert.equal(
    f.events.some((x) => x.type === "transcript"),
    false,
  );
  text = "Check my current workspace";
  await say();
  assert.equal(state.readingPrompt, undefined);
  assert.deepEqual(f.dispatched, [{ phrase: text, spoken: true }]);
  assert.equal(f.mics.length, 1);
  assert.equal(f.voice.active, true);
  text = "Stop listening";
  await say();
  assert.equal(f.voice.active, false);
  assert.equal(f.mics[0].killed, true);
  assert.equal(state.mic, "off");
  assert.equal(f.dispatched.length, 1);
  assert.equal(disarmed, 1);
});
test("Live replaces an uncommitted clarification and never reopens a released microphone", async (t) => {
  let text = unclear;
  const f = fixture(t, { decode: async () => text });
  f.session.listen(true);
  f.feed(9);
  f.feed(6, false);
  await turn();
  f.feed(4, false);
  text = fixedPair;
  f.feed(9);
  f.feed(20, false);
  await turn();
  assert.deepEqual(f.dispatched, [{ phrase: fixedPair, spoken: true }]);
  assert.equal(
    f.events.some((x) => x.type === "repeat-reading"),
    false,
  );
  f.session.mute();
  text = unclear;
  f.session.listen();
  f.feed(9);
  f.feed(22, false);
  await turn();
  assert.equal(f.voice.active, false);
  assert.equal(f.mics.at(-1).killed, true);
  assert.equal(
    f.events.some((x) => x.type === "repeat-reading"),
    false,
  );
  assert.equal(f.dispatched.at(-1).phrase, "Pause");
});

test("an exact new reading can replace an unresolved one without device inference, partial commands or actions", () => {
  for (const noun of [
    "phone drive space",
    "comb storage",
    "speaker battery",
    "tablet memory",
  ]) {
    const earlier = "Check " + noun + ". No, ";
    assert.equal(
      revised(earlier + "check my current workspace"),
      "check my current workspace",
    );
    assert.equal(revised(earlier + "show the time"), "show the time");
    for (const next of [
      "open Chrome",
      "click OK",
      "set the volume to 40%",
      "show time if raining",
      "list emails",
      "read the clipboard",
      "check the battery and then click the button",
    ]) {
      assert.notEqual(revised(earlier + next), next);
    }
  }
  for (const t of [
    "Check stop drive space",
    "Delete phone storage",
    "Read my private mail",
    "Check phone drive space if charging",
    "Type Check phone storage",
    "Check phone storage and then click OK",
  ]) {
    const raw = t + ". No, check my current workspace";
    assert.notEqual(revised(raw), "check my current workspace");
  }
});
test("a clipped Stop reaches the bar and every other clipped word is dropped", async () => {
  for (const [said, expected] of [
    ["Stop.", 1],
    ["Стоп", 1],
    ["Yes.", 0],
    ["Scroll down", 0],
    ["Stop sign", 0],
  ]) {
    const h = bar(async () => said);
    let starts = 0;
    h.b.start = () => starts++;
    h.b.gate.push = () => false;
    h.b.gate.shortWord = false;
    h.feed(12);
    h.b.gate.shortWord = true;
    h.feed(1, false);
    h.b.gate.shortWord = false;
    for (let i = 0; i < 4; i++) await turn();
    assert.equal(h.submitted.length, expected, said);
    assert.equal(starts, expected, said);
    assert.deepEqual(h.partial, [], said);
    if (!expected) continue;
    const { audio, pending } = h.submitted[0];
    assert.equal(
      await h.b.transcript(audio, pending.controller.signal, pending),
      "Stop",
    );
  }
});
