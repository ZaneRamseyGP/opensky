"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Brain } = require("../live/brain");

function fixture(offline = false) {
  const local = [],
    online = [],
    previews = [];
  const brain = new Brain({
    launcher: { inventory: () => [] },
    machine: {
      parse: () => null,
      topics: ["system"],
      inspect: async () => "fixture hardware",
    },
    memory: { list: () => [] },
    library: {
      apps: () => [],
      index: () => new Map(),
      search: () => [],
      references: async () => [],
    },
    models: {
      stop() {},
      reason: {
        ask: async (messages) => {
          local.push(JSON.stringify(messages));
          return JSON.stringify({ say: "local advice", uncertain: true });
        },
      },
    },
    online: {
      ask: async (q) => {
        online.push(q);
        if (offline) throw Error("offline");
        return "remote advice";
      },
    },
  });
  const task = new Task({
    brain,
    widgets: { parse: () => null },
    consult: (q) => {
      previews.push(q);
      return true;
    },
  });
  const signal = new AbortController().signal;
  const send = (input, voice = false) =>
    task.handle(task.route(input, { voice }), { input, voice, signal });
  return { task, signal, send, local, online, previews };
}
test("references after the leading verb keep conversation context local", async () => {
  for (const q of [
    "Describe its architecture in depth.",
    "Use deeper reasoning",
    "Compare the trade-offs of those two.",
    "Discuss the architecture of the previous option.",
    "What are the trade-offs?",
    "Compare their trade-offs.",
    "Explain that architecture in depth.",
  ]) {
    const f = fixture();
    await f.send("How does Wayland work?", true);
    await f.send(q);
    assert.deepEqual(f.online, [], q);
    assert.match(f.local.at(-1), /Wayland/, q);
    assert.equal(f.task.goal, "How does Wayland work?");
  }
});
test("independent complex questions can begin politely after another goal", async () => {
  for (const q of [
    "Explain compositor architecture in depth.",
    "Please explain the architecture of a desktop compositor.",
    "Can you describe the architecture of a desktop compositor?",
    "What is GPU architecture?",
    "Describe GPU architecture.",
  ]) {
    const f = fixture();
    await f.send("How does Wayland work?");
    await f.send(q);
    assert.deepEqual(f.online, [q]);
    assert.equal(f.task.goal, q);
  }
});
test("local fallback preserves origin limits and drops unrelated context", async () => {
  const f = fixture(true);
  await f.send("How does Wayland work?");
  const q = "Explain GPU architecture.";
  const result = await f.send(q);
  assert.match(result.source, /unavailable/);
  assert.doesNotMatch(f.local.at(-1), /Wayland/);
  assert.doesNotMatch(f.local.at(-1), /fixture hardware/);
  await f.send("Describe CPU architecture.", true);
  assert.doesNotMatch(f.local.at(-1), /fixture hardware/);
  await f.send("Explain my GPU architecture.");
  assert.match(f.local.at(-1), /fixture hardware/);
  await f.send("Stay local, describe browser architecture.");
  await f.send("local only");
  await f.send("Explain the architecture of a desktop compositor.");
  assert.deepEqual(f.online, [q]);
});
test("ordinary inventory and GPU status remain direct", () => {
  const { task } = fixture();
  assert.equal(task.route("What is MLX?").type, "reason");
  assert.equal(task.route("What is a GPU?").type, "reason");
  assert.equal(task.route("How much RAM do I have?").type, "check");
  assert.equal(task.route("What is my default browser?").type, "check");
  assert.equal(task.route("Check GPU usage").type, "gpu");
});
test("manual cloud openers allow punctuation and preserve the draft", async () => {
  const f = fixture();
  for (const prompt of ["Ask cloud.", "Ask cloud:", "Ask the cloud?", "Cloud!"])
    await f.send(prompt, true);
  await f.send("Ask cloud: What about GPU architecture?");
  assert.deepEqual(f.previews, [
    "",
    "",
    "",
    "",
    "What about GPU architecture?",
  ]);
  assert.equal(f.task.route("Cloud status").type, "policy");
  assert.deepEqual(f.online, []);
});
test("legacy agent handoff text remains in Opensky with no automatic escalation", async () => {
  const f = fixture();
  for (const text of [
    "Use Hermes to design a plan.",
    "Ask Hermes: What's its architecture?",
    "Work in Hermes",
    "Hand this off to Hermes",
  ]) {
    const r = await f.send(text);
    assert.match(r.text, /stays in Opensky/);
    assert.deepEqual(r.buttons, []);
  }
  assert.deepEqual(f.local, []);
  assert.deepEqual(f.online, []);
  assert.deepEqual(f.previews, []);
});
