"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Task, safeDraft } = require("../live/task");
const { Brain } = require("../live/brain");
const { Models } = require("../live/models");
const machine = require("../live/machine");
const { createWidgets } = require("../live/widgets");
function fixture() {
  const f = {
    clock: 100,
    ask: [],
    cloud: [],
    drafts: [],
    opened: [],
    checks: [],
    applied: [],
    notes: [],
    responses: [],
    stops: 0,
  };
  const apps = [
    ["chrome", "Google Chrome", "google-chrome-stable", 1],
    ["chromium", "Chromium", "", 0],
    ["firefox", "Firefox", "", 0],
    ["notes", "Obsidian", "obsidian", 0],
    ["terminal", "Terminal", "foot", 0],
    ["gmail", "Gmail", "Gmail app", 1],
    ["hermes", "Hermes Desktop", "hermes-desktop", 0],
  ].map(([id, name, method, windows]) => ({
    id,
    name,
    installed: !!method,
    methods: method ? [method] : [],
    windows,
  }));
  const brain = new Brain({
    launcher: {
      inventory: () => apps,
      inspect: async (ids) => apps.filter((a) => ids.includes(a.id)),
      launch: async (id, signal) => {
        signal.throwIfAborted();
        f.opened.push(id);
        if (f.launch) return f.launch(id, signal);
        const a = apps.find((item) => item.id === id);
        if (!a?.installed)
          throw Object.assign(Error(), { code: "NOT_INSTALLED" });
        return { verified: true, method: a.windows ? "focus" : "normal" };
      },
    },
    machine: {
      parse: machine.parse,
      topics: machine.topics,
      inspect: async (topic, signal) => {
        f.checks.push(topic);
        signal.throwIfAborted();
        return topic === "battery"
          ? "Battery 76%"
          : "Local observation " + topic;
      },
      change: async (p) => {
        f.applied.push(p);
        return "Verified setting";
      },
    },
    library: {
      apps: () => ["Drawing program", "Editor"],
      search: () => [],
      names: () => ["test-guide", "omarchy"],
      index: () => new Map([["test-guide", { text: "Facts only" }]]),
      commands: async () => [
        { route: "omarchy theme bg next", summary: "Next image", args: "" },
      ],
      references: async () => [],
    },
    memory: {
      list: () => f.notes,
      add: (t) => f.notes.push(t),
      clear: () => {
        f.notes = [];
      },
    },
    models: {
      reason: {
        ask: async (messages, signal) => {
          signal.throwIfAborted();
          f.ask.push(structuredClone(messages));
          return JSON.stringify(f.responses.shift() || { say: "Local answer" });
        },
      },
      stop: () => f.stops++,
    },
    online: {
      ask: async (text, { signal }) => {
        signal.throwIfAborted();
        f.cloud.push(text);
        if (f.error) throw Error("offline");
        return "Remote advice";
      },
    },
  });
  const widgetName = "omarchy.microphone";
  f.widgets = createWidgets({
    snapshot: () => ({
      config: { bar: { layout: { right: [] } } },
      builtins: [
        {
          id: widgetName,
          name: "Microphone",
          kinds: ["bar-widget"],
          barWidget: { allowMultiple: false },
        },
      ],
      custom: [],
    }),
    command: () => assert.fail("No widget actions in these tests"),
  });
  f.task = new Task({
    brain,
    widgets: f.widgets,
    touch: () => "Unsupported fingerprint hardware",
    gpu: async () => "Compute 0 ms",
    programs: {
      lookup: (text) =>
        text.toLowerCase() === "pinta" ? { name: "Pinta" } : null,
      open: async (e) => {
        f.opened.push(e.name);
        return "Verified " + e.name;
      },
    },
    now: () => f.clock,
    consult: (t) => {
      f.drafts.push(t);
      return true;
    },
  });
  f.send = (input, opts = {}) => {
    const route = f.task.route(input, opts);
    assert.ok(route, "Unrecognized " + input);
    return f.task.handle(route, {
      input,
      signal: new AbortController().signal,
      ...opts,
    });
  };
  f.button = (label, result = f.task.last) => {
    const button = result.buttons.find((b) => b.label === label);
    assert.ok(button, "Expected button " + label);
    return button;
  };
  f.click = (label, result) => {
    const step = f.task.consume(f.button(label, result).id);
    assert.ok(step, "Expired button");
    return f.task.handle(step, {
      input: "",
      signal: new AbortController().signal,
    });
  };
  return f;
}
test("App aliases remain exact, including the full Google brand and Chrome alternatives", async () => {
  const f = fixture();
  for (const input of [
    "Open Google Chrome",
    "Can you please open my Google Chrome browser?",
    "open up chrome for me",
    "Open Gmail",
    "open Hermes Agent",
  ]) {
    const r = await f.send(input);
    assert.equal(r.kind, "done", input);
  }
  assert.deepEqual(f.opened, ["chrome", "chrome", "chrome", "gmail", "hermes"]);
  const initial = await f.send("open Chromium");
  assert.ok(initial.paused);
  assert.match(initial.text, /Google Chrome instead/);
  assert.equal((await f.send("Use Google Chrome instead")).kind, "done");
  assert.deepEqual(f.opened.slice(-2), ["chromium", "chrome"]);
  assert.equal(f.ask.length, 0);
});
test("speech can repair a brand only with an intact product name, typed near-matches wait for clarification", async () => {
  const f = fixture();
  assert.equal(
    f.task.route("Open Doodle Chrome", { voice: true }).id,
    "chrome",
  );
  assert.equal(
    f.task.route("Open Doodle Chrome", { voice: true, speech: false }).type,
    "lookup",
  );
  for (const phrase of [
    "Open Google Home",
    "Open Chrome profile",
    "Open Doodle Chromium",
    "Open Another Chrome",
    "Open Chrome Canary",
  ])
    assert.notEqual(f.task.route(phrase, { voice: true })?.id, "chrome");
  const r = await f.send("Open Doodle Chrome");
  assert.equal(r.paused, true);
  assert.match(r.text, /Should I open Google Chrome instead/);
  assert.deepEqual(f.opened, []);
  await f.send("Yes please");
  assert.deepEqual(f.opened, ["chrome"]);
});
test("diagnosis distinguishes running Chrome and absent Chromium without opening or focusing", async () => {
  const f = fixture();
  const r = await f.send(
    "Why did it say Chromium is missing when Chrome is open?",
  );
  assert.match(
    r.text,
    /Google Chrome · launcher google-chrome-stable · 1 open window/,
  );
  assert.match(r.text, /Chromium · no known launcher · 0 open windows/);
  assert.deepEqual(f.opened, []);
  await f.send("yes");
  assert.deepEqual(f.opened, ["chrome"]);
  assert.equal(f.cloud.length, 0);
});
test("failure checks and correction resume the remaining steps but a new task never does", async () => {
  const f = fixture();
  const r = await f.send(
    "Open Firefox then check battery level and set volume to 47%",
  );
  assert.ok(r.paused);
  assert.match(r.text, /Still to do/);
  assert.deepEqual(f.checks, []);
  await f.click("Check apps");
  const next = await f.send("Use Google Chrome instead");
  assert.match(next.text, /Battery 76%/);
  assert.match(next.text, /47%/);
  assert.equal(f.applied.length, 0);
  const applied = await f.click("Apply once");
  assert.equal(f.applied[0].value, 47);
  assert.match(applied.text, /Google Chrome is active/);
  assert.match(applied.text, /Verified setting/);
  assert.equal(f.task.plan, null);
  await f.send("Open Firefox then open Terminal");
  await f.send("open Gmail");
  assert.equal(f.task.plan, null);
  assert.deepEqual(f.opened, ["firefox", "chrome", "firefox", "gmail"]);
});
test("failure alternatives, review and correction tokens are one-time, scoped and expiring", async () => {
  const f = fixture();
  let choice = f.button("Open Google Chrome", await f.send("open firefox"));
  f.clock += 120001;
  assert.equal(f.task.consume(choice.id), undefined);
  assert.notEqual(f.task.route("Yes").type, "app");
  const proposal = await f.send("set volume to 30%");
  const old = f.button("Apply once", proposal).id;
  await f.send("no, set volume to 20%");
  assert.equal(f.task.consume(old), undefined);
  const current = f.button("Apply once", await f.send("set volume to 20%")).id;
  assert.equal(f.task.consume(current).proposal.value, 20);
  assert.equal(f.task.consume(current), undefined);
  assert.deepEqual(f.applied, []);
});
test("pause preserves recent turns, revokes settings, and end clears task on both surfaces", async () => {
  const f = fixture();
  let paused = 0,
    ended = 0;
  f.task.onPause = () => paused++;
  f.task.onEnd = () => ended++;
  const r = await f.send("mute");
  const id = f.button("Apply once", r).id;
  assert.ok((await f.send("pause")).paused);
  assert.equal(f.task.consume(id), undefined);
  assert.equal(paused, 1);
  assert.equal(f.task.turns.length, 1);
  const verify = await f.click("Continue");
  assert.equal(f.applied.length, 0);
  assert.ok(f.button("Apply once", verify));
  assert.equal((await f.send("end task")).kind, "stop");
  assert.equal(ended, 1);
  assert.equal(f.task.goal, "");
  assert.match((await f.send("show task history")).text, /No earlier turns/);
});
test("unsuccessful app verification and a previously unknown menu entry support a real follow-up", async () => {
  const f = fixture();
  f.launch = () => ({ verified: false });
  assert.ok((await f.send("Open Google Chrome")).paused);
  const found = await f.send("open Pinta");
  assert.match(found.text, /system app menu/);
  assert.deepEqual(f.opened, ["chrome"]);
  await f.click("Open Pinta once");
  assert.deepEqual(f.opened, ["chrome", "Pinta"]);
  const miss = await f.send("Open RainCloud");
  assert.ok(miss.paused);
  assert.match((await f.click("Investigate")).text, /Local answer/);
  assert.equal(f.cloud.length, 0);
});
test("what it is told to remember is kept at once, shown, and forgotten again", async () => {
  const f = fixture();
  assert.equal((await f.send("remember that I prefer dark themes")).text, "I’ll remember that.");
  await f.send("from now on answer in German");
  assert.deepEqual(f.notes, ["I prefer dark themes", "from now on answer in German"]);
  await f.send("end task");
  assert.match((await f.send("what do you remember about me?")).text, /prefer dark[^]*German/);
  assert.deepEqual(f.task.turns, []);
  await f.send("clear memory");
  assert.deepEqual(f.notes, []);
});
test("automatic routing uses only an eligible typed question, falling back to local on error", async () => {
  const f = fixture();
  const q = "Describe the architecture of a desktop compositor.";
  await f.send("check battery");
  assert.equal((await f.send(q)).source, "Codex · ChatGPT");
  assert.deepEqual(f.cloud, [q]);
  assert.match((await f.send(q, { voice: true })).source, /Local/);
  await f.send("Think harder");
  await f.send("Explain that architecture in depth");
  assert.deepEqual(f.cloud, [q]);
  await f.send("local only");
  assert.equal(f.task.auto, false);
  await f.send(q);
  await f.send("end task");
  assert.equal(f.task.auto, false);
  await f.send("hybrid mode");
  f.error = true;
  assert.match((await f.send(q)).source, /unavailable/);
  assert.deepEqual(f.cloud, [q, q]);
  await f.send("Ask cloud: a manually reviewed task");
  assert.deepEqual(f.drafts, ["a manually reviewed task"]);
  assert.equal(f.cloud.length, 2);
});
test("ordinary desktop tasks never hand off to another agent", async () => {
  const f = fixture();
  for (const command of [
    "Can you organize my project?",
    "Check battery",
    "What is my default browser?",
    "Open Firefox",
  ]) {
    const reply = await f.send(command);
    assert.doesNotMatch(
      JSON.stringify(reply),
      /hermes|workstation-ai|handoff/i,
    );
    assert.equal(f.cloud.length, 0);
  }
  assert.deepEqual(f.opened, ["firefox"]);
});
test("widget guidance, follow-up and change retain exact frozen proposal through approval", async () => {
  const f = fixture();
  assert.match(
    (
      await f.send(
        "How do I add the microphone widget to the top bar on Omarchy?",
      )
    ).text,
    /omarchy bar put/,
  );
  assert.match(
    (await f.send("How do I remove just that widget later?")).text,
    /plugin disable omarchy.microphone/,
  );
  assert.equal(
    f.task.last.buttons.some((b) => b.label === "Apply once"),
    false,
  );
  const r = await f.send("add the microphone widget");
  const action = f.task.consume(f.button("Apply once", r).id);
  assert.equal(action.type, "applyWidget");
  assert.ok(Object.isFrozen(action.proposal));
  assert.equal(action.proposal.id, "omarchy.microphone");
});
test("questions about visible controls stay on the local desktop vision path", () => {
  const f = fixture();
  for (const question of [
    "What word is on the big blue button in the middle of the desktop? Answer with one word.",
    "What does that green button say?",
    "What is the battery percentage in this window?",
    "Where is the Save icon?",
    "Can you read the label?",
  ])
    assert.equal(f.task.route(question), undefined, question);
  assert.equal(f.task.route("What is my battery percentage?").type, "check");
  assert.equal(f.task.route("What do you see installed?").type, "check");
  assert.equal(f.task.route("Which desktop theme am I using?").type, "check");
  assert.equal(
    f.task.route("How can I design accessible buttons?").type,
    "reason",
  );
});
test("literal text, saved actions, point targets and quoted commands never split into app actions", () => {
  const f = fixture();
  for (const text of [
    "type open Chrome then open Gmail",
    "paste show skills",
    "click the microphone widget",
    "press Tab",
    "scroll down",
  ]) {
    assert.equal(f.task.route(text), undefined, text);
  }
  assert.equal(f.task.route("Open Gmail", { saved: true }), undefined);
  assert.equal(f.task.route("Open Gmail", { point: true }), undefined);
  assert.equal(
    f.task.route("Open Gmail", { step: { action: "type" } }),
    undefined,
  );
  assert.notEqual(
    f.task.route("tell me 'open Chrome then open Gmail'")?.type,
    "sequence",
  );
  assert.equal(safeDraft("Open Chrome\nPress Tab", f.task.apps, machine), null);
  assert.equal(safeDraft("Open Hermes", f.task.apps, machine), null);
  assert.deepEqual(f.task.route("Open Hermes"), { type: "app", id: "hermes" });
});
test("model data can ask for a bounded read or offer a draft, never execute it", async () => {
  const f = fixture();
  f.responses.push(
    { check: "battery" },
    { check: "skill:test-guide" },
    { say: "Please review", draft: "Open Chrome" },
  );
  await f.send("Help with a simple task");
  assert.equal(f.ask.length, 3);
  assert.deepEqual(f.checks, ["battery"]);
  assert.match(JSON.stringify(f.ask[2]), /Facts only/);
  assert.deepEqual(f.opened, []);
  await f.click("Open Google Chrome");
  assert.deepEqual(f.opened, ["chrome"]);
  f.responses.push({
    say: "Review steps",
    draft: "Open Gmail then open Terminal",
    check: "write",
  });
  const r = await f.send("Suggest a next step");
  assert.equal(
    r.buttons.some((b) => b.label.includes("Open")),
    false,
  );
  assert.deepEqual(f.applied, []);
  assert.equal(f.ask.length, 4);
});
test("model-invented paths are not promoted and typed content omitted from failure memory", async () => {
  const f = fixture();
  f.responses.push({ say: "Try /etc/an-invented-configuration" });
  const r = await f.send("How do I fix a custom desktop menu?");
  assert.doesNotMatch(r.text, /invented/);
  f.task.blocked("type A private paragraph to be omitted", "Focus lost");
  assert.doesNotMatch(JSON.stringify(f.task.turns), /private paragraph/);
  assert.equal(
    f.task.last.buttons.some((b) => b.label === "Ask cloud…"),
    false,
  );
});
test("a panel release cannot kill the shared model during an independent question", async () => {
  const m = new Models();
  const signal = new AbortController();
  let end,
    stops = 0;
  m.reason.request = () =>
    new Promise((resolve) => {
      end = resolve;
    });
  m.reason.stop = () => stops++;
  const call = m.reason.ask([], signal.signal, 20);
  m.stop();
  assert.equal(stops, 0);
  end("finished");
  await call;
  m.stop();
  assert.equal(stops, 1);
});
test("common desktop phrases use direct verified observations or proposals", async () => {
  const f = fixture();
  for (const [input, topic] of [
    ["How loud are the speakers right now?", "audio"],
    ["Which browser is set to handle links?", "defaults"],
    ["Which theme am I running?", "theme"],
    ["Do not change the volume, tell me the level", "audio"],
    ["What app handles mailto links?", "defaults"],
  ])
    assert.deepEqual(f.task.route(input).topics, [topic], input);
  await f.send("Bring up my inbox");
  assert.deepEqual(f.opened, ["gmail"]);
  assert.match(
    (await f.send("Is this computer able to use my fingerprint?")).text,
    /Unsupported/,
  );
  for (const input of [
    "gpu",
    "check GPU",
    "What’s using my GPU?",
    "Why is the GPU at 100%?",
    "Which apps are using the GPU right now?",
  ]) {
    assert.equal(f.task.route(input).type, "gpu", input);
    assert.match((await f.send(input)).text, /Compute 0 ms/);
  }
  assert.equal(
    f.task.route("Change my default browser to Firefox").type,
    "reason",
  );
  assert.equal(
    f.task.route("Open Gmail and send a message to Sarah").type,
    "reason",
  );
  assert.equal(f.cloud.length, 0);
  assert.equal(f.ask.length, 0);
});
test("a relative setting proposal is passed through by identity and never applied by a spoken yes", async () => {
  const f = fixture(),
    change = Object.freeze({
      kind: "volume",
      value: 25,
      label: "25% instead of 30%",
    });
  f.task.brain.machine.isRelative = machine.isRelative;
  f.task.brain.machine.relative = async () => change;
  await f.send("Lower the volume a little");
  const next = await f.send("Yes", { voice: true });
  assert.equal(f.applied.length, 0);
  await f.click("Apply once", next);
  assert.strictEqual(f.applied[0], change);
});
test("short inventory and recovery requests stay local", async () => {
  const f = fixture();
  assert.equal(f.task.route("Show widgets").intent.kind, "list");
  const answer = await f.send("Check apps");
  assert.deepEqual(answer.checks, ["windows", "defaults"]);
  assert.equal(f.ask.length, 0);
  assert.equal(f.cloud.length, 0);
});
test("undo follows only a verified setting, needs another click, expires and clears", async () => {
  const f = fixture();
  const p = Object.freeze({
    kind: "volume",
    value: 40,
    label: "Undo last change · Set output volume to 40%",
    restore: true,
  });
  f.task.brain.machine.change = async (proposal, signal, accept) => {
    f.applied.push(proposal);
    if (proposal !== p) accept(p);
    return "Verified setting";
  };
  const begin = async () =>
    f.click("Apply once", await f.send("Set volume to 50%"));
  assert.match((await f.send("undo that")).text, /no recent setting/);
  const review = await f.click("Undo…", await begin());
  assert.match(review.text, /40%/);
  assert.equal(f.applied.length, 1);
  await f.click("Apply once", await f.send("yes"));
  assert.equal(f.applied[1], p);
  assert.match((await f.send("undo that")).text, /no recent setting/);
  await begin();
  f.clock += 115000;
  const stale = await f.send("undo");
  f.clock += 7000;
  assert.match((await f.click("Apply once", stale)).text, /period has ended/);
  assert.equal(f.applied.length, 3);
  await begin();
  await f.send("end task");
  assert.match((await f.send("undo")).text, /no recent setting/);
});
test("a blank compose needs an explicit click, and names or content never pass this route", async () => {
  const f = fixture();
  let count = 0;
  f.task.brain.launcher.canCompose = () => true;
  f.task.brain.launcher.compose = async (signal) => {
    signal.throwIfAborted();
    count++;
    return "Check Gmail";
  };
  assert.notEqual(f.task.route("Compose an email to Sarah")?.type, "compose");
  assert.notEqual(
    f.task.route("Open a new email draft and send it")?.type,
    "compose",
  );
  const result = await f.send("Start a new email draft");
  assert.equal(count, 0);
  await f.click("Open blank draft", result);
  assert.equal(count, 1);
});
test("an interruption never launches the next operation from the old plan", async () => {
  const f = fixture();
  const c = new AbortController();
  f.launch = async () => {
    c.abort();
    return { verified: true };
  };
  await assert.rejects(
    f.send("Open Gmail and open Chrome", { signal: c.signal }),
    /abort/i,
  );
  assert.deepEqual(f.opened, ["gmail"]);
});

test("a veto of a spoken sequence takes priority over all its parts", async () => {
  const { revised } = require("../live/speech-speed");
  for (const [q, verb] of [
    ["Open Chrome, check battery, cancel that", "Stop"],
    ["Open Chrome, check battery, never mind", "Stop"],
    ["Open Chrome, check battery, no, stop", "Stop"],
    ["Open Chrome, check battery, no, open Calculator", "Pause"],
    ["Open Chrome then check battery, no, wait", "Pause"],
    ["Open Chrome then check battery, do not open Chrome", "Pause"],
    ["Open Chrome then check battery, actually do not do that", "Pause"],
    ["Open Chrome then check battery unless I say so", "Pause"],
    ["Open Chrome then check battery instead of opening Chrome", "Pause"],
    ["Set volume to 20% then check battery, no, 30%", "Pause"],
  ]) {
    assert.equal(revised(q), verb, q);
    for (const text of [q, revised(q)]) {
      const f = fixture();
      const response = await f.send(text, { voice: true });
      assert.deepEqual(
        [f.opened, f.checks, f.applied, f.ask, f.cloud],
        [[], [], [], [], []],
        text,
      );
      assert.ok(response.kind === "stop" || response.paused, text);
    }
  }
  for (const q of [
    "Type Open Chrome, check battery, no, stop",
    "Paste Open Chrome, check battery, no, stop",
    "Click Stop",
    "Click the Stop button",
    "Check whether my battery is charging",
    "Open Chrome and then check the battery",
  ])
    assert.equal(revised(q), q);
  const f = fixture();
  await f.send("Open Chrome and then check the battery", { voice: true });
  assert.deepEqual(f.opened, ["chrome"]);
  assert.deepEqual(f.checks, ["battery"]);
});
test("a rejected voice alternative cannot be revived by a casual yes or retry", async () => {
  for (const input of ["Yes", "Open it", "Retry", "Okay"]) {
    const f = fixture();
    const r = await f.send("Open Chromium", { voice: true });
    assert.ok(r.paused);
    f.task.interruptReview();
    await f.send("No", { voice: true });
    assert.equal(f.task.follow, null);
    assert.equal(f.task.lastApp, null);
    assert.equal(f.task.plan, null);
    assert.notEqual(f.task.route(input, { voice: true })?.type, "app", input);
    assert.deepEqual(f.opened, ["chromium"]);
  }
});
test("a spoken level correction keeps only independent reads after fresh approval", async () => {
  const f = fixture();
  const request = await f.send("Set volume to 20% and then check battery", {
    voice: true,
  });
  const old = f.button("Apply once", request).id;
  f.task.interruptReview();
  const corrected = await f.send("No, 30%", { voice: true });
  assert.match(corrected.text, /30%/);
  assert.match(corrected.text, /check battery/);
  assert.doesNotMatch(corrected.text, /20%/);
  assert.equal(f.task.consume(old), undefined);
  assert.deepEqual([f.applied, f.checks], [[], []]);
  await f.click("Apply once", corrected);
  assert.deepEqual(
    f.applied.map((p) => p.value),
    [30],
  );
  assert.deepEqual(f.checks, ["battery"]);
  assert.equal(f.task.plan, null);
  const g = fixture();
  await g.send("Set volume to 20% and then open Chrome", { voice: true });
  g.task.interruptReview();
  await g.click("Apply once", await g.send("No, 30%", { voice: true }));
  assert.deepEqual(g.opened, []);
  assert.equal(g.task.plan, null);
});

test("two named voice diagnostics use one local request without launching apps or reasoning", async () => {
  const f = fixture();
  const q = "Check my battery and show the display resolution.";
  const r = await f.send(q, { voice: true });
  assert.deepEqual(f.checks, ["battery", "display"]);
  assert.match(r.text, /Battery 76%/);
  assert.match(r.text, /observation display/);
  assert.deepEqual([f.opened, f.applied, f.cloud, f.ask], [[], [], [], []]);
});

test("two mail apps that both fail are not offered in turn", async () => {
  const f = fixture();
  f.launch = async () => {
    throw Object.assign(Error(), { code: "FAILED" });
  };
  f.task.brain.launcher.inventory().push({ id: "mail", name: "Mail", installed: true, methods: ["mail"], windows: 0 });
  let r = await f.send("open Gmail");
  for (let i = 0; i < 4 && r.buttons?.some((b) => /^Open /.test(b.label)); i++) {
    const b = r.buttons.find((b) => /^Open /.test(b.label));
    r = await f.task.handle(f.task.consume(b.id), { signal: new AbortController().signal, status() {} });
  }
  assert.deepEqual(f.opened, ["gmail", "mail"]);
  assert.ok(!r.buttons.some((b) => /^Open /.test(b.label)));
});
