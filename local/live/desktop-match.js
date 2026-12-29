"use strict";
// Suggest labels only. No input from the model is executable or used as text.
// A small linear classifier reads the MiniLM embedding. Its weights come from
// synthetic examples and are tied to one release of the label set.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const weightsHash =
  "75df45b6052fa0ac81dc5d6954a2ed73c171c972c88be31a77c2e5ecd82556b9";
const size = 384;
const accept = 0.5;
const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
let loaded;
function decode(raw, source, ids) {
  if (sha(raw) !== weightsHash) return null;
  const data = JSON.parse(raw);
  if (sha(source) !== data.source || !Array.isArray(ids) || ids.length !== 19)
    return null;
  const expected = [...ids, "none"];
  if (JSON.stringify(Object.keys(data.weights)) !== JSON.stringify(expected))
    return null;
  return expected.map((id) => {
    const text = data.weights[id];
    const buf = Buffer.from(text, "base64");
    if (buf.length !== 4 * (size + 1) || buf.toString("base64") !== text)
      throw Error();
    const row = Float32Array.from({ length: size + 1 }, (_, i) =>
      buf.readFloatLE(4 * i),
    );
    if (!row.every(Number.isFinite)) throw Error();
    return [id, row];
  });
}
function weights() {
  if (loaded !== undefined) return loaded;
  try {
    const read = (f) => fs.readFileSync(path.join(__dirname, f));
    loaded = decode(
      read("desktop-vectors.json"),
      read("desktop-examples.json"),
      require("./local-intent").list.map((x) => x.id),
    );
  } catch {
    loaded = null;
  }
  return loaded;
}
function unit(v) {
  if (!Array.isArray(v) || v.length !== size || !v.every(Number.isFinite))
    return false;
  const norm = Math.hypot(...v);
  return Number.isFinite(norm) && Math.abs(1 - norm) <= 1e-4;
}
function chances(v, data) {
  const scores = data.map(([, row]) => {
    let s = row[size];
    for (let i = 0; i < size; i++) s += v[i] * row[i];
    return s;
  });
  const top = Math.max(...scores);
  const odds = scores.map((s) => Math.exp(s - top));
  const sum = odds.reduce((a, b) => a + b, 0);
  return odds.map((x) => x / sum);
}
// `views` holds the request on its own and in its full message. Both count
// equally, so neither a stray clause nor a lone pronoun decides the label.
// Returns undefined for unusable input and "none" without a clear majority.
function rank(views, data = weights()) {
  if (
    !Array.isArray(data) ||
    data.length < 2 ||
    !Array.isArray(views) ||
    !views.length ||
    views.length > 2 ||
    !views.every(unit)
  )
    return;
  const mean = Array(data.length).fill(0);
  for (const v of views)
    chances(v, data).forEach((p, i) => (mean[i] += p / views.length));
  if (!mean.every(Number.isFinite)) return;
  const best = mean.indexOf(Math.max(...mean));
  return mean[best] >= accept ? data[best][0] : "none";
}
module.exports = { rank, decode };
