"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { rank, decode } = require("../live/desktop-match");
const intent = require("../live/local-intent");
const read = (name) => fs.readFileSync(path.join(__dirname, "../live", name));
const raw = read("desktop-vectors.json");
const source = read("desktop-examples.json");
const ids = intent.list.map((x) => x.id);
const data = decode(raw, source, ids);
const unit = (v) => {
  const n = Math.hypot(...v);
  return Array.from(v, (x) => x / n);
};
// The direction that favors one label most. No model is needed.
const toward = (id) =>
  unit(data.find(([key]) => key === id)[1].subarray(0, 384));
const axis = (i) => Array.from({ length: 384 }, (_, k) => (k === i ? 1 : 0));
const head = (...rows) =>
  rows.map(([id, scale], i) => [id, [...axis(i).map((x) => x * scale), 0]]);
test("only the published weights with the original examples and canonical label order load", () => {
  assert.equal(data.length, 20);
  assert.ok(data.every(([, row]) => row.length === 385));
  assert.equal(decode(raw, source.subarray(1), ids), null);
  assert.equal(decode(raw.subarray(1), source, ids), null);
  assert.equal(decode(raw, source, [...ids].reverse()), null);
  for (const id of ids) assert.equal(rank([toward(id)]), id);
  assert.equal(rank([toward("none")]), "none");
});
test("a label needs a clear majority across both views, bad vectors never select one", () => {
  const two = head(["chrome", 3], ["browser", 3]);
  assert.equal(rank([axis(0)], two), "chrome");
  assert.equal(rank([axis(0), axis(0)], two), "chrome");
  const many = head(["chrome", 3], ["browser", 3], ["files", 3], ["none", 3]);
  assert.equal(rank([axis(0), axis(1)], many), "none");
  assert.equal(rank([axis(9)], many), "none");
  assert.equal(rank([axis(3)], many), "none");
  const v = axis(0);
  for (const views of [
    undefined,
    null,
    {},
    [],
    v,
    [v, v, v],
    [[1]],
    [v, null],
    [Array(384).fill(1)],
    [Array(384).fill(0)],
    [[NaN, ...v.slice(1)]],
    [[Infinity, ...v.slice(1)]],
    [Array(384)],
  ])
    assert.equal(rank(views, two), undefined);
  assert.equal(rank([v], null), undefined);
  assert.equal(rank([v], two.slice(1)), undefined);
});
test("privacy and advice boundaries also apply to local suggestions", () => {
  for (const q of [
    "Walk me through restarting a failed service",
    "What is a good screen brightness for editing?",
    "Text my disk space to a friend",
    "Post my current theme",
    "I need to see my disk space and close Chrome",
    "If the disk is full please open Chrome",
    "Do not open a new terminal",
    "How can I change the volume?",
  ])
    assert.equal(intent.eligible(q), false, q);
  assert.equal(
    intent.quick("Tell me if my laptop speakers are muted"),
    "volume",
  );
  assert.equal(
    intent.quick("Tell me if the speakers are muted and unmute them"),
    undefined,
  );
  assert.equal(
    intent.quick("If the speakers are muted open Google Chrome"),
    undefined,
  );
});
test("semantic failure uses d1, a strong counterexample prevents a forced choice and cancellation wins", async () => {
  let attempts = 0;
  const task = {
    classify() {
      return { type: "app", id: "calculator" };
    },
    brain: {
      models: {
        semantic: {
          async embed() {
            throw Error("unavailable");
          },
        },
        decision: {
          async ask() {
            attempts++;
            return { choice: "P", confidence: 0.92 };
          },
        },
      },
    },
  };
  const q = "I need a calculator";
  const controller = new AbortController();
  assert.equal(
    (await intent.propose(task, q, controller.signal)).id,
    "calculator",
  );
  assert.equal(attempts, 1);
  task.brain.models.semantic.embed = async () => [toward("none")];
  assert.equal(await intent.propose(task, q, controller.signal), undefined);
  const v = toward("calculator");
  task.brain.models.semantic.embed = async () => [v];
  task.classify = () => ({ type: "app", id: "browser" });
  assert.equal(await intent.propose(task, q, controller.signal), undefined);
  task.brain.models.semantic.embed = async () => {
    controller.abort();
    return [v];
  };
  await assert.rejects(intent.propose(task, q, controller.signal), {
    name: "AbortError",
  });
  assert.equal(attempts, 1);
});

test("the side effect, scope and object must fit a supported label", () => {
  for (const q of [
    "Minimize my windows",
    "Terminate the application with the highest CPU usage",
    "End the process using the most memory",
    "What version of Chrome am I running?",
    "Which services are running?",
    "How hot is the GPU?",
    "Do I have adaptive brightness?",
    "Which device is my audio playing through?",
    "Which keyboard shortcut brings up the command line?",
    "Show the service logs",
  ])
    assert.equal(intent.eligible(q), false, q);
  assert.equal(intent.quick("Bring up my command line"), "terminal");
  assert.equal(intent.quick("Default browser?"), "defaults");
  assert.equal(intent.quick("Open my default browser"), "browser");
});

test("the ask is found inside longer messages, and what surrounds it can still veto it", async () => {
  const { request } = require("../live/current");
  for (const [text, core] of [
    ["My eyes hurt. How bright is this screen?", "How bright is this screen"],
    ["I've got a long flight and no charger, so how much battery is left?", "how much battery is left"],
    ["Hey, sorry, which workspace is this?", "which workspace is this"],
    ["Before I join this call I'd like to know how loud my speakers are.", "I'd like to know how loud my speakers are"],
    ["Open the file manager so I can look for a photo.", "Open the file manager"],
    ["Did any services fail? If so, which ones?", "Did any services fail"],
  ])
    assert.equal(request(text)?.core, core, text);
  for (const text of [
    "I need to look something up. Search for cheap flights.",
    "My screen hurts my eyes. Turn the brightness down.",
    "Things are slow. Close whatever is using the CPU.",
    "Check the battery. Open the calculator.",
    "Open the browser and the terminal.",
    "Every morning at nine, open my browser.",
    "When the battery gets low, open system settings.",
    "I need a terminal. Actually, never mind.",
    "My brother's laptop is slow. What is using the CPU?",
    "Open my Downloads folder.",
    "Open the browser to the weather page.",
    "How do I open a terminal?",
    "Which theme is best?",
    "I need my password. Open a terminal.",
    "Open 'Chrome' please",
    "Open Chrome\nand quit",
    "x".repeat(301),
    "",
    null,
  ])
    assert.equal(request(text), undefined, String(text));
});
test("the model reads the ask and the full message once, and an unclear one never wakes d1", async () => {
  const seen = [];
  let asked = 0,
    answer = "none";
  const task = {
    classify: () => ({ type: "app", id: "terminal" }),
    brain: {
      models: {
        semantic: {
          async embed(views) {
            seen.push(views);
            return views.map(() => toward(answer));
          },
        },
        decision: {
          async ask() {
            asked++;
            return { choice: "N", confidence: 1 };
          },
        },
      },
    },
  };
  const signal = new AbortController().signal;
  const text = "The guide has commands in it. Somewhere to type them, please";
  assert.equal(await intent.propose(task, text, signal), undefined);
  answer = "terminal";
  assert.equal((await intent.propose(task, text, signal)).id, "terminal");
  assert.deepEqual(seen[0], ["Somewhere to type them", text]);
  assert.equal(seen.length, 2);
  assert.equal(asked, 0);
});
