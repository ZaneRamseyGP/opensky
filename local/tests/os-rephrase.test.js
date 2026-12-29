"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { refine } = require("../live/rephrase");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const { Work } = require("../live/work");
const { createMachine } = require("../live/machine");
const deny = () => assert.fail("routing must not perform any action");
function fixture(browser = false) {
  const now = () => 100;
  const operator = new Operator({
    now,
    desktop: { candidate: () => browser },
    native: {},
    themes: {},
    research: {},
    paths: {},
    planner: deny,
    fast: deny,
    tabReader: deny,
  });
  const launcher = {
    inventory: () =>
      [
        "chrome",
        "chromium",
        "firefox",
        "settings",
        "claude",
        "codex",
        "hermes",
        "terminal",
        "editor",
      ].map((id) => ({ id, name: id, installed: true })),
    launch: deny,
  };
  const machine = createMachine({
    command: deny,
    exists: deny,
    readFile: deny,
    folders: deny,
  });
  const task = new Task({
    brain: { machine, launcher },
    operator,
    work: new Work({ files: {} }),
    now,
  });
  operator.until = 1000;
  if (browser) operator.state.browser = true;
  const run = (text, options = {}) => task.route(text, options);
  return { task, operator, run };
}
test("single OS requests resolve to the exact canonical route", () => {
  const { task, run } = fixture();
  for (const [text, command, type] of [
    ["I'd like to open Claude Desktop.", "open claude", "app"],
    ["Switch over to Hermes.", "open hermes", "app"],
    ["Could you bring my terminal back up?", "open terminal", "app"],
    ["Fire up Codex Desktop", "open codex", "app"],
    ["I want to launch the text editor", "open editor", "app"],
    ["Unmute my speakers, please.", "unmute speakers", "proposal"],
    [
      "Bring the volume down by 8 percent.",
      "turn volume down by 8%",
      "relative",
    ],
    [
      "Bring my display brightness up by 12%",
      "turn brightness up by 12%",
      "relative",
    ],
    ["How much charge have I got left?", "battery status", "check"],
    ["Show me the browser tools.", "browser tools", "operator"],
  ]) {
    const r = run(text);
    assert.equal(r?.type, type, text);
    assert.deepEqual(r, task.classify(command), text);
  }
});
test("ambiguous apps and buttons ask for one explicit label before choosing", () => {
  for (const browser of [true, false]) {
    const { run } = fixture(browser);
    for (const q of [
      "Could you open Chrome or Firefox?",
      "Click Red or Blue button",
      "Could you click the Red button or the Blue button?",
    ]) {
      assert.equal(run(q)?.type, "message", q);
    }
  }
  const { run } = fixture(true);
  for (const q of [
    'Click the "Yes or No" button',
    'Type "Chrome or Firefox" into the Choice field',
  ]) {
    const r = run(q);
    assert.equal(r?.intent?.kind, "interact", q);
    assert.match(r.intent.literal || r.intent.label, / or /);
  }
});
test("suspended and active browser contexts stay distinct", () => {
  const { operator, run } = fixture(true);
  assert.equal(
    run("Bring back the tab I just closed.")?.intent?.action,
    "reopenTab",
  );
  operator.state.suspended = {
    step: { kind: "plan", goal: "find preferences" },
    target: { browser: true, title: "Fixture", app: false },
  };
  assert.equal(run("Pick up where you left off.")?.intent?.kind, "resumeGoal");
  assert.notEqual(
    run("Pick up where you left off.", { voice: true })?.intent?.kind,
    "resumeGoal",
  );
  operator.until = 99;
  assert.notEqual(
    run("Pick up where you left off.")?.intent?.kind,
    "resumeGoal",
  );
  assert.notEqual(
    fixture().run("Bring back the tab I just closed.")?.intent?.action,
    "reopenTab",
  );
});
test("the only spoken extension is a pause, never a change or retry", () => {
  const { run, task } = fixture();
  for (const text of [
    "Hold on a second.",
    "Wait a second",
    "Pause for a moment, please.",
  ])
    assert.equal(run(text, { voice: true })?.type, "pause");
  for (const options of [
    { voice: true },
    { speech: true },
    { saved: true },
    { visual: true },
    { step: { action: "open" } },
    { part: true },
    { point: true },
  ]) {
    for (const text of [
      "Switch over to Hermes.",
      "Bring the volume down by 8 percent.",
      "Fire up Codex Desktop",
    ]) {
      assert.equal(refine(task, text, options, { type: "reason" }, deny), null);
    }
  }
});
test("compound, sensitive, uncertain, untrusted or malformed input does not reroute", () => {
  const { task } = fixture();
  for (const text of [
    "Fire up Terminal or Chrome",
    "Bring my terminal back up if it is safe",
    "Hold on a second then resume",
    "Switch over to Hermes and type yes",
    "Get Claude Desktop going?",
    "Start up my terminal\npress enter",
    "I want to open my email",
    "Don't switch over to Hermes",
    "Bring up my terminal and run ls",
    "Bring volume down by 101 percent",
    "Bring volume up by 0%",
    "Bring volume up by -2%",
    'Type "Fire up Terminal" into the command field',
    "If prompted, wait a second",
    "Open the Omarchy menu",
    "Move this window to workspace 4.",
    "Switch over to " + "x".repeat(150),
  ]) {
    assert.equal(refine(task, text, {}, { type: "reason" }, deny), null, text);
  }
  for (const route of [
    { type: "reason", force: true },
    { type: "stop" },
    { type: "app", id: "terminal" },
    { type: "proposal" },
  ])
    assert.equal(refine(task, "Fire up Chrome", {}, route, deny), null);
});
test("a reroute cannot silently substitute approval, a different target or a different delta", () => {
  const { task } = fixture(true);
  for (const [text, r] of [
    [
      "Bring my terminal back up",
      { type: "app", id: "terminal", substitute: true },
    ],
    [
      "Bring the volume up by 10%",
      { type: "relative", text: "turn volume down by 10%" },
    ],
    [
      "Unmute the speakers, please.",
      { type: "proposal", proposal: { kind: "mute", value: true } },
    ],
    [
      "Bring back the tab I just closed.",
      { type: "operator", intent: { kind: "navigate", action: "closeTab" } },
    ],
    ["Hold on a second.", { type: "app", id: "chrome" }],
    [
      "How much charge have I got left?",
      { type: "check", topics: ["battery", "defaults"] },
    ],
  ])
    assert.equal(
      refine(task, text, {}, { type: "reason" }, () => r),
      null,
      text,
    );
});
