"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { correction, redirected } = require("../live/steer");
const { Operator } = require("../live/operator");
const { Task } = require("../live/task");
const { same } = require("../live/browser");
const dropdown = {
  kind: "interact",
  action: "choose",
  role: "combobox",
  label: "Palette",
  value: "Ocean Blue",
};
const toggle = {
  kind: "interact",
  action: "toggle",
  role: "checkbox",
  label: "Show Labels",
  checked: true,
};
const link = {
  kind: "interact",
  action: "click",
  role: "link",
  label: "Guide",
};
const state = { browser: true };
const stale = {
  review: "obsolete",
  rest: [link],
  saves: [link],
  approved: true,
};
test("spoken and typed revisions reuse the named dropdown only", () => {
  for (const q of [
    "Sorry, I meant Warm Sand, not Ocean Blue.",
    "I meant Warm Sand not ocean blue",
    "No, I mean Warm Sand, not Ocean Blue",
    "Actually, use Warm Sand instead of Ocean Blue",
    "Warm Sand rather than Ocean Blue",
    "Not Ocean Blue, pick Warm Sand",
    "Instead of Ocean Blue, choose Warm Sand",
    "Sorry, I meant “Warm Sand”, not “Ocean Blue”, please!",
    "I mean Warm Sand",
  ]) {
    const previous = Object.freeze({ ...dropdown, ...stale });
    for (const parse of [correction, redirected])
      assert.deepEqual(
        parse(q, previous, state),
        { ...dropdown, value: "Warm Sand" },
        q,
      );
  }
});
test("a named switch correction checks the name, role and old polarity", () => {
  for (const q of [
    "Leave Show Labels off instead",
    "Please leave the Show Labels checkbox unchecked",
    "keep Show Labels off, not on",
    "Turn Show Labels off",
    "Actually set it to off",
    "I meant off, not on",
    "Off instead of checked",
  ]) {
    assert.deepEqual(
      correction(q, { ...toggle, ...stale }),
      { ...toggle, checked: false },
      q,
    );
  }
  const sw = { ...toggle, role: "switch", checked: false };
  assert.deepEqual(correction("Leave the Show Labels switch on instead", sw), {
    ...sw,
    checked: true,
  });
  for (const q of [
    "Leave Labels off instead",
    "Leave Show Labels switch off instead",
    "Leave the other one off",
    "Leave Show Labels on, not off",
    "Off, not off",
    "Leave Show Labels off if possible",
    "Leave Show Labels off then click Guide",
    "Leave Show Labels on instead",
    "Leave Show Labels off and turn Focus on",
  ]) {
    assert.equal(correction(q, toggle), null, q);
  }
  assert.equal(
    correction("leave Show Labels off instead", { ...toggle, role: "radio" }),
    null,
  );
});
test("contrasts stay bound to one proposal and reject unrelated or unsafe content", () => {
  for (const q of [
    "Sorry, I meant Warm Sand, not Ocean",
    "I meant Sand, not Palette",
    "No, use Warm Sand, not deep Ocean Blue",
    "Not Sky, Warm Sand",
    "Sorry, I meant Warm Sand instead of Ocean Blue or Sky",
    "I meant Warm Sand, not Ocean Blue, not Brown",
    "I meant Ocean Blue, not Ocean Blue",
    "I meant choose Sand from Format dropdown, not Ocean Blue",
    "No, click Guide, not Ocean Blue",
    "Sorry, that was yesterday",
    "Sorry, I meant maybe Sand",
    "I meant Sand if available, not Ocean Blue",
    "I meant Sand or Sky, not Ocean Blue",
    "I meant Sand, not Ocean Blue then click Guide",
    "I meant Cancel, not Ocean Blue",
    "Actually South not",
    "No, Warm Sand not that",
    "Sorry, I meant yes, not Ocean Blue",
    "I meant https://example.org, not Ocean Blue",
    "I meant Sky\nnot Ocean Blue",
    'I meant "Sky, not Ocean Blue',
    "I meant click Delete, not Ocean Blue",
    "I meant go ahead, not Ocean Blue",
    "Apply, not Ocean Blue",
    "Do it instead of Ocean Blue",
  ]) {
    for (const parse of [correction, redirected])
      assert.equal(parse(q, dropdown, state), null, q);
  }
  const q = "I meant Sand, not Ocean Blue";
  for (const old of [
    null,
    { ...dropdown, value: undefined },
    { ...dropdown, mailRow: "hidden" },
    { ...dropdown, role: "button" },
  ])
    assert.equal(correction(q, old), null);
  assert.equal(correction(q, dropdown, { browser: false }), null);
});
test("the named click target must be exact and text literals stay unread", () => {
  assert.deepEqual(
    correction("I meant Tours, not Guide", { ...link, ...stale }),
    { ...link, label: "Tours" },
  );
  for (const q of [
    "I meant Tours, not Guides",
    "Click Tours, not something else",
    "I meant item 1, not Guide",
    "I meant Download, not Guide",
    "I meant Tours and Prices, not Guide",
  ]) {
    assert.equal(correction(q, link), null, q);
  }
  const field = {
    kind: "interact",
    action: "type",
    label: "Notes",
    role: "textbox",
    get literal() {
      throw Error("must not read text");
    },
  };
  assert.equal(correction('I meant "Teal", not "Ocean Blue"', field), null);
});
test("a correction rechecks its original browser and requests a fresh single review", async () => {
  for (const change of [false, true]) {
    const target = {
      browser: true,
      app: false,
      title: "Example",
      class: "google-chrome",
      address: "0x12",
      pid: 12345,
      workspace: 1,
      rect: [0, 0, 640, 480],
    };
    const current = change ? { ...target, title: "Other" } : target;
    const now = () => 100;
    let actions = 0;
    const desktop = {
      candidate: () => true,
      async focus(s, t) {
        assert.equal(t, target);
        if (!same(t, current))
          throw Object.assign(Error("Changed"), { code: "CHANGED" });
        return current;
      },
      async check() {
        return current;
      },
      async snapshot() {
        return {
          source: "atspi",
          title: current.title,
          content: "Labels",
          controls: [
            {
              name: toggle.label,
              role: toggle.role,
              checked: true,
              box: [10, 20, 30, 40],
            },
          ],
        };
      },
      async point() {
        actions++;
        throw Error("unexpected input");
      },
    };
    const operator = new Operator({
      now,
      desktop,
      paths: { list: () => [] },
      research: {},
      native: {},
    });
    const task = new Task({ operator, now, brain: {}, work: { clear() {} } });
    operator.state.browser = true;
    operator.until = 10000;
    operator.review = {
      until: 10000,
      approval: { kind: "control", target, step: toggle },
    };
    const old = task.choice({ type: "operator", intent: { kind: "apply" } });
    task.interruptReview();
    const input = "Leave Show Labels off instead";
    const route = task.route(input, { voice: true });
    assert.equal(route.intent.kind, "steer");
    assert.equal(route.intent.target, target);
    const result = await task.handle(route, {
      voice: true,
      input,
      signal: new AbortController().signal,
    });
    assert.equal(actions, 0);
    assert.equal(task.consume(old.id), undefined);
    const reviews = result.buttons.filter((b) => b.label === "Change once");
    assert.equal(reviews.length, change ? 0 : 1, result.text);
    if (!change) {
      assert.equal(task.consume(reviews[0].id).intent.kind, "apply");
      assert.equal(task.consume(reviews[0].id), undefined);
    }
  }
});
