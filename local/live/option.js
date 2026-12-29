"use strict";

// Read-only matching. The operator owns the window and review. No option is
// ever inferred from position, page text, an editable field, or OCR.
function label(s) {
  if (typeof s !== "string" || s.length > 128 || /[\p{C}\p{Zp}\p{Zl}]/u.test(s))
    return "";
  return s.trim().normalize("NFC").replace(/\s+/g, " ").toLowerCase();
}
const rect = (box) =>
  Array.isArray(box) &&
  box.length === 4 &&
  box.every((x) => Number.isSafeInteger(x) && Math.abs(x) <= 100000) &&
  box[2] >= 4 &&
  box[3] >= 4;
function discover(snapshot, name, value, expectedControl) {
  const field = label(name),
    wanted = label(value);
  if (
    !field ||
    !wanted ||
    wanted.length > 100
  )
    return null;
  if (snapshot?.source !== "atspi" || !Array.isArray(snapshot.controls))
    return null;
  const matches = snapshot.controls.filter((c) => label(c?.name) === field);
  if (matches.length !== 1) return null;
  const control = matches[0];
  if (
    control.role !== "combobox" ||
    control.editable ||
    !rect(control.box) ||
    typeof control.expanded !== "boolean" ||
    !label(control.selection)
  )
    return null;
  if (
    expectedControl &&
    (expectedControl.role !== "combobox" ||
      expectedControl.name !== control.name ||
      !rect(expectedControl.box) ||
      control.box.some((n, i) => n !== expectedControl.box[i]))
  )
    return null;
  if (!control.expanded) {
    if (control.options !== undefined) return null;
    return {
      state: label(control.selection) === wanted ? "selected" : "closed",
      control,
    };
  }
  if (expectedControl && expectedControl.selection !== control.selection)
    return null;
  if (snapshot.controls.some((c) => c !== control && c?.focused)) return null;
  const options = control.options;
  if (!Array.isArray(options) || !options.length || options.length > 40)
    return null;
  const [x, y, w, h] = control.box;
  const seen = new Set();
  let item, focused, selected;
  let bottom = -Infinity;
  for (const option of options) {
    const key = label(option?.name);
    if (
      !key ||
      seen.has(key) ||
      !rect(option.box) ||
      option.editable ||
      typeof option.focused !== "boolean" ||
      typeof option.selected !== "boolean"
    )
      return null;
    seen.add(key);
    const [a, b, c, d] = option.box;
    if (
      a < x - 5 ||
      a + c > x + w + 5 ||
      b < bottom - 1 ||
      (Number.isFinite(bottom) && b > bottom + 6)
    )
      return null;
    bottom = b + d;
    if (option.focused) {
      if (focused) return null;
      focused = option;
    }
    if (option.selected) {
      if (selected) return null;
      selected = option;
    }
    if (key === wanted) item = option;
  }
  if (
    !item ||
    !selected ||
    selected !== focused ||
    selected.name !== control.selection
  )
    return null;
  if (Math.min(Math.abs(options[0].box[1] - (y + h)), Math.abs(bottom - y)) > 6)
    return null;
  return { state: "open", control, item };
}
module.exports = { discover };
