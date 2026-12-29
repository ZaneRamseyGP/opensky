"use strict";
const { rectangle } = require("./source");
// Coordinates come solely from the live camera in the main process. No
// renderer, voice transcript or assistant answer can supply a coordinate.
function target(region, words, label) {
  if (
    !region ||
    !Array.isArray(words) ||
    typeof label !== "string" ||
    !label ||
    label.length > 100 ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(label)
  )
    return null;
  const [rx, ry, rw, rh] = rectangle(region);
  const pattern = label.split(/\s+/u);
  let result;
  for (let i = 0; i <= words.length - pattern.length; i++) {
    if (words[i].text !== pattern[0]) continue;
    const group = words.slice(i, i + pattern.length);
    if (
      !group.every(
        (word, j) => word.line === group[0].line && word.text === pattern[j],
      )
    )
      continue;
    if (result) return null;
    if (
      !group.every(
        ({ box: b }) =>
          Array.isArray(b) &&
          b.length === 4 &&
          b.every(Number.isSafeInteger) &&
          b[2] > 0 &&
          b[3] > 0 &&
          b[0] >= rx &&
          b[1] >= ry &&
          b[0] + b[2] <= rx + rw &&
          b[1] + b[3] <= ry + rh,
      )
    )
      return null;
    const left = Math.min(...group.map((w) => w.box[0]));
    const top = Math.min(...group.map((w) => w.box[1]));
    const right = Math.max(...group.map((w) => w.box[0] + w.box[2]));
    const bottom = Math.max(...group.map((w) => w.box[1] + w.box[3]));
    if (Math.min(right - left, bottom - top) < 4) return null;
    result = Object.freeze({
      region,
      label,
      box: Object.freeze([left, top, right - left, bottom - top]),
    });
  }
  return result || null;
}
function windowTarget(display, words, label, owner) {
  // A whole-display reading is associated with exactly one visible app.
  // Authorize a crop around an exact, unique label only after verifying
  // its coordinates against both display and application bounds.
  if (
    !Array.isArray(owner) ||
    owner.length !== 7 ||
    !owner.every((v, i) =>
      i === 1
        ? typeof v === "string" && /^0x[0-9a-f]+$/i.test(v)
        : Number.isSafeInteger(v),
    )
  )
    return null;
  const [pid, , workspace, x, y, w, h] = owner;
  if (pid <= 0 || pid === process.pid || workspace <= 0 || w < 4 || h < 4)
    return null;
  const found = target(display, words, label);
  if (!found) return null;
  const [dx, dy, dw, dh] = rectangle(display);
  const [l, t, bw, bh] = found.box;
  const left = Math.max(dx, x, l - Math.max(100, 2 * bh));
  const top = Math.max(dy, y, t - Math.max(48, bh));
  const right = Math.min(dx + dw, x + w, l + bw + Math.max(100, 2 * bh));
  const bottom = Math.min(dy + dh, y + h, t + bh + Math.max(48, bh));
  if (left > l || top > t || right < l + bw || bottom < t + bh) return null;
  const region = left + "," + top + " " + (right - left) + "x" + (bottom - top);
  return Object.freeze({
    ...found,
    region,
    display,
    owner: Object.freeze([...owner]),
  });
}
function matches(point, words, owner) {
  if (point.owner && (!owner || !point.owner.every((v, i) => owner[i] === v)))
    return false;
  const fresh = target(point.region, words, point.label);
  return !!fresh && point.box.every((value, i) => value === fresh.box[i]);
}
module.exports = { target, windowTarget, matches };
