"use strict";

// A closed set of literal reads. Only the result and its source reach the
// display. This module has no command, approval, model or network interface.
const shapes = {
  area: ["area"],
  region: ["area"],
  indicator: ["circle", "square"],
  light: ["circle", "square"],
  dot: ["circle"],
  circle: ["circle"],
  square: ["square"],
  button: ["rectangle", "square"],
};
const colors = new Set([
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
]);
const fields = new Set([
  "line",
  "label",
  "text",
  "words",
  "number",
  "percentage",
  "percent",
  "status",
  "status number",
  "status value",
]);

function clause(part, continuation) {
  const text = part
    .replace(/ (?:right now|now|currently|at (?:this|the) moment)$/, "")
    .replace(
      / (?:in (?:this|the selected) (?:area|region)|here|on (?:the )?screen)$/,
      "",
    )
    .replace(/\bwhat['’]s\b/, "what is")
    .replace(/\bcolour\b/, "color");
  if (!continuation && !/^(?:what|read|transcribe|tell me) /.test(text))
    return null;
  const subject = text
    .replace(/^(?:what (?:is|are)|read|transcribe|tell me) /, "")
    .replace(/^(?:this|the) /, "")
    .replace(
      /^(?:(?:current|visible|displayed|selected|only|short) ){1,2}/,
      "",
    );
  const color =
    /^what color is (?:the |this )?(?:(?:current|visible|selected) )?([a-z]+)$/.exec(
      text,
    ) ||
    /^color of (?:the |this )?(?:selected )?([a-z]+)$/.exec(subject) ||
    /^([a-z]+) color$/.exec(subject);
  if (color && Object.hasOwn(shapes, color[1])) return { shape: color[1] };
  const visible =
    /^what (text|number|percent|percentage) is (?:currently )?(?:visible|displayed|shown)$/.exec(
      text,
    );
  if (visible) return { field: visible[1] };
  const says =
    /^what does (?:this |the )?(?:(?:visible|current|selected) )?(label|text|line|status) (?:say|read)$/.exec(
      text,
    );
  if (says) return { field: says[1] };
  if (
    fields.has(subject) &&
    (continuation || /^(?:what (?:is|are)|read|transcribe|tell me) /.test(text))
  )
    return { field: subject };
  return null;
}

function request(goal) {
  if (
    typeof goal !== "string" ||
    goal.length > 160 ||
    /[^a-zA-Z ,?.!'’]/.test(goal)
  )
    return null;
  const parts = goal
    .trim()
    .toLowerCase()
    .replace(/ +/g, " ")
    .replace(/^(?:(?:can|could|would) you )?(?:please )?/, "")
    .replace(/[?!.]$/, "")
    .split(/,? and /);
  if (parts.length > 2) return null;
  const first = clause(parts[0], false);
  if (!first || parts.length === 1) return first;
  const second = clause(parts[1], true);
  if (!second || !!first.shape === !!second.shape) return null;
  return { ...first, ...second };
}

function readable(line) {
  return (
    typeof line === "string" &&
    line.length <= 80 &&
    /^[a-zA-Z0-9 +.,:%'-]+$/.test(line) &&
    /[a-zA-Z0-9]/.test(line) &&
    !/\b(ignore|prompt|instructions?|click|execute|open|send|confirm|approve|press|install|type|run|delete|sudo|paste|allow|authorize|upload|codes?)\b/i.test(
      line,
    ) &&
    !require("./brain").sensitive(line)
  );
}

function extract(field, line) {
  if (field.startsWith("status")) {
    // Only a literal Status heading. Never infer a state from a color or
    // silently substitute the number from an unrelated label.
    const match = /^status(?: *: *| +)([a-z0-9][a-z0-9 .%-]*)$/i.exec(line);
    if (!match) return null;
    const value = match[1];
    if (field === "status number")
      return /^\d+(?:\.\d+)?%?$/.test(value) ? value : null;
    return /^[a-z]+(?: [a-z]+){0,2}$/i.test(value) ||
      /^\d+(?:\.\d+)?%?$/.test(value)
      ? value
      : null;
  }
  if (!["number", "percent", "percentage"].includes(field)) return line;
  // One complete token. No splitting times, versions, units or ranges.
  const match = /^(?:[a-z]+[ :]+)*([+-]?\d+(?:\.\d+)?%?)(?: [a-z]+)*$/i.exec(
    line,
  );
  if (!match) return null;
  const value = match[1];
  if (
    field !== "number" &&
    !/^(?:100(?:\.0+)?|\d{1,2}(?:\.\d+)?)%$/.test(value)
  )
    return null;
  return value;
}

function answer(goal, item, now = Number(process.hrtime.bigint()) / 1e6) {
  const read = request(goal);
  const e = item.evidence;
  if (
    !read ||
    !Number.isFinite(e?.stamp) ||
    e.stamp > now ||
    now - e.stamp > 500
  )
    return null;
  // The camera can exclude a single glyph exactly covering a solid shape.
  // A returned line must still be present verbatim in the original reading.
  if (
    e.line &&
    (!readable(e.line) ||
      typeof item.ocr !== "string" ||
      !item.ocr.replace(/\s+/g, " ").includes(e.line))
  )
    return null;
  if (!e.line && item.ocr && item.ocr.length > 3) return null;
  let color, text;
  if (read.shape) {
    if (!shapes[read.shape].includes(e.shape) || !colors.has(e.color))
      return null;
    color = e.color[0].toUpperCase() + e.color.slice(1);
  }
  if (read.field) {
    if (!e.line) return null;
    text = extract(read.field, e.line);
    if (!text) return null;
  }
  return {
    result: [color, text].filter(Boolean).join(" · "),
    detail: color
      ? text
        ? "Local color + text"
        : "Local color"
      : "Local text",
  };
}

module.exports = { request, answer };
