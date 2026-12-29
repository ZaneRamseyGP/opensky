"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readdirSync } = require("node:fs");
const { ask, model, maxChars } = require("../live/cloud");
function fixture(
  answer = () => ({ stdout: "Advice", stderr: "private-error" }),
  login = () => ({ stdout: "", stderr: "Logged in using ChatGPT\n" }),
) {
  const calls = [];
  function exec(file, args, opts) {
    const call = { file, args, opts, files: readdirSync(opts.cwd) };
    calls.push(call);
    const task = Promise.resolve().then(() =>
      (args[0] === "login" ? login : answer)(call),
    );
    task.child = {
      stdin: {
        on() {},
        end(text) {
          call.input = text;
        },
      },
    };
    return task;
  }
  return { exec, calls };
}
test("subscription only, recheck each time, no inherited agent or API credentials", async () => {
  const { calls, exec } = fixture();
  const text = "--dangerous-option\n Typed question";
  for (let i = 0; i < 2; i++)
    assert.equal(
      await ask(text, {
        exec,
        history: "private-error",
        voice: "private-error",
        screen: "private-error",
      }),
      "Advice",
    );
  assert.equal(model, "Codex (ChatGPT)");
  assert.equal(calls.length, 4);
  assert.notEqual(calls[0].opts.cwd, calls[2].opts.cwd);
  for (const [i, { file, args, opts, input, files }] of calls.entries()) {
    assert.equal(file, "/usr/bin/codex");
    assert.deepEqual(files, []);
    assert.ok(!existsSync(opts.cwd));
    assert.deepEqual(Object.keys(opts.env).sort(), [
      "CODEX_HOME",
      "CODEX_SQLITE_HOME",
      "HOME",
      "LANG",
      "PATH",
      "RUST_LOG",
    ]);
    assert.ok(!opts.shell);
    assert.doesNotMatch(
      args.join(" "),
      /private-error|Typed question|dangerous-option/,
    );
    assert.ok(args.includes('history.persistence="none"'));
    if (i % 2 === 0) {
      assert.deepEqual(args.slice(0, 2), ["login", "status"]);
      assert.equal(input, "");
    } else {
      assert.equal(args[0], "exec");
      assert.equal(args.at(-1), "-");
      assert.equal(input, text);
      assert.equal(args[args.indexOf("-s") + 1], "read-only");
      for (const flag of [
        "--ignore-user-config",
        "--ephemeral",
        "--skip-git-repo-check",
        "project_doc_max_bytes=0",
        "include_environment_context=false",
        "skills.include_instructions=false",
        'web_search="disabled"',
      ])
        assert.ok(args.includes(flag));
      for (const feature of [
        "shell_tool",
        "plugins",
        "apps",
        "hooks",
        "browser_use",
        "computer_use",
        "multi_agent",
      ])
        assert.equal(args[args.indexOf(feature) - 1], "--disable");
    }
  }
});
test("refuse other login methods before sending a question", async () => {
  for (const status of [
    "Logged in using an API key",
    "Not logged in",
    "unknown",
    "",
  ]) {
    const { exec, calls } = fixture(undefined, () => ({
      stdout: status,
      stderr: "",
    }));
    await assert.rejects(ask("test", { exec }), { code: "SIGN_IN_REQUIRED" });
    assert.equal(calls.length, 1);
    assert.ok(!existsSync(calls[0].opts.cwd));
  }
});
test("refuse invalid or cancelled questions before the CLI runs", async () => {
  const { exec, calls } = fixture();
  for (const text of [null, {}, "  ", "x\0", "z".repeat(maxChars + 1)])
    await assert.rejects(ask(text, { exec }), { code: "INVALID_QUESTION" });
  await assert.rejects(ask("test", { exec, signal: AbortSignal.abort() }), {
    code: "CANCELLED",
  });
  assert.equal(calls.length, 0);
});
test("diagnostics are never returned, no retries", async () => {
  for (const [stderr, code] of [
    ["usage limit", "RATE_LIMIT"],
    ["private-error", "UNAVAILABLE"],
  ]) {
    const { exec, calls } = fixture(() => {
      throw Object.assign(Error("private-error"), { stderr });
    });
    await assert.rejects(
      ask("private-error", { exec }),
      (e) => e.code === code && !e.stack.includes("private-error") && !e.cause,
    );
    assert.equal(calls.length, 2);
  }
  const { exec } = fixture(() => ({ stdout: "   ", stderr: "private-error" }));
  await assert.rejects(ask("test", { exec }), { code: "NO_ANSWER" });
});
test("cancellation during login suppresses exec and late responses are dropped", async () => {
  for (const login of [true, false]) {
    const c = new AbortController();
    const abort = () => {
      c.abort();
      return { stdout: "private-error", stderr: "" };
    };
    const { exec, calls } = login ? fixture(undefined, abort) : fixture(abort);
    await assert.rejects(ask("test", { exec, signal: c.signal }), {
      code: "CANCELLED",
      name: "AbortError",
    });
    assert.equal(calls.length, login ? 1 : 2);
    assert.ok(!existsSync(calls[0].opts.cwd));
  }
});
test("timeout reaches the CLI child", async () => {
  const timer = setTimeout(() => {}, 1000);
  try {
    const { exec } = fixture(
      ({ opts }) =>
        new Promise((resolve, reject) =>
          opts.signal.addEventListener(
            "abort",
            () => reject(Error("private-error")),
            { once: true },
          ),
        ),
    );
    await assert.rejects(ask("test", { exec, timeoutMs: 35 }), {
      code: "TIMEOUT",
    });
  } finally {
    clearTimeout(timer);
  }
});

test("a missing subscription login spends no model attempt and a reservation veto prevents dispatch", async () => {
  const signedOut = fixture(undefined, () => ({
    stdout: "Sign in first",
    stderr: "",
  }));
  let count = 0;
  await assert.rejects(
    ask("Hello", {
      exec: signedOut.exec,
      beforeSend() {
        count++;
      },
    }),
    { code: "SIGN_IN_REQUIRED" },
  );
  assert.equal(count, 0);
  assert.equal(signedOut.calls.length, 1);
  const allowed = fixture();
  assert.equal(
    await ask("Hello", {
      exec: allowed.exec,
      beforeSend() {
        assert.equal(allowed.calls.length, 1);
        count++;
      },
    }),
    "Advice",
  );
  assert.equal(count, 1);
  assert.equal(allowed.calls.length, 2);
  const denied = fixture();
  await assert.rejects(
    ask("Hello", {
      exec: denied.exec,
      beforeSend() {
        throw Error("Unavailable");
      },
    }),
  );
  assert.equal(denied.calls.length, 1);
});
