"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createSampler } = require("../live/gpu");
function data(id, compute, vertex = 0, fragment = 0) {
  return (
    "drm-driver:\tasahi\ndrm-client-id: " +
    id +
    "\ndrm-engine-compute: " +
    compute +
    " ns\ndrm-engine-vertex: " +
    vertex +
    " ns\ndrm-engine-fragment: " +
    fragment +
    " ns\n"
  );
}
function lab(a, b, onWait) {
  let time = 0;
  const reads = [];
  const table = () => (time ? b : a);
  const io = {
    readdirSync(path) {
      if (path === "/proc") return Object.keys(table());
      const [, , pid, folder] = path.split("/");
      assert.equal(folder, "fd");
      return Object.keys(table()[pid].files);
    },
    statSync(path) {
      const [, , pid, , fd] = path.split("/");
      const p = table()[pid];
      if (fd === undefined) return { uid: p.uid ?? 101 };
      return {
        rdev: (p.otherDevice ? 1 : 226) * 256 + 128,
        isCharacterDevice: () => true,
      };
    },
    openSync(path) {
      reads.push(path);
      return path;
    },
    closeSync() {},
    readSync(path, buf) {
      const [, , pid, section, fd] = path.split("/");
      const p = table()[pid];
      if (section === "comm") return buf.write(p.name + "\n");
      assert.equal(section, "fdinfo");
      if (p.error)
        throw Object.assign(Error("private text"), { code: "EACCES" });
      return buf.write(p.files[fd]);
    },
  };
  const sample = createSampler({
    io,
    uid: 101,
    now: () => time,
    wait: async (ms) => {
      assert.equal(ms, 750);
      time += ms;
      onWait?.();
    },
  });
  return { sample, reads };
}
test("No background scan. Deduplicate clients per engine with large nanosecond counters", async () => {
  const big = 9007199254740993n;
  const state = (n) => ({
    1234: {
      name: "llama-server",
      files: {
        3: data(1, big + n, 3000000, 0),
        4: data(1, big + n, 3000000, 0),
        5: data(2, n, 0, n),
      },
    },
  });
  const { sample, reads } = lab(state(0n), state(5000000n));
  assert.deepEqual(reads, []);
  const s = await sample();
  assert.match(s, /750 ms.*compute \/ vertex \/ fragment/);
  assert.match(s, /llama\.cpp · 10\.0 \/ 0 \/ 5\.0/);
  assert.doesNotMatch(s, /%|1234|\/proc|cmdline/);
  assert.equal(reads.filter((x) => x.endsWith("comm")).length, 2);
});
test("only a matching, live service handle can identify a Python worker as Qwen", async () => {
  const state = (n) => ({ 1234: { name: "python", files: { 1: data(2, n) } } });
  const measure = (killed) =>
    lab(state(0), state(2000000)).sample(undefined, {
      reason: {
        running: {
          proc: { pid: 1234, killed, exitCode: null, signalCode: null },
        },
      },
    });
  assert.match(await measure(false), /Qwen 35B · MLX/);
  assert.doesNotMatch(await measure(true), /Qwen/);
});
test("Clients shared across different owners and unknown process labels stay anonymous", async () => {
  const state = (n) => ({
    1001: { name: "chrome", files: { 1: data(1, n) } },
    1002: { name: "electron", files: { 1: data(1, n) } },
    1003: { name: "private-example", files: { 1: data(2, n) } },
    1004: { name: n ? "chrome" : "Hyprland", files: { 1: data(3, n) } },
    1005: { name: "python3.14", files: { 1: data(4, n) } },
    1006: { name: "mlx_lm.server", files: { 1: data(5, n) } },
  });
  const result = await lab(state(0), state(2000000)).sample();
  assert.match(result, /Other or shared · 6\.0/);
  assert.match(result, /Python \(backend unknown\) · 2\.0/);
  assert.match(result, /MLX · 2\.0/);
  assert.doesNotMatch(result, /private|Chrome|Electron|Hyprland|1004/);
});
test("Ignore foreign users, non-DRM files, non-Apple drivers, invalid units and unmatched clients", async () => {
  const state = (n) => ({
    1001: { name: "chrome", files: { 1: data(1, n) }, uid: 102 },
    1002: { name: "electron", files: { 1: data(2, n) }, otherDevice: true },
    1003: {
      name: "Hyprland",
      files: {
        1: data(3, n).replace("asahi", "i915"),
        2: data(6, n).replaceAll(" ns", " seconds"),
        3: data(n + 10, n),
      },
    },
    1004: { name: "other", files: { 1: data(7, n) }, error: true },
  });
  const { sample, reads } = lab(state(0), state(1));
  assert.match(await sample(), /No comparable.*Some entries/);
  assert.ok(
    !reads.some((path) => path.includes("1001") || path.includes("1002")),
  );
});
test("Regressing counters do not become negative, independent device counters stay separate", async () => {
  const pair = (a, b) => ({
    123: {
      name: "Hyprland",
      files: { 1: data(4, a), 2: data(4, b) + "drm-pdev: 0000:01:00.0\n" },
    },
  });
  assert.match(
    await lab(pair(4000000, 0), pair(0, 2000000)).sample(),
    /Hyprland · 2\.0/,
  );
  assert.match(
    await lab(pair(300, 400), pair(0, 0)).sample(),
    /No GPU engine time increased/,
  );
});
test("Cancellation aborts without extra reads, failures return safe messages", async () => {
  const controller = new AbortController();
  const l = lab({}, {}, () => controller.abort());
  await assert.rejects(l.sample(controller.signal), { name: "AbortError" });
  await assert.rejects(l.sample(controller.signal), { name: "AbortError" });
  const unavailable = createSampler({
    io: {
      readdirSync() {
        throw Error("private path");
      },
    },
  });
  assert.match(await unavailable(), /statistics are unavailable/);
});
