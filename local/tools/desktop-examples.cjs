#!/usr/bin/env node
"use strict";
// Train the label weights from public synthetic examples, never input from an
// application. Run from the app root and write stdout to desktop-vectors.json,
// then copy the printed SHA256 to desktop-match.js. This uses the same
// isolated CPU worker as a real turn. Takes a few seconds.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { MiniLM } = require("../live/minilm");
const { list } = require("../live/local-intent");
const path = require("node:path");
const model = new MiniLM();
const source = fs.readFileSync(
  path.join(__dirname, "../live/desktop-examples.json"),
);
const data = JSON.parse(source);
const sha = (blob) => createHash("sha256").update(blob).digest("hex");
const size = 384,
  sharp = 8, // Unit vectors are close together. Scale them for the softmax.
  steps = 250,
  rate = 0.05,
  // There are many more ways to ask for something else. Count them at half.
  other = 0.5;
// Softmax regression with L2 on the weights. Full batches from zero, so the
// same embeddings always give the same result.
function train(vectors, labels, count) {
  const n = vectors.length,
    width = size + 1;
  const input = vectors.map((v) =>
    Float64Array.from({ length: width }, (_, i) =>
      i < size ? v[i] * sharp : 1,
    ),
  );
  const weight = new Float64Array(count * width),
    mean = new Float64Array(count * width),
    square = new Float64Array(count * width),
    grad = new Float64Array(count * width),
    odds = new Float64Array(count);
  for (let step = 1; step <= steps; step++) {
    grad.fill(0);
    for (let r = 0; r < n; r++) {
      const x = input[r];
      let top = -Infinity,
        sum = 0;
      for (let k = 0; k < count; k++) {
        let s = 0;
        for (let i = 0; i < width; i++) s += weight[k * width + i] * x[i];
        odds[k] = s;
        if (s > top) top = s;
      }
      for (let k = 0; k < count; k++) sum += odds[k] = Math.exp(odds[k] - top);
      const share = (labels[r] === count - 1 ? other : 1) / n;
      for (let k = 0; k < count; k++) {
        const e = (odds[k] / sum - (labels[r] === k ? 1 : 0)) * share;
        for (let i = 0; i < width; i++) grad[k * width + i] += e * x[i];
      }
    }
    for (let j = 0; j < weight.length; j++) {
      if (j % width !== size) grad[j] += weight[j] / n;
      mean[j] = 0.9 * mean[j] + 0.1 * grad[j];
      square[j] = 0.999 * square[j] + 0.001 * grad[j] ** 2;
      weight[j] -=
        (rate * (mean[j] / (1 - 0.9 ** step))) /
        (Math.sqrt(square[j] / (1 - 0.999 ** step)) + 1e-8);
    }
  }
  return Array.from({ length: count }, (_, k) => {
    const buf = Buffer.alloc(4 * width);
    for (let i = 0; i < width; i++)
      buf.writeFloatLE(weight[k * width + i] * (i < size ? sharp : 1), 4 * i);
    return buf.toString("base64");
  });
}
async function run() {
  const seen = new Set();
  const ids = list.map((v) => v.id).concat("none");
  assert.deepEqual(Object.keys(data), ids);
  const start = performance.now();
  const signal = AbortSignal.timeout(35000);
  const vectors = [],
    labels = [];
  for (const [label, id] of ids.entries()) {
    const examples = data[id];
    assert.ok(examples.length >= 20);
    for (let i = 0; i < examples.length; i += 8) {
      const group = examples.slice(i, i + 8);
      for (const s of group) {
        assert.equal(typeof s, "string");
        assert.equal(s.normalize("NFKC"), s);
        assert.ok(!seen.has(s.toLowerCase()), s);
        seen.add(s.toLowerCase());
      }
      const embedded = await model.embed(group, signal);
      assert.equal(
        embedded?.length,
        group.length,
        "Check the local MiniLM model and runtime.",
      );
      vectors.push(...embedded);
      labels.push(...group.map(() => label));
    }
  }
  model.stop();
  const rows = train(vectors, labels, ids.length);
  const output =
    JSON.stringify({
      source: sha(source),
      weights: Object.fromEntries(ids.map((id, i) => [id, rows[i]])),
    }) + "\n";
  console.error(
    "Examples",
    seen.size,
    "Elapsed ms",
    Math.round(performance.now() - start),
    "SHA256",
    sha(output),
  );
  process.stdout.write(output);
}
run()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => model.stop());
