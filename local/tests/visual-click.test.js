"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const LocalVision = require("../../app/local-vision");
const click = { action: "click", x: 500, y: 510, effect: "none" };

async function perform(
  text,
  {
    sent = true,
    actions = [click],
    interrupt = false,
    fail = false,
    terminal = false,
    cloudClick,
    raw,
    observe,
    onClient,
  } = {},
) {
  const requests = [],
    inputs = [],
    results = [],
    errors = [],
    receipts = [],
    statuses = [];
  // Sorting asks whether it's something to do. A clear single click skips it.
  let sorted = 0;
  const replies = [
    { steps: actions },
    { answer: "Checked the next view." },
  ];
  const client = new LocalVision(
    null,
    {
      provider: "here",
      model: "local",
      preferences: "",
      arm() {},
      cancel() {},
      status: (t) => statuses.push(t),
      cloudClick,
      observe,
      server: async () => "http://127.0.0.1",
      frame: async () => "data:image/jpeg;base64,YWJj",
      act: async (steps) => {
        if (fail) throw Error("Paused before dispatch.");
        inputs.push(...steps);
        if (interrupt) client.close();
      },
      clickSent: () => sent,
      terminalReview: () => terminal,
      actOnce: async (steps) => {
        receipts.push(steps);
        await client.act(steps);
      },
      done: (t) => results.push(t),
      error: (t) => errors.push(t),
    },
    async (_, options) => {
      const body = JSON.parse(options.body);
      const { schema } = body.response_format.json_schema;
      const sorting = !!schema.properties?.kind;
      if (sorting) sorted++;
      else requests.push(body);
      let reply = sorting ? { kind: "task" } : replies.shift();
      // A single named control only asks where it is.
      if (schema.properties?.point_2d)
        reply = raw ?? {
          visible: true,
          point_2d: [actions[0].x, actions[0].y],
        };
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              finish_reason: "stop",
              message: { content: JSON.stringify(reply) },
            },
          ],
        }),
      };
    },
  );
  onClient?.(client);
  await client.ask(text);
  return { sorted, requests, inputs, results, errors, receipts, statuses };
}

test("one verified visual click reports dispatch without another generation", async () => {
  for (const text of [
    "Click the Save button.",
    "Please click on the light blue icon once",
    "Tap the Gallery link",
    "Click the green square",
    "Click on the little circle once.",
    "Tap the red triangle",
    "Click the lower left tile",
    "Click the first visible option",
    "Please click on the top checkbox once",
  ]) {
    const result = await perform(text);
    assert.deepEqual(result.errors, []);
    assert.equal(result.inputs.length, 1);
    assert.equal(result.requests.length, 1);
    assert.equal(result.sorted, 0);
    assert.equal(result.results.length, 1);
    assert.match(result.results[0], /^Sent one click/);
    assert.doesNotMatch(result.results[0], /success|saved|done/i);
  }
});
test("plans, checks, ambiguous inputs and missing receipts still need a new observation", async () => {
  for (const [text, options] of [
    ["Click the red button then the blue button."],
    ["Click the button and check the next tab"],
    ["Click if ready button"],
    ["Click the second link twice"],
    ["Open the Gallery"],
    ["Click the green square and check the result"],
    ["Click the red square then the blue circle"],
    ["Click every yellow tile"],
    ["Click the triangle when ready"],
    ["Click the red or blue dot"],
    ["Click the square"],
    ["Click the green square", { sent: false }],
    ["Click the Save button.", { sent: false }],
    [
      "Click the first link",
      {
        observe: () => "Controls",
        actions: [{ ...click, action: "right_click" }],
      },
    ],
    [
      "Click the first link",
      {
        observe: () => "Controls",
        actions: [click, { action: "wait", effect: "none" }],
      },
    ],
  ]) {
    const result = await perform(text, options);
    assert.deepEqual(result.errors, [], text);
    assert.equal(result.requests.length, 2, text);
    assert.deepEqual(result.results, ["Checked the next view."], text);
  }
});
test("a cancelled or failed click never produces a receipt", async () => {
  const failed = await perform("Click the blue button.", { fail: true });
  assert.equal(failed.inputs.length, 0);
  assert.equal(failed.errors.length, 1);
  assert.deepEqual(failed.results, []);
  const stopped = await perform("Click the blue button.", { interrupt: true });
  assert.deepEqual(stopped.results, []);
  assert.deepEqual(stopped.errors, []);
});

test("only the terminal, single-click path ends after a checked dispatch, including on uncertainty", async () => {
  const ok = await perform("Click the green square.", { terminal: true });
  assert.equal(ok.receipts.length, 1);
  assert.equal(ok.requests.length, 1);
  assert.match(ok.results[0], /^Sent one click/);
  const lost = await perform("Click the green square.", {
    terminal: true,
    sent: false,
  });
  assert.equal(lost.receipts.length, 1);
  assert.equal(lost.inputs.length, 1);
  assert.equal(lost.requests.length, 1);
  assert.match(lost.results[0], /^Paused/);
  for (const opts of [{ interrupt: true }, { fail: true }]) {
    const r = await perform("Click the green square.", {
      terminal: true,
      ...opts,
    });
    assert.deepEqual(r.results, []);
    assert.equal(r.requests.length, 1);
  }
  const more = await perform("Click the green square and check it.", {
    terminal: true,
  });
  assert.equal(more.receipts.length, 0);
  assert.equal(more.requests.length, 2);
});

// Every picture sent to the local server would load the local vision model.
const localPictures = (r) =>
  r.requests.filter(({ messages }) =>
    messages.some((m) => Array.isArray(m.content)),
  ).length;
const cloud = (answer, ready = true) => {
  const asked = [];
  let prepared = 0;
  return {
    asked,
    get prepared() {
      return prepared;
    },
    ready: () => ready,
    prepare: () => prepared++,
    async locate(request) {
      asked.push(request);
      return typeof answer === "function" ? answer(request) : answer;
    },
  };
};
test("one named control asks the local model only for a place", async () => {
  const r = await perform("Please click on the Gallery link once.");
  const { messages, response_format } = r.requests[0];
  assert.equal(messages.length, 1);
  assert.match(
    messages[0].content[1].text,
    /^Is the Gallery link visible in this screenshot\? /,
  );
  assert.deepEqual(Object.keys(response_format.json_schema.schema.properties), [
    "visible",
    "point_2d",
  ]);
  assert.deepEqual(r.inputs, [click]);
  for (const raw of [
    {},
    { visible: true, point_2d: [1] },
    { visible: true, point_2d: [1, 2, 3] },
    { visible: true, point_2d: [-1, 4] },
    { visible: true, point_2d: [5, 1001] },
    { visible: true, point_2d: ["5", 10] },
    { visible: true, point_2d: [5.5, 10] },
  ]) {
    const bad = await perform("Click the Gallery link", { raw });
    assert.deepEqual(bad.inputs, [], JSON.stringify(raw));
    assert.equal(bad.errors.length, 1);
  }
  for (const visible of [undefined, "true", 1]) {
    const bad = await perform("Click the Gallery link", {
      raw: { visible, point_2d: [5, 10] },
    });
    assert.deepEqual(bad.inputs, []);
  }
  // The same small picture as an ordinary click request.
  const { scaleFor } = require("../live/model-view");
  assert.equal(scaleFor(messages[0].content[1].text), 768);
  assert.equal(scaleFor("Click the Gallery link"), 768);
});
test("a control the local model can't see is never guessed at", async () => {
  const r = await perform("Click the Gallery link", {
    raw: { visible: false, point_2d: [5, 10] },
    terminal: true,
  });
  assert.deepEqual(r.inputs, []);
  assert.deepEqual(r.errors, []);
  assert.match(r.results[0], /haven’t clicked/);
});
test("only Opensky Local may ask the cloud for a place, never the regular app", () => {
  const callbacks = { provider: "here", model: "local", preferences: "" };
  assert.equal(new LocalVision(null, callbacks).cloudClick, undefined);
  assert.equal(
    new LocalVision(null, { ...callbacks, localVersion: true }).cloudClick,
    require("../live/cloud-click"),
  );
});
test("a cloud position takes the same single, reviewed click path", async () => {
  const cloudClick = cloud({ x: 250.5, y: 750 });
  const r = await perform("Click the Save button.", {
    cloudClick,
    terminal: true,
  });
  assert.equal(cloudClick.prepared, 1);
  assert.equal(cloudClick.asked.length, 1);
  assert.equal(cloudClick.asked[0].text, "Click the Save button.");
  assert.equal(cloudClick.asked[0].frame, "data:image/jpeg;base64,YWJj");
  assert.equal(r.requests.length + r.sorted, 0); // Nothing local at all.
  assert.equal(r.receipts.length, 1);
  assert.deepEqual(r.inputs, [
    { action: "click", x: 250.5, y: 750, effect: "none" },
  ]);
  assert.match(r.results[0], /^Sent one click/);
  // The status never says the work is local while a picture is with the cloud.
  assert.ok(!r.statuses.includes("Thinking locally…"));
});
test("a control the cloud says is missing is never guessed at", async () => {
  const r = await perform("Click the Print button", {
    cloudClick: cloud(null),
    terminal: true,
  });
  assert.equal(r.requests.length, 0);
  assert.deepEqual(r.inputs, []);
  assert.deepEqual(r.errors, []);
  assert.match(r.results[0], /haven’t clicked/);
});
test("without a usable cloud answer the local model decides", async () => {
  const r = await perform("Click the Save button.", {
    cloudClick: cloud(undefined),
  });
  assert.equal(r.requests.length, 1);
  assert.deepEqual(r.inputs, [click]);
  assert.ok(r.statuses.includes("Thinking locally…"));
});
test("stopping while the cloud looks prevents a click and a local retry", async () => {
  let client;
  const r = await perform("Click the Save button.", {
    cloudClick: cloud(({ signal }) => {
      client.close();
      assert.ok(signal.aborted);
      return { x: 5, y: 5 };
    }),
    onClient: (c) => (client = c),
  });
  assert.equal(r.requests.length, 0);
  assert.deepEqual(r.inputs, []);
  assert.deepEqual(r.results, []);
});
test("shapes, questions, plans and unclear requests never use the cloud", async () => {
  for (const text of [
    "Click the green square",
    "Click the red button then the blue button.",
    "Click the first link twice",
    "Open the Gallery",
    "Type hello",
  ]) {
    const cloudClick = cloud({ x: 1, y: 1 });
    await perform(text, { cloudClick });
    assert.equal(cloudClick.asked.length, 0, text);
    assert.equal(cloudClick.prepared, 0, text);
  }
});

test("the local vision model stays unloaded while the cloud is ready", async () => {
  for (const [text, options] of [
    ["Click the Save button.", { terminal: true }],
    ["Click the Save button.", { terminal: true, sent: false }],
    // No receipt, as for a spoken request. It still ends without a local look.
    ["Click the Save button.", { sent: false }],
    ["Click Save", { sent: false }],
    ["Click the Send button", { sent: false }],
    ["Tap Read more in the second card", { terminal: true }],
  ])
    for (const place of [{ x: 5, y: 5 }, null]) {
      const cloudClick = cloud(place);
      const r = await perform(text, { ...options, cloudClick });
      assert.equal(cloudClick.asked.length, 1, text);
      assert.equal(localPictures(r), 0, text);
      assert.equal(r.inputs.length, place ? 1 : 0, text);
      assert.equal(r.results.length, 1, text);
      assert.doesNotMatch(r.results[0], /success|saved|done/i);
      assert.deepEqual(r.errors, []);
    }
  // Offline, local only, switched off or paused after a failure.
  const off = cloud({ x: 5, y: 5 }, false);
  const r = await perform("Click the Save button.", { cloudClick: off });
  assert.deepEqual([off.asked.length, off.prepared], [0, 0]);
  assert.equal(localPictures(r), 1);
});
test("a denied cloud click is not retried anywhere", async () => {
  const cloudClick = cloud({ x: 5, y: 5 });
  const r = await perform("Click the Save button.", { cloudClick, fail: true });
  assert.equal(r.errors.length, 1);
  assert.deepEqual([r.inputs.length, localPictures(r)], [0, 0]);
  assert.equal(cloudClick.asked.length, 1);
});
test("a bare position never hides what the named control may cost", async () => {
  for (const [text, effect] of [
    ["Click the Delete account button", "delete"],
    ["Click the Buy now button", "pay"],
    ["Click the Send button", "send"],
    ["Click the Gallery button", "none"],
  ])
    for (const cloudClick of [cloud({ x: 500, y: 510 }), undefined]) {
      if (!cloudClick && effect === "send") continue; // Uses the full schema.
      const r = await perform(text, { cloudClick });
      assert.equal(r.inputs[0].effect, effect, text);
    }
});
