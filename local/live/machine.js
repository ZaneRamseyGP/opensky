"use strict";
// Read-only diagnostics and single, explicit settings proposals. The caller
// must get approval for the exact proposal before calling change().
const fs = require("node:fs");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const exec = promisify(execFile);
const topics = Object.freeze([
  "defaults",
  "windows",
  "system",
  "display",
  "battery",
  "audio",
  "theme",
  "workspaces",
]);
const base = "/usr/share/omarchy";
const panel = "/sys/class/backlight/apple-panel-bl/";
const battery = "/sys/class/power_supply/macsmc-battery/";
const workspaceCommands = Array.from(
  { length: 10 },
  (_, i) => 'hl.dsp.focus({ workspace = "' + (i + 1) + '" })',
);
const classNames = new Map(
  "Google-chrome Google-chrome-stable Chromium Firefox foot Alacritty kitty com.mitchellh.ghostty Ghostty Nautilus org.gnome.Nautilus Thunar Folio Nemo Claude com.anthropic.Claude claude-desktop Hermes hermes-desktop ChatGPT Codex code Codium dev.zed.Zed Plain Obsidian Spotify Slack Omacalc Opensky Thunderbird mpv vlc Zoom Signal Discord"
    .split(" ")
    .map((s) => [s.toLowerCase(), s]),
);
const friendly = (s) =>
  s
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function read(file) {
  try {
    if (fs.statSync(file).size <= 65536)
      return fs.readFileSync(file, "utf8").replace(/\0/g, "").trim();
  } catch {}
  return "";
}
async function run(command, args, signal) {
  const { stdout } = await exec("/usr/bin/" + command, args, {
    signal,
    timeout: command === "omarchy-theme-set" ? 30000 : 2600,
    maxBuffer: 4194304,
    env: {
      ...process.env,
      LC_ALL: "C",
      PATH: "/usr/bin:" + base + "/bin",
      OMARCHY_PATH: base,
      OMARCHY_PACKAGED_THEMES_PATH: base + "/themes",
    },
  });
  return stdout.trim();
}
function ensure(ok) {
  if (!ok) throw new Error("Unavailable");
}
function createMachine({
  home = os.homedir(),
  readFile = read,
  exists = fs.existsSync,
  folders = (dir) =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name),
  disk = fs.statfsSync,
  ram = os.totalmem,
  clock = () => new Date(),
  arch = os.arch,
  command = run,
  pause = sleep,
} = {}) {
  const current = () =>
    readFile(home + "/.local/state/omarchy/current/theme.name");
  // A stock switch can run user hooks or install editor extensions. Leave
  // such setups, user overlays and hardware-specific themes to Omarchy.
  function stock() {
    try {
      const cfg = home + "/.config/omarchy/";
      if (
        ["hooks/theme-set", "hooks/theme-set.d"].some((p) => exists(cfg + p)) ||
        ["code", "code-insiders", "cursor", "codium"].some((p) =>
          exists("/usr/bin/" + p),
        )
      )
        return [];
      const list = folders(base + "/themes").filter(
        (s) =>
          s.length <= 48 &&
          slug.test(s) &&
          !exists(cfg + "themes/" + s) &&
          !exists(base + "/themes/" + s + "/hardware"),
      );
      return list.includes(current()) ? list : [];
    } catch {
      return [];
    }
  }
  function proposal(kind, value) {
    const percent = Number.isInteger(value) && value <= 100;
    let label;
    switch (kind) {
      case "volume":
        if (percent && value >= 0)
          label = "Set output volume to " + value + "%";
        break;
      case "brightness":
        if (percent && value >= 10)
          label = "Set built-in display brightness to " + value + "%";
        break;
      case "mute":
        if (typeof value === "boolean")
          label = (value ? "Mute" : "Unmute") + " the current audio output";
        break;
      case "workspace":
        if (Number.isInteger(value) && value >= 1 && value <= 10)
          label = "Switch to workspace " + value;
        break;
      case "theme":
        if (stock().includes(value))
          label =
            "Apply Omarchy theme " + friendly(value) + " to desktop and apps";
        break;
    }
    return label ? Object.freeze({ kind, value, label }) : null;
  }
  function request(text) {
    if (
      typeof text !== "string" ||
      text.length > 120 ||
      /[\p{C}\p{Zl}\p{Zp}]/u.test(text)
    )
      return "";
    return text
      .trim()
      .toLowerCase()
      .replace(/ +/g, " ")
      .replace(/^(?:please )?(?:(?:can|could|would) you (?:please )?)?/, "")
      .replace(/[.!?]$/, "")
      .replace(/ please$/, "");
  }
  function parse(text) {
    const s = request(text);
    let m = s.match(
      /^(?:(?:set|change|adjust) )?(?:the |my )?(?:display |screen |speaker |output )?(volume|brightness) (?:to )?(0|[1-9]\d{0,2})(?: ?%| percent)?$/,
    );
    if (m) return proposal(m[1], Number(m[2]));
    m = s.match(
      /^(unmute|mute)(?: (?:the |my )?(?:speakers?|sound|audio|output|volume))?$/,
    );
    if (m) return proposal("mute", m[1] === "mute");
    m = s.match(/^(?:(?:switch|go|move) to |focus )?workspace (10|[1-9])$/);
    if (m) return proposal("workspace", Number(m[1]));
    m = s.match(
      /^(?:(?:set|switch|change) )?(?:the |my )?(?:omarchy )?theme (?:to )?([a-z0-9]+(?:[- ][a-z0-9]+)*)$/,
    );
    if (m) return proposal("theme", m[1].replace(/ /g, "-"));
    return null;
  }
  // Resolve an anchored grammar first. Unrelated input must never read the
  // hardware or start a process, even when relative() is called directly.
  function direction(text) {
    const s = request(text);
    const workspace = s.replace(
      /^(?:(?:take me|switch|go|move) to |focus )?(?:the )?/,
      "",
    );
    const next =
      workspace.match(
        /^(next|previous|prior|left|right) (?:workspace|desktop)$/,
      ) ||
      workspace.match(
        /^(?:workspace|desktop) (?:(?:on|to) the )?(left|right)$/,
      );
    if (next)
      return {
        kind: "workspace",
        delta: ["right", "next"].includes(next[1]) ? 1 : -1,
      };
    const amount =
      s.match(/ (?:by )?([1-9]\d?|100)(?: ?%| percent(?:age points?)?)?$/) ||
      s.match(/ (?:a little(?: bit)?|a bit|slightly)$/);
    const action = amount ? s.slice(0, -amount[0].length) : s;
    const number = Number(amount?.[1] ?? 5);
    const match =
      action.match(
        /^(?:turn )?(?:the |my )?((?:(?:output|speaker) )?volume|(?:(?:display|screen) )?brightness) (up|down)$/,
      ) ||
      action.match(
        /^(increase|decrease|raise|lower|turn up|turn down) (?:the |my )?((?:(?:output|speaker) )?volume|(?:(?:display|screen) )?brightness)$/,
      );
    if (match) {
      const kind = action.includes("volume") ? "volume" : "brightness";
      return {
        kind,
        delta: /\b(?:increase|raise|up)\b/.test(action) ? number : -number,
      };
    }
    // Of nothing in particular: the sound. see-route.js has looked whether a
    // window in front is meant.
    const it = action.match(/^(?:turn (?:it|that|this|the (?:sound|music|audio)) (up|down)|(?:make (?:it|that|this) )?(louder|quieter|softer))$/);
    if (it) return { kind: "volume", delta: ["up", "louder"].includes(it[1] ?? it[2]) ? Math.max(number, amount ? 0 : 10) : -Math.max(number, amount ? 0 : 10) };
    if (!amount) {
      const gentle = s.match(
        /^(?:make )?(?:my |the )?(screen|display|volume|sound|audio) (?:a little |a bit |slightly )?(brighter|dimmer|louder|quieter)$/,
      );
      if (gentle) {
        const screen = ["screen", "display"].includes(gentle[1]);
        if (screen !== ["brighter", "dimmer"].includes(gentle[2])) return null;
        return {
          kind: screen ? "brightness" : "volume",
          delta: ["brighter", "louder"].includes(gentle[2]) ? 5 : -5,
        };
      }
    }
    return null;
  }
  const isRelative = (text) => !!direction(text);
  const baselines = new WeakMap();
  // Prior raw values remain private. A restore only exists for the exact
  // reviewed object and the device state verified after the first change.
  const restores = new WeakMap();
  function workspaceState(w) {
    ensure(Number.isInteger(w?.id));
    return { id: w.id, monitor: w.monitor, monitorID: w.monitorID };
  }
  async function relative(text, signal) {
    const intent = direction(text);
    if (!intent) return null;
    signal?.throwIfAborted();
    const { kind, delta } = intent;
    const { audio, json } = io(signal);
    let before;
    try {
      before =
        kind === "volume"
          ? await audio()
          : kind === "brightness"
            ? panelState()
            : workspaceState(await json("activeworkspace"));
    } catch {
      signal?.throwIfAborted();
      throw new Error(
        "Could not check the current " + kind + ". Check access and try again.",
      );
    }
    signal?.throwIfAborted();
    const old = kind === "workspace" ? before.id : before[kind];
    const target = proposal(kind, old + delta);
    if (!target || (kind === "workspace" && (old < 1 || old > 10)))
      throw new Error(
        {
          workspace:
            "Choose a numbered workspace from 1 to 10. I won't wrap around.",
          volume: "Choose an output volume from 0% to 100%.",
          brightness: "Choose a built-in brightness from 10% to 100%.",
        }[kind],
      );
    const label =
      kind === "workspace"
        ? "Switch from workspace " + old + " to workspace " + target.value
        : "Set " +
          (kind === "volume"
            ? "output volume"
            : "built-in display brightness") +
          " from " +
          old +
          "% to " +
          target.value +
          "%";
    const result = Object.freeze({ ...target, label });
    baselines.set(result, before);
    return result;
  }
  function io(signal) {
    async function call(name, ...args) {
      signal?.throwIfAborted();
      const response = await command(name, args, signal);
      signal?.throwIfAborted();
      return response;
    }
    const json = async (key) => JSON.parse(await call("hyprctl", "-j", key));
    async function audio() {
      const sink = await call("omarchy-audio-output-sink");
      ensure(/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,180}$/.test(sink));
      const line = (await call("pactl", "get-sink-volume", sink)).split(
        "\n",
      )[0];
      const channels = line
        .replace(/^Volume:\s*/, "")
        .split(",")
        .map((c) => {
          const m = c.match(/^\s*[^:]+:\s*(\d+)\s*\//);
          ensure(m && Number(m[1]) <= 2147483647);
          return Number(m[1]);
        });
      const mute = await call("pactl", "get-sink-mute", sink);
      ensure(/^Mute: (yes|no)$/.test(mute));
      const peak = Math.max(...channels);
      return {
        sink,
        channels,
        peak,
        volume: Math.round((100 * peak) / 65536),
        mute: mute === "Mute: yes",
      };
    }
    return { call, json, audio };
  }
  function panelState() {
    const max = readFile(panel + "max_brightness"),
      v = readFile(panel + "brightness");
    ensure(/^\d+$/.test(max) && /^\d+$/.test(v) && +max > 0 && +v <= +max);
    return {
      brightness: Math.round((100 * v) / max),
      max,
      raw: v,
      device: readFile(panel + "device/uevent"),
    };
  }
  const brightness = () => panelState().brightness;
  function describeAudio(a) {
    return (
      "Output volume " +
      a.volume +
      "% (" +
      (a.mute ? "muted" : "unmuted") +
      ")."
    );
  }
  const gib = (bytes) => (bytes / 2 ** 30).toFixed(1);
  function gpuReport() {
    // The render node exposes aggregate device counters. They include other
    // clients such as the compositor, so do not attribute them to inference.
    const root = "/sys/class/drm/renderD128/device/";
    const identity = readFile(root + "uevent");
    const driver = identity.match(
      /^DRIVER=((?:aurora|asahi)(?:-g1[5-7])?)$/m,
    )?.[1];
    if (!driver || !/^OF_COMPATIBLE_\d+=apple,agx-/m.test(identity)) return "";
    const family = identity.match(
      /^OF_COMPATIBLE_\d+=apple,agx-(g\d{2}[a-z])$/m,
    )?.[1];
    const counters = (file) => {
      const fields = new Map();
      for (const line of readFile(root + file).split("\n")) {
        const row = line.match(/^([a-z0-9_]+)\s+(\d{1,16})$/);
        if (row && Number.isSafeInteger(+row[2])) fields.set(row[1], +row[2]);
      }
      return fields;
    };
    const mem = counters("gpu_memory"),
      stats = counters("agx_stats");
    const details = [];
    if (mem.has("user_resident"))
      details.push(gib(mem.get("user_resident")) + " GiB user-resident");
    if (mem.has("user_committed"))
      details.push(gib(mem.get("user_committed")) + " GiB committed");
    if (mem.get("limit") > 0)
      details.push(gib(mem.get("limit")) + " GiB total limit");
    if (mem.get("client_limit") > 0)
      details.push(gib(mem.get("client_limit")) + " GiB per-client limit");
    if (mem.get("refused") > 0)
      details.push(mem.get("refused") + " refusals (cumulative)");
    if (stats.get("requested_frequency_hz") > 0)
      details.push(
        Math.round(stats.get("requested_frequency_hz") / 1e6) +
          " MHz requested",
      );
    if (stats.has("power_mw"))
      details.push((stats.get("power_mw") / 1000).toFixed(2) + " W reported");
    return (
      "Apple AGX" +
      (family ? " " + family.toUpperCase() : "") +
      " GPU (" +
      driver +
      ")" +
      (details.length ? " · " + details.join(", ") : "") +
      "."
    );
  }
  function workers(models) {
    // Only the caller's local service handles. No argv, user paths, process
    // enumeration or network probes. A process can still be loading weights.
    const status = [];
    for (const [key, name] of [
      ["reason", "Qwen3.6-35B-A3B 4-bit (MLX)"],
      ["video", "LFM3-Omni-2B (llama.cpp)"],
    ]) {
      const service = models?.[key];
      if (service?.kind !== key) continue;
      const state = service.running,
        proc = state?.proc;
      const running =
        proc &&
        Number.isSafeInteger(proc.pid) &&
        proc.pid > 0 &&
        proc.exitCode === null &&
        proc.signalCode === null &&
        !proc.killed &&
        !state.abort?.signal.aborted;
      status.push(
        name +
          " " +
          (running ? "running" : state && !proc ? "starting" : "idle"),
      );
    }
    return status.length
      ? "This session’s local workers · " + status.join(", ") + "."
      : "";
  }
  // Three scalar reads for speech. These are intentionally outside topics,
  // the list available to planners and general inventory requests.
  function voiceStatus(topic, signal) {
    signal?.throwIfAborted();
    if (topic === "localTime") {
      const time = clock();
      ensure(time instanceof Date && Number.isFinite(time.getTime()));
      const two = (x) => String(x).padStart(2, "0");
      return (
        "Local time " + two(time.getHours()) + ":" + two(time.getMinutes())
      );
    }
    let available;
    if (topic === "availableRam") {
      const info = readFile("/proc/meminfo");
      const free = /^MemAvailable:\s+(\d{1,13}) kB$/m.exec(info);
      const total = /^MemTotal:\s+(\d{1,13}) kB$/m.exec(info);
      ensure(free && total && +total[1] > 0 && +free[1] <= +total[1]);
      available = 1024n * BigInt(free[1]);
    } else if (topic === "homeSpace") {
      const { bavail, bsize, blocks } = disk(home, { bigint: true });
      ensure(
        [bavail, bsize, blocks].every((n) => typeof n === "bigint") &&
          bsize > 0n &&
          blocks > 0n &&
          bavail >= 0n &&
          bavail <= blocks,
      );
      available = bavail * bsize;
    } else throw Error("Unsupported voice reading.");
    ensure(available <= 2n ** 63n);
    const label =
      topic === "availableRam" ? "Available RAM " : "Home drive available ";
    return label + gib(Number(available)) + " GiB";
  }
  async function inspect(topic, signal, models) {
    signal?.throwIfAborted();
    if (!topics.includes(topic)) throw new Error("Unsupported diagnostic.");
    const { call, json, audio } = io(signal);
    try {
      switch (topic) {
        case "defaults": {
          const known = new Map([
            ["google-chrome.desktop", "Google Chrome"],
            ["chromium.desktop", "Chromium"],
            ["firefox.desktop", "Firefox"],
            ["Gmail.desktop", "Gmail"],
            ["thunderbird.desktop", "Thunderbird"],
            ["org.mozilla.Thunderbird.desktop", "Thunderbird"],
            ["org.mozilla.firefox.desktop", "Firefox"],
          ]);
          async function resolve(key) {
            let id = await call(
              "xdg-mime",
              "query",
              "default",
              "x-scheme-handler/" + key,
            );
            if (key === "https" && id === "omarchy-browser.desktop")
              id = await call("omarchy-cmd-default-browser");
            return known.get(id) || "unrecognized or unset";
          }
          return (
            "Default browser (HTTPS) " +
            (await resolve("https")) +
            ". Email (mailto) " +
            (await resolve("mailto")) +
            "."
          );
        }
        case "windows": {
          const counts = new Map();
          for (const w of await json("clients")) {
            if (!w.mapped || w.hidden) continue;
            // PWA classes can include URLs, account names and profile IDs.
            const name =
              classNames.get(String(w.class).toLowerCase()) || "Other";
            counts.set(name, (counts.get(name) || 0) + 1);
          }
          return counts.size
            ? "Mapped windows: " +
                Array.from(counts, ([name, n]) => name + " × " + n).join(", ") +
                "."
            : "No mapped windows.";
        }
        case "system": {
          const model =
            readFile("/proc/device-tree/model") ||
            readFile("/sys/class/dmi/id/product_name");
          const info = disk(home);
          const available = readFile("/proc/meminfo").match(
            /^MemAvailable:\s+(\d{1,12}) kB$/m,
          )?.[1];
          const total = ram();
          const baseInfo =
            (model.replace(/[^A-Za-z0-9 ,()._-]/g, "").slice(0, 65) ||
              "Computer") +
            " (" +
            arch() +
            "). " +
            gib(total) +
            " GiB RAM" +
            (available && available * 1024 <= total
              ? " (" + gib(available * 1024) + " GiB available)"
              : "") +
            ". Home disk " +
            gib(info.bavail * info.bsize) +
            " GiB available of " +
            gib(info.blocks * info.bsize) +
            " GiB.";
          return [baseInfo, gpuReport(), workers(models)]
            .filter(Boolean)
            .join("\n");
        }
        case "display": {
          const screens = await json("monitors");
          ensure(Array.isArray(screens) && screens.length);
          let result =
            screens
              .map(({ width, height, scale, refreshRate }) => {
                ensure(
                  [width, height, scale, refreshRate].every(
                    (v) => Number.isFinite(v) && v > 0,
                  ),
                );
                return (
                  width +
                  "×" +
                  height +
                  " at " +
                  Math.round(refreshRate) +
                  " Hz, " +
                  scale +
                  "× scale"
                );
              })
              .join(". ") + ".";
          try {
            result += " Built-in brightness " + brightness() + "%.";
          } catch {}
          return result;
        }
        case "battery": {
          const level = readFile(battery + "capacity"),
            status = readFile(battery + "status");
          ensure(/^\d{1,3}$/.test(level) && +level <= 100);
          return (
            "Battery " +
            level +
            "%" +
            (["Charging", "Discharging", "Full", "Not charging"].includes(
              status,
            )
              ? ", " + status.toLowerCase()
              : "") +
            "."
          );
        }
        case "audio":
          return describeAudio(await audio());
        case "theme": {
          const t = current();
          ensure(slug.test(t) && t.length <= 48);
          const options = stock();
          return (
            "Current theme " +
            friendly(t) +
            ". " +
            (options.length
              ? "Available: " + options.map(friendly).join(", ") + "."
              : "Use the Omarchy menu to switch themes.")
          );
        }
        case "workspaces": {
          const active = (await json("activeworkspace")).id;
          ensure(Number.isInteger(active) && active > 0);
          const ids = (await json("workspaces"))
            .map((w) => w.id)
            .filter((id) => Number.isInteger(id) && id > 0)
            .sort((a, b) => a - b);
          return (
            "Active workspace " +
            active +
            ". Numbered workspaces: " +
            ids.join(", ") +
            "."
          );
        }
      }
    } catch {
      signal?.throwIfAborted();
      throw new Error(
        "Could not read " +
          topic +
          ". Check session access and installed tools.",
      );
    }
  }
  async function change(input, signal, onUndo) {
    signal?.throwIfAborted();
    const p = proposal(input?.kind, input?.value);
    const baseline = baselines.get(input);
    const restore = restores.get(input);
    if (
      !p ||
      !!input.restore !== !!restore ||
      (!baseline && input.label !== p.label)
    )
      throw new Error("Review a valid setting before applying it.");
    const { call, json, audio } = io(signal);
    const { kind, value } = p;
    const stale = new Error(
      "The " +
        kind +
        " setting or device changed. Ask again to review the new values.",
    );
    // Consume before the first await to prevent duplicate approval races.
    if (baseline) baselines.delete(input);
    if (restore) restores.delete(input);
    function checkBaseline(current) {
      if (baseline && JSON.stringify(current) !== JSON.stringify(baseline))
        throw stale;
    }
    function verified(before, after) {
      if (restore) {
        ensure(JSON.stringify(after) === JSON.stringify(restore));
        return;
      }
      const old = kind === "workspace" ? before.id : before[kind];
      if (old === value || !onUndo) return;
      const inverse = proposal(kind, old);
      if (!inverse) return;
      // Do not restore over-amplified audio or a dark panel below our limit.
      if (kind === "volume" && before.peak > 65536) return;
      if (kind === "brightness" && +before.raw * 10 < +before.max) return;
      const rev = Object.freeze({
        ...inverse,
        restore: true,
        label: "Undo last change · " + inverse.label,
      });
      baselines.set(rev, after);
      restores.set(rev, before);
      onUndo(rev);
    }
    try {
      if (kind === "volume" || kind === "mute") {
        const before = await audio();
        checkBaseline(before);
        if (before[kind] !== value) {
          if (kind === "mute")
            await call(
              "pactl",
              "set-sink-mute",
              before.sink,
              value ? "1" : "0",
            );
          else {
            const raw = Math.round((value * 65536) / 100);
            // Preserve any left/right balance when setting the peak.
            const levels = restore
              ? restore.channels.map(String)
              : before.channels.map((v) =>
                  String(
                    before.peak ? Math.round((raw * v) / before.peak) : raw,
                  ),
                );
            await call("pactl", "set-sink-volume", before.sink, ...levels);
          }
        }
        const after = await audio();
        ensure(
          after.sink === before.sink &&
            after[kind] === value &&
            after.channels.length === before.channels.length,
        );
        if (kind === "volume") ensure(before.mute === after.mute);
        else
          ensure(
            JSON.stringify(before.channels) === JSON.stringify(after.channels),
          );
        verified(before, after);
        return describeAudio(after);
      }
      if (kind === "brightness") {
        const before = panelState();
        checkBaseline(before);
        if (before.brightness !== value)
          await call(
            "brightnessctl",
            "-d",
            "apple-panel-bl",
            "set",
            restore ? restore.raw : value + "%",
          );
        const after = panelState();
        ensure(
          after.brightness === value &&
            after.device === before.device &&
            after.max === before.max,
        );
        verified(before, after);
        return "Built-in brightness " + value + "%.";
      }
      if (kind === "workspace") {
        const before = workspaceState(await json("activeworkspace"));
        checkBaseline(before);
        if (before.id !== value)
          ensure(
            (await call(
              "hyprctl",
              "dispatch",
              workspaceCommands[value - 1],
            )) === "ok",
          );
        for (let n = 0; n < 8; n++) {
          const after = workspaceState(await json("activeworkspace"));
          if (after.id === value) {
            if (
              before.monitor === after.monitor &&
              before.monitorID === after.monitorID
            )
              verified(before, after);
            return "Active workspace " + value + ".";
          }
          await pause(65, undefined, { signal });
        }
        throw new Error();
      }
      if (current() !== value) await call("omarchy-theme-set", value);
      ensure(current() === value);
      return "Current theme " + friendly(value) + ".";
    } catch (e) {
      signal?.throwIfAborted();
      if (e === stale) throw stale;
      throw new Error(
        "Could not verify the " +
          kind +
          " setting. Check it in Omarchy before retrying.",
      );
    }
  }
  return { parse, isRelative, relative, inspect, voiceStatus, change };
}
module.exports = { ...createMachine(), createMachine, topics };
