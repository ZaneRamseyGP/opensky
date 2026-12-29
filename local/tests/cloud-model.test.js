"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readdirSync } = require("node:fs");
const { ask, maxChars } = require("../live/cloud");
const modelId = "gpt-6.1-terra";
const secret = "fixture-private";
const usage = {
  input_tokens: 2400,
  cached_input_tokens: 1200,
  output_tokens: 210,
  reasoning_output_tokens: 80,
};
const completed = { type: "turn.completed", usage };
const answer = (text, phase) => ({
  type: "item.completed",
  item: { type: "agent_message", phase, text },
});
const events = (...rows) =>
  rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
function fake(stdout, status = "Logged in using ChatGPT") {
  const calls = [],
    reports = [];
  const exec = (file, args, opts) => {
    const call = { file, args, opts, files: readdirSync(opts.cwd) };
    calls.push(call);
    const task = Promise.resolve().then(() =>
      args[0] === "login"
        ? { stdout: "", stderr: status + "\n" }
        : {
            stdout: typeof stdout === "function" ? stdout() : stdout,
            stderr: secret,
          },
    );
    task.child = {
      stdin: {
        on() {},
        end(input) {
          call.input = input;
        },
      },
    };
    return task;
  };
  const request = (overrides = {}, text = "--question " + secret) =>
    ask(text, { exec, modelId, onUsage: (u) => reports.push(u), ...overrides });
  return { calls, reports, request };
}
function safeError(code) {
  return (e) =>
    e.code === code &&
    !e.stack.includes(secret) &&
    !e.cause &&
    !e.stdout &&
    !e.stderr;
}
test("selected model uses the existing isolated CLI and only returns the final text and aggregate usage", async () => {
  const f = fake(
    events(
      { type: "thread.started", thread_id: secret },
      { type: "turn.started" },
      { type: "item.completed", item: { type: "reasoning", text: secret } },
      answer(secret, "commentary"),
      answer("  Final advice.\n", "final_answer"),
      completed,
    ),
  );
  assert.equal(await f.request(), "Final advice.");
  assert.deepEqual(f.reports, [{ input: 2400, cached: 1200, output: 210 }]);
  assert.equal(f.calls.length, 2);
  const [login, call] = f.calls;
  assert.deepEqual(login.args.slice(0, 2), ["login", "status"]);
  assert.equal(login.input, "");
  assert.equal(call.input, "--question " + secret);
  for (const { file, args, opts, files } of f.calls) {
    assert.equal(file, "/usr/bin/codex");
    assert.deepEqual(files, []);
    assert.ok(!existsSync(opts.cwd));
    assert.ok(!opts.shell);
    assert.deepEqual(Object.keys(opts.env).sort(), [
      "CODEX_HOME",
      "CODEX_SQLITE_HOME",
      "HOME",
      "LANG",
      "PATH",
      "RUST_LOG",
    ]);
    assert.ok(!args.join(" ").includes(secret));
  }
  const { args } = call;
  assert.equal(args[0], "exec");
  assert.equal(args.at(-1), "-");
  assert.equal(args[args.indexOf("--model") + 1], modelId);
  assert.equal(args[args.indexOf("-s") + 1], "read-only");
  for (const flag of [
    "--json",
    "--ephemeral",
    "--ignore-user-config",
    'forced_login_method="chatgpt"',
    'web_search="disabled"',
    "mcp_servers={}",
    "project_doc_max_bytes=0",
    "include_environment_context=false",
  ])
    assert.ok(args.includes(flag));
  for (const name of [
    "shell_tool",
    "plugins",
    "hooks",
    "browser_use",
    "computer_use",
    "multi_agent",
    "memories",
    "apps",
  ])
    assert.equal(args[args.indexOf(name) - 1], "--disable");
});
test("only model identifiers and supported purposes reach the CLI", async () => {
  const f = fake(events(answer("OK"), completed));
  for (const bad of [
    null,
    "",
    "--json",
    " abc",
    "../a",
    "x=y",
    "a\nb",
    "a b",
    "m".repeat(97),
    "x\0z",
    {},
    4,
  ]) {
    await assert.rejects(
      f.request({ modelId: bad }),
      safeError("INVALID_MODEL"),
    );
  }
  await assert.rejects(
    f.request({ purpose: "execute" }),
    safeError("INVALID_PURPOSE"),
  );
  await assert.rejects(
    f.request({}, "z".repeat(maxChars + 1)),
    safeError("INVALID_QUESTION"),
  );
  assert.equal(f.calls.length, 0);
  assert.equal(await f.request({ modelId: "next_model-2.0" }), "OK");
  assert.ok(f.calls[1].args.includes("next_model-2.0"));
});
test("legacy mode uses plain stdout without selecting a model", async () => {
  const f = fake("Plain reply\n");
  assert.equal(
    await f.request({ modelId: undefined, onUsage: undefined }),
    "Plain reply",
  );
  assert.ok(
    !f.calls[1].args.includes("--json") && !f.calls[1].args.includes("--model"),
  );
});
test("navigation admits one non-negative integer or the no-match sentinel", async () => {
  for (const n of [-1, 0, 17]) {
    const f = fake(events(answer('{ "index" : ' + n + " }"), completed));
    assert.equal(
      await f.request({ purpose: "navigation", modelId: undefined }),
      JSON.stringify({ index: n }),
    );
    assert.ok(!f.calls[1].args.includes("--model"));
    const role = f.calls[1].args.find((a) =>
      a.startsWith("developer_instructions="),
    );
    assert.match(role, /navigation options/);
    assert.match(role, /Never use tools/);
  }
  for (const invalid of [
    '{"index":0,"index":1}',
    '{"index":1,"why":"x"}',
    '{"index":-2}',
    '{"index":0.5}',
    '{"index":9007199254740992}',
    '{"index":"1"}',
    '{"index":1} click',
    '~~~{"index":1}~~~',
    "{}",
  ]) {
    const f = fake(events(answer(invalid), completed));
    await assert.rejects(
      f.request({ purpose: "navigation" }),
      safeError("NO_ANSWER"),
    );
    assert.equal(f.calls.length, 2);
    assert.equal(f.reports.length, 1, "completed model usage still counts");
  }
});
test("duplicate, incomplete, unexpected, or oversized responses never return a partial answer", async () => {
  for (const output of [
    events(answer(secret), answer(secret), completed),
    events(answer(secret), completed, completed),
    events(answer(secret)),
    events(answer(secret, "commentary"), completed),
    events({ type: "unknown" }, answer(secret), completed),
    events(
      { type: "item.completed", item: { type: "command_execution" } },
      answer(secret),
      completed,
    ),
    events(answer(secret)) + '{"type":"turn.compl',
    events(answer("x".repeat(32001)), completed),
    events(answer("   "), completed),
    events(answer(null), completed),
    events(answer(secret), completed) + secret,
  ]) {
    const f = fake(output);
    await assert.rejects(f.request(), safeError("NO_ANSWER"));
    assert.equal(f.calls.length, 2);
  }
});
test("CLI startup diagnostics before a full turn do not replace the final answer", async () => {
  const begin = { type: "thread.started" },
    turn = { type: "turn.started" },
    diagnostic = {
      type: "item.completed",
      item: { type: "error", message: secret },
    };
  const ok = fake(
    events(
      begin,
      diagnostic,
      turn,
      answer('{"index":2}', "final_answer"),
      completed,
    ),
  );
  assert.equal(await ok.request({ purpose: "navigation" }), '{"index":2}');
  for (const lines of [
    [begin, turn, diagnostic, answer("unexpected"), completed],
    [begin, diagnostic, completed],
    [begin, diagnostic, turn, answer("partial")],
  ]) {
    await assert.rejects(
      fake(events(...lines)).request(),
      safeError("NO_ANSWER"),
    );
  }
});
test("usage requires three safe integral counts and consistent cache totals", async () => {
  for (const u of [
    null,
    undefined,
    {},
    { ...usage, input_tokens: 0 },
    { ...usage, input_tokens: "2500" },
    { ...usage, cached_input_tokens: -1 },
    { ...usage, output_tokens: 2.5 },
    { ...usage, output_tokens: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const f = fake(events(answer("OK"), { type: "turn.completed", usage: u }));
    assert.equal(await f.request(), "OK");
    assert.deepEqual(f.reports, []);
  }
});
test("other login methods, unavailable models and rate limits never trigger fallback", async () => {
  const denied = fake(secret, "Logged in using an API key");
  await assert.rejects(denied.request(), safeError("SIGN_IN_REQUIRED"));
  assert.equal(denied.calls.length, 1);
  for (const [message, code] of [
    ["unknown model", "UNAVAILABLE"],
    ["rate limit", "RATE_LIMIT"],
  ]) {
    const f = fake(
      events({
        type: "turn.failed",
        error: { message: message + " " + secret },
      }),
    );
    await assert.rejects(f.request(), safeError(code));
    assert.equal(f.calls.length, 2);
    assert.deepEqual(f.reports, []);
  }
});
test("cancellation suppresses late model text and usage", async () => {
  const ctrl = new AbortController();
  const f = fake(() => {
    ctrl.abort();
    return events(answer(secret), completed);
  });
  await assert.rejects(
    f.request({ signal: ctrl.signal }),
    safeError("CANCELLED"),
  );
  assert.deepEqual(f.reports, []);
  assert.equal(f.calls.length, 2);
});
test("plain answer length is measured after trimming the CLI newline", async () => {
  const text = "a".repeat(32000);
  const f = fake(text + "\n");
  assert.equal(
    await f.request({ modelId: undefined, onUsage: undefined }),
    text,
  );
});
test("nonzero CLI exit can report a provider limit in JSON stdout", async () => {
  const f = fake(() => {
    throw Object.assign(Error(secret), {
      stdout: events({
        type: "turn.failed",
        error: { message: "usage limit " + secret },
      }),
      stderr: secret,
    });
  });
  await assert.rejects(f.request(), safeError("RATE_LIMIT"));
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.reports, []);
});

test("a late local reservation veto stays visible and prevents dispatch", async () => {
  for (const code of [
    "LIMIT",
    "OFFLINE",
    "BUSY",
    "INVALID_PROFILE",
    "LOCAL_ONLY",
  ]) {
    const f = fake(events(completed));
    await assert.rejects(
      f.request({
        beforeSend: () => {
          throw Object.assign(Error(secret), { code });
        },
      }),
      safeError(code),
    );
    assert.deepEqual(
      f.calls.map((c) => c.args[0]),
      ["login"],
    );
  }
});
