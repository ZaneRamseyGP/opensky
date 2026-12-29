"use strict";
// Local synthetic workload, no screen, speech, tools or external services.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { Models, LocalService } = require("../live/models");
const { sample } = require("../live/gpu");
const models = new Models();
const server = process.argv.includes("--server");
const contexts = process.argv.includes("--contexts");
if (server) models.reason = new LocalService("reason");
const signal = AbortSignal.timeout(180000);
const now = () => performance.now();
const round = (x) => Math.round(x * 100) / 100;
const ref = () =>
  fs
    .readFileSync("/sys/class/drm/card0/device/gpu_memory", "utf8")
    .match(/^refused\s+(\d+)$/m)?.[1];
async function trial(url, repeat, index) {
  const messages = [
    {
      role: "user",
      content:
        "Design teal and charcoal palettes for a terminal application. ".repeat(
          repeat,
        ) + "Give a numbered list of 35 design checks, at least 400 words.",
    },
  ];
  const payload = {
    messages,
    model: "default_model",
    stream: true,
    temperature: 0,
    max_tokens: 192,
    stream_options: { include_usage: true },
    chat_template_kwargs: { enable_thinking: false },
  };
  const start = now();
  let first,
    usage,
    sampling,
    remainder = "",
    last,
    answer = "";
  if (!server) {
    answer = await models.reason.ask(messages, signal, 192, () => {
      if (!first) {
        first = now();
        if (index === 1) sampling = sample(signal, models);
      }
    });
    last = now();
    usage = models.reason.lastUsage;
  } else {
    const r = await fetch(url + "/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
      redirect: "error",
    });
    assert.ok(r.ok);
    const decoder = new TextDecoder();
    for await (const chunk of r.body) {
      const lines = (remainder + decoder.decode(chunk, { stream: true })).split(
        "\n",
      );
      remainder = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data: {")) continue;
        const item = JSON.parse(line.slice(6));
        const delta = item.choices?.[0]?.delta?.content;
        if (delta) {
          if (!first) {
            first = now();
            if (index === 1) sampling = sample(signal, models);
          }
          answer += delta;
        }
        if (item.usage) {
          usage = item.usage;
          last = now();
        }
      }
    }
  }
  assert.ok(first && last > first && usage?.completion_tokens >= 160);
  const result = {
    trial: index + 1,
    input: usage.prompt_tokens,
    cached: usage.prompt_tokens_details?.cached_tokens,
    output: usage.completion_tokens,
    first_ms: Math.round(first - start),
    total_ms: Math.round(last - start),
    decode_tokens_s: round(
      ((usage.completion_tokens - 1) * 1000) / (last - first),
    ),
    refusals: ref(),
    start: answer.slice(0, 40),
  };
  console.log(JSON.stringify(result));
  if (sampling) console.log(await sampling);
  return result;
}
async function main() {
  const before = ref();
  const start = now();
  const { url } = server ? await models.reason.start() : {};
  if (server) assert.match(url, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
  console.log(
    server
      ? "Server health after " + Math.round(now() - start) + " ms"
      : "Direct pipe, first prompt includes loading",
    "· Cumulative GPU refusals",
    before,
  );
  const trials = [];
  for (const n of contexts ? [1, 183, 369, 739] : [1, 48, 49, 50, 1])
    trials.push(await trial(url, n, trials.length));
  const sorted = trials
    .slice(1, 4)
    .map((x) => x.decode_tokens_s)
    .sort((a, b) => a - b);
  if (!contexts)
    console.log(
      "Median decode for three medium prompts",
      sorted[1],
      "tokens/s",
    );
  assert.equal(
    ref(),
    before,
    "GPU allocation refusal counter changed during test",
  );
}
main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => models.stop());
