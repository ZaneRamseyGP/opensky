"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse, Themes } = require("../live/themes");
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
function lab() {
  const h = { active: "Indigo Night", ack: "ok", calls: [] };
  const tool = new Themes(async (command, args) => {
    h.calls.push([command, ...args]);
    if (command === "omarchy-theme-list")
      return "indigo-night\nblue\n../hidden\ncopy;stuff\n<script>\nblue\n";
    if (command === "omarchy-theme-current") return h.active;
    if (command === "omarchy-shell") return h.ack;
    assert.fail("unrecognized command");
  });
  const t = new Task({ operator: new Operator({ themes: tool }) });
  h.t = t;
  h.run = async (input) => {
    const raw = typeof input === "string" ? input : "";
    const route = raw ? t.route(raw) : input;
    assert.equal(route?.type, "operator", raw);
    assert.equal(route.intent.kind, "themes");
    return t.handle(route, {
      input: raw,
      signal: new AbortController().signal,
    });
  };
  h.take = (r, label) => {
    const id = r.buttons.find((b) => b.label === label)?.id;
    assert.ok(id, r.text);
    const step = t.consume(id);
    assert.equal(t.consume(id), undefined);
    return step;
  };
  return h;
}
test("local theme library reads installed names, with a separate first-party picker", async () => {
  const h = lab();
  const r = await h.run("Show installed themes");
  assert.match(r.text, /Indigo Night/);
  assert.match(r.text, /2 available/);
  assert.doesNotMatch(r.text, /hidden|script|copy/);
  assert.deepEqual(h.calls, [
    ["omarchy-theme-list", "--folders"],
    ["omarchy-theme-current"],
  ]);
  const opened = await h.run(h.take(r, "Open picker"));
  assert.match(opened.text, /Enter/);
  assert.deepEqual(h.calls.at(-1), [
    "omarchy-shell",
    "shell",
    "summon",
    "omarchy.image-picker",
    '{"source":"themes"}',
  ]);
  h.active = "Blue";
  const after = await h.run("continue");
  assert.match(after.text, /Current theme · Blue/);
  assert.equal(h.calls.filter((c) => c[0] === "omarchy-shell").length, 1);
  assert.deepEqual(h.t.turns, []);
});
test("unknown names and missing picker acknowledgements never report successful changes", async () => {
  const h = lab();
  const unknown = await h.run("preview theme moss");
  assert.match(unknown.text, /couldn’t match/);
  assert.ok(!JSON.stringify(h.calls).includes("moss"));
  const preview = await h.run("preview theme Blue");
  assert.match(preview.text, /Blue is installed/);
  assert.ok(!h.calls.some((c) => c[0] === "omarchy-shell"));
  h.ack = "unknown";
  const res = await h.run(h.take(preview, "Open picker"));
  assert.match(res.text, /didn’t confirm/);
  assert.equal(res.paused, true);
  assert.equal(
    h.calls.some((c) => c[0] === "omarchy-theme-set"),
    false,
  );
});
test("theme inventory stays separate from forms, websites, normal questions and edits", () => {
  for (const s of [
    "click the Theme button",
    "show themes on this page",
    "set the Theme dropdown to East",
    "change theme to Blue then open Chrome",
    "what theme is active?",
    "current theme",
    "open ./theme",
    "change theme to ../other",
    "research Omarchy themes",
  ])
    assert.equal(parse(s), undefined, s);
  assert.deepEqual(parse("open theme picker"), {
    kind: "themes",
    picker: true,
  });
  assert.deepEqual(parse("switch the theme to Indigo Night"), {
    kind: "themes",
    requested: "indigo-night",
  });
});
