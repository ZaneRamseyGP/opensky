"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, createWidgets } = require("../live/widgets");
const id = "omarchy.microphone";
function setup(added = false) {
  const widget = {
    id,
    name: "Microphone",
    kinds: ["bar-widget"],
    barWidget: { allowMultiple: false, description: "Mute toggle" },
  };
  const layout = {
    left: [],
    center: [],
    right: [{ id: "omarchy.audio" }, ...(added ? [{ id }] : [])],
    tray: [{ id: "local.panel", color: "red" }],
  };
  const state = {
    config: { bar: { layout, position: "top" }, plugins: [] },
    builtins: [widget],
    custom: [],
  };
  const registry = [
    { ...widget, firstParty: true, enabled: added, canDisable: true },
  ];
  const calls = [];
  const mock = {
    apply: () => {
      if (added) layout.right.pop();
      else layout.right.push({ id });
    },
  };
  const widgets = createWidgets({
    snapshot: () => structuredClone(state),
    command: async (name, args) => {
      if (name === "shell") {
        if (args[1] === "listPlugins") return JSON.stringify(registry);
        assert.deepEqual(args, ["shell", "listShellConfig"]);
        return JSON.stringify(mock.live || state.config);
      }
      calls.push([name, ...args]);
      mock.apply();
    },
  });
  return {
    ...widgets,
    state,
    registry,
    calls,
    layout,
    mock,
    ask: (s, last) => widgets.inspect(parse(s, last)),
  };
}
test("advice and follow-ups never create a pending change", () => {
  const { ask, calls } = setup();
  const a = ask(
    "How do I add the microphone widget to the top bar on Omarchy without touching my keybindings?",
  );
  assert.match(a.text, /omarchy bar put omarchy\.microphone --section right/);
  assert.match(a.text, /keybindings stay unchanged/i);
  const b = ask("How can I remove just that widget later?", id);
  assert.match(b.text, /omarchy plugin disable omarchy\.microphone/);
  assert.doesNotMatch(b.text, /plugin remove/);
  const c = ask("What is the difference between Omarchy bar put and bar move?");
  assert.match(c.text, /leaves an existing one in place/);
  assert.match(c.text, /repositions/);
  const d = ask("list bar widgets");
  assert.match(d.text, /tray — local.panel/);
  assert.match(d.text, /Other built-ins — Microphone/);
  for (const result of [a, b, c, d]) assert.equal(result.proposal, undefined);
  assert.deepEqual(calls, []);
});
test("only specific requests are eligible", () => {
  const { ask } = setup();
  for (const s of [
    "what time is it?",
    "open settings",
    "mute my microphone",
    "how do I paste in Omarchy?",
    "what is it?",
  ])
    assert.equal(parse(s, id), null);
  for (const s of [
    "add a microphone widget?",
    "do not add a microphone widget",
    "add microphone widget and network widget",
    "add mic widget; echo wow",
    "add local.microphone widget",
    "add microphone widget --section tray",
    "remove that widget",
    "add a microphone widget and remap keys",
    "add the tray widget",
  ])
    assert.equal(ask(s).proposal, undefined, s);
});
test("add and remove run one fixed command each, retaining the custom tray", async () => {
  for (const added of [false, true]) {
    const w = setup(added);
    const { proposal } = w.ask(
      added ? "remove that widget" : "add a microphone widget",
      id,
    );
    assert.ok(Object.isFrozen(proposal));
    assert.equal(proposal.kind, added ? "remove" : "add");
    assert.deepEqual(w.calls, []);
    await assert.rejects(w.change({ ...proposal }), /Review/);
    assert.match(await w.change(proposal), added ? /Removed/ : /Added/);
    assert.deepEqual(w.calls, [
      added ? ["plugin-disable", id] : ["bar", "put", id, "--section", "right"],
    ]);
    assert.deepEqual(w.layout.tray, [{ id: "local.panel", color: "red" }]);
    await assert.rejects(w.change(proposal), /Review/);
    assert.equal(
      w.ask(added ? "remove mic widget" : "add microphone widget").proposal,
      undefined,
    );
  }
});
test("custom, duplicate, cloned and mixed-kind widgets are preserved", () => {
  for (const alter of [
    (w) => (w.layout.right[1].custom = "value"),
    (w) => w.layout.left.push({ id }),
    (w) => w.state.custom.push({ id }),
    (w) =>
      w.state.custom.push({ id: "local.mic", omarchy: { clonedFrom: id } }),
    (w) => w.state.builtins[0].kinds.push("service"),
    (w) => (w.state.builtins[0].barWidget.allowMultiple = true),
    (w) => (w.state.config.bar.id = "local.bar"),
    (w) => w.state.config.plugins.push({ id }),
  ]) {
    const w = setup(true);
    alter(w);
    assert.equal(w.ask("remove the mic widget").proposal, undefined);
  }
});
test("abort, stale layout, live overrides or clone prevent invocation", async () => {
  for (const alter of [
    (w, c) => c.abort(),
    (w) => w.layout.left.push({ id: "local.widget" }),
    (w) => (w.registry[0].firstParty = false),
    (w) => w.registry.push({ id: "other", clonedFrom: id }),
    (w) => (w.mock.live = { bar: { layout: {} } }),
  ]) {
    const w = setup();
    const { proposal } = w.ask("please put the mic widget on the top bar");
    assert.equal(proposal.id, id);
    const c = new AbortController();
    alter(w, c);
    await assert.rejects(w.change(proposal, c.signal), /abort|review/i);
    assert.deepEqual(w.calls, []);
  }
});
test("a successful exit alone is insufficient for verification", async () => {
  const w = setup();
  const { proposal } = w.ask("add mic widget");
  w.mock.apply = () => {
    w.layout.right.push({ id });
    w.layout.tray = [];
  };
  await assert.rejects(w.change(proposal), /verify/);
  assert.equal(w.calls.length, 1);
});
