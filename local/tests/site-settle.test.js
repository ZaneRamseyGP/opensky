"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { Task } = require("../live/task");
const { same } = require("../live/browser");
const live = require.resolve("../live/operator");
// Resolve imports as in live/operator.js without modifying that file or require.cache.
function subject(h) {
  const code = readFileSync(live, "utf8");
  const load = createRequire(live);
  const m = { exports: {} };
  const imported = (name) =>
    name === "node:timers/promises"
      ? {
          setTimeout: async (ms, _, { signal }) => {
            signal.throwIfAborted();
            h.waits.push(ms);
            h.ms += ms;
            h.onDelay?.();
            signal.throwIfAborted();
          },
        }
      : load(name);
  new Function("module", "require", code)(m, imported);
  return m.exports.Operator;
}
const question = "Use this website to find the telescope size";
const fact = "The telescope is six metres wide.";
const link = (name) => ({ role: "link", name, box: [60, 150, 90, 30] });
const home = { content: "Explore\nEquipment", controls: [link("Equipment")] };
const destination = { content: fact, controls: [] };
function fail(code) {
  throw Object.assign(Error(code), { code });
}
async function lab() {
  const h = {
    ms: 0,
    waits: [],
    clicks: [],
    plans: [],
    reads: 0,
    checks: 0,
    focuses: 0,
    controller: new AbortController(),
    target: {
      browser: true,
      app: false,
      chrome: true,
      class: "google-chrome",
      title: "Observatory - Google Chrome",
      address: "0x123",
      pid: 12345,
      workspace: 1,
      rect: [20, 30, 800, 600],
    },
    page: () => destination,
  };
  function current(t, s, strict = true) {
    s.throwIfAborted();
    if (t && !same(t, h.target, strict)) fail("CHANGED");
    return structuredClone(h.target);
  }
  const desktop = {
    get tree() {
      return h.tree;
    },
    candidate: () => true,
    focus: async (s, t) => {
      h.focuses++;
      return current(t, s);
    },
    check: async (t, s, strict) => {
      if (h.clicks.length) h.onCheck?.(++h.checks);
      return current(t, s, strict);
    },
    snapshot: async (t, s, options) => {
      current(t, s);
      if (h.clicks.length) {
        assert.equal(options?.semanticOnly, true);
        h.onProbe?.(s, options.prepared);
        h.reads++;
      }
      const data = h.clicks.length ? await h.page(h.ms, s) : home;
      current(t, s);
      return { source: "atspi", title: t.title, ...structuredClone(data) };
    },
    point: async (t, item, s, click, check) => {
      assert.equal(click, true);
      current(t, s);
      assert.ok(await check());
      h.clicks.push(item.name);
      h.afterClick?.();
    },
  };
  const planner = {
    propose: async (_, { siteGoal, snapshot, trail }) => {
      assert.equal(siteGoal, true);
      h.plans.push(snapshot.content);
      if (h.clicks.length) assert.deepEqual(trail, ["Equipment"]);
      if (snapshot.content === fact) return { kind: "answer", text: fact };
      return { kind: "choose", index: 0, why: "View equipment" };
    },
  };
  const Operator = subject(h);
  const operator = new Operator({
    desktop,
    planner,
    paths: { list: () => [] },
    research: {},
    native: {},
    themes: {},
    tabReader: async () => [],
  });
  const task = new Task({
    operator,
    brain: { models: {}, stop() {} },
    work: { clear() {} },
  });
  task.auto = false;
  const run = (r, input = "") =>
    task.handle(r, { input, signal: h.controller.signal });
  const initial = await run(task.route(question), question);
  h.press = (r, label = "Click once") => {
    const b = r.buttons.find((b) => b.label === label);
    assert.ok(b, r.text);
    const route = task.consume(b.id);
    assert.ok(route);
    assert.equal(task.consume(b.id), undefined);
    return run(route);
  };
  h.click = () => h.press(initial);
  h.single = () => assert.deepEqual(h.clicks, ["Equipment"]);
  h.verify = async () => {
    const result = await h.click();
    assert.equal(result.text, fact);
    assert.deepEqual(h.plans, [home.content, fact]);
    h.single();
  };
  return h;
}
test("published body is used immediately, then independently rechecked", async () => {
  const h = await lab();
  await h.verify();
  assert.deepEqual(h.waits, []);
  assert.equal(h.reads, 2);
});
test("unchanged body, title-first paint, layout shift and loading marker do not count as progress", async () => {
  const h = await lab();
  h.onCheck = () => {
    if (h.ms >= 80) h.target.title = "Equipment - Google Chrome";
  };
  h.page = (ms) => {
    if (ms < 150) return home;
    if (ms < 300)
      return {
        ...home,
        controls: [{ ...link("Equipment"), box: [60, 220, 90, 30] }],
      };
    if (ms < 600)
      return { content: "Equipment\nLoading…", controls: [link("Equipment")] };
    return destination;
  };
  await h.verify();
  assert.ok(h.ms >= 600 && h.ms <= 900);
  assert.equal(h.reads, 7);
});
test("temporary READ and empty tree recover without a repeated click", async () => {
  const h = await lab();
  h.page = (ms) =>
    ms === 0
      ? fail("READ")
      : ms < 100
        ? { content: "", controls: [] }
        : destination;
  await h.verify();
  assert.ok(h.ms >= 100);
});
test("delayed probes use the remaining budget and never share a prepared reader", async () => {
  for (const stop of [false, true]) {
    const h = await lab();
    const workers = [];
    h.afterClick = () => {
      h.tree = {
        prepare(signal) {
          assert.notEqual(signal, h.controller.signal);
          const worker = {
            signal,
            reads: 0,
            ms: h.ms,
            close() {
              this.closed = true;
            },
          };
          workers.push(worker);
          return worker;
        },
      };
    };
    h.onProbe = (signal, prepared) => {
      if (!prepared) return;
      assert.equal(signal, prepared.signal);
      assert.equal(prepared.closed, undefined);
      assert.ok(h.ms > prepared.ms);
      prepared.reads++;
    };
    h.page = (ms) => (ms < 100 ? home : destination);
    if (stop) {
      h.onDelay = () => h.controller.abort();
      await assert.rejects(h.click(), { name: "AbortError" });
      assert.ok(workers[0].signal.aborted);
    } else await h.verify();
    assert.ok(workers.every((w) => w.closed));
    assert.deepEqual(workers.map((w) => w.reads), stop ? [0] : [1, 1]);
    h.single();
  }
});
test("same foreground window publishing title mid-read retries that read only", async () => {
  const h = await lab();
  h.page = (ms) => {
    if (!ms) h.target.title = "Telescope - Google Chrome";
    return destination;
  };
  await h.verify();
  assert.equal(h.reads, 3);
});
test("permanent placeholder pauses with original text and Continue only rereads", async () => {
  const h = await lab();
  h.afterClick = () => (h.target.title = "Equipment - Google Chrome");
  h.page = () => ({ content: "Please wait...", controls: [] });
  const paused = await h.click();
  assert.match(paused.text, /repeat the click/);
  assert.ok(h.ms <= 900 && h.reads <= 6);
  h.page = () => home;
  const again = await h.press(paused, "Continue");
  assert.match(again.text, /repeat the click/);
  assert.deepEqual(h.plans, [home.content]);
  h.page = () => destination;
  assert.equal((await h.press(again, "Continue")).text, fact);
  h.single();
});
test("unchanged tree times out without offering a repeat action", async () => {
  const h = await lab();
  h.page = () => home;
  const r = await h.click();
  assert.match(r.text, /repeat the click/);
  assert.ok(!r.buttons.some((b) => b.label === "Click once"));
  assert.equal(h.reads, 6);
  assert.ok(h.ms <= 900);
  h.single();
});
test("a different next link requires a new review", async () => {
  const h = await lab();
  h.page = () => ({ content: "Dimensions", controls: [link("Dimensions")] });
  const r = await h.click();
  assert.match(r.text, /Dimensions/);
  assert.ok(r.buttons.some((b) => b.label === "Click once"));
  h.single();
});
test("cancel while waiting or reading drops all results", async () => {
  for (const moment of ["read", "wait"]) {
    const h = await lab();
    h.page = () => {
      if (moment === "read") h.controller.abort();
      return home;
    };
    h.onDelay = () => h.controller.abort();
    await assert.rejects(h.click(), { name: "AbortError" });
    h.single();
    assert.equal(h.reads, 1);
    assert.deepEqual(h.plans, [home.content]);
  }
});
test("workspace, focus, identity, privacy or geometry conflict stops before any further read", async () => {
  for (const patch of [
    { workspace: 2 },
    { address: "0x456" },
    { pid: 65432 },
    { class: "other" },
    { rect: [20, 22, 800, 600] },
    { title: "Inbox - Gmail" },
    { private: true },
    { app: true },
  ]) {
    const h = await lab();
    h.page = () => home;
    h.onDelay = () => Object.assign(h.target, patch);
    const r = await h.click();
    assert.ok(r.paused);
    assert.equal(h.reads, 1);
    assert.equal(h.waits.length, 1);
    assert.deepEqual(h.plans, [home.content]);
    h.single();
  }
});
test("unexpected CHANGED or non-semantic read cannot reach planner", async () => {
  for (const page of [
    () => fail("CHANGED"),
    () => ({ ...destination, source: "ocr" }),
  ]) {
    const h = await lab();
    h.page = page;
    assert.ok((await h.click()).paused);
    assert.equal(h.reads, 1);
    assert.deepEqual(h.plans, [home.content]);
    h.single();
  }
});
test("a slow semantic read is cancelled by budget and a late answer discarded", async () => {
  const h = await lab();
  h.page = (_, signal) =>
    new Promise((resolve, reject) => {
      const watchdog = setTimeout(() => reject(Error("study timeout")), 2000);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(watchdog);
          resolve(destination);
        },
        { once: true },
      );
    });
  const r = await h.click();
  assert.match(r.text, /repeat the click/);
  assert.equal(h.reads, 1);
  assert.deepEqual(h.plans, [home.content]);
  h.single();
});
test("a second conflicting title stops even inside one browser window", async () => {
  const h = await lab();
  h.afterClick = () => (h.target.title = "Equipment - Google Chrome");
  h.page = (ms) => (ms ? destination : home);
  h.onDelay = () => (h.target.title = "Unrelated tab - Google Chrome");
  const r = await h.click();
  assert.match(r.text, /destination changed/);
  assert.deepEqual(h.plans, [home.content]);
  assert.equal(h.reads, 1);
  h.single();
});
test("a change during the original approval still blocks delivery", async () => {
  const h = await lab();
  h.target.title = "Different tab - Google Chrome";
  const r = await h.click();
  assert.ok(r.paused);
  assert.deepEqual(h.clicks, []);
  assert.deepEqual(h.waits, []);
});
