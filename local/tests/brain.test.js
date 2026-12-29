"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Brain, sensitive, complex } = require("../live/brain");

const local = [
  "Don't use Anthropic. Explain CPU architecture in depth.",
  "No Gemini. Give me a deep analysis of batch scheduling.",
  "Explain the differences in depth without using the internal remote provider.",
  "Explain CPU architecture in depth without burning my credits.",
  "Explain CPU architecture in depth, avoid calling my custom model.",
  "Don't spend my allowance to explain the trade-offs.",
  "Skip paid models. Explain the GPU architecture in depth.",
  "Stay local, think harder about display architecture.",
  "Local only, compare window managers and compositors",
  "Explain the architecture in depth without using the cloud.",
  "Diagnose this issue but keep the whole analysis on this Mac.",
  "Think harder, don’t send it anywhere.",
  "Please troubleshoot locally only.",
  "Explain caching trade-offs. Don’t use Codex.",
  "Think harder — NO CLOUD.",
  "Discuss rendering architecture, on‑device only.",
  "Use the local model to diagnose rendering.",
  "Keep this local. Compare Wayland and X11.",
  "Please think harder but do not share.",
  "Walk me through this, only use Qwen.",
  "Stay   local. Think harder.",
  "Do it offline. Think harder.",
];
test("explicit local instructions veto even force and complex wording", () => {
  for (const q of local) assert.equal(sensitive(q), true, q);
});
test("questions about things that only this computer knows stay with it", () => {
  for (const value of [
    "someone" + "@" + "example.org",
    "／tmp／private",
    "my screen",
    "what I said",
    "what we discussed",
    "call notes",
    "dictated notes",
    "clipboard",
    "the file contents",
    "my \n  notes",
    "inline\ttext",
    "a\u200bb",
    "a\u202eb",
  ])
    assert.equal(sensitive("Think harder about " + value), true, value);
  for (const q of [null, {}, 0, "", "  ", "a ".repeat(701)])
    assert.equal(sensitive(q), true);
});
test("general expert questions stay eligible without treating simple tasks as complex", () => {
  for (const q of [
    "Compare X11 and Wayland for a laptop.",
    "Compare Vulkan vs. OpenGL on Linux.",
    "Explain the trade-offs of caching.",
    "Walk me through desktop troubleshooting.",
    "How can I optimise rendering on Linux?",
    "Explain compositor architecture in-depth.",
    "What are the root causes of frame drops?",
  ]) {
    assert.equal(sensitive(q), false, q);
    assert.equal(complex(q), true, q);
  }
  assert.ok(!sensitive("How can I optimize a voice assistant?"));
  for (const q of [
    null,
    {},
    0,
    "",
    "What is my battery level?",
    "Turn up volume",
    "Open Chrome",
    "What is MLX?",
    "Compare",
    "How much RAM do I have?",
  ])
    assert.equal(complex(q), false, q);
});
function fixture({ uncertain = true, failed = false } = {}) {
  const requests = [],
    localCalls = [];
  const brain = new Brain({
    library: {
      search: () => [],
      references: async () => [],
      apps: () => [],
      index: () => new Map(),
    },
    machine: {
      topics: ["system"],
      inspect: async () => "PRIVATE MACHINE NAME",
    },
    launcher: { inventory: () => [] },
    memory: { list: () => ["PRIVATE GPU NOTE"] },
    models: {
      reason: {
        ask: async (messages) => {
          localCalls.push(messages);
          return JSON.stringify({ say: "local", uncertain });
        },
      },
    },
    online: {
      ask: async (...args) => {
        requests.push(args);
        if (failed) throw Error("offline");
        return "remote";
      },
    },
  });
  const signal = new AbortController().signal;
  return {
    brain,
    requests,
    localCalls,
    signal,
    run: (q, opts) =>
      brain.advise(
        q,
        [{ user: "PRIVATE TURN", reply: "PRIVATE REPLY" }],
        signal,
        opts,
      ),
  };
}
test("forced reasoning never overrides a local veto or a disabled origin", async () => {
  const f = fixture();
  for (const q of [
    ...local,
    "Analyze the clipboard",
  ]) {
    assert.equal(
      (await f.run(q, { allowCloud: true, force: true })).say,
      "local",
    );
  }
  // The outer router sets allowCloud=false for voice and follow-up turns.
  for (const options of [{}, { allowCloud: false, force: true }]) {
    assert.equal(
      (await f.run("Explain compositor architecture", options)).say,
      "local",
    );
  }
  assert.equal(f.requests.length, 0);
});
test("a local tool check may escalate only the standalone question on uncertainty", async () => {
  const f = fixture();
  const q = "Diagnose GPU latency";
  const value = await f.run(q, { allowCloud: true });
  assert.equal(value.say, "remote");
  assert.equal(f.localCalls.length, 1);
  assert.match(JSON.stringify(f.localCalls), /PRIVATE MACHINE NAME/);
  assert.deepEqual(f.requests, [[q, { signal: f.signal }]]);
});
test("simple or resolved questions stay local and cloud failure falls back only once", async () => {
  const f = fixture({ uncertain: false });
  assert.equal(
    (await f.run("Diagnose GPU latency", { allowCloud: true })).say,
    "local",
  );
  assert.equal(f.requests.length, 0);
  const g = fixture({ failed: true });
  assert.equal(
    (await g.run("What is RAM?", { allowCloud: true })).say,
    "local",
  );
  assert.equal(g.requests.length, 0);
  assert.equal(
    (await g.run("Explain compositor architecture", { allowCloud: true })).say,
    "local",
  );
  assert.equal(g.requests.length, 1);
});

test("disconnected or capped providers fall back without an attempted model call", async () => {
  for (const [info, why] of [
    [{ offline: true, cap: 5, used: 0 }, /offline/i],
    [{ used: 0, cap: 0 }, /provider requests off/i],
    [{ used: 1, cap: 1 }, /daily limit reached/i],
  ]) {
    const f = fixture();
    f.brain.online.describe = () => info;
    const notes = [];
    const output = await f.run("Explain compositor architecture", {
      allowCloud: true,
      status: (s) => notes.push(s),
    });
    assert.equal(output.say, "local");
    assert.match(output.source, why);
    assert.deepEqual(f.requests, []);
    assert.ok(!notes.some((s) => s.includes("Codex · Thinking")));
  }
});

test("unclear references to a browser or screen stay local if the operator misses a route", async () => {
  const f = fixture();
  for (const q of [
    "Troubleshoot this page with me.",
    "Explain the trade-offs in the report open in my active tab.",
    "Explain the options on this website in depth.",
    "Diagnose my on-screen settings.",
    "Compare the choices on the shop page I have open.",
    "Troubleshoot what I’m looking at.",
    "Explain in depth the cost of this event on the page I have in front of me.",
    "Compare the choices in my browser in depth.",
    "Troubleshoot the frontmost window.",
    "Analyze what I'm pointing at in depth.",
    "Troubleshoot the site in this tab.",
    "Compare prices on the auction website on my screen.",
    "Diagnose the problem in this window.",
  ]) {
    assert.equal(
      (await f.run(q, { allowCloud: true, force: true })).say,
      "local",
      q,
    );
  }
  assert.deepEqual(f.requests, []);
  for (const q of [
    "Explain browser architecture in depth.",
    "Compare page caching strategies for dynamic websites.",
    "What are the trade-offs in virtual desktop design?",
    "Diagnose GPU latency.",
  ])
    assert.equal(sensitive(q), false, q);
});

test("a standalone comparison makes one bounded provider request without local context", async () => {
  const f = fixture({ uncertain: false });
  const q = "Compare deferred rendering and forward rendering.";
  const online = f.brain.online;
  online.active = { fingerprint: "selected" };
  online.askAutomatic = async function (text, opts) {
    assert.equal(this, online);
    assert.equal(text, q);
    assert.equal(opts.signal, f.signal);
    assert.equal(opts.expected, "selected");
    return "one pass";
  };
  assert.equal((await f.run(q, { allowCloud: true })).say, "one pass");
  assert.equal(f.localCalls.length, 0);
  assert.equal(f.requests.length, 0);
  assert.equal(
    (await f.run(q, { allowCloud: true, followUp: true })).say,
    "local",
  );
  assert.equal(
    (await f.run("Compare my GPU and my CPU", { allowCloud: true })).say,
    "local",
  );
  assert.equal(f.localCalls.length, 2);
});
test("a slow or paused automatic provider never triggers a second billable request", async () => {
  const f = fixture();
  const testQuestion = "Explain compositor architecture";
  let attempts = 0,
    remaining = 0;
  f.brain.online.automaticCooldownMs = () => remaining;
  f.brain.online.askAutomatic = async () => {
    attempts++;
    remaining = 30000;
    throw Object.assign(Error(), { code: "TIMEOUT" });
  };
  for (const why of [/too slow/i, /paused/i]) {
    const notes = [];
    const result = await f.run(testQuestion, {
      allowCloud: true,
      status: (s) => notes.push(s),
    });
    assert.equal(result.say, "local");
    assert.match(result.source, why);
    assert.ok(notes.some((s) => why.test(s)));
  }
  assert.equal(attempts, 1);
  assert.equal(f.localCalls.length, 2);
  assert.equal(f.requests.length, 0);
});
test("stop while waiting for an automatic provider never starts a fallback", async () => {
  const f = fixture();
  const stop = new AbortController();
  f.brain.online.askAutomatic = async () => {
    stop.abort();
    stop.signal.throwIfAborted();
  };
  await assert.rejects(
    f.brain.advise("Explain compositor architecture", [], stop.signal, {
      allowCloud: true,
    }),
    { name: "AbortError" },
  );
  assert.equal(f.localCalls.length, 0);
  assert.equal(f.requests.length, 0);
});

test("a new or changed provider cannot inherit an older question", async () => {
  for (const before of [null, { fingerprint: "previous" }]) {
    const f = fixture();
    const provider = f.brain.online;
    provider.active = before;
    let dispatches = 0;
    provider.askAutomatic = async () => {
      dispatches++;
      return "new answer";
    };
    f.brain.models.reason.ask = async () => {
      provider.active = { fingerprint: "new choice" };
      return JSON.stringify({ say: "local", uncertain: true });
    };
    const result = await f.run("Diagnose GPU latency", { allowCloud: true });
    assert.equal(result.say, "local");
    assert.equal(dispatches, 0);
    assert.match(result.source, /Check Models/);
  }
});

test("a failed follow-up never surfaces the provisional answer or draft from before the check", async () => {
  const f = fixture();
  f.brain.machine.topics = ["battery"];
  f.brain.machine.inspect = async () => "Battery 81%.";
  let calls = 0;
  f.brain.models.reason.ask = async () => {
    if (++calls === 1)
      return JSON.stringify({
        say: "provisional",
        draft: "Open Chrome",
        check: "battery",
      });
    throw Error("worker unavailable");
  };
  const result = await f.run("Can you help me with these settings?", {
    allowCloud: false,
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.checks, ["battery"]);
  assert.equal(result.source, "Local checks");
  assert.match(result.say, /Battery 81%/);
  assert.doesNotMatch(result.say, /provisional|Open Chrome/);
  assert.ok(!result.draft);
  assert.equal(f.requests.length, 0);
});

test("independent local observations and the command catalog can start together", async () => {
  const f = fixture();
  let first = false,
    second = false;
  const gate = Promise.withResolvers();
  f.brain.machine.topics = ["battery"];
  f.brain.machine.inspect = async () => {
    first = true;
    await gate.promise;
    return "Battery sample";
  };
  f.brain.library.references = async () => {
    second = true;
    await gate.promise;
    return ["test entry"];
  };
  const pending = f.brain.context(
    "Which Omarchy setting manages the battery?",
    [],
    f.signal,
  );
  await Promise.resolve();
  const both = first && second;
  gate.resolve();
  const v = await pending;
  assert.equal(both, true);
  assert.equal(v.results.battery, "Battery sample");
  assert.deepEqual(v.commands, ["test entry"]);
  assert.equal(f.requests.length, 0);
});
test("if both reasoners fail the status keeps the cause and no draft survives", async () => {
  for (const [code, why] of [
    ["AUTH", /sign-in/],
    ["BUSY", /busy/],
    ["TIMEOUT", /too slow/],
  ]) {
    const f = fixture();
    f.brain.online.askAutomatic = async () => {
      throw Object.assign(Error(), { code });
    };
    f.brain.models.reason.ask = async () => {
      throw Error("unavailable");
    };
    const result = await f.run("Explain compositor architecture", {
      allowCloud: true,
    });
    assert.match(result.source, why);
    assert.match(result.source, /Local checks/);
    assert.ok(!result.draft);
  }
});
