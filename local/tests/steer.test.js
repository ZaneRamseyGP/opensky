"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { correction } = require("../live/steer");
const dropdown = {
  kind: "interact",
  action: "choose",
  role: "combobox",
  label: "Region",
  value: "West",
};
const checkbox = {
  kind: "interact",
  action: "toggle",
  role: "checkbox",
  label: "Alerts",
  checked: true,
};
const field = {
  kind: "interact",
  action: "type",
  role: "textbox",
  label: "Project",
  literal: "Original",
};
const click = { kind: "interact", action: "click", label: "Privacy" };
const state = { browser: true };
test("dropdown replacements preserve only the named target", () => {
  const old = Object.freeze({ ...dropdown, rest: [checkbox], review: "old" });
  for (const q of [
    "actually East instead",
    "no, use East",
    "No, select East instead.",
    "make that East",
    "change it to “East”",
    "East instead",
  ])
    assert.deepEqual(
      correction(q, old, state),
      { ...dropdown, value: "East" },
      q,
    );
  assert.deepEqual(
    correction("no, select South East in Region dropdown", old, state),
    { ...dropdown, value: "South East" },
  );
});
test("checkbox and switch corrections never unset a radio", () => {
  for (const role of ["checkbox", "switch"]) {
    const previous = { ...checkbox, role };
    assert.deepEqual(correction("make that off", previous), {
      ...previous,
      checked: false,
    });
    assert.deepEqual(
      correction("actually on instead", { ...previous, checked: false }),
      previous,
    );
  }
  assert.equal(
    correction("make that off", { ...checkbox, role: "radio" }),
    null,
  );
});
test("typing requires an explicitly quoted replacement and never reads old literal", () => {
  const old = {
    ...field,
    get literal() {
      throw Error("read old literal");
    },
    rest: [checkbox],
  };
  for (const q of [
    'change that to "Indigo"',
    "No, use “Indigo”",
    'actually type "Indigo" into Project field',
  ])
    assert.deepEqual(
      correction(q, old, state),
      { ...field, literal: "Indigo" },
      q,
    );
  for (const q of [
    "change that to Indigo",
    "actually Indigo instead",
    "no, type Indigo into Project field",
    'change that to "yes"',
    'change that to "same"',
    'change that to "A then click Privacy"',
    'change that to "Indigo',
  ])
    assert.equal(correction(q, old), null, q);
});
test("redirects produce fresh named steps, with only an explicit safe tail", () => {
  for (const old of [dropdown, checkbox, field, click])
    assert.deepEqual(
      correction("No, click Privacy instead", { ...old, rest: [field] }),
      click,
    );
  assert.deepEqual(
    correction("Keep West, but select Night instead", checkbox),
    { ...click, label: "Night" },
  );
  assert.deepEqual(
    correction(
      "actually East instead, then check Alerts checkbox then click Privacy",
      dropdown,
    ),
    { kind: "chain", items: [{ ...dropdown, value: "East" }, checkbox, click] },
  );
  assert.deepEqual(
    correction('change that to "Indigo" then click Privacy', field),
    { kind: "chain", items: [{ ...field, literal: "Indigo" }, click] },
  );
});
test("reject unrelated, ambiguous, approval, pasted, sensitive and consequential requests in full", () => {
  for (const q of [
    "yes",
    "Yes, do it",
    "No",
    "no thanks",
    "Actually wait",
    "no, not that",
    "actually which one",
    "no, yes",
    "actually yes instead",
    "go ahead",
    "actually which one?",
    "actually East or West instead",
    "no, use East\nthen click Privacy",
    "no, use https://example.org",
    "no, click Gmail",
    "actually East then open Gmail",
    "actually East then click item 1",
    "actually East and click Privacy",
    "no, choose clipboard",
    "no, use shell",
    "no, use $(date)",
    "actually click Privacy then type yes into Project field",
  ])
    for (const old of [dropdown, checkbox, field, click])
      assert.equal(correction(q, old), null, q);
  for (const old of [
    null,
    {},
    { ...field, label: "" },
    { ...dropdown, role: "link" },
    { ...click, mailRow: "message" },
    { ...click, kind: "plan" },
  ])
    assert.equal(correction("No, click Privacy instead", old), null);
  assert.equal(
    correction("actually East instead", dropdown, { browser: false }),
    null,
  );
});
