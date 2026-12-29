"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const { VideoPace, otherLoad } = require("../live/headroom");
const sample = (at, units, owner = "Other or shared") => ({
  at,
  clients: new Map([
    ["a", { owner, values: [BigInt(units) * 1000000n, 0n, null] }],
  ]),
});
test("external GPU activity adjusts pacing without counting the video worker itself", () => {
  assert.equal(otherLoad(sample(0, 0), sample(1000, 500)), 0.5);
  assert.equal(
    otherLoad(
      sample(0, 10, "LFM3 video · llama.cpp"),
      sample(1000, 901, "LFM3 video · llama.cpp"),
    ),
    null,
  );
  assert.equal(otherLoad(sample(0, 0), sample(0, 10)), null);
  assert.equal(otherLoad(sample(0, 4), sample(300, 2)), 0);
  assert.equal(otherLoad(undefined, sample(100, 0)), null);
});
test("first frame has no wait, automated frames yield to other work, resets cancel debt", async () => {
  let t = 0,
    s,
    reads = 0;
  const p = new VideoPace({
    now: () => t,
    snapshot: async () => {
      reads++;
      return s;
    },
  });
  const sig = new AbortController().signal;
  assert.equal(p.remaining(), 0);
  assert.equal(reads, 0);
  t = 1500;
  s = sample(t, 0);
  await p.finish({}, 500, sig);
  assert.equal(p.remaining(), 1000);
  t = 2500;
  assert.equal(p.remaining(), 0);
  t = 3000;
  s = sample(t, 880);
  await p.finish({}, 2200, sig);
  assert.equal(p.remaining(), 1867);
  t = 5000;
  s = sample(t, 930);
  await p.finish(
    { reason: { running: { jobs: new Map([["a", 1]]) } } },
    4000,
    sig,
  );
  assert.equal(p.remaining(), 2334);
  p.reset();
  assert.equal(p.remaining(), 0);
  assert.equal(p.reading, null);
});
test("revoked and failed snapshots never pin video or leave a background sampler", async () => {
  let resolve;
  const timer = new VideoPace({
    now: () => 1500,
    snapshot: () => new Promise((r) => (resolve = r)),
  });
  const ctrl = new AbortController();
  const request = timer.finish({}, 0, ctrl.signal);
  timer.reset();
  ctrl.abort();
  resolve(sample(1500, 90));
  await request;
  assert.equal(timer.remaining(), 0);
  const p = new VideoPace({
    now: () => 1500,
    snapshot: async () => {
      throw Error();
    },
  });
  await p.finish({}, 0, new AbortController().signal);
  assert.ok(p.remaining() > 0);
});
test("descriptor scans are throttled across steering and failures, and the last estimate is reused", async () => {
  let t = 1000,
    reads = 0;
  const p = new VideoPace({
    now: () => t,
    snapshot: async () => {
      reads++;
      if (reads === 3) throw Error();
      return sample(t, reads === 1 ? 0 : 750);
    },
  });
  const sig = new AbortController().signal;
  await p.finish({}, 900, sig);
  assert.equal(p.share, 0.5);
  t = 1500;
  await p.finish(
    { reason: { running: { jobs: new Map([["x", 1]]) } } },
    1400,
    sig,
  );
  assert.equal(p.share, 0.3);
  t = 1900;
  await p.finish({}, 1800, sig);
  assert.equal(p.share, 0.5);
  assert.equal(reads, 1);
  t = 2000;
  await p.finish({}, 1900, sig);
  assert.equal(p.share, 0.3);
  assert.equal(reads, 2);
  p.reset();
  assert.equal(p.remaining(), 0);
  t = 2400;
  await p.finish({}, 2300, sig);
  assert.equal(reads, 2);
  assert.equal(p.share, 0.3);
  t = 3000;
  await p.finish({}, 2900, sig);
  assert.equal(reads, 3);
  assert.equal(p.share, 0.5);
  t = 3500;
  await p.finish({}, 3400, sig);
  assert.equal(reads, 3);
  assert.equal(p.share, 0.5);
});
test("partial, unavailable and busy observations stay conservative", async () => {
  let t = 0,
    s;
  const p = new VideoPace({ now: () => t, snapshot: async () => s });
  for (const [units, partial, share] of [
    [0, false, 0.5],
    [1, true, 0.45],
    [2, false, 0.45],
    [3, false, 0.65],
    [320, false, 0.45],
    [960, true, 0.3],
  ]) {
    t += 1000;
    s = { ...sample(t, units), partial };
    await p.finish({}, t - 100);
    assert.equal(p.share, share);
  }
});
test("long responses respect the target until the explicit 30 second ceiling", async () => {
  for (const [load, share] of [
    [10, 0.65],
    [35, 0.45],
    [85, 0.3],
  ]) {
    let t = 1000;
    const p = new VideoPace({
      now: () => t,
      snapshot: async () => sample(t, Math.round(((t - 1000) * load) / 100)),
    });
    await p.finish({}, 900);
    for (const elapsed of [7000, 10000, 12000]) {
      t += p.remaining() + elapsed;
      await p.finish({}, t - elapsed);
      assert.equal(p.share, share);
      assert.ok(elapsed / (p.remaining() + elapsed) <= share);
      assert.ok(
        p.remaining() <= Math.ceil((elapsed * (1 - share)) / share) + 1,
      );
    }
    t += p.remaining() + 60000;
    await p.finish({}, t - 60000);
    assert.equal(p.remaining(), 30000);
    p.reset();
    assert.equal(p.remaining(), 0);
  }
});
test("a late sample cannot override a new direction or cause concurrent scans", async () => {
  let t = 0,
    release,
    scans = 0;
  const p = new VideoPace({
    now: () => t,
    snapshot: () => {
      scans++;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  const pending = p.finish({}, 0);
  p.reset();
  t = 1100;
  await p.finish({}, 1000);
  assert.equal(scans, 1);
  assert.equal(p.remaining(), 100);
  release(sample(0, 0));
  await pending;
  assert.equal(p.reading, null);
  assert.equal(p.remaining(), 100);
  const controller = new AbortController();
  controller.abort();
  await p.finish({}, 0, controller.signal);
  assert.equal(scans, 1);
});

test("the first slow inference uses its own GPU time and keeps the full idle gap when counters are unreliable", async () => {
  const owner = "LFM3 video · llama.cpp";
  const before = sample(0, 100, owner);
  const sig = new AbortController().signal;
  for (const [end, gap] of [
    [sample(3200, 410, owner), 310],
    [sample(3200, 100, owner), 3200],
    [sample(3200, 50, owner), 3200],
    [sample(3200, 410), 3200],
    [{ ...sample(3200, 410, owner), partial: true }, 3200],
    [null, 3200],
  ]) {
    let reads = 0;
    const worker = {};
    const p = new VideoPace({
      now: () => 3200,
      snapshot: async () => null,
      videoSnapshot: async () => (++reads === 1 ? before : end),
    });
    const models = { video: { running: { proc: worker } } };
    const initial = await p.before(models, sig);
    await p.finish(models, 0, sig, initial);
    assert.equal(p.remaining(), gap);
    assert.equal(reads, 2);
    p.reset();
    assert.equal(await p.before(models, sig), undefined);
    assert.equal(reads, 2);
    await p.finish(models, 0, sig);
    assert.equal(p.remaining(), 3200);
  }
});
test("a cold reading is discarded on worker replacement, interruption or unreadable counters", async () => {
  for (const kind of ["replace", "pause", "error", "missing"]) {
    const controller = new AbortController();
    let reads = 0;
    const models = { video: { running: { proc: {} } } };
    const p = new VideoPace({
      now: () => 3100,
      snapshot: async () => null,
      videoSnapshot: async () => {
        if (kind === "missing") return null;
        if (++reads === 2) {
          if (kind === "error") throw Error();
          if (kind === "pause") {
            p.reset();
            controller.abort();
          }
        }
        return sample(1500 * reads, 100 * reads, "LFM3 video · llama.cpp");
      },
    });
    const cold = await p.before(models, controller.signal);
    if (kind === "replace") models.video.running.proc = {};
    await p.finish(models, 0, controller.signal, cold);
    assert.equal(p.remaining(), kind === "pause" ? 0 : 3100);
  }
});
test("a dedicated video snapshot looks only at the live worker's DRM metadata", async () => {
  const { createSampler } = require("../live/gpu");
  const seen = [];
  const io = {
    readdirSync(path) {
      seen.push(path);
      return [];
    },
    statSync() {
      return { uid: 14 };
    },
  };
  const snapshot = createSampler({ io, uid: 14 }).video;
  const proc = { pid: 42, exitCode: null, signalCode: null, killed: false };
  const models = { video: { running: { proc } } };
  await snapshot(undefined, {});
  for (const pid of [null, -1, 0, NaN, "42", Infinity, 4.5]) {
    await snapshot(undefined, {
      video: { running: { proc: { ...proc, pid } } },
    });
  }
  proc.killed = true;
  await snapshot(undefined, models);
  assert.deepEqual(seen, []);
  proc.killed = false;
  await snapshot(undefined, models);
  assert.deepEqual(seen, ["/proc/42/fd"]);
});

test("only Apple CPU zones with a known high passive trip inform automatic playback", () => {
  const { cpuMargin } = require("../live/headroom");
  const entries = {
    "thermal_zone0/type": "macsmc-battery",
    "thermal_zone0/temp": 116000,
    "thermal_zone1/type": "cpu-p12-thermal",
    "thermal_zone1/trip_point_1_type": "passive",
    "thermal_zone1/trip_point_1_temp": 105000,
    "thermal_zone1/temp": 96000,
    "thermal_zone2/type": "cpu-e0-thermal",
    "thermal_zone2/trip_point_1_type": "passive",
    "thermal_zone2/trip_point_1_temp": 105000,
    "thermal_zone2/temp": 98000,
    "thermal_zone3/type": "cpu-p03-thermal",
    "thermal_zone3/trip_point_1_type": "critical",
    "thermal_zone3/trip_point_1_temp": 100000,
    "thermal_zone3/temp": 110000,
  };
  let scans = 0;
  const io = {
    readdirSync(p) {
      assert.equal(p, "/sys/class/thermal");
      scans++;
      return [
        "thermal_zone0",
        "thermal_zone1",
        "thermal_zone2",
        "thermal_zone3",
        "device",
      ];
    },
    readFileSync(p) {
      const key = p.replace("/sys/class/thermal/", "");
      if (!(key in entries)) throw Error();
      return entries[key] + "\n";
    },
  };
  const read = cpuMargin(io);
  assert.equal(scans, 0);
  assert.equal(read(), 7);
  entries["thermal_zone2/temp"] = 82000;
  assert.equal(read(), 9);
  entries["thermal_zone1/temp"] = "unknown";
  assert.equal(read(), 23);
  delete entries["thermal_zone2/temp"];
  assert.equal(read(), null);
  assert.equal(scans, 1);
  assert.equal(cpuMargin({})(), null);
});
test("hot sensors add breathing room only after an automatic inference and release it after cooling", async () => {
  let t = 1200,
    margin = 4,
    reads = 0;
  const p = new VideoPace({
    now: () => t,
    snapshot: async () => null,
    thermal: () => {
      reads++;
      return margin;
    },
  });
  assert.equal(p.remaining(), 0);
  assert.equal(reads, 0);
  await p.finish({}, 1100);
  assert.equal(p.remaining(), 3500);
  p.reset();
  assert.equal(p.remaining(), 0);
  t += 400;
  await p.finish({}, t - 100);
  assert.equal(p.remaining(), 3500);
  assert.equal(reads, 1);
  t += 1100;
  margin = 9;
  await p.finish({}, t - 100);
  assert.equal(p.remaining(), 1200);
  t += 1500;
  margin = 22;
  await p.finish({}, t - 100);
  assert.equal(p.remaining(), 100);
  t += 1600;
  margin = 0;
  await p.finish({}, t - 4000);
  assert.ok(p.remaining() >= 4000);
  t += 1600;
  margin = null;
  await p.finish({}, t - 100);
  assert.equal(p.remaining(), 100);
  p.thermal = () => {
    throw Error();
  };
  t += 1100;
  await p.finish({}, t - 200);
  assert.equal(p.remaining(), 200);
});

test("local decision preparation is bounded and yields to RAM, thermal and other workloads", () => {
  const { Models } = require("../live/models");
  const models = new Models();
  let prepared = 0,
    dropped = 0;
  models.semantic = null;
  models.decision.prepare = () => {
    prepared++;
    return () => dropped++;
  };
  models.videoPace.thermal = () => 22;
  models.prepareDecision("unexpected input", () => 21, 0);
  models.prepareDecision(true, () => 7, 0);
  for (const [at, margin] of [
    [20000, null],
    [40000, 14],
    [60000, NaN],
  ]) {
    models.videoPace.thermal = () => margin;
    models.prepareDecision(true, () => 32, at);
  }
  models.videoPace.thermal = () => 22;
  models.video.running = {};
  models.prepareDecision(true, () => 32, 80000);
  models.video.running = null;
  models.reason.running = { jobs: new Set([1]) };
  models.prepareDecision(true, () => 32, 80000);
  models.reason.running = null;
  models.decision.state = {};
  models.prepareDecision(true, () => 32, 80000);
  models.decision.state = null;
  assert.equal(prepared, 0);
  models.prepareDecision(true, () => 32, 80000);
  assert.equal(prepared, 1);
  models.prepareDecision(false);
  models.prepareDecision(false);
  assert.equal(dropped, 1);
  models.prepareDecision(true, () => 32, 99999);
  assert.equal(prepared, 1);
  models.prepareDecision(true, () => 32, 100000);
  assert.equal(prepared, 2);
  models.prepareDecision(false);
  assert.equal(dropped, 2);
  let tiny = 0,
    stopped = 0;
  models.semantic = {
    state: null,
    prepare() {
      tiny++;
      return () => stopped++;
    },
  };
  models.prepareDecision(true, () => 32, 120000);
  models.prepareDecision(true, () => 32, 120004);
  models.prepareDecision(false);
  assert.deepEqual([tiny, stopped, prepared], [1, 1, 2]);
  models.prepareDecision("navigation", () => 32, 140000);
  models.prepareDecision(false);
  assert.deepEqual([tiny, stopped, prepared, dropped], [1, 1, 3, 3]);
});
