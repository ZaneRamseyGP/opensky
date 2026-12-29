"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { Paths } = require("../live/paths");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const {
  Research,
  procedure,
  corroborated,
  chromeHelp,
  manual,
  uncertain,
} = require("../live/research");
const {
  Desktop,
  browserWindow,
  same,
  select,
  safeText,
  uncovered,
} = require("../live/browser");
const { createLauncher } = require("../live/launch");
const { destination } = require("../live/web-goal");
const { parse: browser } = require("../live/browser-commands");
const btn = (name, role = "button", x = 70) => ({
  name,
  box: [x, 270, 140, 40],
  role,
  ...(role === "textbox" && { editable: true }),
});
const demo = {
  pid: 9703,
  address: "0xa21",
  workspace: 1,
  class: "google-chrome",
  browser: true,
  chrome: true,
  app: false,
  rect: [50, 70, 1100, 740],
  title: "Example page - Google Chrome",
};
const page = (...controls) => ({
  controls,
  content: "Dashboard",
  source: "atspi",
});
const docs = [
  {
    url: "https://support.google.com/chrome/answer/157179?hl=en&co=GENIE.Platform%3DDesktop",
    title: "Chrome keyboard shortcuts",
    excerpt:
      "Windows & Linux\nOpen the Downloads page in a new tab Ctrl + j\nOpen the History page in a new tab Ctrl + h\nOpen the Bookmarks Manager Ctrl + Shift + o",
  },
];
const reference = [
  {
    url: "https://omarchy.org/manual/themes/",
    title: "Themes · Omarchy",
    excerpt: "Themes use color palettes.",
  },
];
function rig() {
  const h = {
    target: { ...demo },
    now: 1000,
    requests: [],
    calls: [],
    status: [],
    cloud: [],
    active: page(btn("Settings")),
    onResearch: () => reference,
    onChoose: () => ({ kind: "stuck", text: "Not visible" }),
    onKey: () => {},
    onPoint: () => {},
    valid(t, strict = true) {
      if (!same(this.target, t, strict))
        throw Object.assign(Error("Window changed"), { code: "CHANGED" });
    },
  };
  const desk = {
    candidate: () => true,
    async focus(s, t) {
      s.throwIfAborted();
      if (t) h.valid(t);
      return { ...h.target };
    },
    async check(t, s, strict = true) {
      s.throwIfAborted();
      h.valid(t, strict);
      return { ...h.target };
    },
    async snapshot(t, s) {
      h.valid(t);
      s.throwIfAborted();
      return { ...structuredClone(h.active), title: t.title };
    },
    async point(t, c, s, click) {
      h.valid(t);
      s.throwIfAborted();
      h.calls.push([click ? "click" : "hover", c.name, c.box[0]]);
      h.onPoint(c);
    },
    async key(t, name, s) {
      h.valid(t);
      s.throwIfAborted();
      h.calls.push(["key", name]);
      h.onKey(name);
    },
    async type(t, literal, s, confirm) {
      h.valid(t);
      s.throwIfAborted();
      if (!(await confirm()))
        throw Object.assign(Error("Focus not confirmed."), { code: "FIELD" });
      h.calls.push(["type", literal]);
    },
    async open(intent, s) {
      s.throwIfAborted();
      h.calls.push(["open", intent.url || intent.query]);
      return { ...h.target };
    },
  };
  h.desk = desk;
  const planner = {
    async propose(_, input, s) {
      s.throwIfAborted();
      return h.onChoose(input);
    },
    async explain(_, input, s) {
      s.throwIfAborted();
      h.explained = input;
      return "Test answer";
    },
  };
  const now = () => h.now;
  h.research = new Research({
    now,
    lookup: async (q, s) => {
      h.requests.push(q);
      return h.onResearch(q, s);
    },
  });
  const operator = new Operator({
    desktop: desk,
    research: h.research,
    planner,
    now,
  });
  h.t = new Task({ operator, now });
  h.t.brain.online = {
    ask: (q) => {
      h.cloud.push(q);
      throw Error();
    },
  };
  h.send = async (input, options = {}) => {
    const cmd = typeof input === "string";
    const route = cmd ? h.t.route(input, options) : input;
    assert.ok(route?.type, JSON.stringify(input));
    return h.t.handle(route, {
      input: cmd ? input : "",
      signal: new AbortController().signal,
      status: (t) => h.status.push(t),
      ...options,
    });
  };
  h.step = (r, label) => {
    const id = r.buttons.find((b) => b.label === label)?.id;
    assert.ok(id, "Missing " + label + " in " + JSON.stringify(r));
    const step = h.t.consume(id);
    assert.ok(step);
    assert.equal(h.t.consume(id), undefined);
    return step;
  };
  h.confirm = (r, label) => h.send(h.step(r, label));
  return h;
}
test("help requests, actions and public evidence stay distinct", async () => {
  assert.equal(procedure("look up how to open Chrome history").help, true);
  assert.equal(
    procedure("look up how to open Chrome history and do it").help,
    false,
  );
  assert.equal(procedure("how do I get to Chrome downloads?").help, true);
  assert(!procedure("delete Chrome history"));
  assert.equal(
    manual("use my internal path to find Omarchy themes"),
    "Omarchy themes",
  );
  assert(uncertain({ say: "I’m not sure." }));
  assert(corroborated("history", docs));
  for (const changes of [
    { url: "https://example.org/" },
    { excerpt: docs[0].excerpt.replace("Windows & Linux", "Mac") },
    { excerpt: docs[0].excerpt.replace("Ctrl + h", "Ctrl + t") },
  ]) {
    assert(!corroborated("history", [{ ...docs[0], ...changes }]));
  }
  const h = rig();
  h.onResearch = () => docs;
  h.onKey = () => {
    h.target.title = "History - Google Chrome";
  };
  const help = await h.send("how do I open Chrome history?");
  assert.match(help.text, /Ctrl\+H/);
  assert.deepEqual(h.calls, []);
  const did = await h.confirm(help, "Open it");
  assert.match(did.text, /verified the active tab/);
  assert.deepEqual(h.requests, [chromeHelp]);
  assert.deepEqual(h.calls, [["key", "history"]]);
  await h.research.search(
    "a random public topic",
    new AbortController().signal,
  );
  assert.equal(h.requests.length, 1);
  h.now += 3600001;
  await h.research.search(chromeHelp, new AbortController().signal);
  assert.equal(h.requests.length, 2);
});
test("evidence fails closed, user correction, offline policy and foreground loss", async () => {
  const h = rig();
  h.onResearch = () => [];
  let r = await h.send("Open Chrome downloads");
  assert(r.paused);
  assert.deepEqual(h.calls, []);
  h.onResearch = () => {
    h.target.address = "0x303";
    return docs;
  };
  r = await h.confirm(r, "Check again");
  assert.match(r.text, /Window changed/);
  assert.deepEqual(h.calls, []);
  await h.send("local only");
  r = await h.send("open my Chrome downloads");
  assert(r.buttons.some((b) => b.label === "Check guide"));
  assert.equal(h.requests.length, 2);
  assert.equal(h.calls.length, 0);
});
test("an uncertain question uses a fixed manual and passes the question only to local reasoning", async () => {
  const h = rig();
  let options;
  h.t.brain.advise = async (q, t, s, opts) => {
    options = opts;
    return { say: "Not sure", uncertain: true };
  };
  const question = "How can I customize Omarchy themes for portrait displays?";
  const answer = await h.send(question);
  assert.equal(options.allowCloud, false);
  assert.deepEqual(h.requests, ["Omarchy themes"]);
  assert.equal(h.explained.question, question);
  assert.deepEqual(h.cloud, []);
  assert.equal(answer.text.includes("Test answer"), true);
  assert.equal(answer.checks.length, 1);
});
test("a scan that reaches the edge stops, stays local and requires the same tab on resume", async () => {
  const h = rig();
  h.desk.tree = { canScroll: async () => true };
  h.desk.key = async (t, name, s, guard) => {
    assert.equal(await guard(), true);
    h.calls.push(name);
  };
  const stop = await h.send("Scan this page for Shipping details");
  assert.match(stop.text, /stopped changing/);
  assert.deepEqual(h.calls, ["pageDown"]);
  h.target.title = "Something else";
  const reply = await h.send("continue");
  assert.ok(reply.paused);
  assert.deepEqual(h.calls, ["pageDown"]);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.t.turns, []);
});
test("page scans warm separate readers for idle, scroll and stability, with no action on focus loss", async () => {
  for (const changed of [false, true]) {
    const h = rig();
    const workers = trackReads(h);
    h.desk.tree.canScroll = async (t, signal, prepared) => {
      assert.equal(prepared, workers[0]);
      assert.equal(prepared.closed, undefined);
      prepared.reads++;
      return true;
    };
    h.desk.key = async (t, name, s, guard) => {
      assert.equal(workers.length, 1);
      if (changed) h.target.title = "Different tab";
      assert.equal(await guard(), true);
      h.calls.push(name);
      h.active = page(btn("Directions", "link"));
    };
    const review = await h.send(
      "Scroll down until you find the Directions link and click it",
    );
    assert.equal(
      review.buttons.some((b) => b.label === "Click once"),
      !changed,
    );
    assert.deepEqual(h.calls, changed ? [] : ["pageDown"]);
    assert.ok(workers.every((w) => w.closed));
    assert.deepEqual(
      workers.map((w) => w.reads),
      changed ? [0] : [1, 1, 1],
    );
    if (!changed) {
      assert.ok(workers[1].delay >= 300);
      assert.ok(workers[2].delay >= 50);
    }
  }
});
test("a scroll check prepares one post-key reader and drops it if the window changes", async () => {
  for (const changed of [false, true]) {
    const h = rig();
    const workers = trackReads(h);
    h.onKey = (name) => {
      assert.equal(name, "pageDown");
      assert.equal(workers.length, 0);
      if (changed) h.target.workspace++;
      h.active = page(btn("Next section"));
    };
    await h.send("scroll down");
    assert.deepEqual(h.calls, [["key", "pageDown"]]);
    assert.equal(workers.length, 1);
    assert.equal(workers[0].closed, true);
    assert.equal(workers[0].reads, changed ? 0 : 1);
    if (!changed) assert.ok(workers[0].delay >= 150);
  }
});
test("a scan requires an explicit click and never acts on a search phrase or a Gmail window", async () => {
  const h = rig();
  h.active = page(btn("Shipping details", "link"));
  const answer = await h.send("scan this page for Shipping details");
  assert.match(answer.text, /Found/);
  assert.equal(
    answer.buttons.some((b) => b.label === "Click once"),
    false,
  );
  h.target.app = true;
  const stopped = await h.send(
    "scroll down until you find Shipping details and click it",
  );
  assert.match(stopped.text, /regular Chrome/);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.requests, []);
});
test("a missing button can be researched and the original task retried without replaying any input", async () => {
  const h = rig();
  h.active = page(btn("Help"));
  const r = await h.send("click the Documentation button");
  assert.equal(r.paused, true);
  const lookup = await h.send("look it up online and continue");
  assert.match(lookup.text, /Documentation/);
  assert.doesNotMatch(lookup.text, /Browser task/);
  assert.deepEqual(h.requests, []);
  h.onResearch = () => {
    h.active = page(btn("Documentation"));
    return reference;
  };
  const retry = await h.confirm(lookup, "Look up");
  assert.deepEqual(h.requests, ["Documentation"]);
  assert.match(retry.text, /Click “Documentation”/);
  assert.deepEqual(h.calls, []);
  assert.equal(h.t.turns.length, 0);
});
test("a scoped help request asks for a navigation review, and bare help stays local", async () => {
  const h = rig();
  assert.equal(h.t.route("help").type, "help");
  const first = await h.send("Help me find privacy controls on this page");
  assert.match(first.text, /Settings/);
  assert.ok(first.buttons.some((b) => b.label === "Click once"));
  assert.deepEqual(h.calls, []);
});
test("a suspended browser task can be corrected against the same window", async () => {
  for (const changed of [false, true]) {
    const h = rig();
    await h.send("Click the Documentation button");
    if (changed) h.target.title = "Other tab";
    const corrected = await h.send("No, click the Settings button instead");
    assert.equal(
      corrected.buttons.some((b) => b.label === "Click once"),
      !changed,
      corrected.text,
    );
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.requests, []);
  }
});
test("a cancelled browser review cannot transfer to a different page on continue", async () => {
  const h = rig();
  const first = await h.send("Click the Settings button");
  const old = first.buttons.find((b) => b.primary).id;
  h.t.interruptReview();
  h.target.title = "Other tab";
  const again = await h.send("Continue", { voice: true });
  assert.equal(h.t.consume(old), undefined);
  assert.ok(!again.buttons.some((b) => b.label === "Click once"), again.text);
  assert.deepEqual(h.calls, []);
});
test("indirect references use the paused topic and wait for online approval", async () => {
  for (const query of [
    "Look it up and come back",
    "search online for how to do this and then continue",
    "look up the instructions and resume",
  ]) {
    const h = rig();
    await h.send("Click the Documentation button");
    const follow = await h.send(query);
    assert.match(follow.text, /Documentation/);
    assert.ok(
      follow.buttons.some((b) => b.label === "Look up"),
      follow.text,
    );
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.calls, []);
  }
});
test("missing page goal survives scroll, reading controls, pause and continue", async () => {
  const h = rig();
  h.onKey = (name) => {
    assert.equal(name, "pageDown");
    h.active = page(btn("Hiking Trails", "link"));
  };
  const r = await h.send("use the browser to find hiking trails");
  assert.equal(r.paused, true);
  const after = await h.send("scroll down");
  assert(after.buttons.some((b) => b.label === "Continue"));
  await h.send("show page controls");
  await h.send("pause");
  const retry = await h.send("continue");
  assert.match(retry.text, /Click “Hiking Trails”/);
  assert.deepEqual(h.calls, [["key", "pageDown"]]);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(h.cloud, []);
});
test("review expires, interruption blocks action and title changes before review disallow clicks", async () => {
  const h = rig();
  let starts = 0;
  h.desk.tree = {
    prepare: () => {
      starts++;
    },
  };
  let r = await h.send("Click the Settings button");
  h.now += 60001;
  let gone = await h.confirm(r, "Click once");
  assert.match(gone.text, /expired/);
  r = await h.send("Click the Settings button");
  h.target.title = "Other page";
  gone = await h.confirm(r, "Click once");
  assert(gone.paused);
  h.target = { ...demo };
  r = await h.send("Click the Settings button");
  h.active = page(btn("Settings", "button", 330));
  gone = await h.confirm(r, "Click once");
  assert.match(gone.text, /changed during review/);
  r = await h.send("Click the Settings button");
  await h.send("pause");
  assert.equal(h.t.consume(r.buttons.find((b) => b.primary).id), undefined);
  assert.deepEqual(h.calls, []);
  assert.equal(starts, 0);
});
test("a numbered list disambiguates duplicate labels and a changed list invalidates a number", async () => {
  const h = rig();
  h.active = page(btn("More", "button", 100), btn("More", "button", 500));
  let r = await h.send("click the More button");
  assert.match(r.text, /multiple matches/);
  const review = await h.send("click item 2");
  await h.confirm(review, "Click once");
  assert.deepEqual(h.calls, [["click", "More", 500]]);
  await h.send("show page controls");
  h.active = page(btn("More"));
  r = await h.send("click item 2");
  assert.match(r.text, /numbered list changed/);
});
test("a public lookup sends only its topic and keeps the follow-up on the opened page", async () => {
  const h = rig();
  const first = await h.send(
    "search the web for Omarchy themes then open the first result and summarize it",
  );
  assert.deepEqual(h.requests, ["Omarchy themes"]);
  assert.deepEqual(h.calls, []);
  assert.match(first.text, /omarchy\.org/);
  const reply = await h.confirm(first, "Open source");
  assert.deepEqual(h.calls, [["open", reference[0].url]]);
  assert.match(reply.text, /Test answer/);
  assert.deepEqual(h.cloud, []);
  await h.send("continue");
  assert.deepEqual(h.calls, [["open", reference[0].url]]);
});
test("a completed procedure never repeats its shortcut on continue", async () => {
  const h = rig();
  h.onResearch = () => docs;
  h.onKey = () => {
    h.target.title = "History - Google Chrome";
  };
  await h.send("open Chrome history");
  await h.send("continue");
  await h.send("go ahead");
  assert.deepEqual(h.calls, [["key", "history"]]);
  assert.deepEqual(h.requests, [chromeHelp]);
});
test("learning a menu route requires a separate approval and the next session rechecks each step", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-learn-"));
  const file = path.join(dir, "paths.json");
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const newTask = () => {
    const h = rig();
    h.t.operator.paths = new Paths(file);
    h.onPoint = (c) => {
      h.active =
        c.name === "Settings"
          ? page(btn("Privacy"))
          : { ...page(), content: "Now viewing privacy" };
    };
    return h;
  };
  const h = newTask();
  const first = await h.send("Click the Settings button then click Privacy");
  const second = await h.confirm(first, "Click once");
  const result = await h.confirm(second, "Click once");
  assert(result.buttons.some((b) => b.label === "Save path…"));
  const preview = await h.send("Remember this path as Site controls");
  assert.match(preview.text, /Settings \(button\) → Privacy \(button\)/);
  assert(!fs.existsSync(file));
  const repeated = await h.send("yes");
  assert(!fs.existsSync(file));
  await h.confirm(repeated, "Save path");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(
    fs.readFileSync(file, "utf8"),
    /Now viewing|rect|url|address|Example page|Dashboard/,
  );
  const other = newTask();
  const selection = await other.send("use saved path Site controls");
  assert.match(selection.text, /Settings/);
  assert.equal(other.calls.length, 0);
  const prompt = await other.confirm(selection, "Click once");
  assert.match(prompt.text, /Privacy/);
  assert.deepEqual(other.calls, [["click", "Settings", 70]]);
  await other.confirm(prompt, "Click once");
  assert.deepEqual(other.calls, [
    ["click", "Settings", 70],
    ["click", "Privacy", 70],
  ]);
  const changed = newTask();
  changed.active = page(btn("Settings", "link"));
  const missing = await changed.send("use saved path Site controls");
  assert.match(missing.text, /couldn’t verify the saved/);
  assert.deepEqual(changed.calls, []);
  assert.deepEqual(changed.requests, []);
  const end = await changed.send("clear saved browser paths");
  assert(fs.existsSync(file));
  await changed.confirm(end, "Clear paths");
  assert(!fs.existsSync(file));
});
test("the assistant cannot export microphone content just by recognizing a search", async () => {
  const h = rig();
  const confirmation = await h.send(
    "search the web for public telescope exhibits",
    { voice: true },
  );
  assert.match(confirmation.text, /Bing/);
  assert.deepEqual(h.requests, []);
  const canceled = await h.confirm(confirmation, "Cancel");
  assert.match(canceled.text, /Cancel/);
  assert.deepEqual(h.requests, []);
  assert.equal(h.t.turns.length, 0);
});
test("a delayed field change during research never types into another field", async () => {
  const h = rig();
  h.active = page(btn("Reference", "textbox"));
  h.onResearch = () => {
    h.active = page(btn("Contact", "textbox"));
    return reference;
  };
  const r = await h.send(
    "search the web for Omarchy themes then put the source URL into the Reference field",
  );
  assert.match(r.text, /field changed/);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.requests, ["Omarchy themes"]);
  assert.equal(h.t.turns.length, 0);
});
test("empty research can continue in visible Chrome only after a new provider review", async () => {
  const h = rig();
  h.onResearch = () => [];
  const response = await h.send("search the web for public telescope exhibits");
  assert.equal(response.paused, true);
  assert.match(response.text, /Google in Chrome/);
  assert.deepEqual(h.calls, []);
  const result = await h.confirm(response, "Search Google");
  assert.match(result.text, /Test answer/);
  assert.equal(h.calls[0][0], "open");
  const destination = new URL(h.calls[0][1]);
  assert.equal(destination.hostname, "www.google.com");
  assert.equal(destination.searchParams.get("q"), "public telescope exhibits");
  assert.equal(h.cloud.length, 0);
  assert.equal(h.t.turns.length, 0);
});
test("changes on hover stop the click even if everything matches before the pointer moves", async () => {
  const h = rig();
  h.desk.point = async (t, item, s, click, validate) => {
    h.valid(t);
    h.active = page(btn("Other"));
    if (!(await validate()))
      throw Object.assign(Error("Pointer moved to a changed page"), {
        code: "CHANGED",
      });
    h.calls.push(["clicked"]);
  };
  const r = await h.confirm(
    await h.send("click the Settings button"),
    "Click once",
  );
  assert.match(r.text, /changed page/);
  assert.deepEqual(h.calls, []);
});
test("Find only checks the field after idle and verified focus, with one reader per attempt", async () => {
  for (const scenario of [
    "retry",
    "fallback",
    "takeover",
    "changed",
    "stop",
    "no field",
  ]) {
    const h = rig();
    const workers = trackReads(h);
    const controller = new AbortController();
    const reads = [];
    if (scenario === "fallback") delete h.desk.tree.prepare;
    h.desk.tree.findBar = async (t, s, reader) => {
      assert.equal(reader, workers[reads.length]);
      assert.equal(reader?.closed, undefined);
      reads.push(reader);
      return (
        ["fallback", "takeover"].includes(scenario) ||
        (scenario === "retry" && reads.length === 3)
      );
    };
    let busy = 0;
    const desktop = new Desktop({
      tree: h.desk.tree,
      verify: async () => true,
      describe: (w) => w,
      query: async () => h.target,
      exec: async (_file, _args, _s, text) => h.calls.push(text || "Find"),
      quiet: async (ms) => {
        if (ms === 110) {
          assert.equal(workers.length, scenario === "fallback" ? 0 : 1);
          assert.deepEqual(reads, []);
          if (scenario === "changed") h.target.title = "Other tab";
          if (scenario === "stop") controller.abort();
          // The person is typing at first. Then it is waited for a gap.
          return !(scenario === "stop" || (scenario === "takeover" && !busy++));
        }
        return true;
      },
    });
    const result = desktop.find({ ...demo }, "Test", controller.signal);
    if (["fallback", "retry", "takeover"].includes(scenario)) {
      await result;
      assert.deepEqual(h.calls, ["Find", "Test"]);
    } else {
      const code = {
        changed: "CHANGED",
        "no field": "FIELD",
      }[scenario];
      await assert.rejects(result, code ? { code } : { name: "AbortError" });
      assert.deepEqual(h.calls, ["Find"]);
    }
    assert.ok(workers.every((w) => w.closed));
    assert.equal(
      reads.length,
      ["retry", "no field"].includes(scenario)
        ? 3
        : ["fallback", "takeover"].includes(scenario)
          ? 1
          : 0,
    );
  }
});
test("the click observer overlaps only the approved read, discards stale pages and waits for a gap once", async (t) => {
  const quiet = require("../live/quiet");
  let scenario, h, events, cursor;
  t.mock.method(quiet, "waitQuiet", async (ms) => {
    events.push("plain " + ms);
    return true;
  });
  t.mock.method(quiet, "observeQuiet", async (ms) => {
    events.push("observe " + ms);
    if (scenario === "legacy") return null;
    return {
      async finish() {
        events.push("finish");
        if (scenario === "changed") h.target.title = "New document";
        if (scenario === "error") throw Error("Observer disconnected");
        return scenario !== "resumed";
      },
      async close() {
        events.push("close");
      },
    };
  });
  for (scenario of [
    "ok",
    "legacy",
    "digest",
    "resumed",
    "error",
    "changed",
    "covered",
    "hover",
    "pointer",
  ]) {
    h = rig();
    events = [];
    const desktop = new Desktop({
      describe: (x) => x,
      verify: async () => true,
      query: async (kind) => {
        if (kind === "activewindow") return h.target;
        if (kind === "clients") return [];
        if (kind === "cursorpos")
          return scenario === "pointer" ? { x: 0, y: 0 } : cursor;
        if (kind === "layers" && scenario === "covered")
          return {
            screen: {
              levels: { 2: [{ x: 0, y: 0, w: 960, h: 600, alpha: 1 }] },
            },
          };
        return {};
      },
      move: async (p) => {
        events.push("move");
        cursor = p;
        if (scenario === "hover") h.active = page(btn("Different target"));
      },
      exec: async () => {
        events.push("click");
        h.active = page(btn("Next"));
      },
    });
    const snapshot = h.desk.snapshot;
    Object.assign(h.desk, {
      prepareClick: desktop.prepareClick.bind(desktop),
      point: desktop.point.bind(desktop),
      snapshot(t, s) {
        events.push("read");
        return snapshot(t, s);
      },
    });
    const turn = await h.send("Click the Settings button");
    assert.deepEqual(events, ["read"]);
    events.length = 0;
    if (scenario === "digest") h.active = page(btn("Changed"));
    const result = await h.confirm(turn, "Click once");
    const legacy = scenario === "legacy";
    // Somebody at the mouse during the read: it waits for a gap, and then clicks once.
    const resumed = scenario === "resumed";
    const success = legacy || resumed || scenario === "ok";
    const moved = success || scenario === "hover" || scenario === "pointer";
    assert.deepEqual(
      events,
      [
        "observe 180",
        "read",
        ...(scenario === "digest" ? [] : [legacy ? "plain 180" : "finish"]),
        ...(resumed ? ["plain 160"] : []),
        ...(moved ? ["move", "read"] : []),
        // Pushed away before the press: it goes there again, and gives up without one.
        ...(scenario === "pointer"
          ? Array(4).fill(["plain 160", "move", "read"]).flat()
          : []),
        ...(success ? ["click"] : []),
        ...(legacy ? [] : ["close"]),
        ...(success ? ["read"] : []),
      ],
      scenario,
    );
    if (!success) assert.ok(result.paused, scenario);
    assert.deepEqual(h.cloud, []);
  }
});
test("the overlapping browser observer is not used for non-Chrome clients, apps or a custom idle guard", async (t) => {
  const quiet = require("../live/quiet");
  t.mock.method(quiet, "observeQuiet", async () =>
    assert.fail("unexpected observer"),
  );
  const signal = new AbortController().signal;
  const desktop = new Desktop();
  for (const changes of [{ browser: false }, { chrome: false }, { app: true }])
    assert.equal(
      await desktop.prepareClick({ ...demo, ...changes }, signal),
      undefined,
    );
  desktop.quiet = async () => true;
  assert.equal(await desktop.prepareClick(demo, signal), undefined);
});
test("a reviewed click preloads only imports during idle, waits for a gap and always closes on changed content", async () => {
  for (const quiet of [false, true]) {
    const h = rig();
    const events = [];
    let at = {};
    const worker = { close: async () => events.push("reaped") };
    const tree = {
      prepare: () => {
        events.push("standby");
        return worker;
      },
      snapshot: async (t, s, prepared) => {
        events.push(prepared === worker ? "verified read" : "ordinary read");
        return structuredClone(h.active);
      },
    };
    const desktop = new Desktop({
      tree,
      verify: async () => true,
      describe: (w) => w,
      query: async (key) =>
        key === "activewindow"
          ? h.target
          : key === "clients"
            ? []
            : key === "cursorpos"
              ? at
              : {},
      quiet: async (ms) => {
        events.push("idle " + ms);
        return quiet || events.filter((e) => e === "idle 180").length > 1;
      },
      move: async (p) => {
        at = p;
        events.push("hover");
        h.active = page(btn("Other"));
      },
      exec: async () => events.push("unexpected click"),
    });
    Object.assign(h.desk, {
      tree,
      point: desktop.point.bind(desktop),
      snapshot: desktop.snapshot.bind(desktop),
    });
    const review = await h.send("click the Settings button");
    assert.deepEqual(events, ["ordinary read"]);
    events.length = 0;
    const result = await h.confirm(review, "Click once");
    assert.equal(result.paused, true);
    assert.deepEqual(events, [
      "ordinary read",
      "standby",
      "idle 180",
      ...(quiet ? [] : ["idle 180"]),
      "hover",
      "verified read",
      "reaped",
    ]);
  }
});
function trackReads(h) {
  const workers = [];
  h.desk.tree = {
    prepare: () => {
      const worker = {
        start: performance.now(),
        reads: 0,
        close() {
          this.closed = true;
        },
      };
      workers.push(worker);
      return worker;
    },
  };
  const { snapshot, point } = h.desk;
  h.desk.snapshot = (t, s, { prepared } = {}) => {
    if (prepared) {
      assert.equal(prepared.closed, undefined);
      prepared.reads++;
      prepared.delay = performance.now() - prepared.start;
    }
    return snapshot(t, s);
  };
  h.desk.point = async (t, c, s, click, validate) => {
    assert.equal(await validate(), true);
    return point(t, c, s, click);
  };
  return workers;
}
test("Gmail waits keep one-use readers behind review and discard them on login, focus change or Stop", async () => {
  for (const mode of ["login", "changed", "stop", "ready", "ocr"]) {
    const h = rig();
    const workers = trackReads(h);
    const controller = new AbortController();
    Object.assign(h.target, {
      app: true,
      title: mode === "login" ? "Sign in - Gmail" : "Search results - Gmail",
    });
    h.desk.open = async () => ({ ...h.target });
    h.active = {
      ...page(),
      content:
        mode === "ocr"
          ? "Search mail\nNo messages matched your search."
          : "Search mail\nSearch results for Fixture\nNo messages matched your search.",
    };
    let ocr = 0;
    const snapshot = h.desk.snapshot;
    h.desk.snapshot = (t, s, options) => {
      if (options.ocr) {
        assert.equal(options.prepared, undefined);
        ocr++;
      }
      return snapshot(t, s, options);
    };
    const preview = await h.send("search Gmail for Fixture", { voice: true });
    assert.equal(workers.length, 0);
    const start = h.desk.tree.prepare;
    h.desk.tree.prepare = (...args) => {
      assert.deepEqual(args, [controller.signal]);
      const worker = start();
      if (mode === "changed") h.target.workspace++;
      if (mode === "stop") controller.abort();
      return worker;
    };
    const result = h.send(h.step(preview, "Search Gmail"), {
      signal: controller.signal,
    });
    if (mode === "stop") await assert.rejects(result, { name: "AbortError" });
    else {
      const reply = await result;
      assert.equal(!!reply.paused, mode !== "ready");
    }
    assert.equal(ocr, mode === "ocr" ? 1 : 0);
    assert.equal(workers.length, mode === "ocr" ? 3 : 1);
    assert.ok(workers.every((w) => w.closed));
    assert.deepEqual(
      workers.map((w) => w.reads),
      mode === "ocr" ? [1, 1, 1] : mode === "ready" ? [1] : [0],
    );
    if (mode === "ready") assert.ok(workers[0].delay >= 155);
    assert.deepEqual(h.t.turns, []);
    assert.deepEqual(h.cloud, []);
  }
});
test("a delayed Gmail thread is read fresh after settling and independently rechecked after the answer", async () => {
  const h = rig();
  const workers = trackReads(h);
  Object.assign(h.target, { app: true, title: "Meetup - Gmail" });
  const snapshot = h.desk.snapshot;
  const calls = [];
  h.desk.snapshot = async (t, signal, options) => {
    assert.equal(options.semanticOnly, true);
    calls.push(!!options.prepared);
    if (options.prepared)
      h.active = { ...page(), content: "Meetup\nSample\nMeet at the library." };
    return snapshot(t, signal, options);
  };
  const reply = await h.send({
    type: "operator",
    intent: { kind: "message", target: h.target, mailRow: "Sample — Meetup" },
  });
  assert.match(reply.text, /Test answer/);
  assert.deepEqual(calls, [false, true, false]);
  assert.equal(workers.length, 1);
  assert.ok(workers[0].closed && workers[0].delay >= 110);
  assert.deepEqual(h.t.turns, []);
  assert.deepEqual(h.cloud, []);
});
test("menu selection uses separate readers after both settle waits and each hover", async () => {
  const h = rig();
  const workers = trackReads(h);
  const region = {
    ...btn("Region", "combobox"),
    selection: "East",
    expanded: false,
  };
  h.active = page(region);
  h.onPoint = (c) => {
    h.active =
      c.name === "Region"
        ? page({
            ...region,
            expanded: true,
            options: ["East", "West"].map((name, i) => ({
              name,
              box: [72, 311 + i * 30, 88, 30],
              selected: !i,
              focused: !i,
            })),
          })
        : page({ ...region, focused: true, selection: "West" });
  };
  const review = await h.send("choose West from the Region dropdown");
  assert.equal(workers.length, 0);
  const done = await h.confirm(review, "Change once");
  assert.match(done.text, /Verified Region is set to “West”/);
  assert.equal(workers.length, 4);
  assert.ok(workers.every((w) => w.closed && w.reads === 1));
  assert.ok(workers[1].delay >= 90);
  assert.ok(workers[3].delay >= 100);
  assert.deepEqual(
    h.calls.map((c) => c[1]),
    ["Region", "West"],
  );
});
test("field focus and final verification own separate readers and typing happens only once", async () => {
  const h = rig();
  const workers = trackReads(h);
  const field = btn("Project", "textbox");
  h.active = page(field);
  h.onPoint = () => {
    h.active = page({ ...field, focused: true });
  };
  const review = await h.send('type "Indigo" into the Project field');
  const done = await h.confirm(review, "Type once");
  assert.match(done.text, /Typed in the verified/);
  assert.equal(workers.length, 3);
  assert.ok(workers.every((w) => w.closed && w.reads === 1));
  assert.deepEqual(
    h.calls.map((c) => c[0]),
    ["click", "type"],
  );
});
test("a title race after a click is checked again using an entirely new read", async () => {
  const h = rig();
  const workers = trackReads(h);
  const prior = h.desk.snapshot;
  let retried = 0;
  h.desk.snapshot = async (t, s, options) => {
    const fresh = await prior(t, s, options);
    if (workers.length === 2 && options?.prepared) {
      h.target.title = "Updated - Google Chrome";
      throw Object.assign(Error("title race"), { code: "CHANGED" });
    }
    if (workers.length === 2) retried++;
    return fresh;
  };
  const done = await h.confirm(
    await h.send("click the Settings button"),
    "Click once",
  );
  assert.match(done.text, /The page changed/);
  assert.equal(retried, 1);
  assert.equal(h.calls.length, 1);
  assert.ok(workers.every((w) => w.closed && w.reads === 1));
});
function delayedReview(mode) {
  const h = rig();
  const workers = trackReads(h);
  const check = h.desk.check;
  h.onPoint = (control) => {
    if (control.name === "Settings") h.active = page(btn("Privacy"));
    else h.target.title = "Privacy opened - Google Chrome";
  };
  h.desk.check = async (t, s, strict) => {
    if (!strict && workers.length === 3) {
      if (mode !== "unchanged")
        h.target.title = "Settings ready - Google Chrome";
      if (mode === "other window") h.target.address = "0xbb";
      if (mode === "new content")
        h.active = page(btn("Privacy", "button", 345));
    }
    return check(t, s, strict);
  };
  const next = async () =>
    h.confirm(
      await h.send("Click the Settings button then click Privacy"),
      "Click once",
    );
  return { h, workers, next };
}
test("a pending Chrome review observes the late foreground title before its first post-click read", async () => {
  const h = rig();
  const workers = trackReads(h);
  const check = h.desk.check;
  h.onPoint = () => (h.active = page(btn("Privacy")));
  h.desk.check = (t, s, strict) => {
    if (
      !strict &&
      workers.length === 2 &&
      performance.now() - workers[1].start >= 190
    )
      h.target.title = "Settings ready - Google Chrome";
    return check(t, s, strict);
  };
  const review = await h.confirm(
    await h.send("Click the Settings button then click Privacy"),
    "Click once",
  );
  assert.match(review.text, /^Settings ready/);
  assert.equal(h.calls.length, 1);
  assert.equal(workers.length, 2);
  assert.ok(workers.every((w) => w.closed && w.reads === 1));
});
test("a chained review uses the settled title when controls arrive before the title, including unchanged-title pages", async () => {
  for (const mode of ["slow title", "unchanged"]) {
    const { h, workers, next } = delayedReview(mode);
    const review = await next();
    assert.match(
      review.text,
      mode === "unchanged" ? /^Example page/ : /^Settings ready/,
    );
    assert.match(review.text, /Click “Privacy”/);
    assert.equal(workers.length, 3);
    assert.ok(workers[2].delay >= 90);
    assert.ok(workers.every((w) => w.closed && w.reads === 1));
    assert.deepEqual(
      h.calls.map((c) => c[1]),
      ["Settings"],
    );
    const done = await h.confirm(review, "Click once");
    assert.match(done.text, /Clicked “Privacy”/);
    assert.deepEqual(
      h.calls.map((c) => c[1]),
      ["Settings", "Privacy"],
    );
  }
});
test("a different window or changed control during title settling cannot get another approval", async () => {
  for (const mode of ["other window", "new content"]) {
    const { h, workers, next } = delayedReview(mode);
    const result = await next();
    assert.equal(result.paused, true);
    assert.ok(!result.buttons.some((b) => b.label === "Click once"));
    assert.deepEqual(
      h.calls.map((c) => c[1]),
      ["Settings"],
    );
    assert.equal(workers[2].reads, mode === "other window" ? 0 : 1);
    assert.ok(workers.every((w) => w.closed));
  }
});
test("a new browser launcher validates every URL against the original intent", async () => {
  const calls = [];
  const signal = new AbortController().signal;
  const launcher = createLauncher({
    env: { HYPRLAND_INSTANCE_SIGNATURE: "test" },
    home: "/nonexistent",
    executable: (f) => f === "/usr/bin/google-chrome-stable",
    userManager: () => false,
    readFile: () => "",
    run: async (file, args, env) =>
      calls.push({ file, args, flag: env.ACCESSIBILITY_ENABLED }),
  });
  for (const site of [
    "Google",
    "GitHub",
    "Wikipedia",
    "Amazon",
    "YouTube",
    "Maps",
  ]) {
    const intent = browser("Search " + site + " for camera gear");
    assert.equal(intent.kind, "siteSearch");
    await launcher.openPage(intent, signal);
    assert.deepEqual(calls.at(-1), {
      file: "/usr/bin/google-chrome-stable",
      args: ["--force-renderer-accessibility", "--new-window", intent.url],
      flag: "1",
    });
    await assert.rejects(
      launcher.openPage({ ...intent, url: "https://example.org/" }, signal),
    );
  }
  await launcher.openPage(
    { kind: "mail", query: "is:unread subject:Receipts" },
    signal,
  );
  assert.deepEqual(calls.at(-1).args, [
    "--force-renderer-accessibility",
    "--app=https://mail.google.com/mail/#search/is%3Aunread%20subject%3AReceipts",
  ]);
  for (const url of [
    "file:///tmp/report",
    "data:text/plain,test",
    "--new-window",
    "chrome://settings",
  ]) {
    await assert.rejects(launcher.openPage({ kind: "openURL", url }, signal));
    assert.equal(destination({ url }), undefined);
  }
  assert.equal(calls.length, 7);
});
test("the browser must be visible, in the same workspace and unobscured", async () => {
  const foreground = {
    ...demo,
    mapped: true,
    workspace: { id: 1 },
    focusHistoryID: 0,
    at: [50, 70],
    size: [1100, 740],
  };
  const bar = {
    ...foreground,
    address: "0x551",
    class: "opensky-local",
    pid: process.pid,
    title: "Opensky",
    floating: true,
    size: [240, 42],
  };
  assert.deepEqual(browserWindow(foreground), demo);
  assert.equal(
    select([bar, { ...foreground, workspace: { id: 2 }, focusHistoryID: 1 }]),
    null,
  );
  assert.deepEqual(select([bar, { ...foreground, focusHistoryID: 1 }]), demo);
  assert.equal(uncovered([bar], {}, demo, { x: 55, y: 80 }), false);
  assert.equal(uncovered([bar], {}, demo, { x: 80, y: 280 }), true);
  for (const changes of [
    { pid: 12 },
    { address: "0x2" },
    { workspace: 2 },
    { rect: [50, 50, 1100, 740] },
    { title: "Second tab" },
  ]) {
    assert(!same({ ...demo, ...changes }, demo));
  }
  assert(!safeText("Test\nEnter"));
  let ocr = 0;
  const desk = new Desktop({
    verify: async () => true,
    query: async () => foreground,
    tree: { snapshot: async () => null },
    ocr: async () => {
      ocr++;
      return page();
    },
  });
  const signal = new AbortController().signal;
  await assert.rejects(desk.snapshot(demo, signal, { semanticOnly: true }), {
    code: "READ",
  });
  assert.equal(ocr, 0);
  assert.equal((await desk.snapshot(demo, signal)).source, "ocr");
  assert.equal(ocr, 1);
  // Somebody at the mouse is waited for, not for ever, and it says whether there was a gap.
  let asked = 0;
  desk.quiet = async () => ++asked > 2;
  assert.equal(await desk.idle(signal), true);
  assert.equal(asked, 3);
  desk.quiet = async () => false;
  assert.equal(await desk.idle(signal, 160, 50), false);
});

test("an indirect website suggestion needs one fresh review, then returns only a verified line", async () => {
  const h = rig();
  const topic = "Use this website to find when the gallery opens";
  const hours = "Tuesday to Sunday from 10 am to 5 pm";
  h.active = page(btn("Plan your visit", "link"));
  h.onChoose = ({ siteGoal, trail }) => {
    assert.equal(siteGoal, true);
    if (!trail.length)
      return { kind: "choose", index: 0, why: "Visitor information" };
    assert.deepEqual(trail, ["Plan your visit"]);
    return { kind: "answer", text: hours };
  };
  h.onPoint = () => {
    h.active = { ...page(), content: "Opening hours\n" + hours };
  };
  const r = await h.send(topic);
  assert.match(r.text, /Plan your visit/);
  assert.equal(h.calls.length, 0);
  const a = await h.confirm(r, "Click once");
  assert.equal(a.text, hours);
  assert.equal(a.paused, false);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.cloud, []);
});
test("a site goal stays local and resumable after missing evidence, a changed page, or an ungrounded answer", async () => {
  const h = rig();
  h.active = page(btn("Plan your visit", "link"));
  const request = "Help me find opening hours on this site";
  const missing = await h.send(request);
  assert.ok(missing.paused);
  assert.equal(h.t.route("look it up").intent.kind, "publicClarify");
  assert.equal(
    h.t.route("research museum opening times").intent.kind,
    "webSearch",
  );
  h.onChoose = () => ({ kind: "answer", text: "Open until midnight" });
  assert.ok((await h.send("continue")).paused);
  h.onChoose = () => ({ kind: "choose", index: 0, why: "Visitor information" });
  const r = await h.send("continue");
  h.active.content = "Updated";
  assert.ok((await h.confirm(r, "Click once")).paused);
  const retry = await h.send("continue");
  assert.match(retry.text, /Click “Plan your visit”/);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.requests, []);
});
test("site exploration never reasons over Gmail, OCR, or another window after review", async () => {
  for (const attrs of [
    { app: true },
    { title: "Inbox - Gmail" },
  ]) {
    const h = rig();
    Object.assign(h.target, attrs);
    let consulted = false;
    h.onChoose = () => {
      consulted = true;
    };
    assert.ok((await h.send("Help me find opening hours on this site")).paused);
    assert.equal(consulted, false);
  }
  const h = rig();
  h.active = { ...page(btn("Plan your visit", "link")), source: "ocr" };
  let count = 0;
  h.onChoose = () => {
    count++;
    return { kind: "choose", index: 0, why: "Visitor information" };
  };
  assert.ok((await h.send("Help me find opening hours on this site")).paused);
  assert.equal(count, 0);
  h.active.source = "atspi";
  const r = await h.send("continue");
  h.target = { ...h.target, address: "0x234" };
  assert.ok((await h.confirm(r, "Click once")).paused);
  assert.ok((await h.send("continue")).paused);
  assert.equal(count, 1);
  assert.deepEqual(h.calls, []);
});

test("an observed press on a reviewed field never skips the separate field focus check", async () => {
  for (const changed of [false, true]) {
    const h = rig(),
      events = [];
    const field = btn("Project", "textbox");
    h.active = page(field);
    h.desk.prepareClick = async (t, s) => ({
      async click(c, validate) {
        events.push("press");
        assert.equal(await validate(), true);
        await h.desk.point(t, c, s, true);
        h.active = page({ ...field, focused: !changed });
      },
      async close() {
        events.push("close");
      },
    });
    const type = h.desk.type.bind(h.desk);
    h.desk.type = async (...args) => {
      events.push("check field");
      return type(...args);
    };
    const offer = await h.send('type "Indigo" into the Project field');
    const reply = await h.confirm(offer, "Type once");
    assert.deepEqual(events, ["press", "close", "check field"]);
    assert.deepEqual(
      h.calls.map((c) => c[0]),
      changed ? ["click"] : ["click", "type"],
    );
    if (changed) assert.ok(reply.paused);
  }
});

test("a reviewed page key overlaps its own snapshot, and with somebody typing it waits for a gap", async (t) => {
  const quiet = require("../live/quiet");
  let events, h, scenario;
  t.mock.method(quiet, "waitQuiet", async (ms) => {
    events.push("serial " + ms);
    return true;
  });
  t.mock.method(quiet, "observeQuiet", async (ms) => {
    events.push("observe " + ms);
    if (scenario === "legacy") return null;
    return {
      async finish() {
        events.push("finish");
        if (scenario === "disconnect") throw Error("Disconnected");
        if (scenario === "stale") h.target.title = "Changed title";
        return scenario !== "takeover";
      },
      async close() {
        events.push("close");
      },
    };
  });
  for (scenario of [
    "ok",
    "up",
    "legacy",
    "takeover",
    "disconnect",
    "stale",
    "readLost",
    "cancel",
  ]) {
    h = rig();
    events = [];
    const abort = new AbortController();
    const desktop = new Desktop({
      query: async (kind) => {
        assert.equal(kind, "activewindow");
        events.push("check");
        return h.target;
      },
      describe: (v) => v,
      verify: async () => true,
      exec: async (command, args) => {
        assert.equal(command, "/usr/bin/wtype");
        events.push("key " + args.join(" "));
        h.target.title = "Second tab";
      },
    });
    const snapshot = h.desk.snapshot;
    Object.assign(h.desk, {
      key: desktop.key.bind(desktop),
      preparePageKey: desktop.preparePageKey.bind(desktop),
      async snapshot(...args) {
        events.push("read");
        if (scenario === "cancel") abort.abort();
        if (scenario === "readLost")
          throw Object.assign(Error("Stale"), { code: "CHANGED" });
        return snapshot(...args);
      },
    });
    const up = scenario === "up",
      review = await h.send(up ? "scroll up" : "scroll down", { voice: true });
    assert.deepEqual(events, []);
    const step = h.step(review, up ? "Page up" : "Page down");
    const answer = h.send(step, { signal: abort.signal });
    if (scenario === "cancel")
      await assert.rejects(answer, { name: "AbortError" });
    else await answer;
    assert.deepEqual(events.slice(0, 2), ["observe 160", "read"], scenario);
    if (scenario === "legacy") {
      assert.deepEqual(events.slice(2, 5), [
        "serial 160",
        "check",
        "key -k Page_Down",
      ]);
    } else {
      assert.equal(events.filter((x) => x === "close").length, 1, scenario);
      if (scenario === "takeover")
        assert.deepEqual(events.slice(2, 6), [
          "finish",
          "serial 160",
          "check",
          "key -k Page_Down",
        ]);
      else assert(!events.includes("serial 160"), scenario);
      if (scenario === "takeover") continue;
      if (["ok", "up"].includes(scenario))
        assert.deepEqual(events.slice(2, 6), [
          "finish",
          "check",
          "key -k " + (up ? "Page_Up" : "Page_Down"),
          "close",
        ]);
      else assert(!events.some((x) => x.startsWith("key ")), scenario);
    }
  }
});
test("the shared page idle period never applies to fields, generic keys, non-Chrome windows or custom checks", async (t) => {
  const quiet = require("../live/quiet");
  t.mock.method(quiet, "observeQuiet", () =>
    assert.fail("unexpected shared observer"),
  );
  const d = new Desktop(),
    s = new AbortController().signal;
  for (const [changes, action] of [
    [{}, "find"],
    [{}, "closeTab"],
    [{}, "back"],
    [{ browser: false }, "pageDown"],
    [{ app: true }, "pageDown"],
    [{ chrome: false }, "pageUp"],
  ])
    assert.equal(
      await d.preparePageKey({ ...demo, ...changes }, action, s),
      undefined,
    );
  d.quiet = async () => true;
  assert.equal(await d.preparePageKey(demo, "pageDown", s), undefined);
  const h = rig();
  h.desk.preparePageKey = () => assert.fail("no approval");
  await h.send("scroll down");
  assert.deepEqual(h.calls, [["key", "pageDown"]]);
});

test("a page-key standby reader is created only after trusted review and closes on focus loss", async () => {
  const h = rig();
  const workers = trackReads(h);
  h.desk.preparePageKey = async () =>
    assert.fail("no observer before verified focus");
  const review = await h.send("scroll down", { voice: true });
  assert.equal(workers.length, 0);
  h.target.title = "Another tab";
  const blocked = await h.confirm(review, "Page down");
  assert.ok(blocked.paused);
  assert.equal(workers.length, 1);
  assert.ok(workers[0].closed);
  assert.equal(workers[0].reads, 0);
  assert.deepEqual(h.calls, []);
});

test("reviewed scrolling only checks the fresh document once, and never retries a key when movement is unconfirmed", async () => {
  for (const result of ["same", "new", "lost", "aborted"]) {
    const h = rig();
    const reads = [];
    const orig = h.desk.snapshot;
    const abort = new AbortController();
    h.desk.snapshot = async (t, s, options = {}) => {
      reads.push([!!options.afterPageKey, !!options.semanticOnly]);
      if (options.afterPageKey) {
        assert.deepEqual(h.calls, [["key", "pageDown"]]);
        if (result === "new") h.active.content = "Updated viewport";
        if (result === "lost")
          throw Object.assign(Error("unavailable"), { code: "READ" });
        if (result === "aborted") abort.abort();
      }
      return orig(t, s);
    };
    const offer = await h.send("scroll down", { voice: true });
    assert.deepEqual(reads, []);
    const job = h.send(h.step(offer, "Page down"), { signal: abort.signal });
    if (result === "aborted") await assert.rejects(job, { name: "AbortError" });
    else {
      const reply = await job;
      assert.match(
        reply.text,
        result === "new" ? /changed/i : /couldn’t confirm/i,
      );
    }
    assert.deepEqual(reads, [
      [false, false],
      [true, true],
    ]);
    assert.deepEqual(h.calls, [["key", "pageDown"]]);
  }
});

test("a spoken direction correction replaces an unpressed scroll with a new bound review", async () => {
  const { revised } = require("../live/speech-speed");
  for (const [first, reply] of [
    ["Scroll down", "No, up instead."],
    ["Scroll down", "Actually, scroll up."],
    ["Scroll down", "I meant up."],
    ["Scroll down", "Wait, up instead."],
    [null, "Scroll down, no, scroll up instead."],
    [null, "Scroll down. No, up."],
  ]) {
    const h = rig();
    if (first) {
      const original = await h.send(first, { voice: true });
      const stale = original.buttons.find((b) => b.label === "Page down").id;
      h.t.interruptReview();
      assert.equal(h.t.consume(stale), undefined);
      assert.equal(h.t.operator.review, null);
      assert.equal(h.t.operator.state.resume, null);
    }
    const phrase = revised(reply);
    assert.equal(phrase, reply);
    const replacement = await h.send(phrase, { voice: true });
    assert.deepEqual(h.calls, []);
    assert(!replacement.buttons.some((b) => b.label === "Page down"));
    await h.confirm(replacement, "Page up");
    assert.deepEqual(h.calls, [["key", "pageUp"]]);
  }
});
test("a shortened page correction never borrows another window, an expired review or a withdrawn offer", async () => {
  const voice = { voice: true };
  for (const scenario of [
    "move",
    "late",
    "pause",
    "none",
    "typed",
    "continuation",
    "expiredButton",
  ]) {
    const h = rig();
    if (scenario !== "none") {
      const old = await h.send("scroll up", voice);
      if (scenario === "expiredButton") h.now += 60001;
      h.t.interruptReview();
      assert.equal(
        h.t.consume(old.buttons.find((b) => b.label === "Page up").id),
        undefined,
      );
    }
    if (scenario === "pause") await h.send("pause", voice);
    if (scenario === "late") h.now += 8001;
    if (scenario === "move") {
      h.target = { ...demo, address: "0xf2" };
      const failed = await h.send("No, down", voice);
      assert(!failed.buttons?.some((b) => b.label === "Page down"));
    } else {
      const next = h.t.route(
        scenario === "continuation" ? "Continue" : "No, down",
        { voice: scenario !== "typed" },
      );
      assert(!["navigate", "steer"].includes(next?.intent?.kind), scenario);
    }
    assert.deepEqual(h.calls, []);
  }
});
test("a typed continuation cannot authorize a spoken page review", async () => {
  const h = rig();
  const old = await h.send("scroll down", { voice: true });
  const r = await h.send("Continue");
  assert.deepEqual(h.calls, []);
  assert(r.buttons.some((b) => b.label === "Page down"));
  assert.equal(
    h.t.consume(old.buttons.find((b) => b.label === "Page down").id),
    undefined,
  );
});

test("only a fresh matching review can speed up a shortened direction change in Talk", async () => {
  const h = rig();
  const gate = h.t.voiceGate(() => true);
  const quiet = h.t.voiceGate(() => false);
  assert.equal(quiet.canOfferPage("Scroll down."), false);
  assert.equal(gate.canOfferPage("Scroll down."), true);
  assert.equal(gate.canOfferPage("No, up"), false);
  const r = await h.send("Scroll down", { voice: true });
  h.t.interruptReview();
  for (const q of ["No, up instead.", "Actually, scroll up", "No, scroll up"])
    assert.equal(gate.canOfferPage(q), true, q);
  for (const q of [
    "No, down",
    "No, go back",
    "No, up and open files",
    "Go back",
    "Click OK",
    "No, up tomorrow",
  ])
    assert.equal(gate.canOfferPage(q), false, q);
  h.desk.candidate = () => false;
  assert.equal(gate.canOfferPage("No, up instead."), false);
  h.desk.candidate = () => true;
  h.now += 8001;
  assert.equal(gate.canOfferPage("No, up instead."), false);
  assert.deepEqual(h.calls, []);
  assert.equal(
    h.t.consume(r.buttons.find((b) => b.label === "Page down").id),
    undefined,
  );
});
