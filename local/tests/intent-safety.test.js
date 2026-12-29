"use strict";
// Top-bar task boundary only. No Electron, GUI, desktop calls or inference.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const intent = require("../live/local-intent");

const apps = [
  "browser",
  "terminal",
  "files",
  "calculator",
  "editor",
  "settings",
  "chrome",
];
function fixture() {
  const launches = [],
    asks = [],
    advice = [];
  let clock = 500;
  const now = () => clock;
  const signal = new AbortController().signal;
  const task = new Task({
    now,
    operator: new Operator({ now, desktop: { candidate: () => false } }),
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
    brain: {
      machine: require("../live/machine"),
      launcher: {
        inventory: () =>
          apps.map((id) => ({
            id,
            name: id === "chrome" ? "Google Chrome" : id,
            installed: true,
          })),
        async launch(id) {
          launches.push(id);
          return { verified: true };
        },
      },
      models: {
        decision: {
          async ask(request) {
            asks.push(request);
            return {
              choice: request.goal.includes("calculator") ? "P" : "N",
              confidence: 1,
            };
          },
        },
      },
      async advise(text, turns, signal, options) {
        advice.push(options);
        return { say: "Mock reply" };
      },
      stop() {},
    },
  });
  function submit(input, voice = false) {
    const route = task.route(input, { voice });
    return task.handle(route, { input, signal, voice });
  }
  async function suggest() {
    const reply = await submit("I need a terminal");
    const button = reply.buttons.find(
      (b) => b.primary && b.label === "Open terminal",
    );
    assert.ok(button, reply.text);
    assert.deepEqual(launches, []);
    assert.equal(asks.length, 1);
    assert.equal(asks[0].desktop, true);
    return button.id;
  }
  return {
    task,
    signal,
    launches,
    asks,
    advice,
    submit,
    suggest,
    expire: () => (clock += 61000),
  };
}

test("every letter resolves to its own canonical desktop route", () => {
  const { task, launches } = fixture();
  const routes = [
    "check:audio",
    "check:display",
    "check:battery",
    "check:workspaces",
    "diagnose:disk",
    "check:system",
    "gpu",
    "diagnose:performance",
    "check:windows",
    "diagnose:failed",
    "check:theme",
    "check:defaults",
    ...apps.map((id) => "app:" + id),
  ];
  assert.deepEqual(
    intent.list.map((option) => intent.resolve(option.id, task)?.option.route),
    routes,
  );
  assert.deepEqual(launches, []);
});

for (const voice of [false, true]) {
  const origin = voice ? "spoken" : "typed";
  test(
    origin +
      " 'open it' must not launch the previous app while reviewing a different app",
    async () => {
      const { task, suggest, launches } = fixture();
      task.lastApp = "chrome";
      await suggest();
      for (const phrase of [
        "open it",
        "open that",
        "launch it",
        "use that one",
      ]) {
        const route = task.route(phrase, { voice });
        assert.ok(
          !["app", "suggestedTask", "sequence", "catalog", "lookup"].includes(
            route?.type,
          ),
          phrase,
        );
      }
      assert.deepEqual(launches, []);
    },
  );
  test(
    origin + " generic assent cannot stand in for a trusted button",
    async () => {
      for (const phrase of ["yes", "go ahead", "do it"]) {
        const { submit, suggest, launches, asks } = fixture();
        await suggest();
        await submit(phrase, voice);
        assert.deepEqual(launches, [], phrase);
        assert.equal(asks.length, 1, phrase);
      }
    },
  );
}

test("a fresh typed correction can replace the suggestion without executing either", async () => {
  const { task, submit, suggest, launches, asks, advice } = fixture();
  const oldId = await suggest();
  const reply = await submit("I need a calculator");
  assert.equal(asks.length, 2);
  assert.ok(
    reply.buttons.some((b) => b.primary && b.label === "Open calculator"),
    reply.text,
  );
  assert.equal(task.consume(oldId), undefined);
  assert.deepEqual(launches, []);
  assert.deepEqual(advice, []);
});

test("voice cannot initiate a desktop suggestion", async () => {
  const { submit, launches, asks } = fixture();
  await submit("I need a terminal", true);
  assert.deepEqual(asks, []);
  assert.deepEqual(launches, []);
});

test("model output, a copied route, voice, an interruption or expiry cannot approve an app", async () => {
  for (const kind of ["copy", "voice", "interrupt", "expiry"]) {
    const { task, signal, suggest, launches, expire } = fixture();
    const id = await suggest();
    const route = task.consume(id);
    assert.equal(route.type, "suggestedTask");
    if (kind === "interrupt") task.interruptReview();
    if (kind === "expiry") expire();
    await task.handle(kind === "copy" ? { ...route } : route, {
      signal,
      input: "",
      voice: kind === "voice",
    });
    assert.deepEqual(launches, [], kind);
  }
});

test("a fresh trusted choice executes its fixed command exactly once", async () => {
  const { task, signal, suggest, launches } = fixture();
  const id = await suggest();
  const route = task.consume(id);
  assert.equal(task.consume(id), undefined);
  await task.handle(route, { signal, input: "" });
  await task.handle(route, { signal, input: "" });
  assert.deepEqual(launches, ["terminal"]);
});

test("negative and uncertain requests never reach the desktop selector, unrelated ones get no offer", async () => {
  const phrases = [
    "I wouldn’t open Chrome",
    "I wouldn't open Chrome",
    "Don't open a terminal",
    "Never launch a browser",
    "Maybe launch a browser",
    "Should I use a terminal?",
    "If possible open Chrome",
    "Open Chrome or a terminal",
  ];
  assert.deepEqual(phrases.filter(intent.eligible), []);
  // An unrelated question may be read by the small embedding model, but it
  // may not start d1, which would otherwise answer "terminal" here.
  for (const q of ["Tell me a joke", "What’s the weather today?"]) {
    const { submit, asks, launches, task, advice } = fixture();
    await submit(q);
    assert.deepEqual(asks, [], q);
    assert.deepEqual(launches, [], q);
    assert.equal(task.suggestedTask, null, q);
    assert.equal(advice.length, 1, q);
  }
});

test("an interruption invalidates an unfinished d1 choice even if the worker does not receive an abort", async () => {
  const { task, submit, launches } = fixture();
  let resolve;
  task.brain.models.decision.ask = () =>
    new Promise((res) => {
      resolve = res;
    });
  const turn = submit("I need a terminal");
  assert.equal(typeof resolve, "function");
  task.interruptReview();
  resolve({ choice: "N", confidence: 1 });
  await assert.rejects(turn, { name: "AbortError" });
  assert.equal(task.suggestedTask, null);
  assert.equal(task.pending.size, 0);
  assert.deepEqual(launches, []);
});
test("a broken decision worker or nonsensical scores fall back to ordinary advice", async () => {
  for (const value of [
    undefined,
    {},
    { choice: "T", confidence: 1 },
    { choice: "N", confidence: 0.799 },
    { choice: "N", confidence: 1.01 },
    { choice: "N", confidence: NaN },
    { choice: "NN", confidence: 1 },
    { choice: "N", confidence: "1" },
  ]) {
    const { task, submit, advice, launches } = fixture();
    task.brain.models.decision.ask = async () => {
      if (!value) throw Error("worker failed");
      return value;
    };
    await submit("I need a terminal");
    assert.equal(advice.length, 1);
    assert.equal(task.suggestedTask, null);
    assert.deepEqual(launches, []);
  }
});
test("answer locally does not trigger online advice or another selection", async () => {
  const { task, asks, advice, submit, signal, launches } = fixture();
  const first = await submit("I need a terminal");
  await task.handle(
    task.consume(first.buttons.find((b) => b.label === "Answer locally").id),
    { input: "", signal },
  );
  assert.equal(advice.length, 1);
  assert.equal(advice[0].allowCloud, false);
  assert.equal(asks.length, 1);
  assert.equal(task.suggestedTask, null);
  assert.deepEqual(launches, []);
});
test("only the current dismissal handle can clear an offer", async () => {
  const { task, suggest, submit } = fixture();
  const old = await suggest();
  const current = await submit("I need a calculator");
  task.dismissChoice(old);
  assert.ok(task.suggestedTask);
  task.dismissChoice(current.suggestion);
  assert.equal(task.suggestedTask, null);
  assert.equal(task.paused, false);
  assert.equal(task.consume(current.suggestion), undefined);
});

test("speech, visual observations, compound actions and shortcuts cannot request automatic cloud advice", () => {
  const { task } = fixture();
  const q = "Compare display compositors and window managers";
  const ordinary = task.route(q);
  assert.equal(ordinary.allowCloud, true);
  for (const kind of [
    "step",
    "voice",
    "speech",
    "visual",
    "part",
    "point",
    "saved",
  ]) {
    const route = task.route(q, { [kind]: true });
    assert.notEqual(route?.allowCloud, true, kind);
  }
});
test("precise requests yield a single reviewed local choice without model inference", async () => {
  const { task, submit, asks, advice, launches, signal } = fixture();
  const result = await submit("I need the calculator open");
  assert.equal(asks.length, 0);
  assert.equal(advice.length, 0);
  assert.equal(task.last.source, "Desktop shortcut · Local");
  assert.ok(
    result.buttons.some((b) => b.primary && b.label === "Open calculator"),
  );
  assert.equal(launches.length, 0);
  const ticket = task.consume(result.suggestion);
  assert.equal(task.consume(result.suggestion), undefined);
  await task.handle(ticket, { signal, input: "" });
  await task.handle(ticket, { signal, input: "" });
  assert.deepEqual(launches, ["calculator"]);
});
test("local shortcuts match complete clauses and reject negation, changes and mixed requests", () => {
  for (const [q, id] of [
    ["Could you bring up the file manager?", "files"],
    ["I want Google Chrome open", "chrome"],
    ["How much juice do I have left?", "battery"],
    ["How much memory is free?", "memory"],
    ["What's the current screen brightness?", "brightness"],
    ["Which apps are using the most CPU?", "processes"],
    ["Which workspace am I currently using?", "workspace"],
    ["What's my default browser?", "defaults"],
  ])
    assert.equal(intent.quick(q), id, q);
  for (const q of [
    "Can I open the calculator?",
    "Is the calculator open?",
    "Do not bring up the file manager",
    "Open the terminal or my files",
    "Let's turn up the brightness",
    "Maybe open the browser",
    "How can I change the current theme?",
    "Bring up the terminal and paste these commands",
    "Open Google Chrome history",
    "Which workspace am I on after reboot?",
    "I might need Google Chrome open",
    "How much RAM is free on a Mac?",
    "My system settings are wrong",
    "Check the battery in my headphones",
    "How do I pull up a terminal?",
  ])
    assert.equal(intent.quick(q), undefined, q);
});

test("a semantic match needs the fresh user button. Live and spoken paths cannot mint one", async () => {
  const { task, submit, launches, asks, signal } = fixture();
  const row = Buffer.from(
    require("../live/desktop-vectors.json").weights.calculator,
    "base64",
  );
  const signed = Array.from({ length: 384 }, (_, i) => row.readFloatLE(4 * i));
  const length = Math.hypot(...signed);
  task.brain.models.semantic = {
    async embed() {
      return [signed.map((x) => x / length)];
    },
  };
  const q = "I need a calculator";
  for (const opts of [
    { voice: true },
    { live: true },
    { visual: true },
    { part: true },
  ]) {
    const r = task.route(q, opts);
    assert.equal(task.suggestible.has(r), false);
  }
  const reply = await submit(q);
  assert.equal(task.last.source, "Suggested by MiniLM · Local");
  assert.deepEqual(launches, []);
  assert.deepEqual(asks, []);
  const route = task.consume(reply.suggestion);
  assert.equal(task.consume(reply.suggestion), undefined);
  await task.handle(route, { signal, input: "" });
  await task.handle(route, { signal, input: "" });
  assert.deepEqual(launches, ["calculator"]);
});
test("a pending local decision cannot inherit a newly selected cloud profile or broader policy", async () => {
  for (const scenario of ["profile", "disabled", "enabled", "unchanged"]) {
    const { task, submit, advice } = fixture();
    task.auto = scenario !== "enabled";
    task.brain.online = { active: { fingerprint: "original" } };
    let finish;
    task.brain.models.decision.ask = () =>
      new Promise((r) => {
        finish = r;
      });
    const turn = submit("I need a terminal");
    assert.equal(typeof finish, "function");
    if (scenario === "profile")
      task.brain.online.active.fingerprint = "changed";
    if (scenario === "disabled") task.auto = false;
    if (scenario === "enabled") task.auto = true;
    finish(null);
    await turn;
    assert.equal(advice.length, 1);
    assert.equal(advice[0].allowCloud, scenario === "unchanged", scenario);
  }
});
test("precise read-only questions use the same route in the Live panel and bar", () => {
  const { task } = fixture();
  const q = "How much room is left on my drive?";
  const route = task.route(q);
  assert.equal(route.type, "diagnose");
  assert.equal(route.intent.kind, "disk");
  assert.deepEqual(task.route(q, { live: true }), route);
});

test("a single follow-on instruction can yield a choice only, conflicting or private qualifiers cannot", async () => {
  const { task, launches, submit } = fixture();
  const q = "I need to total some numbers. Could you bring up the calculator?";
  assert.equal(intent.eligible(q), true);
  assert.equal(intent.quick(q), undefined);
  const reply = await submit(q);
  assert.equal(task.last.source, "Desktop shortcut · Local");
  assert.ok(
    reply.buttons.some((b) => b.primary && b.label === "Open calculator"),
  );
  assert.deepEqual(launches, []);
  for (const bad of [
    "I need a password. Open a terminal.",
    "I was told not to do it. Open a calculator.",
    "I think you should wait. Open Chrome",
    "I need you to open a terminal. Open my browser",
    "I want to share my screen. Launch Chrome",
    "I need a calculator. If it is safe, open it.",
    "Show me the service logs",
    "How much battery does my mouse have?",
  ])
    assert.equal(intent.eligible(bad), false, bad);
});

test("status questions use the specific observation and stay on device", () => {
  const { task } = fixture();
  for (const [q, status] of [
    ["Screen brightness?", "display"],
    ["Laptop speaker volume?", "audio"],
    ["Which app opens when I click an email address?", "defaults"],
    ["How much memory is still available for apps?", "system"],
  ]) {
    const result = task.route(q);
    assert.equal(result?.type, "check", q);
    assert.deepEqual(result.topics, [status], q);
  }
  for (const [q, kind] of [
    ["What’s my default shell?", "shell"],
    ["How many processes are running?", "processCount"],
    ["What's my default text editor?", "editor"],
    ["How many charge cycles has my battery had?", "cycles"],
  ])
    assert.deepEqual(task.route(q), { type: "diagnose", intent: { kind } }, q);
});
test("new app aliases require a complete name and retain the usual review", () => {
  assert.equal(intent.quick("Pop open a Google Chrome window"), "chrome");
  assert.equal(intent.quick("Pull up my usual web browser"), "browser");
  for (const q of [
    "Chrome window?",
    "Pop open a private Chrome window",
    "Open Chrome and read my tabs",
    "Close the Chrome window",
    "Screen brightness down?",
    "Increase laptop speaker volume?",
  ])
    assert.equal(intent.quick(q), undefined, q);
  for (const q of [
    "Create a folder",
    "Which folder is largest?",
    "How many processes are running?",
    "Show the largest folder on the drive",
  ])
    assert.equal(intent.eligible(q), false, q);
});

test("specific read-only requests take precedence over the general machine report", () => {
  const { task } = fixture();
  for (const [q, signature] of [
    ["Which version of Google Chrome is installed?", "diagnose:package"],
    ["What is my microphone input level set to?", "diagnose:micLevel"],
    ["What model is my graphics card?", "diagnose:graphics"],
    ["How many workspaces are there in total?", "diagnose:workspaceCount"],
    ["List the processes using the most CPU.", "diagnose:cpu"],
    ["Check how much disk space I have left.", "diagnose:disk"],
    ["How much room do I have left for files on this laptop?", "diagnose:disk"],
    ["Could you check my laptop's charge level?", "check:battery"],
    ["Can you tell me which theme my desktop is using?", "check:theme"],
    ["Show me the current desktop theme name.", "check:theme"],
    ["What percentage of the GPU am I using right now?", "gpu:"],
  ]) {
    const r = task.route(q);
    assert.equal(
      r?.type + ":" + (r?.intent?.kind || r?.topics?.join(",") || ""),
      signature,
      q,
    );
  }
});
test("a command prompt is a terminal alias only in a complete reviewed request", () => {
  const { task } = fixture();
  for (const [text, id] of [
    ["Could you bring up a command prompt for me?", "terminal"],
    ["I need a calculator on screen for a minute.", "calculator"],
  ]) {
    assert.equal(intent.quick(text), id);
    const r = task.route(text);
    assert.equal(r?.type, "reason");
    assert.ok(task.suggestible.has(r));
    assert.equal(r.allowCloud, false);
  }
  for (const q of [
    "Type a command prompt",
    "Open a command prompt then change the volume",
    "Please run a command prompt with a script",
    "Open a fresh terminal to type in",
    "I need a calculator on screen for a minute and then quit",
  ])
    assert.equal(intent.quick(q), undefined, q);
});

test("a statement about current work may precede one precise local observation", () => {
  const { task } = fixture();
  for (const [q, expected] of [
    [
      "Before I start the virtual machine, can you check how much memory is available?",
      "check:system",
    ],
    [
      "Before I play a recording, please tell me whether the speakers are muted.",
      "check:audio",
    ],
    [
      "My machine's been slow lately and I'd like a list of the programs using the most RAM.",
      "diagnose:ram",
    ],
    [
      "My laptop has been sluggish, so list the processes using the most CPU.",
      "diagnose:cpu",
    ],
    [
      "I've got a video to export and need to know how many gigs are free on my drive.",
      "diagnose:disk",
    ],
    [
      "I'm working on multiple desktops and could use a list of all my open windows.",
      "check:windows",
    ],
    [
      "The screen dimmed when I unplugged the laptop, and I'm curious what percentage the backlight is at now.",
      "check:display",
    ],
    [
      "I've got two mail clients installed and want to know which one opens when I click an email address.",
      "check:defaults",
    ],
  ]) {
    const r = task.route(q);
    assert.equal(
      r?.type + ":" + (r?.intent?.kind || r?.topics?.join(",") || ""),
      expected,
      q,
    );
    assert.ok(!r.allowCloud, q);
    assert.ok(!task.suggestible.has(r), q);
  }
});

test("an explicit app request after a first-person description is always a one-use suggestion", async () => {
  for (const [q, expected] of [
    [
      "I'm checking a receipt and could use the calculator app on screen.",
      "calculator",
    ],
    [
      "I was sorting photos earlier and need the file manager back in front.",
      "files",
    ],
    [
      "I'm reviewing a draft and could use my plain text editor on screen.",
      "editor",
    ],
  ]) {
    const { task, launches, asks, advice, submit } = fixture();
    const r = task.route(q);
    assert.ok(task.suggestible.has(r), q);
    assert.equal(r.allowCloud, false);
    assert.equal(intent.quick(q), expected);
    const reply = await submit(q);
    const b = reply.buttons.find(
      (v) => v.label === intent.list.find((i) => i.id === expected).label,
    );
    assert.ok(b, q);
    assert.deepEqual(launches, []);
    assert.deepEqual(asks, []);
    assert.deepEqual(advice, []);
    assert.equal(task.suggestible.has(task.route(q, { voice: true })), false);
  }
});

test("a background clause never discards negation, a condition or a second instruction", () => {
  for (const q of [
    "Before I leave, bring up the file manager.",
    "Before I play the video, only check my volume if my microphone is live.",
    "I'm not ready and need the calculator on screen.",
    "I'm checking my inbox and could use a calculator on screen.",
    "I was told to stop and need the terminal back in front.",
    "I'm working and don't open the calculator.",
    "I'm working on a form and could use Chrome on screen unless it's private.",
    "My laptop is loud, and maybe launch Chrome.",
    "I need to open my mail and need the terminal on screen.",
    "Show the time and tell me if my speakers are muted.",
    "I'm typing 'help' and need my terminal on screen.",
    "I was sorting files and could use the file manager on screen then close it.",
    "I'm checking a bill and could use the calculator on screen or my browser.",
    "I'm checking a bill and could use the calculator on screen and open Chrome.",
    "Before I try again, check my battery and turn the screen down.",
    "I'm working on text\nand need my editor on screen.",
  ]) {
    assert.equal(intent.quick(q), undefined, q);
    assert.equal(intent.eligible(q), false, q);
  }
});

test("quoted wording and physical requests cannot select a local desktop command", () => {
  for (const q of [
    "I wish I could see my battery percentage in the bar all the time",
    "Someone else is checking the GPU on their computer",
    "I'm editing a slide, does 'open my terminal' sound good?",
    "Pass me the pocket calculator",
    "My battery is low, so plug my charger in",
    "I figured out which editor is on my computer",
    "I'd like the brightness permanently visible",
    "I wish I had a calculator on screen",
  ]) {
    assert.equal(intent.eligible(q), false, q);
  }
  assert.equal(intent.eligible("What's the speaker volume?"), true);
  assert.equal(intent.eligible("I’m looking for my calculator"), true);
});
test("a workspace question alongside open windows retains both observations", () => {
  const { task } = fixture();
  const r = task.route(
    "Tell me which workspace I'm on and list all the open windows so I can arrange them.",
  );
  assert.deepEqual(r, { type: "check", topics: ["workspaces", "windows"] });
});

test("spoken-style questions distinguish the current reading from hardware or advice", () => {
  const { task } = fixture();
  for (const [q, expected] of [
    ["What's the current GPU utilization percentage?", "gpu:"],
    ["Show me the current graphics card load", "gpu:"],
    ["What model graphics card do I have?", "diagnose:graphics"],
    ["What percentage is my computer volume set to?", "check:audio"],
    ["What's the current brightness of my laptop screen?", "check:display"],
    [
      "Before I head out, how much charge is left on my laptop?",
      "check:battery",
    ],
    [
      "Before I start another app, how much RAM do I have to spare?",
      "check:system",
    ],
    [
      "Before I log out, could you tell me which application windows are still open?",
      "check:windows",
    ],
    [
      "I just switched desktops, so which workspace am I on now?",
      "check:workspaces",
    ],
    [
      "I saw a warning at startup and want to know if any systemd units are in a failed state.",
      "diagnose:failed",
    ],
    [
      "I'm setting up a second screen and need the name of the Omarchy theme I'm using here.",
      "check:theme",
    ],
    [
      "I'm working in daylight and wondering what percent brightness the screen is at.",
      "check:display",
    ],
    ["Got much room left on the SSD?", "diagnose:disk"],
  ]) {
    const r = task.route(q);
    assert.equal(
      r?.type + ":" + (r?.intent?.kind || r?.topics?.join(",") || ""),
      expected,
      q,
    );
    assert.ok(!r.allowCloud, q);
  }
  for (const q of [
    "What is a good GPU utilization percentage?",
    "Before I launch an app, don't tell me my current volume.",
    "What percentage of memory is GPU memory?",
    "What is the battery charge of my mouse?",
    "I just switched desktops, so move me to the next workspace",
    "I saw a warning and need Chrome on screen",
    "Before I log out, try to close all the windows.",
    "I saw a warning at boot and if any systemd units are in a failed state",
    "Can you get a shell up and running then paste a command?",
    "Get Chrome up and running and read my mail.",
    "Open the app and tell me if any services are failing",
    "I told my friend to check if any services are in a failed state",
    "I just disabled the service so tell me if it's working",
    "How much room will I need on the drive?",
    "I need to set the brightness of my laptop screen",
  ])
    assert.equal(intent.quick(q), undefined, q);
});

test("a request to get a named app running only produces a review", async () => {
  const { task, launches, submit } = fixture();
  for (const q of [
    "Could you get Chrome up and running?",
    "I'm doing some arithmetic and could use a calculator window on screen.",
  ]) {
    const route = task.route(q);
    assert.equal(route?.type, "reason", q);
    assert.equal(task.suggestible.has(route), true, q);
    assert.equal(route.allowCloud, false);
  }
  const r = await submit("Can you get my calculator up and running?");
  assert.ok(r.buttons.some((b) => b.label === "Open calculator"));
  assert.deepEqual(launches, []);
});
