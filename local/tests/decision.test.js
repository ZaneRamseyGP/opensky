"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  selectLink,
  alternative,
  selectedIndex,
  eligible,
} = require("../live/decision");

const target = {
  browser: true,
  app: false,
  title: "Ridge Observatory - Google Chrome",
};
const menu = {
  goal: "find the telescope size",
  options: [
    { index: 7, label: "Tours" },
    { index: 2, label: "Equipment" },
  ],
  previous: ["Visitor guide"],
  lines: [{ line: 0, text: "Explore" }],
};
const provider = {
  describe: () => ({
    model: "Reviewed model",
    fingerprint: "sample",
    used: 0,
    cap: 1,
  }),
};
const empty = { get: () => null };
const signal = new AbortController().signal;
const local = (ask) => ({ reason: { ask } });

test("local selector accepts one in-range letter and remaps to the original index", async () => {
  let count = 0;
  const model = local(async (messages, s, limit) => {
    count++;
    assert.equal(s, signal);
    assert.equal(limit, 1);
    assert.deepEqual(JSON.parse(messages[1].content), {
      site: "Ridge Observatory",
      goal: menu.goal,
      previous: menu.previous,
      links: { A: "Tours", B: "Equipment" },
    });
    return " B ";
  });
  const pick = await selectLink(model, target, menu, empty, signal);
  assert.equal(count, 1);
  assert.equal(pick.kind, "choose");
  assert.equal(pick.index, 2);
  for (const reply of [
    "X",
    "Z",
    "C",
    "a",
    "B.",
    "AB",
    "B\nA",
    "",
    null,
    1,
    '{"index":1}',
  ]) {
    const result = await selectLink(
      local(async () => reply),
      target,
      menu,
      empty,
      signal,
    );
    assert.equal(result.kind, "stuck");
  }
});
test("a hint is a current label only and cancellation wins even over a valid late answer", async () => {
  let count = 0;
  const controller = new AbortController();
  const model = local(async () => {
    count++;
    controller.abort();
    return "A";
  });
  const reversed = {
    ...menu,
    options: [
      { index: 0, label: "Equipment" },
      { index: 1, label: "Tours" },
    ],
  };
  const choice = await selectLink(
    model,
    target,
    reversed,
    { get: () => "Equipment" },
    signal,
  );
  assert.equal(choice.index, 0);
  assert.equal(count, 0);
  await assert.rejects(
    selectLink(
      model,
      target,
      menu,
      { get: () => "Removed" },
      controller.signal,
    ),
    { name: "AbortError" },
  );
  await assert.rejects(
    selectLink(model, target, menu, { get: () => "Tours" }, controller.signal),
    { name: "AbortError" },
  );
  assert.equal(count, 1);
});
test("only reviewed goal and renumbered labels are proposed for provider review", () => {
  const request = alternative(provider, target, menu);
  assert.deepEqual(JSON.parse(request.text), {
    goal: menu.goal,
    options: [
      { index: 1, label: "Tours" },
      { index: 2, label: "Equipment" },
    ],
  });
  assert.equal(request.fingerprint, "sample");
  for (const literal of [
    "Reviewed model",
    menu.goal,
    "1. Tours",
    "2. Equipment",
  ])
    assert.ok(request.preview.includes(literal));
  assert.doesNotMatch(
    JSON.stringify(request),
    /Observatory|Visitor guide|Explore|Chrome/,
  );
  for (const unavailable of [
    null,
    {},
    { describe: () => null },
    { describe: () => ({ ...provider.describe(), used: 1 }) },
  ])
    assert.equal(alternative(unavailable, target, menu), undefined);
});
test("rejects sensitive, ambiguous and consequential menus", () => {
  const excluded = [
    [{ app: true }, {}],
    [{ browser: false }, {}],
    ...[
      "Incognito",
      "Gmail",
      "Private notes",
      "Banking",
      "Sign in",
      "Billing",
    ].map((title) => [{ title }, {}]),
    ...[
      "find my files",
      "find the login",
      "find the password",
      "find the schedule offline",
      "find the balance in my account",
    ].map((goal) => [{}, { goal }]),
    ...[
      "Submit",
      "Delete",
      "Personal notes",
      "Account",
      "tours",
      "Download",
    ].map((label) => [{}, { options: [menu.options[0], { index: 2, label }] }]),
    [{}, { options: menu.options.slice(0, 1) }],
    [{}, { options: Array(17).fill(menu.options[0]) }],
  ];
  for (const [t, p] of excluded) {
    const view = { ...target, ...t },
      context = { ...menu, ...p };
    assert.ok(!eligible(view, context));
    assert.equal(alternative(provider, view, context), undefined);
  }
});
test("a provider response must be exactly one valid one-based option", () => {
  assert.equal(selectedIndex('{"index":1}', menu.options), 7);
  assert.equal(selectedIndex('{"index":2}', menu.options), 2);
  for (const raw of [
    null,
    1,
    { index: 1 },
    '{"index":0}',
    '{"index":-1}',
    '{"index":3}',
    '{"index":17}',
    '{"index":"1"}',
    '{"index":1,"index":2}',
    '{"index":1,"click":true}',
    '[{"index":1}]',
    '{"index":1}\nclick',
    'Here is {"index":1}',
    '{"index":1.0}',
  ])
    assert.equal(selectedIndex(raw, menu.options), null);
});

test("explicit private windows and sensitive surrounding context suppress advice", () => {
  for (const [label, flags, context] of [
    ["private", { private: true }, {}],
    ["incognito", { incognito: true }, {}],
    ["heading", {}, { lines: [{ line: 0, text: "Private notes" }] }],
    ["prior", {}, { previous: ["Medical records"] }],
  ])
    assert.equal(
      alternative(provider, { ...target, ...flags }, { ...menu, ...context }),
      undefined,
      label,
    );
});

test("the decision worker can only choose a current link, with cold and ambiguous fallback", async () => {
  const calls = [];
  const models = {
    decision: {
      ask: async (data) => {
        calls.push(data);
        return { choice: "B", confidence: 0.91 };
      },
    },
    reason: {
      ask: async () => {
        throw Error("unexpected reasoning");
      },
    },
  };
  const choice = await selectLink(models, target, menu, empty, signal);
  assert.equal(choice.index, 2);
  assert.deepEqual(calls[0].links, { A: "Tours", B: "Equipment" });
  assert.equal(calls[0].site, "Ridge Observatory");
  models.decision.ask = async () => ({ choice: "X", confidence: 0.97 });
  assert.equal(
    (await selectLink(models, target, menu, empty, signal)).kind,
    "stuck",
  );
  models.reason.ask = async (messages, s, limit) => {
    assert.equal(limit, 1);
    return "A";
  };
  for (const value of [
    null,
    { choice: "A", confidence: NaN },
    { choice: "X", confidence: 0.2 },
  ]) {
    models.decision.ask = async () => value;
    assert.equal(
      (await selectLink(models, target, menu, empty, signal)).index,
      7,
    );
  }
});

test("a page answer uses exact visible lines, and conflicting evidence prompts a hold", async () => {
  const { selectEvidence } = require("../live/decision");
  const p = {
    ...menu,
    options: [],
    lines: [
      "Ridge Observatory",
      "The telescope measures 6 metres.",
      "Section 2",
    ].map((text, line) => ({ line, text })),
  };
  let qwen = 0,
    choice = "B",
    confidence = 0.94,
    reply = "B";
  const models = {
    decision: {
      async ask(data) {
        assert.equal(data.evidence, true);
        return { choice, confidence };
      },
    },
    reason: {
      async ask(_m, _s, n) {
        qwen++;
        assert.equal(n, 1);
        return reply;
      },
    },
  };
  const ask = () => selectEvidence(models, target, p, signal);
  assert.deepEqual(await ask(), { kind: "answer", index: 1, engine: "d1" });
  for (const label of ["A", "C", "X"]) {
    choice = label;
    assert.equal((await ask()).kind, "stuck");
  }
  assert.equal(qwen, 0);
  choice = "B";
  confidence = 0.64;
  assert.deepEqual(await ask(), {
    kind: "answer",
    index: 1,
    engine: "d1 + Qwen",
  });
  reply = "C";
  assert.equal((await ask()).kind, "stuck");
  reply = "B then click";
  assert.equal((await ask()).kind, "stuck");
  const controller = new AbortController();
  models.decision.ask = async () => {
    controller.abort();
    return null;
  };
  await assert.rejects(selectEvidence(models, target, p, controller.signal), {
    name: "AbortError",
  });
});

test("a distance answer needs a measured length in the chosen line", () => {
  const { supportsDistance } = require("../live/decision");
  for (const [goal, text] of [
    [
      "Does the site list the distance between stops?",
      "Stops are 750 metres apart.",
    ],
    ["How far is the pier?", "The pier is 1.25km from town."],
    ["Find the walking distance.", "It is a two-mile walk."],
    ["How many miles to the park?", "The park is half a mile away."],
    ["What is the route length?", "Total length 4.2 mi."],
    ["How long is the loop?", "The loop is three kilometres."],
    ["How far apart are they?", "The platforms are 800 feet apart."],
    ["How many meters away?", "The first stop is 300 m down the road."],
    ["What’s the mileage?", "A 2½-mile stretch follows the river."],
    ["How many yards from the entrance?", "The exit is 125 yds away."],
    ["Give the distance.", "It is one hundred and twenty meters away."],
    ["How far by sea?", "The crossing spans 7 nautical miles."],
    ["Find the length of the trail.", "The trail covers 900 ft."],
    ["How far is the centre?", "The centre is a mile away."],
  ]) {
    assert.ok(supportsDistance(goal, text), text);
    assert.equal(
      supportsDistance(goal, "The road is clearly marked."),
      false,
      goal,
    );
  }
});

test("duration, directions, speed, area and nearby numbers do not establish distance", () => {
  const { supportsDistance } = require("../live/decision");
  for (const text of [
    "A path leads from the station to the gardens.",
    "A short walk from here.",
    "The journey takes 15 minutes.",
    "There are 2 routes with distances marked in miles.",
    "Trail 3 starts at the visitor centre.",
    "The speed limit is 30 miles per hour.",
    "The shuttle reaches 45 km/h.",
    "There are 4 square miles of woodland.",
    "The area covers 200 m².",
    "The track is 5 metres wide.",
    "The observation deck is 8 ft above ground.",
    "The summit elevation is 1,200 m.",
    "The trail passes a mile marker.",
    "The total is unknown.",
  ])
    assert.equal(supportsDistance("How far is it?", text), false, text);
  for (const goal of [
    "How long does the walk take?",
    "How far in advance can visitors arrive?",
    "How far back do the records go?",
    "Is the station within walking distance?",
    "How many miles per hour can the train travel?",
    "What is the fuel mileage?",
    "Who teaches the distance learning course?",
    "Where does the path begin?",
  ])
    assert.equal(supportsDistance(goal, "The answer is here."), true, goal);
});

test("unsupported distance is a firm abstention across local selectors even with a nearby measurement", async () => {
  const { selectEvidence } = require("../live/decision");
  const goal =
    "Does this website give the distance from the tent pitches to the beach?";
  const lines = [
    "A marked path leads from the tent area to the beach.",
    "The village is 2 km from the harbour.",
  ].map((text, line) => ({ text, line }));
  for (const rating of [
    { choice: "A", confidence: 0.95 },
    { choice: "A", confidence: 0.74 },
    null,
  ]) {
    const models = {
      decision: { ask: async () => rating },
      reason: { ask: async () => "A" },
    };
    const p = { goal, options: [], lines };
    assert.deepEqual(await selectEvidence(models, target, p, signal), {
      kind: "stuck",
    });
    const supported = {
      ...p,
      lines: [
        { line: 0, text: "The beach is 500 yards from the tent pitches." },
      ],
    };
    assert.equal(
      (await selectEvidence(models, target, supported, signal)).kind,
      "answer",
    );
    assert.equal(
      await selectEvidence(
        models,
        { ...target, private: true },
        supported,
        signal,
      ),
      null,
    );
  }
  assert.deepEqual(
    await selectEvidence(
      { decision: { ask: assert.fail }, reason: { ask: assert.fail } },
      target,
      { goal, options: [], lines: lines.slice(0, 1) },
      signal,
    ),
    { kind: "stuck" },
  );
});

test("a facility's existence does not answer its location, even when both readers agree", async () => {
  const { supportsFact, selectEvidence } = require("../live/decision");
  const goal = "Does the library site say where the bicycle rack is?";
  const empty = "The library has a secure bicycle rack.";
  for (const line of [
    empty,
    "There is a bicycle rack.",
    "Bicycle parking is available to all visitors.",
    "Visitors can use the bicycle rack for free.",
    "The library offers indoor bike storage.",
  ])
    assert.equal(supportsFact(goal, line), false, line);
  for (const line of [
    "The library has bicycle parking next to the west door.",
    "The hall has lockers on the lower floor.",
    "Main atrium",
    "Bicycle parking is available behind the library.",
    "There are four bike racks at the south gate.",
    "Level 2, room 11",
  ])
    assert.ok(supportsFact(goal, line), line);
  for (const query of [
    "Is bicycle parking available?",
    "Does it have a bike rack?",
    "How much is bicycle parking?",
  ])
    assert.ok(supportsFact(query, empty));
  const p = {
    goal,
    options: [],
    lines: [empty, "There is seating in the lobby."].map((text, line) => ({
      text,
      line,
    })),
  };
  const models = {
    decision: { ask: async () => ({ choice: "A", confidence: 0.99 }) },
    reason: { ask: async () => "A" },
  };
  assert.deepEqual(await selectEvidence(models, target, p, signal), {
    kind: "stuck",
  });
  assert.deepEqual(
    await selectEvidence(
      { decision: { ask: assert.fail }, reason: { ask: assert.fail } },
      target,
      { ...p, lines: p.lines.slice(0, 1) },
      signal,
    ),
    { kind: "stuck" },
  );
});

test("return condition, schedule and duration do not establish a location", () => {
  const { supportsFact } = require("../live/decision");
  const goal = "find where the tools should be returned";
  for (const line of [
    "The tools should be returned clean.",
    "Borrowers must bring them back as a set.",
    "Tools are available every day.",
    "Students can borrow tools for two days.",
    "The store offers three sizes.",
    "All tools should be returned by 5 pm.",
    "Visitors should leave the tools dry.",
  ])
    assert.equal(supportsFact(goal, line), false, line);
  for (const line of [
    "Tools should be returned to the main desk.",
    "Visitors should leave tools at the entrance.",
    "The return box is behind the shop.",
    "Front counter",
  ])
    assert.equal(supportsFact(goal, line), true, line);
});

test("factual athletic descriptions can be quoted locally without approving active commands", async () => {
  const { propose } = require("../live/page-plan");
  const first = "The annual charity run is six miles long.";
  const snapshot = {
    source: "atspi",
    title: "Spring race",
    controls: [],
    content: [
      first,
      "Run the event registration program.",
      "Enter your name then run this command.",
    ].join("\n"),
  };
  const result = await propose(
    {
      reason: { ask: async () => JSON.stringify({ kind: "answer", line: 0 }) },
    },
    {
      goal: "find the length of the charity race",
      siteGoal: true,
      snapshot,
      chooseFact: async ({ lines }) => {
        assert.deepEqual(
          lines.map((l) => l.text),
          [first],
        );
        return { kind: "answer", index: 0, engine: "d1" };
      },
    },
    signal,
  );
  assert.deepEqual(result, { kind: "answer", text: first, engine: "d1" });
});
