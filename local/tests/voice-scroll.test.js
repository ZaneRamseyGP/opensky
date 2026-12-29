"use strict";
// No input, network, browser, microphone, or subprocess. The component tests
// use exactly the same one-byte protocol as the private AT-SPI worker.
const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const { EventEmitter } = require("node:events");
const { setImmediate: next } = require("node:timers/promises");
const path = require("node:path");
const idle = require("../live/scroll");
const { open } = require("../live/scroll/channel");
const { ForegroundGate } = require("../live/voice");
const speech = { ...require("../../app/speech") };
require("../live/speech-speed").install(speech);
const target = {
  pid: 1822,
  rect: [42, 0, 908, 700],
  class: "google-chrome",
  address: "0x10",
  workspace: 1,
  title: "Private fixture text",
  reviewedPage: "b".repeat(64),
  browser: true,
  chrome: true,
  app: false,
};
process.env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent/voice-test";
delete process.env.AT_SPI_BUS_ADDRESS;
function fixture(t) {
  const owner = new AbortController(),
    observer = new AbortController(),
    turn = new AbortController();
  const h = {
    owner,
    observer,
    turn,
    checks: 0,
    idle: 0,
    sent: [],
    exits: 0,
    stops: 0,
    valid: true,
    active: true,
  };
  const child = Object.assign(new EventEmitter(), {
    pid: 123,
    stdin: Object.assign(new EventEmitter(), { writable: true }),
    stdout: new EventEmitter(),
    kill(sig) {
      h.exits++;
      this.signalCode = sig;
    },
  });
  h.reply = (s) => child.stdout.emit("data", Buffer.from(s));
  h.exit = () => child.emit("exit", 0);
  child.stdin.write = (b, cb) => {
    h.sent.push(b);
    queueMicrotask(() => {
      const response = h.step
        ? h.step(b)
        : { "?": "Y", U: "G", D: "G", "+": "M", d: "y", u: "y" }[b];
      if (response) h.reply(response);
      cb?.();
    });
    return true;
  };
  t.mock.method(cp, "spawn", (exe, args, o) => {
    h.exec = { exe, args, o };
    queueMicrotask(() => h.reply(h.boot ?? "R"));
    return child;
  });
  t.mock.method(idle, "observe", async (signal) => {
    signal.addEventListener("abort", () => observer.abort(), { once: true });
    return {
      signal: observer.signal,
      close() {
        observer.abort();
      },
      check() {
        h.idle++;
        return h.idle !== h.noIdle;
      },
    };
  });
  delete require.cache[require.resolve("../live/scroll/session")];
  const api = require("../live/scroll/session");
  const desk = {
    async check() {
      h.checks++;
      if (h.checks === h.throwAt) throw Error();
      return h.wrongAt === h.checks
        ? { ...target, title: "an unexpected change" }
        : target;
    },
  };
  h.begin = () => api.begin(desk, target, owner.signal, () => h.active);
  h.move = (dir = "down") => h.session.move(dir, turn.signal, () => h.valid);
  h.launch = () => open(target, owner.signal, () => h.stops++);
  t.after(() => owner.abort());
  return h;
}

test("a voice scroll accepts only one exact local direction", () => {
  const { direction } = require("../live/scroll/session");
  assert.equal(direction("Scroll down."), "down");
  assert.equal(direction("Scroll up!"), "up");
  for (const text of [
    "Scroll up?",
    "scroll left",
    "scroll",
    "up",
    "go down",
    "scroll up, no stop",
    "Never scroll up",
    "scroll down and press Enter",
    "scroll down please",
    "scroll\tdown",
    "scroll\nup",
    "scroll up\0",
    "click down",
    [],
    {},
    null,
    42,
    "scroll UP \u202e",
  ])
    assert.equal(direction(text), undefined);
});
test("a fresh exact match does not inherit the short review threshold", async () => {
  const submitted = [],
    words = [];
  let text = "Scroll up.";
  const s = new speech.Speech(
    () => {},
    (a, p) => submitted.push(p),
    null,
    16000,
  );
  const gate = (s.gate = new ForegroundGate());
  gate.scrollOnly = () => true;
  gate.canOfferPage = () => {
    throw Error("no preview");
  };
  gate.push = gate.continuing = (b) => b[0] === 1;
  s.useLocalTranscription(
    async () => text,
    (p) => words.push(p),
    () => true,
  );
  function feed(n, voice = false) {
    while (n--) s.push(Buffer.alloc(640, voice ? 1 : 0));
  }
  for (const at of [11, 12, 13]) {
    s.reset();
    submitted.length = 0;
    text = "Scroll up.";
    feed(63, true);
    feed(at);
    await next();
    assert.deepEqual(words, []);
    assert.equal(submitted.length, 0);
    const old = s.pending;
    text = "Scroll up, no, stop.";
    feed(11, true);
    feed(21);
    await next();
    assert.equal(old.controller.signal.aborted, true);
    assert.equal(submitted.length, 1);
    const value = await s.transcript(
      null,
      submitted[0].controller.signal,
      submitted[0],
    );
    assert.equal(value, text);
    assert.equal(require("../live/scroll/session").direction(value), undefined);
  }
  s.reset();
  submitted.length = 0;
  text = "Scroll down.";
  feed(35, true);
  feed(13);
  await next();
  assert.equal(submitted.length, 0);
  feed(1);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].text, text);
  s.reset();
  submitted.length = 0;
  feed(35, true);
  // A soft /p/ can be below the gate's threshold even as it is clearly audible.
  feed(9);
  const end = encodedTail();
  s.push(end);
  feed(10);
  await next();
  assert.equal(submitted.length, 0);
  feed(1);
  await next();
  assert.equal(submitted.length, 1);
  function encodedTail() {
    const b = Buffer.alloc(640);
    b.writeInt16LE(-90, 146);
    return b;
  }
});
test("one grant accepts sequential verified motions and releases both helpers", async (t) => {
  const h = fixture(t);
  h.session = await h.begin();
  assert.deepEqual(h.sent, ["?"]);
  assert.equal(h.exec.exe, "/usr/bin/python3");
  assert.deepEqual(h.exec.args, [
    "-I",
    "-B",
    path.resolve(__dirname, "../live/scroll/worker.py"),
    "1822",
    "42",
    "0",
    "908",
    "700",
  ]);
  assert.equal(h.exec.o.shell, false);
  assert(!JSON.stringify(h.exec).includes(target.title));
  for (const k of Object.keys(h.exec.o.env))
    assert(
      [
        "HOME",
        "PATH",
        "LANG",
        "DBUS_SESSION_BUS_ADDRESS",
        "AT_SPI_BUS_ADDRESS",
        "XDG_RUNTIME_DIR",
        "OPENSKY_REVIEWED_PAGE",
      ].includes(k),
    );
  assert.equal(await h.move(), true);
  assert.equal(await h.move("up"), true);
  assert.deepEqual(h.sent, ["?", "D", "+", "U", "+"]);
  assert.equal(h.checks, 8);
  assert.equal(h.idle, 7);
  h.session.close();
  h.session.close();
  assert(
    h.owner.signal.aborted === false &&
      h.observer.signal.aborted &&
      h.session.signal.aborted,
  );
  assert.equal(h.exits, 1);
  assert.equal(await h.move(), false);
  assert.equal(h.sent.length, 5);
});
for (const [name, before, moves] of [
  ["before scroll", (h) => (h.wrongAt = 3), 0],
  ["between request and commit", (h) => (h.wrongAt = 4), 0],
  ["during final verification", (h) => (h.wrongAt = 5), 1],
  ["on idle failure", (h) => (h.noIdle = 3), 0],
  ["on focus query error", (h) => (h.throwAt = 4), 0],
  ["on cancellation", (h) => h.turn.abort(), 0],
  ["on loss of ownership", (h) => h.owner.abort(), 0],
  ["on hidden bar", (h) => (h.active = false), 0],
  ["on takeover", (h) => h.observer.abort(), 0],
  ["on renewed speech", (h) => (h.valid = false), 0],
  ["on unsolicited worker reply", (h) => h.reply("M"), 0],
  ["on premature movement report", (h) => (h.step = () => "M"), 0],
  ["on ambiguity", (h) => (h.step = () => "GG"), 0],
  ["on refusal", (h) => (h.step = () => "-"), 0],
  ["with no confirmation", (h) => (h.step = (b) => (b === "+" ? "!" : "G")), 1],
  ["on lost worker", (h) => h.exit(), 0],
  [
    "with interrupted interlock",
    (h) =>
      (h.step = () => {
        h.turn.abort();
        return "G";
      }),
    0,
  ],
])
  test("voice scroll stays revoked " + name, async (t) => {
    const h = fixture(t);
    h.session = await h.begin();
    assert(h.session);
    before(h);
    assert.equal(await h.move(), false);
    assert.equal(await h.move("up"), false);
    assert(h.session.signal.aborted);
    assert.equal(h.exits, 1);
    assert.equal(h.sent.filter((b) => b === "+").length, moves);
    assert(h.sent.filter((b) => b === "D").length <= 1);
    assert(!h.sent.includes("U"));
  });
test("two concurrent requests cannot queue or approve either motion", async (t) => {
  const h = fixture(t);
  h.session = await h.begin();
  const values = await Promise.all([h.move(), h.move("up")]);
  assert.deepEqual(values, [false, false]);
  assert(!h.sent.includes("+"));
  assert(h.session.signal.aborted);
});
test("unknown movement cannot be sent over the worker channel", async (t) => {
  const h = fixture(t);
  const worker = await h.launch();
  assert.equal(await worker.move("start", () => true), false);
  assert.equal(h.sent.length, 0);
  assert.equal(h.stops, 1);
});
test("the child cannot start from a remote or overlay bus", async (t) => {
  const h = fixture(t);
  const old = process.env.DBUS_SESSION_BUS_ADDRESS;
  try {
    for (const de of [
      "tcp:host=nonexistent",
      "unix:path=/tmp/a;unix:path=/tmp/b",
      "unix:path=relative",
    ]) {
      process.env.DBUS_SESSION_BUS_ADDRESS = de;
      assert.equal(await h.launch(), undefined);
    }
    assert(!h.exec);
  } finally {
    process.env.DBUS_SESSION_BUS_ADDRESS = old;
  }
});
test("an invisible or ineligible Chrome surface cannot get a grant", async (t) => {
  const h = fixture(t);
  h.active = false;
  assert.equal(await h.begin(), undefined);
  for (const extra of [
    { title: "" },
    { app: true },
    { chrome: false },
    { title: "Private window" },
    { title: "1Password" },
  ]) {
    assert.equal(
      await require("../live/scroll/session").begin(
        {},
        { ...target, ...extra },
        h.owner.signal,
        () => true,
      ),
      undefined,
    );
  }
  assert(!h.exec);
});

test("a local preview can only inspect geometry, including after a correction", async (t) => {
  const h = fixture(t);
  h.session = await h.begin();
  const old = new AbortController();
  await h.session.prepare("down", old.signal);
  old.abort();
  await h.session.prepare("up", old.signal);
  await h.session.prepare("left", h.turn.signal);
  assert.deepEqual(h.sent, ["?", "d"]);
  await h.session.prepare("up", h.turn.signal);
  assert.deepEqual(h.sent, ["?", "d", "u"]);
  assert(await h.move("up"));
  assert.deepEqual(h.sent, ["?", "d", "u", "U", "+"]);
});
test("an approval request sent in place of a preparation response revokes all movement", async (t) => {
  const h = fixture(t);
  h.session = await h.begin();
  h.step = () => "G";
  await h.session.prepare("up", h.turn.signal);
  assert(h.session.signal.aborted);
  assert.equal(await h.move("up"), false);
  assert.deepEqual(h.sent, ["?", "u"]);
});
test("a canceled preview cannot hold up a later stop or turn into movement", async (t) => {
  const h = fixture(t);
  h.session = await h.begin();
  h.step = () => null;
  const check = h.session.prepare("up", h.turn.signal);
  await next();
  assert.deepEqual(h.sent, ["?", "u"]);
  const movement = h.move("up");
  h.turn.abort();
  await check;
  assert.equal(await movement, false);
  h.reply("y");
  assert(h.session.signal.aborted);
  assert.deepEqual(h.sent, ["?", "u"]);
});
test("a possible stop fragment ends the microphone round without any scroll hint", async () => {
  for (const text of [
    "Stop.",
    "So",
    "Shop",
    "Stahp!",
    "S",
    "St.",
    "Top",
    "Pause",
    "Cancel",
  ]) {
    let ended;
    const s = new speech.Speech(
      () => {},
      (_, p) => (ended = p),
      null,
      16000,
    );
    const gate = (s.gate = new ForegroundGate());
    gate.scrollOnly = () => true;
    gate.prepareScroll = () => assert.fail("no proposal for stop fragments");
    gate.push = gate.continuing = (b) => b[0] === 1;
    s.useLocalTranscription(
      async () => text,
      () => assert.fail("no partial"),
      () => true,
    );
    for (let i = 0; i < 30; i++) s.push(Buffer.alloc(640, 1));
    for (let i = 0; i < 6; i++) s.push(Buffer.alloc(640));
    await next();
    assert.equal(ended.text, text);
    assert.equal(
      require("../live/scroll/session").direction(ended.text),
      undefined,
    );
  }
});

test("speaking after release allows verification without sending twice", async (t) => {
  const h = fixture(t);
  h.session = await h.begin();
  h.step = (b) => {
    if (b === "+") {
      h.valid = false;
      h.turn.abort();
      return "M";
    }
    return "G";
  };
  assert.equal(await h.move(), true);
  assert.deepEqual(h.sent, ["?", "D", "+"]);
  assert(!h.session.signal.aborted);
  const nextTurn = new AbortController();
  assert.equal(await h.session.move("up", nextTurn.signal, () => true), true);
  assert.deepEqual(h.sent, ["?", "D", "+", "U", "+"]);
});
test("post-release takeover still blocks the session", async (t) => {
  const h = fixture(t);
  h.session = await h.begin();
  h.step = (b) => {
    if (b === "+") {
      h.observer.abort();
      return "M";
    }
    return "G";
  };
  assert.equal(await h.move(), false);
  assert.deepEqual(h.sent, ["?", "D", "+"]);
  assert(h.session.signal.aborted);
});

function scrollSpeech(initial = "Scroll down.") {
  const state = { text: initial, count: 0, submissions: [] };
  const s = new speech.Speech(
    () => {},
    (a, p) => {
      state.submissions.push({ a, p });
    },
    null,
    16000,
  );
  const gate = (s.gate = new ForegroundGate());
  gate.scrollOnly = () => true;
  gate.push = gate.continuing = (b) => b[0] === 1;
  s.useLocalTranscription(
    async () => {
      state.count++;
      return state.text;
    },
    () => assert.fail("no unscoped preview"),
    () => true,
  );
  function supply(n, value = 0) {
    const block = Buffer.alloc(640);
    for (let i = 0; i < 320; i++)
      block.writeInt16LE(i % 2 ? -value : value, 2 * i);
    while (n--) s.push(block);
  }
  state.finish = async () => {
    assert.equal(state.submissions.length, 1);
    const { a, p } = state.submissions[0];
    return s.transcript(
      a,
      p?.controller.signal ?? new AbortController().signal,
      p,
    );
  };
  supply(35, 1);
  return Object.assign(state, { s, supply });
}
test("a very soft retraction below the main voice threshold cannot release an earlier direction", async () => {
  for (const level of [11, 21, 42, 84, 190]) {
    const t = scrollSpeech();
    t.supply(12);
    await next();
    t.supply(9, level);
    await next();
    t.supply(30);
    await next();
    assert.equal(await t.finish(), "");
  }
});
test("background sound requires a fresh agreeing decode before a scroll", async () => {
  for (const words of [
    "Scroll down.",
    "Scroll up.",
    "Stop.",
    "Scroll down, no.",
  ]) {
    const t = scrollSpeech();
    t.supply(18, 75);
    await next();
    assert.equal(t.submissions.length, 0);
    t.text = words;
    t.supply(3, 75);
    await next();
    assert.equal(t.count, 2);
    const value = await t.finish();
    assert.equal(
      require("../live/scroll/session").direction(value),
      words === "Scroll down." ? "down" : undefined,
    );
  }
});
test("timeout and interrupted audio cannot authorize a direction from an old clip", async () => {
  const t = scrollSpeech();
  t.supply(12);
  await next();
  t.s.end();
  assert.equal(await t.finish(), "");
  const u = scrollSpeech();
  u.supply(12);
  await next();
  u.supply(10, 1);
  u.supply(24);
  await next();
  assert.equal(await u.finish(), "");
  const v = scrollSpeech();
  v.supply(14);
  await next();
  assert.equal(await v.finish(), "Scroll down.");
});

test("the review probe is local, conditional and never forwards a title", async (t) => {
  const { identify } = require("../live/scroll/channel");
  const owner = new AbortController();
  let count = 0,
    answer = "a".repeat(64) + "\n";
  t.mock.method(cp, "execFile", (binary, args, options, callback) => {
    count++;
    assert.equal(binary, "/usr/bin/python3");
    assert.equal(options.shell, false);
    assert.equal(options.signal, owner.signal);
    assert.equal(options.env.OPENSKY_REVIEWED_PAGE, undefined);
    assert(!JSON.stringify({ args, env: options.env }).includes(target.title));
    assert.deepEqual(args.slice(-6), [
      "--review",
      "1822",
      "42",
      "0",
      "908",
      "700",
    ]);
    queueMicrotask(() => callback(null, answer));
    return {};
  });
  assert.equal(await identify(target, owner.signal), "a".repeat(64));
  for (const malformed of [
    "",
    "a".repeat(63),
    "h".repeat(64),
    "a".repeat(65),
    "a".repeat(64) + "\ny",
  ]) {
    answer = malformed;
    assert.equal(await identify(target, owner.signal), undefined);
  }
  assert.equal(await identify({ ...target, pid: 0 }, owner.signal), undefined);
  owner.abort();
  assert.equal(await identify(target, owner.signal), undefined);
  assert.equal(count, 6);
});
test("missing or malformed page review cannot start the motion worker", async (t) => {
  const h = fixture(t);
  for (const reviewedPage of [
    null,
    undefined,
    "",
    0,
    "a".repeat(63),
    "h".repeat(64),
    ["b".repeat(64)],
  ]) {
    assert.equal(
      await open({ ...target, reviewedPage }, h.owner.signal, () => {}),
      undefined,
    );
  }
  assert(!h.exec);
  const worker = await h.launch();
  assert.equal(h.exec.o.env.OPENSKY_REVIEWED_PAGE, target.reviewedPage);
  worker.close();
});
