"use strict";
// One explicit request, two snapshots. No timer survives the request.
// Kernel ABI: https://docs.kernel.org/gpu/drm-usage-stats.html
const fs = require("node:fs");
const {
  setTimeout: delay,
  setImmediate: yieldTurn,
} = require("node:timers/promises");
const engines = ["compute", "vertex", "fragment"];
const other = "Other or shared";
function group(comm) {
  if (/^(?:mlx_lm\.server|mlx_lm|mlx-server|omlx|mlx-omarchy)$/.test(comm))
    return "MLX";
  if (/^python(?:3(?:\.\d{1,2})?)?$/.test(comm))
    return "Python (backend unknown)";
  if (comm === "llama-server") return "llama.cpp";
  if (comm === "electron" || comm === "Electron") return "Electron";
  if (comm === "chrome" || comm === "google-chrome") return "Chrome";
  if (comm === "chromium") return "Chromium";
  if (comm === "Hyprland") return "Hyprland";
  if (comm === "Xwayland") return "Xwayland";
  return other;
}
function counters(text) {
  if (!/^drm-driver:\s*(?:asahi|aurora)[ \t]*$/m.test(text)) return;
  const id = text.match(/^drm-client-id:[ \t]*(\d{1,20})[ \t]*$/m)?.[1];
  if (!id) return;
  const device =
    text.match(/^drm-pdev:[ \t]*([a-fA-F0-9:.]+)[ \t]*$/m)?.[1] || "";
  const values = engines.map((name) => {
    const raw = text.match(
      new RegExp(
        "^drm-engine-" + name + ":[ \\t]*(\\d{1,20})[ \\t]+ns[ \\t]*$",
        "m",
      ),
    )?.[1];
    return raw === undefined ? null : BigInt(raw);
  });
  if (!values.every((x) => x === null))
    return { key: device + ":" + id, values };
}
function add(clients, info, owner) {
  const previous = clients.get(info.key);
  if (!previous) {
    clients.set(info.key, { owner, values: info.values });
    return;
  }
  if (previous.owner !== owner) previous.owner = other;
  // Duplicated FDs share one set of counters. Keep the largest observation
  // per engine; temporary regressions are permitted by the kernel.
  info.values.forEach((v, i) => {
    if (v !== null && (previous.values[i] === null || v > previous.values[i]))
      previous.values[i] = v;
  });
}
function render(first, second, elapsed) {
  const groups = new Map();
  for (const [key, b] of second.clients) {
    const a = first.clients.get(key);
    if (!a) continue;
    const label = a.owner === b.owner ? a.owner : other;
    for (const [i, end] of b.values.entries()) {
      const start = a.values[i];
      if (end === null || start === null) continue;
      const row = groups.get(label) || [null, null, null];
      row[i] = (row[i] ?? 0n) + (end > start ? end - start : 0n);
      groups.set(label, row);
    }
  }
  const partial =
    first.partial || second.partial
      ? " Some entries could not be checked."
      : "";
  if (!groups.size)
    return (
      "No comparable Apple GPU engine counters were visible for your apps." +
      partial
    );
  const active = [...groups].filter(([, row]) => row.some((x) => x > 0n));
  if (!active.length)
    return (
      "No GPU engine time increased for the visible clients in " +
      elapsed +
      " ms." +
      partial
    );
  const ms = (ns) =>
    ns === null
      ? "—"
      : ns === 0n
        ? "0"
        : ns < 100000n
          ? "<0.1"
          : (Number(ns) / 1e6).toFixed(1);
  // Sort by the largest individual engine, never by a sum of overlapping times.
  const peak = (row) => Math.max(...row.map(Number));
  active.sort((a, b) => peak(b[1]) - peak(a[1]));
  return [
    "Apple GPU over ~" + elapsed + " ms · compute / vertex / fragment (ms)",
    ...active.map(([name, row]) => name + " · " + row.map(ms).join(" / ")),
    "Engine times overlap. Only readable clients in both samples are included." +
      partial,
  ].join("\n");
}
function createSampler({
  io = fs,
  uid = process.getuid(),
  wait = delay,
  now = () => performance.now(),
} = {}) {
  async function snapshot(signal, models, videoOnly = false) {
    const clients = new Map();
    let partial = false,
      checked = 0;
    const begin = now();
    const buf = Buffer.alloc(4096);
    function read(file) {
      const fd = io.openSync(
        file,
        fs.constants.O_RDONLY |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK,
      );
      try {
        return buf.toString("utf8", 0, io.readSync(fd, buf, 0, buf.length, 0));
      } finally {
        io.closeSync(fd);
      }
    }
    function unavailable(e) {
      // Descriptors and short-lived clients commonly vanish during sampling.
      if (!["ENOENT", "ESRCH", "EBADF"].includes(e.code)) partial = true;
    }
    let pids;
    if (videoOnly) {
      const proc = models?.video?.running?.proc;
      if (
        !Number.isSafeInteger(proc?.pid) ||
        proc.pid <= 0 ||
        proc.killed ||
        proc.exitCode !== null ||
        proc.signalCode !== null
      )
        return null;
      pids = [String(proc.pid)];
    } else {
      pids = io.readdirSync("/proc").filter((s) => /^\d+$/.test(s));
    }
    for (const pid of pids) {
      signal?.throwIfAborted();
      if (checked >= 65536 || now() - begin > 600) {
        partial = true;
        break;
      }
      const path = "/proc/" + pid;
      let list, owner;
      try {
        if (io.statSync(path).uid !== uid) continue;
        list = io.readdirSync(path + "/fd");
      } catch (e) {
        unavailable(e);
        continue;
      }
      for (const fd of list) {
        if (!/^\d+$/.test(fd)) continue;
        if (++checked > 65536) {
          partial = true;
          break;
        }
        if (checked % 256 === 0) {
          await yieldTurn(undefined, { signal });
          if (now() - begin > 600) {
            partial = true;
            break;
          }
        }
        try {
          // Inspect metadata, not symlink targets or file contents. Linux
          // assigns character major 226 to DRM nodes.
          const st = io.statSync(path + "/fd/" + fd);
          if (
            !st.isCharacterDevice() ||
            Math.floor(st.rdev / 256) % 4096 !== 226
          )
            continue;
          if (io.statSync(path).uid !== uid) break;
          const info = counters(read(path + "/fdinfo/" + fd));
          if (!info) continue;
          if (!owner) {
            try {
              owner = group(read(path + "/comm").replace(/\n$/, ""));
              const matches = (key) => {
                const worker = models?.[key]?.running?.proc;
                return (
                  worker?.pid === Number(pid) &&
                  worker.exitCode === null &&
                  worker.signalCode === null &&
                  !worker.killed
                );
              };
              if (matches("reason")) owner = "Qwen 35B · MLX";
              if (matches("video")) owner = "LFM3 video · llama.cpp";
            } catch {
              owner = other;
            }
          }
          add(clients, info, owner);
        } catch (e) {
          unavailable(e);
        }
      }
    }
    return { clients, partial, at: (begin + now()) / 2 };
  }
  async function sample(signal, models) {
    signal?.throwIfAborted();
    try {
      const first = await snapshot(signal, models);
      await wait(750, undefined, { signal });
      signal?.throwIfAborted();
      const second = await snapshot(signal, models);
      signal?.throwIfAborted();
      return render(first, second, Math.round(second.at - first.at));
    } catch {
      signal?.throwIfAborted();
      return "Apple GPU client statistics are unavailable in this session.";
    }
  }
  return Object.assign(sample, {
    snapshot,
    video: (signal, models) => snapshot(signal, models, true),
  });
}
module.exports = { sample: createSampler(), createSampler };
