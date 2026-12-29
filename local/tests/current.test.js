"use strict";
// Exercise the actual parser and review flow. All readings, model answers and
// launchers in this file are synthetic. No local profile or GUI is needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const intent = require("../live/local-intent");
const { createDiagnostics } = require("../live/diagnostics");
const { capacity, measure } = require("../live/measure");
const { rank } = require("../live/desktop-match");

const basis = [1, ...Array(383).fill(0)];
const fallbackAnswer = { choice: "P", confidence: 0.9 };
function fixture() {
  const calls = {
    launch: [],
    decision: [],
    embed: [],
    advice: [],
    prewarm: [],
    measured: [],
  };
  let now = 9000;
  const clock = () => now;
  const apps = [
    "browser",
    "terminal",
    "files",
    "calculator",
    "editor",
    "settings",
    "chrome",
  ].map((id) => ({
    id,
    name: id === "chrome" ? "Google Chrome" : id,
    installed: true,
  }));
  const brain = {
    launcher: {
      inventory: () => apps,
      async launch(id, signal) {
        signal.throwIfAborted();
        calls.launch.push(id);
        return { verified: true };
      },
    },
    machine: { parse: require("../live/machine").parse },
    models: {
      decision: {
        async ask(q) {
          calls.decision.push(q.goal);
          return fallbackAnswer;
        },
      },
      semantic: {
        async embed(q) {
          calls.embed.push(q);
          return [basis];
        },
      },
      prepareDecision(value) {
        calls.prewarm.push(value);
      },
    },
    async advise(text) {
      calls.advice.push(text);
      return { say: "How can I help?" };
    },
    stop() {},
  };
  const task = new Task({
    brain,
    now: clock,
    operator: new Operator({ now: clock, desktop: { candidate: () => false } }),
    work: {
      clear() {},
      parse() {
        return null;
      },
    },
    programs: {
      lookup() {
        return null;
      },
    },
    widgets: {
      parse() {
        return null;
      },
    },
    system: createDiagnostics({
      capacity(q) {
        calls.measured.push(q);
        return "New sample " + calls.measured.length;
      },
    }),
  });
  const signal = new AbortController().signal;
  function submit(input, options = {}) {
    return task.handle(task.route(input, options), {
      input,
      signal,
      ...options,
    });
  }
  return {
    task,
    calls,
    submit,
    signal,
    expire: () => {
      now += 61000;
    },
  };
}

test("a complete activity clause can scope exactly one local observation", () => {
  const { task, calls } = fixture();
  // With the workspace of each, and without a model: see desk.js.
  assert.equal(task.route("Please list my open windows.").desk.quick.do, "list");
  for (const [input, expected] of [
    [
      "I'm taking my laptop for the day. Check my remaining battery percentage",
      "check:battery",
    ],
    ["Tell me my playback volume level right now", "check:audio"],
    ["Which virtual desktop number am I in?", "check:workspaces"],
    ["My laptop is getting warm. Is my graphics card at full capacity?", "gpu"],
    ["Check my GPU utilization while this model runs.", "gpu"],
    ["I love this look. Tell me the name of my active theme.", "check:theme"],
    ["How many gigabytes have I got left on my local drive?", "diagnose:disk"],
    [
      "My Mac came back up after an update. Did systemd report any unit failures?",
      "diagnose:failed",
    ],
    [
      "When I follow a web link in a document, which browser opens?",
      "check:defaults",
    ],
    ["My system is sluggish. What is using the most memory?", "diagnose:ram"],
    [
      "My fan keeps whirring. Which program is taking up the most CPU time?",
      "diagnose:cpu",
    ],
    ["Which shell does my account use?", "diagnose:shell"],
    ["Which app is set to open a PDF by default?", "diagnose:pdfDefault"],
    ["What model is my GPU?", "diagnose:graphics"],
    ["Is this laptop plugged in?", "diagnose:powerSource"],
  ]) {
    const route = task.route(input);
    const [type, key] = expected.split(":");
    assert.deepEqual(
      route,
      type === "check"
        ? { type, topics: [key] }
        : key
          ? { type, intent: { kind: key } }
          : { type },
      input,
    );
    assert.deepEqual(task.route(input, { live: true }), route, input);
  }
  assert.deepEqual(calls.launch, []);
  assert.deepEqual(calls.decision, []);
  assert.deepEqual(calls.embed, []);
  assert.ok(calls.prewarm.every((value) => value === false));
});

test("AC status is a new local reading, including disconnected or unavailable adapters", async () => {
  const samples = ["1\n", "0\n", "offline", "1\n0\n", "", null];
  let commands = 0;
  const system = createDiagnostics({
    supply() {
      const next = samples.shift();
      if (next == null) throw Error("no adapter");
      return next;
    },
    command() {
      commands++;
    },
  });
  const action = system.parse("Am I running on mains?");
  assert.deepEqual(action, { kind: "powerSource" });
  await assert.rejects(system.inspect(action, AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.match(await system.inspect(action), /^AC power is connected/);
  assert.match(await system.inspect(action), /^On battery power/);
  for (let i = samples.length; i > 0; i--)
    assert.match(await system.inspect(action), /couldn't verify/);
  assert.equal(samples.length, 0);
  assert.equal(commands, 0);
});

test("only complete matching descriptions and purposes offer an app, never launch it", async () => {
  for (const [input, id] of [
    ["I am organizing receipts. Please open the calculator.", "calculator"],
    ["I have some shell commands to try. Open a terminal.", "terminal"],
    [
      "I'm working on a report. Open the text editor to take some notes.",
      "editor",
    ],
    ["Open the file manager to browse my folders.", "files"],
    ["Bring up the control panel.", "settings"],
    ["I am working on a video. Pull my Google Chrome up.", "chrome"],
    ["Chrome, please!", "chrome"],
  ]) {
    const { task, submit, calls } = fixture();
    assert.equal(intent.quick(input), id, input);
    for (const scope of [
      "voice",
      "speech",
      "live",
      "visual",
      "part",
      "saved",
      "point",
    ]) {
      const route = task.route(input, { [scope]: true });
      assert.equal(task.suggestible.has(route), false, input + " " + scope);
    }
    assert.equal(task.route(input).allowCloud, false, input);
    const response = await submit(input);
    assert.equal(response.source, "Desktop shortcut · Local", input);
    assert.ok(response.suggestion, input);
    assert.equal(task.pending.get(response.suggestion).step.id, id, input);
    assert.deepEqual(calls.launch, []);
    assert.deepEqual(calls.decision, []);
    assert.deepEqual(calls.embed, []);
    assert.deepEqual(calls.advice, []);
  }
  for (const input of [
    "I'm working on a report. Open the text editor to do my sums.",
    "Open a calculator to take some notes.",
    "Open the file manager to check my math.",
    "My laptop is slow. Open the terminal.",
    "I love this look. Open the settings screen.",
    "I was organizing receipts. Open the calculator. Show my volume.",
    "Pull up my editor to edit /tmp/notes",
    "Pull my settings up\nthen change the volume",
    "Pull my calculator up\u0000",
    "Pull my calculator up\u202e",
  ])
    assert.equal(intent.quick(input), undefined, input);
});

test("correction invalidates the previous offer and the replacement can be used only once", async () => {
  const { task, submit, calls, signal } = fixture();
  const old = await submit("Pull my terminal up.");
  const current = await submit("Chrome, please!");
  assert.ok(old.suggestion && current.suggestion);
  assert.equal(task.consume(old.suggestion), undefined);
  const chosen = task.consume(current.suggestion);
  assert.equal(task.consume(current.suggestion), undefined);
  assert.deepEqual(calls.launch, []);
  assert.equal(chosen.id, "chrome");
  for (let i = 0; i < 2; i++) await task.handle(chosen, { input: "", signal });
  assert.deepEqual(calls.launch, ["chrome"]);
});

test("an approved label cannot launch a different app after the catalog changes", async () => {
  const { task, submit, calls, signal } = fixture();
  const first = await submit("Chrome, please!");
  assert.ok(first.suggestion);
  task.brain.launcher.inventory = () => [
    { id: "browser", name: "Google Chrome", installed: true },
  ];
  const result = await task.handle(task.consume(first.suggestion), {
    input: "",
    signal,
  });
  assert.match(result.text, /suggestion expired/);
  assert.deepEqual(calls.launch, []);
  assert.equal(task.suggestedTask, null);
});

test("speech, interruptions and late choices cannot approve a suggested launch", async () => {
  for (const scenario of ["voice", "interrupt", "expiry"]) {
    const { task, submit, calls, signal, expire } = fixture();
    const result = await submit("Bring up the control panel.");
    const chosen = task.consume(result.suggestion);
    if (scenario === "interrupt") task.interruptReview();
    if (scenario === "expiry") expire();
    await task.handle(chosen, {
      input: "",
      signal,
      voice: scenario === "voice",
    });
    assert.deepEqual(calls.launch, [], scenario);
    assert.equal(task.suggestedTask, null);
  }
});

test("negated, conditional, competing and quoted requests are not shortcuts", async () => {
  const { task, signal, calls } = fixture();
  for (const input of [
    "Do not report my volume setting.",
    "Please don't pull the calculator up.",
    "I’m checking my budget, but don't open my calculator.",
    "I’m reviewing a report. Open the calculator unless Chrome is running.",
    "Never open the file manager to browse my photos.",
    "I was sorting photos. Open 'Chrome'.",
    "I am preparing a list. Open Chrome or terminal.",
    "Bring up the control panel, if I say go.",
    "Open the calculator, no open Chrome.",
    "Show me the control panel and set the volume to zero.",
    "Show the battery percentage of my earbuds.",
  ]) {
    assert.equal(intent.eligible(input), false, input);
    assert.equal(await intent.propose(task, input, signal), undefined, input);
  }
  assert.deepEqual(calls.launch, []);
  assert.deepEqual(calls.embed, []);
  assert.deepEqual(calls.decision, []);
});

test("a new window of a listed app is an offer to open that app, never a launch", async () => {
  for (const [input, id] of [
    ["Bring up another terminal window.", "terminal"],
    ["Open a new Google Chrome window.", "chrome"],
    ["I’m sorting photos. Open a fresh Chrome window.", "chrome"],
  ]) {
    const { submit, task, calls } = fixture();
    const reply = await submit(input);
    assert.equal(task.pending.get(reply.suggestion)?.step.id, id, input);
    assert.deepEqual(calls.launch, [], input);
    assert.deepEqual(calls.decision, [], input);
  }
  for (const input of [
    "Open a new private Chrome window.",
    "Open a new Chrome tab.",
    "Open a new window.",
    "Open a new terminal and a new Chrome window.",
    "Don't open another terminal window.",
  ])
    assert.equal(intent.quick(input), undefined, input);
});

test("capacity parser preserves the storage or memory target, unit and requested quantity", () => {
  for (const [input, resource, count, unit] of [
    ["Do I have enough RAM for a 3.5GB model?", "ram", 3.5, "gb"],
    [
      "Do I have at least nine gigabytes of memory to spare?",
      "ram",
      9,
      "gigabytes",
    ],
    [
      "Can you please check if I have 32.999 GB of available RAM?",
      "ram",
      32.999,
      "gb",
    ],
    ["The app needs 32 gigs. Do I have enough RAM left?", "ram", 32, "gigs"],
    ["Is there enough RAM for an eight gigabyte model?", "ram", 8, "gigabyte"],
    ["Do I have ninety-nine MB free on my SSD?", "disk", 99, "mb"],
    [
      "I’ve got a 33 GiB video. Do I have enough space on my disk?",
      "disk",
      33,
      "gib",
    ],
    ["Is there enough disk space for a 1.25 MiB archive?", "disk", 1.25, "mib"],
    [
      "Do I have enough room for a one hundred gigabyte file?",
      "disk",
      100,
      "gigabyte",
    ],
    ["Do I have room for a thirty nine megabyte file?", "disk", 39, "megabyte"],
  ])
    assert.deepEqual(
      capacity(input),
      { kind: "capacity", resource, count, unit },
      input,
    );
});

test("ambiguous, compound, corrected and malformed values cannot select a size comparison", () => {
  for (const input of [
    null,
    false,
    5,
    {},
    ["Do I have 4 GB of RAM?"],
    "I have 12 GB of RAM.",
    "Do I have 12 GB?",
    "Do I have 8 GB RAM or 10 GB RAM?",
    "Do I have 4 GB of RAM and 3 GB of storage?",
    "Do I have room for a 2 GB file? No, a 4 GB file.",
    "Is there enough RAM for an 8 GB model? Run the model.",
    "Do not check if I have 4 GB of free RAM.",
    "Is there enough room for 1 GB on the external SSD?",
    "Do I have 4 GB of free RAM?\n",
    "x".repeat(156) + " Do I have 4 GB free on my drive?",
    ...[
      "0",
      "0.0001",
      "-2",
      "02",
      "2.2.1",
      "2e4",
      "1,000",
      "100000",
      "thirty-zero",
      "twenty ten",
      "zero",
    ].map((n) => "Do I have " + n + " GB of free RAM?"),
    ...["TB", "Kb", "bytes", "blocks"].map(
      (unit) => "Do I have 8 " + unit + " of storage?",
    ),
  ])
    assert.equal(capacity(input), undefined, String(input));
});

test("RAM uses MemAvailable in KiB, respecting decimal, binary and colloquial units", () => {
  const memory = () =>
    "MemTotal: 6000000 kB\nMemFree: 25 kB\nMemAvailable: 1000000 kB\n";
  const answer = (unit) =>
    measure({ resource: "ram", count: 1, unit }, { memory });
  assert.match(
    answer("gb"),
    /^Yes\..*RAM available · 1\.02 GB\..*additional memory/,
  );
  assert.match(answer("gib"), /^No\..*RAM available · 0\.95 GiB\./);
  for (const unit of ["gig", "gigs"])
    assert.match(
      answer(unit),
      /room for 1 GB, but less than 1 GiB.*1\.02 GB \(0\.95 GiB\)/,
    );
  assert.match(answer("megabytes"), /1,024 MB/);
});

test("storage compares exact user-available bytes and rounds fractional requirements up", () => {
  const answer = (bavail, count, unit) =>
    measure(
      { resource: "disk", count, unit },
      {
        disk: () => ({
          bsize: 1n,
          bavail,
          bfree: 10000000000n,
          blocks: 10000000000n,
        }),
      },
    );
  for (const [threshold, count, unit] of [
    [1000000000n, 1, "gb"],
    [1073741824n, 1, "gib"],
    [1250000n, 1.25, "mb"],
    [1049n, 0.001, "mib"],
  ]) {
    assert.match(answer(threshold - 1n, count, unit), /^No\./, unit);
    assert.match(
      answer(threshold, count, unit),
      /^Yes\..*home drive.*temporary files/,
      unit,
    );
  }
  assert.match(answer(0n, 5, "gigs"), /^No\./);
  assert.match(answer(5n * 2n ** 30n, 5, "gigs"), /^Yes\./);
});

test("invalid measurements fail closed, with no substitution of total capacity", () => {
  const ram = { resource: "ram", count: 1, unit: "gb" };
  const unknown = /couldn’t verify/;
  for (const info of [
    "",
    "MemTotal: 100 kB\nMemFree: 100 kB",
    "MemAvailable: 100 kB",
    "MemAvailable: 400 kB\nMemTotal: 200 kB",
    "MemAvailable: 0 kB\nMemTotal: 0 kB",
    "MemAvailable: 123 MB\nMemTotal: 200 kB",
  ])
    assert.match(measure(ram, { memory: () => info }), unknown);
  const disk = { bsize: 4096n, blocks: 2500000n, bavail: 1250000n };
  for (const invalid of [
    { bsize: 0n },
    { blocks: 0n },
    { bavail: -1n },
    { bavail: 2600000n },
    { bavail: 1250000 },
    { bsize: 2n ** 63n },
  ])
    assert.match(
      measure(
        { ...ram, resource: "disk" },
        { disk: () => ({ ...disk, ...invalid }) },
      ),
      unknown,
    );
  let reads = 0;
  const unavailable = () => {
    reads++;
    throw Error("no reading");
  };
  const io = { memory: unavailable, disk: unavailable };
  for (const invalid of [
    { unit: "tb" },
    { resource: "gpu" },
    { count: Infinity },
    { count: NaN },
    { count: "4" },
    { count: 0 },
    { count: -1 },
    { count: 100000 },
  ])
    assert.match(measure({ ...ram, ...invalid }, io), unknown);
  assert.equal(reads, 0);
  for (const resource of ["ram", "disk"])
    assert.match(measure({ ...ram, resource }, io), unknown);
  assert.equal(reads, 2);
});

test("the same typed question gets a fresh local reading every time, without a selector", async () => {
  const { task, calls, submit } = fixture();
  const q = "Do I have enough RAM for a 3.5GB model?";
  const request = capacity(q);
  assert.deepEqual(task.route(q, { live: true }), {
    type: "diagnose",
    intent: request,
  });
  for (const scope of ["voice", "speech", "visual", "point", "saved", "part"])
    assert.notEqual(
      task.route(q, { [scope]: true })?.intent?.kind,
      "capacity",
      scope,
    );
  assert.equal((await submit(q)).text, "New sample 1");
  assert.equal((await submit(q)).text, "New sample 2");
  assert.deepEqual(calls.measured, [request, request]);
  assert.deepEqual(calls.launch, []);
  assert.deepEqual(calls.embed, []);
  assert.deepEqual(calls.decision, []);
  assert.deepEqual(calls.advice, []);
});

test("valid but uncertain embeddings abstain, invalid inputs allow fallback", () => {
  const group = (id, score) => {
    // Only the first component of the test vector is set.
    return [id, [score, ...Array(384).fill(0)]];
  };
  const clear = [group("calculator", 3), group("editor", 1)];
  assert.equal(rank([basis], clear), "calculator");
  for (const [a, b] of [
    [0.2, 0.1],
    [3, 2.9],
    [1, 1],
  ])
    assert.equal(
      rank(
        [basis],
        [group("calculator", a), group("editor", b), group("none", b)],
      ),
      "none",
    );
  assert.equal(rank([basis], null), undefined);
  assert.equal(rank([basis], [clear[0]]), undefined);
  for (const invalid of [
    null,
    [],
    Array(384).fill(0),
    [NaN, ...basis.slice(1)],
  ])
    assert.equal(rank([invalid], clear), undefined);
});

test("a weak semantic result goes to ordinary advice without starting d1", async () => {
  const { submit, calls, task } = fixture();
  const q = "I could use a calculator";
  assert.equal(rank([basis]), "none");
  const result = await submit(q);
  assert.deepEqual(calls.embed, [[q]]);
  assert.deepEqual(calls.decision, []);
  assert.deepEqual(calls.advice, [q]);
  assert.deepEqual(calls.launch, []);
  assert.equal(result.suggestion, undefined);
  assert.equal(task.suggestedTask, null);
});

test("missing or malformed embeddings use one d1 choice with the same local approval", async () => {
  for (const embed of [
    undefined,
    async () => {
      throw Error("down");
    },
    async () => [],
    async () => [basis, basis],
    async () => [Array(384).fill(0)],
  ]) {
    const { task, calls, submit } = fixture();
    task.brain.models.semantic = embed ? { embed } : undefined;
    const q = "I could use a calculator";
    const result = await submit(q);
    assert.deepEqual(calls.decision, [q]);
    assert.equal(result.source, "Suggested by d1 · Local");
    assert.equal(task.pending.get(result.suggestion).step.id, "calculator");
    assert.deepEqual(calls.launch, []);
    assert.deepEqual(calls.advice, []);
  }
});

test("cancelling a pending embedding rules out fallback and stale approval", async () => {
  const { task, calls } = fixture();
  const controller = new AbortController();
  let resolve;
  task.brain.models.semantic.embed = () =>
    new Promise((done) => {
      resolve = done;
    });
  const input = "I could use a calculator";
  const pending = task.handle(task.route(input), {
    input,
    signal: controller.signal,
  });
  controller.abort();
  resolve([]);
  await assert.rejects(pending, { name: "AbortError" });
  assert.deepEqual(calls.decision, []);
  assert.deepEqual(calls.advice, []);
  assert.deepEqual(calls.launch, []);
  assert.equal(task.pending.size, 0);
});

test("retractions cannot enter the local app suggestion fallback", () => {
  for (const q of [
    "Cancel opening my calculator",
    "Actually forget the terminal",
    "Bring the calculator up, cancel that",
    "Wait on opening the terminal",
    "I changed my mind about the browser",
    "I refuse to open my browser",
    "Hold off on opening Files",
  ])
    assert.equal(intent.eligible(q), false, q);
});
test("a malformed direct capacity request cannot round down to zero", () => {
  const response = measure(
    { resource: "ram", count: 0.0001, unit: "gb" },
    { memory: () => "MemAvailable: 0 kB\nMemTotal: 100000 kB\n" },
  );
  assert.doesNotMatch(response, /Yes/);
});

test("voice replacement discards both app and settings approvals on the next interruption", async () => {
  const f = fixture();
  for (const [input, type] of [
    ["Open Calculator, no, Chrome instead", "app"],
    ["Set volume to 20 percent, no, 30 percent", "apply"],
    ["Click Settings, no, Privacy instead", "draft"],
  ]) {
    const route = f.task.route(input, { voice: true });
    assert.equal(route.type, "reviewAgain");
    const result = await f.task.handle(route, {
      voice: true,
      input,
      signal: f.signal,
    });
    assert.deepEqual(f.calls.launch, []);
    const ids = [...f.task.pending].filter(([, p]) => p.step.type === type);
    assert.equal(ids.length, 1, input + " " + result.text);
    const [id, { step }] = ids[0];
    if (type === "app") assert.equal(step.id, "chrome");
    if (type === "apply") assert.equal(step.proposal.value, 30);
    if (type === "draft") assert.equal(step.input, "Click Privacy");
    f.task.interruptReview();
    assert.equal(f.task.consume(id), undefined);
  }
});

test("a short spoken correction can edit an unexpired level but cannot confirm it", async () => {
  const f = fixture();
  await f.submit("Set the volume to 20%", { voice: true });
  const original = [...f.task.pending.keys()];
  assert.ok(original.length);
  f.task.interruptReview();
  assert.ok(original.every((id) => !f.task.consume(id)));
  const update = f.task.route("No, 30%", { voice: true });
  assert.equal(update.type, "reviewAgain");
  assert.equal(update.draft.proposal.kind, "volume");
  assert.equal(update.draft.proposal.value, 30);
  const result = await f.submit("No, 30%", { voice: true });
  assert.match(result.text, /30%/);
  assert.equal(f.calls.launch.length, 0);
  f.expire();
  assert.notEqual(
    f.task.route("No, 40%", { voice: true })?.type,
    "reviewAgain",
  );
});
