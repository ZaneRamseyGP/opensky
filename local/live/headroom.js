"use strict";
const { sample } = require("./gpu");

// Check Apple CPU temperatures during video pacing and before optional
// local model preparation. Use this kernel's upper passive trip.
// No subscriptions, background jobs, fan writes or power profile changes.
function cpuMargin(io = require("node:fs")) {
  const root = "/sys/class/thermal";
  let zones;
  function read(zone, key) {
    return io.readFileSync(root + "/" + zone + "/" + key, "utf8").trim();
  }
  return () => {
    if (!zones) {
      zones = [];
      try {
        for (const zone of io.readdirSync(root)) {
          if (!/^thermal_zone[0-9]+$/.test(zone)) continue;
          try {
            if (
              !/^cpu-[ep]\d+-thermal$/.test(read(zone, "type")) ||
              read(zone, "trip_point_1_type") !== "passive"
            )
              continue;
            const upper = Number(read(zone, "trip_point_1_temp"));
            if (Number.isFinite(upper) && upper >= 90000 && upper <= 120000)
              zones.push({ zone, upper });
          } catch {}
        }
      } catch {}
    }
    let margin = Infinity;
    for (const { zone, upper } of zones) {
      try {
        const temp = Number(read(zone, "temp"));
        if (Number.isFinite(temp) && temp > 0 && temp < 150000)
          margin = Math.min(margin, (upper - temp) / 1000);
      } catch {}
    }
    return Number.isFinite(margin) ? margin : null;
  };
}

// Compare time *per engine*. Rendering and computation overlap; the DRM
// counters are not a single GPU-wide percent or a measure of reserved cores.
function otherLoad(begin, end) {
  const ms = end?.at - begin?.at;
  if (!Number.isFinite(ms) || ms < 100 || ms > 90000) return null;
  let peak = 0,
    seen = false;
  for (const [key, b] of end.clients) {
    const a = begin.clients.get(key);
    if (!a || a.owner !== b.owner || b.owner === "LFM3 video · llama.cpp")
      continue;
    for (let i = 0; i < b.values.length; i++) {
      const from = a.values[i],
        to = b.values[i];
      if (from == null || to == null || to < from) continue;
      seen = true;
      peak = Math.max(peak, Number(to - from) / (ms * 1e6));
    }
  }
  return seen ? Math.min(1, peak) : null;
}

// A new video worker can spend most of its first request initializing
// pipelines. Compare only that worker's stable DRM client counters. Never
// infer zero compute from a missing, partial, shared or reset observation.
function coldCompute(a, b) {
  if (
    !a?.clients?.size ||
    !b?.clients ||
    a.partial ||
    b.partial ||
    a.clients.size !== b.clients.size
  )
    return null;
  let ns = 0n;
  for (const [key, begin] of a.clients) {
    const end = b.clients.get(key);
    if (
      begin.owner !== "LFM3 video · llama.cpp" ||
      end?.owner !== begin.owner ||
      begin.values[0] == null ||
      end.values[0] == null ||
      end.values[0] < begin.values[0]
    )
      return null;
    ns += end.values[0] - begin.values[0];
  }
  return ns > 0n ? Number(ns) / 1e6 : null;
}
// These are target fractions of elapsed time spent in automatic inference,
// not allocations of GPU time. A long result must not stall the next user turn.
const UNKNOWN = 0.5;
const POLL_MS = 1000;
const MAX_GAP_MS = 30000;
class VideoPace {
  constructor({
    now = () => performance.now(),
    snapshot = sample.snapshot,
    videoSnapshot = sample.video,
    thermal = () => null,
  } = {}) {
    this.now = now;
    this.snapshot = snapshot;
    this.videoSnapshot = videoSnapshot;
    this.thermal = thermal;
    this.heatGap = 0;
    this.measured = new WeakSet();
    this.nextPoll = -Infinity;
    this.sampling = false;
    this.cachedShare = UNKNOWN;
    this.epoch = 0;
    this.reset();
  }
  reset() {
    // A new direction takes effect immediately. Keep the poll deadline even
    // across resets so repeated steering cannot force extra descriptor scans.
    this.due = 0;
    this.reading = null;
    this.share = UNKNOWN;
    this.epoch++;
  }
  remaining() {
    return Math.max(0, Math.ceil(this.due - this.now()));
  }
  async before(models, signal) {
    const worker = models.video?.running?.proc;
    if (!worker || signal?.aborted || this.measured.has(worker)) return;
    this.measured.add(worker);
    const epoch = this.epoch;
    try {
      const begin = await this.videoSnapshot(signal, models);
      if (begin && this.epoch === epoch && !signal?.aborted)
        return { begin, worker, epoch };
    } catch {}
  }
  async finish(models, start, signal, cold) {
    if (signal?.aborted) return;
    const epoch = this.epoch;
    const end = this.now();
    let elapsed = Math.max(0, end - start);
    if (
      cold &&
      cold.epoch === epoch &&
      elapsed >= 1000 &&
      models.video?.running?.proc === cold.worker
    ) {
      try {
        const after = await this.videoSnapshot(signal, models);
        if (models.video?.running?.proc === cold.worker) {
          const compute = coldCompute(cold.begin, after);
          if (compute !== null) elapsed = Math.min(elapsed, compute);
        }
      } catch {}
      if (epoch !== this.epoch || signal?.aborted) return;
    }
    if (end >= this.nextPoll && !this.sampling) {
      this.sampling = true;
      this.nextPoll = end + POLL_MS;
      this.heatGap = 0;
      try {
        const margin = this.thermal();
        if (Number.isFinite(margin))
          this.heatGap = margin <= 5 ? 3500 : margin <= 10 ? 1200 : 0;
      } catch {}
      try {
        const latest = await this.snapshot(signal, models);
        if (epoch !== this.epoch || signal?.aborted) return;
        const busy = otherLoad(this.reading, latest);
        const partial = latest?.partial || this.reading?.partial;
        // Retain strong evidence of contention even if some clients vanished.
        this.cachedShare =
          busy >= 0.55
            ? 0.3
            : partial || busy >= 0.25
              ? 0.45
              : busy == null
                ? UNKNOWN
                : 0.65;
        this.reading = latest ?? null;
      } catch {
        if (epoch !== this.epoch || signal?.aborted) return;
        this.reading = null;
        this.cachedShare = UNKNOWN;
      } finally {
        this.sampling = false;
      }
    }
    // The local text queue is cheap to check on every frame. Do not cache
    // that temporary limit once a competing text request finishes.
    this.share = models.reason?.running?.jobs?.size ? 0.3 : this.cachedShare;
    const gap = (elapsed * (1 - this.share)) / this.share;
    this.due = end + Math.max(80, this.heatGap, Math.min(MAX_GAP_MS, gap));
  }
}
module.exports = { VideoPace, otherLoad, cpuMargin };
