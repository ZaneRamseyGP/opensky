"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  Router,
  readProfiles,
  writeProfiles,
  secretArgs,
  validUsage,
} = require("../live/providers");

const remote = {
  kind: "compatible",
  model: "sample-v2",
  baseURL: "https://demo.example.org/v1",
};
const profiles = {
  remote,
  native: { kind: "anthropic", model: "claude-sample" },
  local: {
    kind: "loopback",
    model: "sample:tiny",
    baseURL: "http://127.0.0.1:9001/v1",
  },
  custom: { kind: "codex", model: "sample_1.2" },
};
const invalid = { code: "INVALID_PROFILE" };
const limit = { code: "LIMIT" };
const busy = { code: "BUSY" };
const usage = { input: 12, cached: 7, output: 3 };

// All paths and every function that could reach a real account, catalog,
// credential store, provider or subprocess are supplied by this fixture.
function lab(t, overrides = {}) {
  const root = fs.mkdtempSync("/tmp/opensky-provider-test-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "settings");
  const state = path.join(dir, "model-usage.json");
  const registry = path.join(dir, "providers.json");
  const calls = [];
  const clock = { time: Date.parse("2026-02-28T23:59:59.900Z") };
  const connect = (extra = {}) =>
    new Router({
      dir,
      now: () => clock.time,
      models: () => ["demo-2", "demo-2", "bad model"],
      reachable: () => true,
      secret: async (id, p) => {
        calls.push(["lookup", id, p]);
        return "mock-value";
      },
      query: async (text, options) => {
        calls.push(["cli", text, options]);
        return "stub-cli";
      },
      send: async (p, text, options) => {
        calls.push(["provider", p, text, options]);
        return "stub-reply";
      },
      ...overrides,
      ...extra,
    });
  const router = connect();
  const choose = (id, cap = 8, r = router) =>
    r.select(id, cap, r.list().choices.find((x) => x.id === id).fingerprint);
  return { dir, state, registry, calls, clock, connect, router, choose };
}

test("catalog, registration, private atomic settings and restart", async (t) => {
  const { dir, state, registry, calls, connect, router, choose } = lab(t);
  assert.deepEqual(readProfiles(dir), {});
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(
    router.list().choices.map((c) => c.id),
    ["chatgpt", "cx-demo-2"],
  );
  assert.equal(router.list().cap, "unlimited");
  assert.equal(router.list().selected, "chatgpt");
  assert.equal(await router.ask("demo input"), "stub-cli");
  assert.equal(calls[0][2].modelId, undefined);
  writeProfiles(profiles, dir);
  assert.deepEqual(readProfiles(dir), profiles);
  choose("cx-demo-2", 5);
  await router.ask("pick one", { purpose: "navigation" });
  assert.equal(calls[1][2].modelId, "demo-2");
  assert.equal(calls[1][2].purpose, "navigation");
  assert.equal(calls[1][2].timeoutMs, 18000);
  choose("custom", 5);
  const restored = connect();
  assert.equal(restored.list().selected, "custom");
  assert.equal(restored.describe().used, 2);
  assert.equal(restored.describe().cap, 5);
  assert.equal(restored.describe().model, restored.label);
  await restored.ask("demo input");
  assert.equal(calls[2][2].modelId, profiles.custom.model);
  assert.equal(calls[2][2].purpose, "advice");
  assert.equal(calls[2][2].timeoutMs, 45000);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    "model-usage.json",
    "providers.json",
  ]);
  for (const file of [registry, state])
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("endpoint-specific mock credential lookup, local bypass and no stored content", async (t) => {
  const { dir, calls, router, choose } = lab(t);
  writeProfiles(profiles, dir);
  for (const id of ["native", "remote", "local"]) {
    choose(id);
    assert.equal(await router.ask("synthetic question"), "stub-reply");
    if (id !== "local") {
      assert.deepEqual(calls.shift(), ["lookup", id, profiles[id]]);
      assert.deepEqual(secretArgs(id, profiles[id]), [
        "application",
        "opensky-local",
        "profile",
        id,
        "endpoint",
        id === "native" ? "https://api.anthropic.com/v1" : remote.baseURL,
      ]);
    }
    const [type, p, text, options] = calls.shift();
    assert.equal(type, "provider");
    assert.deepEqual(p, profiles[id]);
    assert.equal(text, "synthetic question");
    assert.equal(options.key, id === "local" ? undefined : "mock-value");
  }
  assert.equal(calls.length, 0);
  assert.throws(() => secretArgs("local", profiles.local), invalid);
  assert.throws(() => secretArgs("custom", profiles.custom), invalid);
  const storage = fs
    .readdirSync(dir)
    .map((f) => fs.readFileSync(path.join(dir, f), "utf8"))
    .join("");
  assert.doesNotMatch(
    storage + JSON.stringify(router.list()),
    /synthetic question|stub-reply|mock-value/,
  );
});

test("invalid registrations, reserved ids, unknown selections and invalid caps leave settings untouched", async (t) => {
  const { dir, router, choose, state, calls } = lab(t);
  writeProfiles(profiles, dir);
  choose("local", 4);
  const before = fs.readFileSync(state);
  for (const id of [
    "chatgpt",
    "cx-other",
    "../bad",
    "Bad",
    "constructor",
    "prototype",
    "a".repeat(32),
  ]) {
    assert.throws(() => writeProfiles({ [id]: profiles.local }, dir), invalid);
  }
  for (const bad of [
    null,
    [],
    { test: { ...remote, key: "placeholder" } },
    { test: { ...remote, baseURL: "http://demo.example.org/v1" } },
    { test: { ...profiles.custom, model: "--other" } },
    { test: { ...profiles.custom, extra: 1 } },
    Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => ["item" + i, remote]),
    ),
  ])
    assert.throws(() => writeProfiles(bad, dir), invalid);
  assert.deepEqual(readProfiles(dir), profiles);
  const fp = router.describe().fingerprint;
  for (const cap of [
    -1,
    51,
    1.2,
    "2",
    NaN,
    Infinity,
    null,
    undefined,
    "Unlimited",
    "unlimited ",
    false,
  ])
    assert.throws(() => router.select("local", cap, fp), invalid);
  assert.throws(() => router.select("unlisted", 4, fp), invalid);
  assert.throws(() => router.select("local", 4), invalid);
  for (const text of ["", " ", null, "a".repeat(2049), "a\0b"])
    await assert.rejects(router.ask(text), invalid);
  await assert.rejects(router.ask("demo", { purpose: "action" }), invalid);
  assert.deepEqual(fs.readFileSync(state), before);
  assert.deepEqual(calls, []);
});

test("unknown saved selection or removed model requires an explicit new selection", async (t) => {
  const { dir, router, choose, state, connect, calls } = lab(t);
  writeProfiles(profiles, dir);
  choose("cx-demo-2");
  const missing = connect({ models: () => [] });
  assert.equal(missing.describe(), null);
  assert.equal(missing.list().selected, "");
  await assert.rejects(missing.ask("demo"), invalid);
  const saved = JSON.parse(fs.readFileSync(state, "utf8"));
  fs.writeFileSync(state, JSON.stringify({ ...saved, selected: "missing" }));
  assert.equal(router.describe(), null);
  assert.equal(router.list().selected, "");
  assert.ok(router.list().error);
  await assert.rejects(router.ask("demo"), invalid);
  assert.equal(calls.length, 0);
  choose("custom");
  assert.equal(router.describe().used, 0);
});

test("endpoint or model edit invalidates a reviewed fingerprint before lookup and after restart", async (t) => {
  const { dir, router, choose, calls, connect } = lab(t);
  writeProfiles({ remote }, dir);
  choose("remote");
  for (const edit of [
    { baseURL: "https://other.example.org/v1" },
    { model: "demo-other" },
  ]) {
    const expected = router.describe().fingerprint;
    writeProfiles({ remote: { ...remote, ...edit } }, dir);
    assert.equal(router.describe(), null);
    assert.equal(connect().list().selected, "");
    assert.throws(() => router.select("remote", 8, expected), invalid);
    await assert.rejects(router.ask("demo", { expected }), invalid);
    choose("remote");
    await assert.rejects(router.ask("demo", { expected }), invalid);
  }
  assert.deepEqual(calls, []);
  writeProfiles({}, dir);
  await assert.rejects(router.ask("demo"), invalid);
  assert.equal(router.list().used, 0);
});

test("an endpoint change during credential retrieval blocks dispatch without reservation", async (t) => {
  const { dir, router, choose, calls } = lab(t, {
    secret: async () => {
      writeProfiles(
        { remote: { ...remote, baseURL: "https://other.example.org/v1" } },
        dir,
      );
      return "mock-value";
    },
  });
  writeProfiles({ remote }, dir);
  choose("remote");
  await assert.rejects(router.ask("demo"), invalid);
  assert.equal(router.list().used, 0);
  assert.deepEqual(calls, []);
});

test("unsafe permissions, non-regular files or corrupt settings pause all providers", async (t) => {
  for (const filename of ["registry", "state"]) {
    for (const damage of [
      (f, dir) => fs.chmodSync(dir, 0o770),
      (f) => fs.chmodSync(f, 0o640),
      (f) => fs.linkSync(f, f + ".another"),
      (f) => {
        fs.renameSync(f, f + ".old");
        fs.symlinkSync(f + ".old", f);
      },
      (f) => {
        fs.unlinkSync(f);
        fs.mkdirSync(f);
      },
      (f) => fs.writeFileSync(f, " ".repeat(32769)),
      (f) => fs.writeFileSync(f, "{bad-json"),
      (f) => fs.writeFileSync(f, "[]"),
    ]) {
      const h = lab(t);
      writeProfiles({ remote }, h.dir);
      h.choose("remote");
      damage(h[filename], h.dir);
      for (const r of [h.router, h.connect()]) {
        assert.equal(r.describe(), null);
        const display = r.list();
        assert.equal(display.cap, 0);
        assert.deepEqual(display.choices, []);
        assert.ok(display.error);
        assert.doesNotMatch(display.error, /bad-json|\/tmp/);
        await assert.rejects(r.ask("demo"), (error) => {
          assert.equal(error.code, "INVALID_PROFILE");
          assert.doesNotMatch(error.message, /bad-json|\/tmp/);
          return true;
        });
      }
      assert.deepEqual(h.calls, []);
    }
  }
});

test("inconsistent usage totals and invalid saved limits never renew a cap", async (t) => {
  const { router, state, choose, calls } = lab(t);
  choose("chatgpt", 1);
  const saved = JSON.parse(fs.readFileSync(state, "utf8"));
  for (const patch of [
    { day: "yesterday" },
    { day: "2026-02-29" },
    { day: "2026-00-00" },
    { day: "2026-03-01T00:00:00Z" },
    { extra: "unexpected setting" },
    { selected: "invalid selection" },
    { fingerprint: "abc" },
    { used: -1 },
    { used: 51 },
    { v: 2 },
    { v: 1, used: 51 },
    { cap: "unlimited" },
    { cap: "unlimited", v: 1 },
    { cap: "unlimited", v: 2, used: "51" },
    { cap: "unlimited", v: 2, used: 1, measured: 2 },
    { cap: "unlimited", v: 2, used: -1 },
    { cap: 51 },
    { cap: 1.5 },
    { cached: 1 },
    { measured: 1 },
    { input: "0" },
    { output: -1 },
  ]) {
    fs.writeFileSync(state, JSON.stringify({ ...saved, ...patch }));
    assert.equal(router.describe(), null);
    assert.deepEqual(router.list().choices, []);
    assert.doesNotMatch(JSON.stringify(router.list()), /unexpected setting/);
    await assert.rejects(router.ask("demo"), invalid);
  }
  assert.deepEqual(calls, []);
});

test("cap is global across profiles, including missing, invalid or duplicate usage receipts", async (t) => {
  const bad = [
    null,
    {},
    { ...usage, input: 0 },
    { ...usage, cached: -1 },
    { ...usage, cached: "7" },
    { ...usage, output: 0.5 },
    { ...usage, output: 100000001 },
  ];
  for (const x of bad) assert.equal(validUsage(x), false);
  let n = 0;
  const { router, choose, connect } = lab(t, {
    query: async (text, { onUsage }) => {
      n++;
      if (n === 1) {
        onUsage(usage);
        onUsage(usage);
      }
      if (n === 2) for (const x of bad) onUsage(x);
      if (n === 4) onUsage({ input: 10, cached: 5, output: 1 });
      return "ok";
    },
  });
  choose("chatgpt", 0);
  await assert.rejects(router.ask("demo"), limit);
  choose("chatgpt", 4);
  await router.ask("demo");
  choose("cx-demo-2", 4);
  await router.ask("demo");
  await router.ask("demo");
  await router.ask("demo");
  await assert.rejects(connect().ask("demo"), limit);
  assert.equal(n, 4);
  const { used, measured, input, cached, output } = router.list();
  assert.deepEqual(
    { used, measured, input, cached, output },
    { used: 4, measured: 2, input: 22, cached: 12, output: 4 },
  );
});

test("cancellation before dispatch and missing authorization spend nothing", async (t) => {
  const controller = new AbortController();
  const { router, choose, calls, dir, connect } = lab(t, {
    secret: async () => {
      controller.abort();
      return "mock-value";
    },
  });
  writeProfiles({ remote }, dir);
  choose("remote", 1);
  await assert.rejects(router.ask("demo", { signal: controller.signal }), {
    name: "AbortError",
  });
  await assert.rejects(router.ask("demo", { signal: controller.signal }), {
    name: "AbortError",
  });
  const denied = connect({
    secret: async () => {
      throw Object.assign(new Error("denied"), { code: "AUTH" });
    },
  });
  await assert.rejects(denied.ask("demo"), { code: "AUTH" });
  assert.deepEqual(calls, []);
  assert.equal(router.list().used, 0);
});

test("reserve before dispatch, reject overlapping requests and retain receipts after cancellation", async (t) => {
  const controller = new AbortController();
  const gate = Promise.withResolvers();
  let count = 0;
  const { router, choose, connect } = lab(t, {
    query: async (text, { onUsage }) => {
      count++;
      await gate.promise;
      onUsage(usage);
      return "late";
    },
  });
  choose("chatgpt", 1);
  const pending = router.ask("demo", { signal: controller.signal });
  assert.equal(router.list().used, 1);
  await assert.rejects(router.ask("second"), busy);
  assert.throws(() => choose("cx-demo-2"), busy);
  await assert.rejects(connect().ask("other instance"), limit);
  controller.abort();
  gate.resolve();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(count, 1);
  assert.equal(router.list().measured, 1);
  assert.equal(router.list().input, 12);
  await assert.rejects(router.ask("demo"), limit);
});

test("separate instances awaiting a credential recheck the last slot before dispatch", async (t) => {
  const gate = Promise.withResolvers();
  const { router, dir, choose, connect, calls } = lab(t, {
    secret: () => gate.promise,
  });
  writeProfiles({ remote }, dir);
  choose("remote", 1);
  const first = router.ask("first");
  const second = connect().ask("second");
  assert.equal(router.list().used, 0);
  gate.resolve("mock-value");
  const results = await Promise.allSettled([first, second]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(
    results.find((x) => x.status === "rejected").reason.code,
    "LIMIT",
  );
  assert.equal(router.list().used, 1);
  assert.equal(calls.length, 1);
});

test("out-of-order completions merge usage without restoring an earlier selection", async (t) => {
  const gate = Promise.withResolvers();
  const { router, choose, connect } = lab(t, {
    query: async (text, { onUsage }) => {
      if (text === "first") await gate.promise;
      onUsage(usage);
      return "ok";
    },
  });
  choose("chatgpt", 2);
  const first = router.ask("first");
  const other = connect();
  choose("cx-demo-2", 2, other);
  await other.ask("second");
  gate.resolve();
  await first;
  const s = other.list();
  assert.equal(s.selected, "cx-demo-2");
  assert.equal(s.used, 2);
  assert.equal(s.measured, 2);
  assert.equal(s.input, 24);
  assert.equal(s.cached, 14);
  assert.equal(s.output, 6);
  assert.equal(router.describe(), null);
});

test("dispatch failures and empty answers consume attempts without retries", async (t) => {
  let count = 0;
  const { router, choose } = lab(t, {
    query: async (text, { onUsage }) => {
      if (++count === 1) {
        onUsage(usage);
        throw new Error("offline");
      }
      return " ";
    },
  });
  choose("chatgpt", 2);
  await assert.rejects(router.ask("demo"), /offline/);
  await assert.rejects(router.ask("demo"), { code: "NO_ANSWER" });
  await assert.rejects(router.ask("demo"), limit);
  assert.equal(count, 2);
  assert.equal(router.list().used, 2);
  assert.equal(router.list().measured, 1);
});

test("UTC midnight resets totals and ignores a previous day's late receipt; rollback never grants another slot", async (t) => {
  const gate = Promise.withResolvers();
  const { clock, router, choose, connect } = lab(t, {
    query: async (text, { onUsage }) => {
      if (text === "pending") await gate.promise;
      onUsage(usage);
      return "ok";
    },
  });
  choose("cx-demo-2", 1);
  const pending = router.ask("pending");
  clock.time += 99;
  await assert.rejects(connect().ask("blocked"), limit);
  clock.time++;
  const next = connect();
  assert.equal(next.list().day, "2026-03-01");
  assert.equal(next.list().selected, "cx-demo-2");
  assert.equal(next.list().used, 0);
  await next.ask("today");
  gate.resolve();
  await pending;
  assert.equal(next.list().input, 12);
  assert.equal(next.list().measured, 1);
  clock.time -= 86400000;
  await assert.rejects(router.ask("yesterday"), limit);
  assert.equal(next.list().day, "2026-03-01");
});

test("no network skips external usage and keyring but retains an explicit loopback model", async (t) => {
  const { connected } = require("../live/providers");
  assert.equal(
    connected(() => ({ lo: [{ internal: true, address: "127.0.0.1" }] })),
    false,
  );
  assert.equal(
    connected(() => ({ link: [{ internal: false, address: "fe80::2" }] })),
    false,
  );
  assert.equal(
    connected(() => ({ link: [{ internal: false, address: "192.0.2.12" }] })),
    true,
  );
  const f = lab(t, { reachable: () => false });
  writeProfiles(profiles, f.dir);
  for (const id of ["chatgpt", "native", "remote"]) {
    f.choose(id);
    assert.equal(f.router.describe().offline, true);
    await assert.rejects(f.router.ask("How do I change a theme?"), {
      code: "OFFLINE",
    });
    assert.equal(f.router.list().used, 0);
  }
  assert.deepEqual(f.calls, []);
  f.choose("local");
  assert.equal(f.router.describe().offline, false);
  assert.equal(await f.router.ask("Explain shadows"), "stub-reply");
  assert.equal(f.router.list().used, 1);
});

test("local only persists across restarts and model switches, only a typed command or trusted button enables", async (t) => {
  const { dir, connect, router, choose, calls } = lab(t);
  const { Task } = require("../live/task");
  const task = (online) =>
    new Task({
      brain: { online, models: {}, stop() {} },
      work: { clear() {} },
      persistPolicy: true,
    });
  const send = async (a, input, voice = false) =>
    a.handle(a.route(input, { voice }), {
      input,
      voice,
      signal: new AbortController().signal,
    });
  const a = task(router);
  assert.equal(a.auto, true);
  await send(a, "local only", true);
  assert.equal(a.auto, false);
  assert.equal(
    fs.statSync(path.join(dir, "model-policy.json")).mode & 0o777,
    0o600,
  );
  writeProfiles(profiles, dir);
  choose("native");
  const b = task(connect());
  assert.equal(b.auto, false);
  for (const text of [
    "turn on cloud",
    "use hybrid mode",
    "auto mode",
    "allow automatic cloud",
  ]) {
    assert.match((await send(b, text, true)).text, /type .hybrid mode/i);
    assert.equal(b.auto, false);
    assert.equal(b.route(text, { speech: true }).type, "message");
  }
  assert.equal(task(connect()).auto, false);
  const status = await send(b, "cloud status", true);
  const button = status.buttons.find((item) => item.label === "Enable auto");
  assert.ok(button);
  const route = b.consume(button.id);
  assert.equal(b.consume(button.id), undefined);
  await b.handle(route, { signal: new AbortController().signal, input: "" });
  assert.equal(task(connect()).auto, true);
  await send(b, "local only");
  await send(b, "hybrid mode");
  assert.equal(task(connect()).auto, true);
  assert.deepEqual(calls, []);
  fs.writeFileSync(path.join(dir, "model-policy.json"), "not json");
  const c = task(connect());
  assert.equal(c.auto, false);
  assert.match((await send(c, "hybrid mode")).text, /couldn.t save/i);
  assert.equal(c.auto, false);
  assert.deepEqual(calls, []);
});

test("failed local-only writes stay visibly unsaved until a successful explicit retry", async (t) => {
  const { router, connect, dir } = lab(t);
  const { Task } = require("../live/task");
  const desk = new Task({
    brain: { online: router, models: {}, stop() {} },
    work: { clear() {} },
    persistPolicy: true,
  });
  const write = router.setAutomatic.bind(router);
  let attempts = 0;
  router.setAutomatic = (value) => {
    attempts++;
    if (attempts === 1) throw Error("temporary error");
    write(value);
  };
  const ask = (input) =>
    desk.handle(desk.route(input), {
      input,
      signal: AbortSignal.timeout(4000),
    });
  assert.match((await ask("local only")).text, /couldn.t save/);
  assert.equal(desk.auto, false);
  assert.equal(connect().automatic(), true);
  assert.match((await ask("what mode")).text, /couldn.t save/);
  assert.equal(attempts, 1);
  assert.match((await ask("local only")).text, /reasoning is off/);
  assert.equal(attempts, 2);
  assert.equal(connect().automatic(), false);
  assert.equal(desk.policyDirty, false);
  assert.equal(fs.existsSync(path.join(dir, "model-policy.json")), true);
});
test("locally rejected profile values consume no attempts", async (t) => {
  const { router, choose, dir, calls } = lab(t, {
    secret: async () => "invalid value",
  });
  writeProfiles(profiles, dir);
  choose("remote");
  await assert.rejects(router.ask("Synthetic"), { code: "AUTH" });
  assert.equal(router.list().used, 0);
  assert.deepEqual(calls, []);
});
test("zero is an explicit off switch and midnight cannot enable it", async (t) => {
  const { router, choose, clock } = lab(t);
  const { unavailable } = require("../live/providers");
  choose("chatgpt", 0);
  clock.time += 5000;
  assert.match(unavailable(router.describe()), /requests are off/);
  assert.doesNotMatch(unavailable(router.describe()), /UTC/);
  await assert.rejects(router.ask("Synthetic"), { code: "LIMIT" });
  assert.equal(router.list().used, 0);
  assert.match(unavailable({ cap: 2, used: 2 }), /00:00 UTC/);
  assert.match(unavailable({ cap: 2, used: 0, offline: true }), /offline/);
  assert.equal(unavailable({ cap: 2, used: 0 }), "");
});

const timeout = { code: "TIMEOUT" };
const cooling = { code: "COOLDOWN" };
const drained = () => new Promise((resolve) => setImmediate(resolve));

test("automatic advice keeps the selected model and gives preflight and dispatch a shared deadline", async (t) => {
  let elapsed = 0;
  const { router, choose, dir, calls } = lab(t, {
    monotonic: () => elapsed,
    secret: async () => {
      elapsed += 400;
      return "mock-value";
    },
  });
  writeProfiles(profiles, dir);
  assert.equal(await router.askAutomatic("default"), "stub-cli");
  assert.equal(calls[0][2].modelId, undefined);
  assert.equal(calls[0][2].timeoutMs, 4500);
  choose("custom");
  await router.askAutomatic("custom");
  assert.equal(calls[1][2].modelId, profiles.custom.model);
  for (const id of ["remote", "native", "local"]) {
    choose(id);
    const expected = router.describe().fingerprint;
    assert.equal(await router.askAutomatic("test", { expected }), "stub-reply");
    const [, profile, , opts] = calls.at(-1);
    assert.deepEqual(profile, profiles[id]);
    assert.equal(opts.purpose, "advice");
    assert.equal(opts.timeoutMs, id === "local" ? 12000 : 1800);
    assert.equal(router.describe().fingerprint, expected);
  }
  assert.equal(router.list().used, 5);
});

test("automatic advice respects offline, stale selection, policy and cap before lookup", async (t) => {
  const { router, choose, dir, calls } = lab(t, { reachable: () => false });
  writeProfiles(profiles, dir);
  const expected = router.describe().fingerprint;
  await assert.rejects(router.askAutomatic("offline"), { code: "OFFLINE" });
  choose("remote");
  await assert.rejects(router.askAutomatic("stale", { expected }), invalid);
  await assert.rejects(router.askAutomatic("offline"), { code: "OFFLINE" });
  choose("remote", 0);
  await assert.rejects(router.askAutomatic("off"), limit);
  router.setAutomatic(false);
  choose("local");
  await assert.rejects(router.askAutomatic("no"), { code: "LOCAL_ONLY" });
  assert.equal(router.automaticCooldownMs(), 0);
  assert.equal(router.list().used, 0);
  assert.deepEqual(calls, []);
  router.setAutomatic(true);
  assert.equal(await router.askAutomatic("offline loopback"), "stub-reply");
});

test("late keyring results cannot send, consume quota or release the lock early", async (t) => {
  const gate = Promise.withResolvers();
  let lookupSignal;
  const { router, choose, dir, calls } = lab(t, {
    automaticTimeoutMs: 20,
    monotonic: () => 0,
    secret: async (id, p, signal) => {
      lookupSignal = signal;
      return gate.promise;
    },
  });
  writeProfiles({ remote }, dir);
  choose("remote");
  await assert.rejects(router.askAutomatic("slow"), timeout);
  assert.equal(lookupSignal.aborted, true);
  await assert.rejects(router.ask("manual"), busy);
  gate.resolve("mock-value");
  await drained();
  assert.equal(router.busy, false);
  assert.equal(router.list().used, 0);
  assert.deepEqual(calls, []);
  await assert.rejects(router.askAutomatic("again"), cooling);
});

test("late CLI sign-in never reserves or dispatches after the deadline", async (t) => {
  const gate = Promise.withResolvers();
  let sent = 0;
  const cli = require("../live/cloud");
  const query = t.mock.method(cli, "ask", async (text, { beforeSend }) => {
    await gate.promise;
    beforeSend();
    sent++;
    return "late";
  });
  const { router } = lab(t, {
    query,
    automaticTimeoutMs: 20,
    monotonic: () => 0,
  });
  await assert.rejects(router.askAutomatic("slow"), timeout);
  assert.equal(router.busy, true);
  gate.resolve();
  await drained();
  assert.equal(router.busy, false);
  assert.equal(sent, 0);
  assert.equal(router.list().used, 0);
});

test("automatic dispatch rechecks local-only policy and elapsed time even before timers run", async (t) => {
  let elapsed = 0;
  const { router, choose, dir, calls } = lab(t, {
    monotonic: () => elapsed,
    secret: async (id) => {
      if (id === "remote") router.setAutomatic(false);
      else elapsed += 2200;
      return "mock-value";
    },
  });
  writeProfiles(profiles, dir);
  choose("remote");
  await assert.rejects(router.askAutomatic("stop"), { code: "LOCAL_ONLY" });
  router.setAutomatic(true);
  choose("native");
  await assert.rejects(router.askAutomatic("late"), timeout);
  assert.deepEqual(calls, []);
  assert.equal(router.list().used, 0);
});

test("a stalled reservation write cannot start a late request or spend a slot", async (t) => {
  let elapsed = 0;
  const { router, calls, state } = lab(t, {
    monotonic: () => {
      if (fs.existsSync(state)) elapsed = 4500;
      return elapsed;
    },
  });
  await assert.rejects(router.askAutomatic("slow disk"), timeout);
  assert.deepEqual(calls, []);
  assert.equal(router.list().used, 0);
  assert.equal(router.busy, false);
});

test("timeout releases the caller, ignores late success and counts one receipt while manual asks bypass cooldown", async (t) => {
  const gate = Promise.withResolvers();
  let count = 0;
  const { router } = lab(t, {
    monotonic: () => 0,
    automaticTimeoutMs: 20,
    query: async (text, { onUsage, timeoutMs }) => {
      count++;
      if (text === "manual") {
        assert.equal(timeoutMs, 45000);
        return "ok";
      }
      await gate.promise;
      onUsage(usage);
      onUsage(usage);
      return "ignored";
    },
  });
  const pending = router.askAutomatic("slow");
  await assert.rejects(router.askAutomatic("overlap"), busy);
  await assert.rejects(pending, timeout);
  await assert.rejects(router.ask("manual"), busy);
  await assert.rejects(router.askAutomatic("avoid retry"), cooling);
  assert.equal(router.list().used, 1);
  assert.equal(router.list().measured, 0);
  gate.resolve();
  await drained();
  const s = router.list();
  assert.equal(s.measured, 1);
  for (const key of Object.keys(usage)) assert.equal(s[key], usage[key]);
  await assert.rejects(router.askAutomatic("still slow"), cooling);
  assert.equal(count, 1);
  assert.equal(await router.ask("manual"), "ok");
  assert.equal(router.list().used, 2);
});

test("Stop releases the caller immediately, does not cool down and observes a late failure", async (t) => {
  const gate = Promise.withResolvers();
  const controller = new AbortController();
  const { router } = lab(t, { query: () => gate.promise });
  const opts = { signal: controller.signal };
  const pending = router.askAutomatic("cancel", opts);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(router.busy, true);
  await assert.rejects(router.askAutomatic("already stopped", opts), {
    name: "AbortError",
  });
  gate.reject(new Error("late failure"));
  await drained();
  assert.equal(router.busy, false);
  assert.equal(router.automaticCooldownMs(), 0);
  assert.equal(router.list().used, 1);
});

test("Stop discards late answers while preserving already dispatched token usage", async (t) => {
  const gate = Promise.withResolvers();
  const controller = new AbortController();
  const { router } = lab(t, {
    query: async (text, { onUsage }) => {
      await gate.promise;
      onUsage(usage);
      return "discard this answer";
    },
  });
  const pending = router.askAutomatic("cancel", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(router.list().measured, 0);
  gate.resolve();
  await drained();
  const s = router.list();
  assert.equal(s.used, 1);
  assert.equal(s.measured, 1);
  for (const key of Object.keys(usage)) assert.equal(s[key], usage[key]);
  assert.equal(router.automaticCooldownMs(), 0);
});

test("provider abort responses cannot mask the automatic timeout", async (t) => {
  const { router } = lab(t, {
    automaticTimeoutMs: 20,
    monotonic: () => 0,
    query: (text, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () =>
          reject(Object.assign(new Error("cancelled"), { code: "CANCELLED" })),
        );
      }),
  });
  await assert.rejects(router.askAutomatic("timeout"), timeout);
  await drained();
  assert.equal(router.busy, false);
  assert.equal(router.automaticCooldownMs(), 30000);
});

test("cooldowns back off per fingerprint without retries, counters, persisted health or model changes", async (t) => {
  let elapsed = 0;
  const { router, choose, connect, dir, calls } = lab(t, {
    monotonic: () => elapsed,
    send: async (p, text) => {
      if (text === "fail")
        throw Object.assign(new Error("failed"), { code: "UNAVAILABLE" });
      return "ok";
    },
  });
  writeProfiles(profiles, dir);
  choose("remote");
  for (const ms of [30000, 60000, 120000, 120000]) {
    await assert.rejects(router.askAutomatic("fail"), { code: "UNAVAILABLE" });
    assert.equal(router.automaticCooldownMs(), ms);
    assert.equal(connect().automaticCooldownMs(), 0);
    const before = router.list();
    const lookups = calls.length;
    elapsed += ms - 1;
    await assert.rejects(router.askAutomatic("wait"), cooling);
    assert.deepEqual(router.list(), before);
    assert.equal(calls.length, lookups);
    choose("native");
    assert.equal(router.automaticCooldownMs(), 0);
    choose("remote");
    assert.equal(router.automaticCooldownMs(), 1);
    elapsed++;
  }
  assert.equal(await router.askAutomatic("recovered"), "ok");
  assert.equal(router.automaticCooldownMs(), 0);
  await assert.rejects(router.askAutomatic("fail"), { code: "UNAVAILABLE" });
  assert.equal(router.automaticCooldownMs(), 30000);
  assert.equal(router.list().used, 6);
});

test("a disconnected link and stranded container bridges cannot consume an automatic dispatch", () => {
  const { connected, automaticStatus } = require("../live/providers");
  const row = [{ internal: false, address: "192.0.2.3" }];
  const bridge = () => ({
    docker0: row,
    "br-abcd": row,
    lo: [{ internal: true, address: "127.0.0.1" }],
  });
  const wlan = () => ({ ...bridge(), wlan0: row });
  const read = (p) =>
    p.endsWith("/wlan0/carrier") ? "0" : p.endsWith("/carrier") ? "1" : "";
  assert.equal(connected(wlan, read), false);
  const stale4 = "wlan0 00000000 00000000 0003 0 0 0 00000000";
  const stale6 =
    "0".repeat(32) +
    " 00 " +
    "0".repeat(32) +
    " 00 " +
    "0".repeat(32) +
    " 000000ff 00000001 00000000 00000001 wlan0";
  for (const [path, route] of [
    ["/proc/net/route", stale4],
    ["/proc/net/ipv6_route", stale6],
  ]) {
    assert.equal(
      connected(wlan, (p) => (p === path ? route : read(p))),
      false,
    );
    assert.equal(
      connected(wlan, (p) =>
        p === path ? route.replace("wlan0", "vpn0") : read(p),
      ),
      true,
    );
  }
  assert.equal(
    connected(wlan, (p) => (p.endsWith("/carrier") ? "1" : "")),
    true,
  );
  assert.equal(connected(bridge, read), false);
  assert.equal(
    connected(bridge, (p) =>
      p === "/proc/net/route"
        ? "docker0 00000000 00000000 0003 0 0 0 00000000"
        : read(p),
    ),
    true,
  );
  const ip6 =
    "0".repeat(32) +
    " 00 " +
    "0".repeat(32) +
    " 00 " +
    "0".repeat(32) +
    " 000000ff 00000001 00000000 ";
  assert.equal(
    connected(bridge, (p) =>
      p === "/proc/net/ipv6_route" ? ip6 + "00200200 lo" : read(p),
    ),
    false,
  );
  assert.equal(
    connected(bridge, (p) =>
      p === "/proc/net/ipv6_route" ? ip6 + "00000001 docker0" : read(p),
    ),
    true,
  );
  assert.equal(
    connected(bridge, () => {
      throw Error();
    }),
    true,
  );
  const router = {
    automaticCooldownMs: () => 10100,
    describe: () => ({ cap: 8, used: 1 }),
  };
  assert.match(automaticStatus(router), /11 seconds/);
  assert.match(
    automaticStatus({
      ...router,
      describe: () => ({ cap: 8, used: 1, offline: true }),
    }),
    /offline/,
  );
});

test("the usage meter prices completed receipts by dispatched model and forgets them on restart", async (t) => {
  const receipt = { input: 1000, cached: 400, output: 200 };
  const { router, choose, connect, state, dir } = lab(t, {
    models: () => ["gpt-6-luna", "gpt-6.1-terra"],
    query: async (text, { onUsage }) => {
      const u = { ...receipt };
      onUsage(u);
      u.input = 5000;
      return "ok";
    },
    send: async (p, text, { onUsage }) => {
      onUsage(receipt);
      return "ok";
    },
  });
  writeProfiles({ local: { ...profiles.local, model: "gpt-6-luna" } }, dir);
  choose("chatgpt");
  await router.ask("unpriced default");
  choose("cx-gpt-6-luna");
  await router.ask("priced");
  choose("local");
  await router.ask("unpriced local");
  choose("cx-gpt-6.1-terra");
  await router.askAutomatic("priced");
  const display = router.list();
  const credits = (4100 + 40500) / 1000000;
  assert.deepEqual(display.sessionUsage, {
    priced: 2,
    pending: 0,
    missing: 0,
    unpriced: 2,
    credits,
    average: credits / 2,
    seconds: ((credits / 2) * 60) / 50,
  });
  assert.equal(display.used, 4);
  assert.equal(display.input, 4000);
  assert.equal(display.measured, 4);
  assert.match(
    display.choices.find((c) => c.id === "cx-gpt-6-luna").detail,
    /2\.5 input, 0\.25 cached, 12\.5 output/,
  );
  assert.doesNotMatch(
    display.choices.find((c) => c.id === "local").detail,
    /Paid credits/,
  );
  const stored = JSON.parse(fs.readFileSync(state, "utf8"));
  assert.deepEqual(Object.keys(stored).sort(), [
    "cached",
    "cap",
    "day",
    "fingerprint",
    "input",
    "measured",
    "output",
    "selected",
    "used",
  ]);
  assert.doesNotMatch(
    JSON.stringify(display),
    /unpriced default|unpriced local/,
  );
  const next = connect().list();
  assert.equal(next.used, 4);
  assert.equal(next.sessionUsage.credits, null);
  assert.equal(next.sessionUsage.priced, 0);
});

test("blocked requests never enter the meter, while missing receipts stay visible", async (t) => {
  const { router, choose } = lab(t, {
    models: () => ["gpt-6-luna"],
    query: async (text, { onUsage }) => {
      onUsage({ input: 1, cached: 2, output: 1 });
      throw Object.assign(Error("unavailable"), { code: "UNAVAILABLE" });
    },
  });
  choose("cx-gpt-6-luna", 0);
  await assert.rejects(router.ask("not dispatched"), limit);
  assert.equal(router.list().sessionUsage.missing, 0);
  choose("cx-gpt-6-luna", 1);
  await assert.rejects(router.ask("sent"), { code: "UNAVAILABLE" });
  await assert.rejects(router.ask("limit"), limit);
  assert.deepEqual(router.list().sessionUsage, {
    priced: 0,
    pending: 0,
    missing: 1,
    unpriced: 0,
    credits: null,
    average: null,
    seconds: null,
  });
});

test("a late receipt counts once in this session without touching the next UTC day", async (t) => {
  const gate = Promise.withResolvers();
  const controller = new AbortController();
  const { router, choose, clock } = lab(t, {
    models: () => ["gpt-6-luna"],
    query: async (text, { onUsage }) => {
      await gate.promise;
      onUsage(usage);
      onUsage(usage);
      return "late";
    },
  });
  choose("cx-gpt-6-luna");
  const pending = router.askAutomatic("synthetic", {
    signal: controller.signal,
  });
  assert.equal(router.list().sessionUsage.pending, 1);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  clock.time += 500;
  gate.resolve();
  await drained();
  const display = router.list();
  assert.equal(display.measured, 0);
  assert.equal(display.used, 0);
  assert.equal(display.sessionUsage.priced, 1);
  assert.equal(display.sessionUsage.pending, 0);
  assert.equal(
    display.sessionUsage.credits,
    (5 * 2.5 + 7 * 0.25 + 3 * 12.5) / 1e6,
  );
});

test("a new profile has no daily cutoff, even after restart or a switch back to a numbered limit", async (t) => {
  const { router, choose, connect, state, clock, calls } = lab(t, {
    query: async (text, { onUsage }) => {
      calls.push(text);
      onUsage(usage);
      return "ok";
    },
  });
  const { unavailable, capValid } = require("../live/providers");
  assert.equal(capValid("unlimited"), true);
  assert.equal(router.describe().cap, "unlimited");
  assert.equal(fs.existsSync(state), false);
  for (let i = 0; i < 55; i++) {
    const reply =
      i % 2 === 0
        ? await router.ask("manual")
        : await router.askAutomatic("automatic");
    assert.equal(reply, "ok");
  }
  const first = connect();
  assert.equal(first.list().used, 55);
  assert.equal(first.list().measured, 55);
  assert.equal(first.list().input, 55 * usage.input);
  assert.equal(first.describe().cap, "unlimited");
  assert.equal(unavailable(first.describe()), "");
  assert.equal(
    unavailable({ ...first.describe(), offline: true }),
    "You’re offline. No provider request sent.",
  );
  choose("cx-demo-2", 50, first);
  const bounded = connect();
  assert.equal(bounded.list().cap, 50);
  assert.equal(bounded.list().used, 55);
  assert.match(unavailable(bounded.describe()), /Daily request limit/);
  await assert.rejects(bounded.ask("blocked"), limit);
  choose("chatgpt", 0, bounded);
  await assert.rejects(connect().askAutomatic("off"), limit);
  assert.equal(calls.length, 55);
  choose("chatgpt", "unlimited", bounded);
  await bounded.askAutomatic("resumed");
  assert.equal(connect().list().used, 56);
  assert.equal(connect().list().output, 56 * usage.output);
  choose("chatgpt", 1, bounded);
  clock.time += 101;
  await bounded.ask("tomorrow");
  assert.equal(connect().list().cap, 1);
  assert.equal(connect().list().used, 1);
  assert.equal(connect().list().input, usage.input);
  assert.equal(
    Object.hasOwn(JSON.parse(fs.readFileSync(state, "utf8")), "v"),
    false,
  );
  await assert.rejects(bounded.ask("still bounded"), limit);
  assert.equal(calls.length, 57);
});

test("legacy numeric controls including zero stay intact until explicitly changed", async (t) => {
  const { router, choose, connect, state } = lab(t, {
    query: async (text, { onUsage }) => {
      onUsage(usage);
      return "ok";
    },
  });
  choose("chatgpt", 8);
  await router.ask("legacy request");
  const raw = fs.readFileSync(state, "utf8");
  assert.equal(Object.hasOwn(JSON.parse(raw), "v"), false);
  const old = connect();
  assert.equal(old.list().cap, 8);
  assert.equal(old.list().used, 1);
  assert.equal(fs.readFileSync(state, "utf8"), raw);
  choose("chatgpt", 0, old);
  const off = connect();
  assert.equal(off.list().cap, 0);
  await assert.rejects(off.askAutomatic("off"), limit);
  choose("chatgpt", "unlimited", off);
  const now = connect();
  const stored = JSON.parse(fs.readFileSync(state, "utf8"));
  assert.equal(stored.v, 2);
  assert.equal(stored.cap, "unlimited");
  assert.deepEqual(
    { ...stored, cap: 8, v: undefined },
    { ...JSON.parse(raw), v: undefined },
  );
  assert.equal(now.list().input, usage.input);
  assert.equal(now.list().measured, 1);
  assert.equal(now.list().used, 1);
});

// ---- Findings of the review on 22 December ----
test("local only ends an automatic question that is already waiting", async (t) => {
  let finish;
  const { router } = lab(t, { query: () => new Promise((r) => (finish = r)) });
  const before = router.listeners.size;
  const asking = router.askAutomatic("public question");
  await new Promise((r) => setTimeout(r, 5));
  router.setAutomatic(false);
  await assert.rejects(asking, { code: "LOCAL_ONLY" });
  finish("late cloud answer");
  assert.equal(router.listeners.size, before);
});
test("sharing that was turned off stays off when that can't be saved", (t) => {
  const { router, dir } = lab(t);
  router.setShares({ pages: true, screen: true, text: true });
  router.setSharesOpenAI(true);
  const files = ["cloud-sharing.json", "cloud-fallback.json"].map((f) => path.join(dir, f));
  const saved = files.map((f) => fs.readFileSync(f));
  for (const f of files) {
    fs.rmSync(f);
    fs.mkdirSync(f);
  }
  assert.throws(() => router.setShares({ pages: false, screen: true, text: true }));
  assert.throws(() => router.setSharesOpenAI(false));
  // The old files come back readable, and still say "on".
  files.forEach((f, i) => {
    fs.rmdirSync(f);
    fs.writeFileSync(f, saved[i], { mode: 0o600 });
  });
  assert.equal(router.shares("pages"), false);
  assert.equal(router.shares("text"), true);
  assert.equal(router.sharesOpenAI(), false);
  router.setShares({ pages: true, screen: true, text: true });
  router.setSharesOpenAI(true);
  assert.equal(router.shares("pages"), true);
  assert.equal(router.sharesOpenAI(), true);
});

test("a request that says to stay here is never dispatched automatically", async (t) => {
  const consent = require("../live/consent");
  const { router, choose, dir, calls } = lab(t);
  writeProfiles(profiles, dir);
  choose("remote");
  const wish = "Compare kilns in depth, and keep this on this computer";
  await assert.rejects(router.askAutomatic(wish), { code: "LOCAL_ONLY" });
  await consent.within(consent.kept, () => assert.rejects(router.askAutomatic("Compare kilns in depth"), { code: "LOCAL_ONLY" }));
  assert.deepEqual(calls, []);
  assert.equal(router.list().used, 0);
  assert.equal(await router.askAutomatic("Compare kilns in depth"), "stub-reply");
  // A question the person sent from its own review is theirs to send.
  assert.equal(await router.ask(wish), "stub-reply");
});
