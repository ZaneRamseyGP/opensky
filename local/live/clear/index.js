"use strict";
// While Opensky is open there is a second microphone, "Opensky microphone": the usual one without
// what the speakers play (clear.c), so that a video isn't taken for a request. It listens only
// while Opensky does. Without the program, or if it ends, the usual microphone is used as before.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const name = "opensky-clear-mic";
const program = path.join(__dirname, "clear");
let child, ready, failed = 0;
// What the speakers played in the last while, in pieces with the time each came.
let heard = [];
const keep = 40000;

function start({ run = spawn, file = program, again = 2000 } = {}) {
  if (child || process.platform !== "linux" || !fs.existsSync(file)) return;
  const it = (child = run(file, [], { stdio: ["pipe", "pipe", "ignore"] }));
  it.stdin?.on("error", () => {});
  it.stdout.on("data", (data) => {
    if (child !== it) return;
    if (!ready) {
      ready = true;
      data = data.subarray(data.indexOf(10) + 1);
    }
    if (!data.length) return;
    const now = performance.now();
    heard.push({ at: now, data });
    while (heard[0].at < now - keep) heard.shift();
  });
  const over = () => {
    if (child !== it) return;
    child = undefined;
    ready = false;
    heard = [];
    // The sound service may only have been restarted.
    if (++failed <= 3) setTimeout(() => start({ run, file, again }), again).unref();
  };
  it.once("error", over);
  it.once("exit", over);
}
// It ends with its input.
function stop() {
  const it = child;
  child = undefined;
  ready = false;
  failed = 0;
  it?.stdin?.end();
  it?.kill?.();
}

// The sound of the last ms from the speakers, if there was any.
function played(ms) {
  const from = performance.now() - ms;
  const pcm = Buffer.concat(heard.filter((h) => h.at >= from).map((h) => h.data));
  const half = 16000;
  for (let i = 0; i + half <= pcm.length; i += half) {
    let sum = 0;
    for (let j = i; j < i + half; j += 8) sum += pcm.readInt16LE(j) ** 2;
    if (sum / (half / 8) > 100 ** 2) return pcm;
  }
}
const words = (text) =>
  text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
// Two readings of the same sound differ in a letter now and then.
function alike(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 2) return false;
  let start = 0, end = 0;
  while (a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return start + end >= Math.max(a.length, b.length) * 0.7;
}
// Are these words, in this order and close together, among what was played?
function among(text, said) {
  const a = words(text), all = words(said);
  if (!a.length) return false;
  const reach = Math.ceil(a.length * 1.5) + 1;
  let most = 0;
  for (let from = 0; from < Math.max(1, all.length - 1); from++) {
    const b = all.slice(from, from + reach);
    let row = Array(b.length + 1).fill(0);
    for (const word of a) {
      const next = [0];
      b.forEach((other, i) => next.push(alike(word, other) ? row[i] + 1 : Math.max(row[i + 1], next[i])));
      row = next;
    }
    most = Math.max(most, row.at(-1));
  }
  return most >= (a.length < 4 ? a.length : a.length * 0.7);
}
// Some of a video can still come through, for a moment after the sound was turned up for example.
// Then the words are those that the speakers played, and nobody asked for anything.
async function fromSpeakers(text, ms, hear) {
  const pcm = text && ready && played(ms);
  if (!pcm) return false;
  const said = await Promise.resolve(hear(pcm)).catch(() => "");
  return among(text, said || "");
}
module.exports = {
  start,
  stop,
  device: () => (ready ? name : undefined),
  played,
  among,
  fromSpeakers,
};
