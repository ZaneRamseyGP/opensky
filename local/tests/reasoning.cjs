"use strict";
// Only request local diagnostics or advice, never a settings change or cloud call.
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Brain } = require("../live/brain");
const brain = new Brain({
  online: {
    ask() {
      throw Error("No external reasoning in this test");
    },
  },
});
const task = new Task({ brain });
task.auto = false;
const signal = AbortSignal.timeout(210000);
const prompts = [
  "Which browser handles my HTTPS links?",
  "How do I add the microphone widget to the top bar on Omarchy without touching my keybindings?",
  "How can I remove just that widget later?",
  "What is the difference between Omarchy bar put and bar move?",
  "How do I open Google Chrome?",
  "How do I find the default app for email links?",
  "How should I switch the wallpaper in Omarchy while keeping my theme?",
  "How can I set Google Chrome as the default browser in Omarchy?",
  "Why would a desktop agent report Chromium is missing when Google Chrome is already open?",
];
let stats = {};
globalThis.fetch = async () => {
  throw Error("No network request allowed");
};
const model = brain.models.reason;
const send = model.ask.bind(model);
model.ask = async (...args) => {
  const start = performance.now();
  const result = await send(...args);
  stats.queries.push({
    ms: Math.round(performance.now() - start),
    tokens: model.lastUsage?.prompt_tokens,
    out: model.lastUsage?.completion_tokens,
  });
  return result;
};
const expected = [
  /Google Chrome/,
  /omarchy bar put omarchy\.microphone/,
  /omarchy plugin disable omarchy\.microphone/,
  /repositions/,
  /google-chrome-stable/,
  /Gmail/,
  /omarchy theme bg/,
  /omarchy default browser chrome/i,
  /different launchers/,
];
async function execute() {
  for (const [i, input] of prompts.entries()) {
    stats = { input, queries: [] };
    const start = performance.now(),
      route = task.route(input);
    assert.ok(
      ["reason", "check", "appinfo", "appcheck", "widget"].includes(
        route?.type,
      ),
    );
    const r = await task.handle(route, { input, signal });
    stats.elapsed_ms = Math.round(performance.now() - start);
    stats.source = r.source;
    stats.checks = r.checks;
    stats.answer = r.text.slice(0, 500);
    console.log(JSON.stringify(stats));
    assert.ok(!r.source.includes("Codex"));
    assert.match(r.text, expected[i]);
    if (route.type === "reason") assert.match(r.source, /Qwen/);
  }
  const start = performance.now(),
    original = model.running.proc;
  const job = new AbortController();
  let partials = 0;
  await assert.rejects(
    send(
      [
        {
          role: "user",
          content: "Give a detailed list of 100 useful desktop tips.",
        },
      ],
      job.signal,
      400,
      () => {
        if (++partials === 5) job.abort();
      },
    ),
    /abort/i,
  );
  const cut = performance.now();
  const next = await send(
    [{ role: "user", content: "Respond with exactly the word READY." }],
    signal,
    12,
  );
  assert.equal(next, "READY");
  assert.equal(partials, 5);
  assert.strictEqual(model.running.proc, original);
  console.log(
    JSON.stringify({
      interrupt_ms: Math.round(cut - start),
      followup_ms: Math.round(performance.now() - cut),
      next,
      partials,
    }),
  );
}
execute()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => task.clear());
