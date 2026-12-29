"use strict";

// Local observations only. Never execute a program the user asks about.
const fs = require("node:fs");
const {
  setTimeout: delay,
  setImmediate: yieldTurn,
} = require("node:timers/promises");
const os = require("node:os");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const dirs = ["/usr/bin/", "/usr/share/omarchy/bin/"];
const word = /^[a-zA-Z0-9][a-zA-Z0-9_+.-]{0,62}$/;
const unit = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}\.service$/;
const safeWord = (value) =>
  typeof value === "string" && word.test(value) && !value.includes("..");
const safeUnit = (value) =>
  typeof value === "string" && unit.test(value) && !value.includes("..");
const unavailable = "I couldn't verify that from local system information.";

function parse(text) {
  if (
    typeof text !== "string" ||
    text.length > 180 ||
    !/^[a-zA-Z0-9 ._+?'’!-]+$/.test(text)
  )
    return null;
  const t = text
    .trim()
    .replace(/[?!]+$|\.$/, "")
    .replace(/’/g, "'")
    .replace(/ +/g, " ")
    .replace(/^(?:please |can you |could you )/i, "");
  const s = t.toLowerCase();
  if (
    /^(?:(?:show|check|get|what is|what's) (?:me )?(?:the |my )?)?(?:system )?uptime$/.test(
      s,
    ) ||
    /^how long has (?:this|my|the)(?: (?:mac|laptop|computer|machine|system|pc))? been (?:on|up|running)$/.test(
      s,
    ) ||
    /^how long since (?:the )?last (?:boot|reboot)$/.test(s)
  )
    return { kind: "uptime" };
  if (
    /^(?:(?:show|check|what is|what's) (?:me )?(?:the |my )?)?(?:free |remaining )?(?:root )?(?:disk space|disk usage|storage space|free space)(?: left| available)?$/.test(
      s,
    ) ||
    /^how much (?:free )?(?:disk space|storage|space)(?: do i have| is)?(?: left| free| available)?(?: on (?:root|this (?:mac|laptop|computer)))?$/.test(
      s,
    )
  )
    return { kind: "disk" };
  if (
    /^(?:(?:show|tell|check|what is|what's) (?:me )?(?:the |my )?)?(?:(?:total|overall|current|system|average) )?(?:cpu|processor) (?:usage|utili[sz]ation|load|activity)(?: (?:right )?now)?$/.test(
      s,
    ) ||
    /^how busy is (?:the |my )?(?:cpu|processor)(?: (?:right )?now)?$/.test(s)
  )
    return { kind: "cpuTotal" };
  if (
    /^how many (?:charg(?:e|ing) )?cycles (?:has (?:this|my|the) battery (?:(?:been|gone) through|had|completed)|does (?:this|my|the) battery have)$/.test(
      s,
    ) ||
    /^(?:(?:show|check|get|what is|what's) (?:me )?(?:the |my )?)?battery (?:charge )?cycle(?:s| count)$/.test(
      s,
    )
  )
    return { kind: "cycles" };
  if (
    /^(?:how many processes (?:are (?:there|running)|do i have running)|(?:show|check|get) (?:the )?process count|process count)(?: (?:right )?now)?$/.test(
      s,
    )
  )
    return { kind: "processCount" };
  if (
    /^(?:am i (?:running )?on (?:ac|battery|mains|external power)|is (?:my|the|this) (?:computer|laptop|mac|machine) (?:plugged in|(?:running )?on (?:battery|ac|mains|external)(?: power)?)|(?:check|show) (?:my |the )?(?:ac|mains|external) power(?: status)?)$/.test(
      s,
    )
  )
    return { kind: "powerSource" };
  if (
    /^(?:what|which) shell (?:is my account set to use|does my account use|is set for my account)$/.test(
      s,
    )
  )
    return { kind: "shell" };
  const configured =
    /^(?:(?:which|what) (?:is )?(?:the |my )?default ((?:text )?editor|shell)|(?:what's|show|check|get) (?:me )?(?:the |my )?default ((?:text )?editor|shell)|(?:which|what) ((?:text )?editor|shell) is (?:my |the )?default)$/.exec(
      s,
    );
  if (configured)
    return { kind: configured.includes("shell") ? "shell" : "editor" };
  if (
    /^(?:(?:which|what) (?:app|application|program)|what) (?:opens|is set to open) (?:my )?(?:pdfs|pdf files|pdf documents|a pdf)(?: by default)?$/.test(
      s,
    ) ||
    /^(?:what is|what's|which is|show(?: me)?|check) (?:my |the )?default (?:pdf (?:app|viewer|reader)|(?:app|application|program) for (?:opening )?(?:pdfs|pdf files))$/.test(
      s,
    )
  )
    return { kind: "pdfDefault" };
  if (
    /^(?:(?:what|which) refresh rate|how many hz) is (?:my|this|the) (?:display|screen|monitor) (?:currently )?(?:using|running at|set to)(?: right now)?$/.test(
      s,
    ) ||
    /^(?:what is|what's|show(?: me)?|check) (?:my |this |the )?(?:(?:current )?(?:display|screen|monitor)|(?:display|screen|monitor)'s(?: current)?) refresh rate(?: right now)?$/.test(
      s,
    ) ||
    /^(?:what is|what's|show(?: me)?|check) (?:the )?(?:current )?refresh rate (?:on|of|for) (?:my|this|the) (?:display|screen|monitor)(?: right now)?$/.test(
      s,
    )
  )
    return { kind: "refreshRate" };
  if (
    /^(?:what|which) version of (?:google )?chrome (?:is installed|do i have|am i using)$/.test(
      s,
    ) ||
    /^(?:(?:check|show) (?:me )?(?:my |the )?)?(?:google )?chrome version$/.test(
      s,
    )
  )
    return { kind: "package", value: "google-chrome" };
  if (
    /^(?:(?:what(?: is|'s)|show|check|get) (?:me )?(?:my |the )?)?(?:mic|microphone)(?: input)? (?:level|volume|gain)(?: set to)?$/.test(
      s,
    )
  )
    return { kind: "micLevel" };
  if (
    /^(?:how many (?:numbered )?workspaces (?:are (?:there|open|active)|do i have)(?: in total| right now)?|(?:show|check) (?:the )?(?:number of workspaces|workspace count))$/.test(
      s,
    )
  )
    return { kind: "workspaceCount" };
  if (
    /^(?:(?:which|what) (?:(?:type|model)(?: of)? )?(?:graphics card|gpu) (?:do i have|is (?:in here|installed|in (?:my|the|this) (?:mac|laptop|computer|machine)))|what (?:model|type) is (?:my |the )?(?:graphics card|gpu)|(?:what is|what's|check|show) (?:my |the )?(?:gpu|graphics card) model)$/.test(
      s,
    )
  )
    return { kind: "graphics" };
  if (
    /^(?:what speed does (?:the |my )?(?:memory|ram) run at|(?:what is|what's|show|check) (?:the |my )?(?:memory|ram) (?:frequency|clock|speed|clock speed))$/.test(
      s,
    )
  )
    return { kind: "memorySpeed" };
  if (
    /^how much (?:physical )?(?:ram|memory) (?:(?:came|was|is) (?:originally )?(?:pre-?)?installed(?: (?:in|on|with) (?:my|this|the) (?:laptop|mac|computer|machine|pc))?|do i have installed)$/.test(
      s,
    ) ||
    /^how much (?:physical )?(?:ram|memory) did (?:my|this|the) (?:laptop|mac|computer|machine|pc) (?:originally )?(?:come|ship) with$/.test(
      s,
    )
  )
    return { kind: "memoryCapacity" };
  if (s === "show memory") return null;
  const usage =
    /^(?:list|show|check) (?:me )?(?:the )?(?:apps?|applications?|process(?:es)?|programs?) (?:using|consuming|taking up|hogging) (?:the )?most (cpu|memory|ram)(?: (?:right )?now)?$/.exec(
      s,
    );
  if (usage) return { kind: usage[1] === "cpu" ? "cpu" : "ram" };
  const hogs =
    /^(?:which|what) (?:running )?(?:apps?|applications?|process(?:es)?|programs?) (?:is|are) (?:hogging|eating|consuming|using up|using) (?:the |my )?(?:most )?(cpu|memory|ram)(?: (?:right )?now)?$/.exec(
      s,
    );
  if (hogs) return { kind: hogs[1] === "cpu" ? "cpu" : "ram" };
  let match =
    /^(?:(?:what(?: is|'s)|which (?:apps?|programs?|process(?:es)?) (?:is|are)) (?:using|taking|consuming|eating)(?: up)? (?:all )?(?:the |my )?(?:most )?|(?:(?:show|check|list) (?:me )?)?(?:top |highest )?)(cpu|ram|memory)(?: usage| users| consumers| processes| hogs)?(?: right now)?$/.exec(
      s,
    );
  if (match && !/^(?:cpu|memory|ram)$/.test(s))
    return { kind: match[1] === "cpu" ? "cpu" : "ram" };
  match =
    /^(?:(?:show|list|check|are there|any) (?:me )?(?:any |the |all )?)?failed (?:(?:system and user|user and system|(user|system)) )?(?:systemd )?(?:services|units)$/.exec(
      s,
    ) ||
    /^(?:which|what) (?:(user|system) )?(?:systemd )?services (?:have failed|failed|are failing)$/.exec(
      s,
    );
  if (match)
    return match[1] ? { kind: "failed", value: match[1] } : { kind: "failed" };
  match =
    /^(?:(?:show|check|what is|what's) (?:the )?)?(?:status (?:of )?|service status )(?:the )?(?:(system|user) )?(?:service )?(\S+)(?: service)?$/i.exec(
      t,
    ) ||
    /^(?:(?:is|show|check) (?:the )?)?(?:(system|user) )?(\S+)(?: service)? (?:running|active|failed|status)$/i.exec(
      t,
    );
  if (match && (match[1] || /\bservice\b/.test(s))) {
    const value = match[2].replace(/\.service$/i, "") + ".service";
    return safeUnit(value)
      ? {
          kind: match[1]?.toLowerCase() === "user" ? "userService" : "service",
          value,
        }
      : null;
  }
  const patterns = [
    [
      "package",
      /^(?:is|check if|check whether|do i have) (?:the )?(?:package )?(\S+)(?: package)? (?:is )?(?:already )?installed(?: here| on this (?:laptop|mac|computer))?$/i,
    ],
    [
      "package",
      /^(?:what version of (\S+) (?:is installed|do i have)|(?:installed version of|package version|check package) (\S+))$/i,
    ],
    [
      "search",
      /^(?:search (?:my )?(?:installed|local) packages for|(?:list|show|find) installed packages (?:matching|containing|like)) (\S+)$/i,
    ],
    [
      "owner",
      /^(?:what|which) (?:installed )?package (?:provides|owns|contains|installed) (?:the )?(\S+)(?: command| executable)?$/i,
    ],
    [
      "which",
      /^(?:which|where is|where's|find the path to|show the path to) (?:the )?(\S+)(?: command| executable| binary| installed| located)?$/i,
    ],
  ];
  for (const [kind, re] of patterns) {
    match = re.exec(t);
    if (!match) continue;
    const value = match[1] || match[2];
    if (!safeWord(value)) return null;
    if (
      kind === "which" &&
      /^(?:it|that|this|my|the|one|package|app|program|command|browser|file)$/i.test(
        value,
      )
    )
      return null;
    return {
      kind,
      value: ["package", "search"].includes(kind) ? value.toLowerCase() : value,
    };
  }
  return null;
}

async function run(file, args, signal) {
  const env = { LC_ALL: "C", PATH: "/usr/bin", SYSTEMD_COLORS: "0" };
  if (file === "/usr/bin/xdg-mime") {
    // Resolve the user's associations with only the relevant XDG settings.
    env.HOME = os.homedir();
    for (const key of [
      "XDG_CURRENT_DESKTOP",
      "XDG_CONFIG_HOME",
      "XDG_CONFIG_DIRS",
      "XDG_DATA_HOME",
      "XDG_DATA_DIRS",
    ])
      if (process.env[key]) env[key] = process.env[key];
  }
  if (args.includes("--user") || file === "/usr/bin/pactl")
    env.XDG_RUNTIME_DIR = "/run/user/" + process.getuid();
  const { stdout } = await exec(file, args, {
    cwd: "/",
    env,
    signal,
    shell: false,
    timeout: 3000,
    maxBuffer: 1024 * 1024,
  });
  return stdout;
}
function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
const gib = (n) => (Number(n) / 2 ** 30).toFixed(1) + " GiB";
function diskReport(raw) {
  const row = /^\s*(\d{1,19})\s+(\d{1,19})\s+(\d{1,3})%\s*$/.exec(
    raw.trim().split("\n").at(-1),
  );
  if (!row || Number(row[1]) <= 0 || Number(row[2]) > Number(row[1]))
    return unavailable;
  return (
    "Root filesystem has " +
    gib(row[2]) +
    " available out of " +
    gib(row[1]) +
    " total (" +
    row[3] +
    "% used)."
  );
}
function uptimeReport(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return unavailable;
  const time = [
    Math.floor(seconds / 86400),
    Math.floor(seconds / 3600) % 24,
    Math.floor(seconds / 60) % 60,
  ]
    .map((v, i) =>
      v ? v + " " + ["day", "hour", "minute"][i] + (v === 1 ? "" : "s") : "",
    )
    .filter(Boolean);
  return (
    "This computer has been up for " +
    (time.join(", ") || "less than a minute") +
    "."
  );
}
// Linux comm is mutable. Only repeat recognized short program names and
// never request arguments, owner information or executable paths.
// PIDs and start ticks stay inside the sampler and are discarded afterwards.
const known = new Set(
  "chrome chromium firefox electron code codex chatgpt foot alacritty kitty ghostty node python python3 ruby bash zsh fish nu hyprland xwayland quickshell qs waybar pipewire wireplumber obsidian slack spotify nautilus gnome-shell systemd systemd-journal dbus-broker NetworkManager bluetoothd sshd pulseaudio mpv vlc ffmpeg wf-recorder parec voxtype whisper-server llama-server mlx_lm.server cargo rustc gcc cc1 make ninja cmake git pacman yay tar xz zstd java go docker dockerd containerd qemu-system-aar blender gimp krita thunderbird"
    .toLowerCase()
    .split(" "),
);
const recognized = (name) => known.has(name) || /^python3\.\d{1,2}$/.test(name);
function add(groups, name, value) {
  const group = groups.get(name) || { count: 0, total: 0 };
  group.count++;
  group.total += value;
  groups.set(name, group);
}

// In Linux proc stat, the parenthesized comm (field 2) can itself contain
// spaces, newlines and closing parentheses. Split only after its final ')'.
function counters(raw, pid) {
  const prefix = pid + " (";
  const close = raw.lastIndexOf(") ");
  if (!raw.startsWith(prefix) || close < prefix.length) return;
  const name = raw.slice(prefix.length, close).toLowerCase();
  if (!recognized(name)) return;
  const fields = raw
    .slice(close + 2)
    .trim()
    .split(/\s+/, 20);
  // This array begins at state (3). Count utime (14) and stime (15),
  // excluding child times. A new starttime (22) means PID reuse.
  const user = fields[11],
    kernel = fields[12],
    start = fields[19];
  if (![user, kernel, start].every((v) => /^\d{1,20}$/.test(v))) return;
  const ticks = Number(user) + Number(kernel);
  if (Number.isSafeInteger(ticks)) return { name, start, ticks };
}

async function sampleCpu(hz, signal, { pids, readStat, now, pause }) {
  if (!Number.isInteger(hz) || hz < 10 || hz > 10000) return;
  const deadline = now() + 2000;
  function check() {
    signal?.throwIfAborted();
    if (now() > deadline) throw Error("Sample expired");
  }
  async function snapshot() {
    check();
    const values = new Map();
    let count = 0;
    for (const pid of pids()) {
      if (!/^[1-9]\d{0,7}$/.test(pid) || Number(pid) === process.pid) continue;
      if (++count > 8192) throw Error("Too many processes");
      if (count % 32 === 0) await yieldTurn(undefined, { signal });
      check();
      let raw;
      try {
        raw = readStat(pid);
      } catch {
        continue;
      } // Exited or unavailable.
      const data = counters(raw, pid);
      if (data) values.set(pid, { ...data, at: now() });
    }
    check();
    return { values, count };
  }
  const first = await snapshot();
  if (!first.values.size) return;
  await pause(500, undefined, { signal });
  const second = await snapshot();
  const groups = new Map();
  let samples = 0,
    duration = 0;
  for (const [pid, b] of second.values) {
    const a = first.values.get(pid);
    if (!a || a.name !== b.name || a.start !== b.start || a.ticks > b.ticks)
      continue;
    const elapsed = b.at - a.at;
    if (!(elapsed >= 100 && elapsed <= 2000)) continue;
    add(groups, b.name, ((b.ticks - a.ticks) * 100000) / (hz * elapsed));
    samples++;
    duration += elapsed;
  }
  if (samples)
    return report(
      groups,
      second.count - samples,
      true,
      Math.round(duration / samples),
    );
}

function consumers(raw, cpu) {
  const groups = new Map();
  let skipped = 0;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const row = cpu
      ? /^\s*(\d{1,8})\s+(\d{1,6}(?:\.\d{1,3})?)\s+(\S+)\s*$/.exec(line)
      : /^\s*\d{1,6}(?:\.\d{1,3})?\s+(\d{1,14})\s+(\S+)\s*$/.exec(line);
    if (cpu && Number(row?.[1]) === process.pid) continue;
    const name = row?.at(-1).toLowerCase();
    if (!row || !recognized(name)) {
      skipped++;
      continue;
    }
    add(groups, name, Number(row.at(-2)));
  }
  return report(groups, skipped, cpu);
}
function report(groups, skipped, cpu, interval) {
  const heading = !cpu
    ? "Resident memory by recognized program. Shared pages can count more than once."
    : interval
      ? "CPU by recognized program over " + interval + " ms. 100% is one core."
      : "Live sample unavailable. CPU averaged over each process lifetime. 100% is one core.";
  const top = [...groups]
    .filter(([, g]) => g.total > 0)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 5);
  if (!top.length)
    return (
      heading +
      "\nNo measurable " +
      (cpu ? "CPU" : "memory") +
      " use among recognized programs."
    );
  const rows = top.map(
    ([name, g]) =>
      name +
      " (" +
      g.count +
      ") — " +
      (cpu ? g.total.toFixed(1) + "%" : (g.total / 1024).toFixed(1) + " MiB"),
  );
  return [
    heading,
    ...rows,
    skipped ? "Other processes omitted (" + skipped + ")." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// Match omarchy-launch-editor's plain default. Only a small regular settings
// file is eligible. Its contents are never interpreted as a command.
function configuredEditor() {
  let fd;
  try {
    fd = fs.openSync(
      os.homedir() + "/.local/state/omarchy/defaults/editor",
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > 80) return "";
    const b = Buffer.alloc(81);
    return b.toString("utf8", 0, fs.readSync(fd, b));
  } catch (e) {
    if (e.code === "ENOENT") return "plain";
    throw e;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
function createDiagnostics({
  command = run,
  exists = executable,
  uptime = os.uptime,
  cores = os.cpus,
  ram = os.totalmem,
  monitors = (signal) => require("./hypr-info").read("monitors", signal),
  workspaces = (signal) => require("./hypr-info").read("workspaces", signal),
  hardware = () => [
    fs.readFileSync("/proc/device-tree/model", "utf8"),
    fs.readFileSync("/sys/class/drm/renderD128/device/uevent", "utf8"),
  ],
  supply = () =>
    fs.readFileSync("/sys/class/power_supply/macsmc-ac/online", "utf8"),
  capacity = require("./measure").measure,
  shell = () => os.userInfo().shell,
  editor = configuredEditor,
  cycles = () =>
    fs.readFileSync(
      "/sys/class/power_supply/macsmc-battery/cycle_count",
      "utf8",
    ),
  pids = () => fs.readdirSync("/proc"),
  readStat = (pid) => fs.readFileSync("/proc/" + pid + "/stat", "utf8"),
  now = () => performance.now(),
  pause = delay,
} = {}) {
  async function inspect(intent, signal) {
    signal?.throwIfAborted();
    const kind = intent?.kind,
      value = intent?.value;
    const query = async (bin, args) => {
      signal?.throwIfAborted();
      const text = await command("/usr/bin/" + bin, args, signal);
      signal?.throwIfAborted();
      return text;
    };
    async function services(user, one) {
      const prefix = user ? "User" : "System";
      const args = [
        user ? "--user" : "--system",
        "--no-pager",
        "--no-ask-password",
      ];
      try {
        if (one) {
          const data = await query("systemctl", [
            ...args,
            "show",
            "--property=LoadState,ActiveState,SubState,UnitFileState",
            "--",
            value,
          ]);
          const fields = new Map(
            data
              .trim()
              .split("\n")
              .map((line) => line.split("="))
              .filter(
                ([key, v, ...tail]) =>
                  !tail.length && /^[a-z][a-z-]{0,31}$/.test(v || ""),
              ),
          );
          if (fields.get("LoadState") === "not-found")
            return prefix + " service " + value + " was not found.";
          if (!fields.has("ActiveState") || !fields.has("LoadState"))
            return unavailable;
          return (
            prefix +
            " service " +
            value +
            " — " +
            [
              fields.get("ActiveState"),
              fields.get("SubState"),
              fields.get("LoadState"),
              fields.get("UnitFileState"),
            ]
              .filter(Boolean)
              .join(", ") +
            "."
          );
        }
        const data = await query("systemctl", [
          ...args,
          "list-units",
          "--type=service",
          "--state=failed",
          "--plain",
          "--no-legend",
          "--full",
        ]);
        const lines = data
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        if (!lines.length) return prefix + " services — none failed.";
        const failed = lines
          .map((line) => line.split(/\s+/))
          .filter((row) => row[2] === "failed");
        if (!failed.length) return prefix + " service check unavailable.";
        const names = failed
          .map((row) => row[0])
          .filter(safeUnit)
          .slice(0, 8);
        return (
          prefix +
          " services — " +
          failed.length +
          " failed" +
          (names.length ? " · " + names.join(", ") : "") +
          (failed.length > names.length ? " (some names omitted)" : "") +
          "."
        );
      } catch {
        signal?.throwIfAborted();
        return prefix + " service check unavailable.";
      }
    }
    try {
      switch (kind) {
        case "capacity":
          return capacity(intent);
        case "powerSource": {
          const v = supply().trim();
          return v === "1"
            ? "AC power is connected."
            : v === "0"
              ? "On battery power. The AC adapter is offline."
              : unavailable;
        }
        case "pdfDefault": {
          const raw = await query("xdg-mime", [
            "query",
            "default",
            "application/pdf",
          ]);
          if (typeof raw !== "string" || raw.length > 129) return unavailable;
          const id = raw.replace(/\n$/, "");
          return /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.desktop$/.test(id) &&
            !id.includes("..")
            ? "Default PDF viewer · " + id
            : unavailable;
        }
        case "refreshRate": {
          const displays = await monitors(signal);
          signal?.throwIfAborted();
          if (!Array.isArray(displays) || displays.length > 16)
            return unavailable;
          const modes = [];
          for (const display of displays) {
            const { disabled, dpmsStatus } = display;
            if (disabled === true || dpmsStatus === false) continue;
            const { width, height, refreshRate } = display;
            if (
              (disabled !== undefined && disabled !== false) ||
              (dpmsStatus !== undefined && dpmsStatus !== true) ||
              ![width, height].every(
                (n) => Number.isInteger(n) && n > 0 && n <= 65536,
              ) ||
              !Number.isFinite(refreshRate) ||
              refreshRate < 1 ||
              refreshRate > 2000
            )
              return unavailable;
            const hz = Number(refreshRate.toFixed(2));
            modes.push(width + "×" + height + " at " + hz + " Hz");
          }
          if (!modes.length) return unavailable;
          const label =
            modes.length === 1 ? "Display mode" : "Active display modes";
          return label + " · " + modes.join(", ") + ".";
        }
        case "micLevel": {
          // These two controls only read volume settings. No capture stream.
          const [level, mute] = await Promise.all(
            ["get-source-volume", "get-source-mute"].map((k) =>
              query("pactl", [k, "@DEFAULT_SOURCE@"]),
            ),
          );
          if (!/^Mute: (?:yes|no)$/.test(mute.trim())) return unavailable;
          const channels = level
            .split("\n")[0]
            .replace(/^Volume:\s*/, "")
            .split(",");
          if (!channels.length || channels.length > 32) return unavailable;
          const values = channels.map((c) =>
            Number(
              /^\s*[\w -]+:\s*(\d{1,10})\s*\/\s*\d{1,7}%\s*\//.exec(c)?.[1],
            ),
          );
          if (
            values.some((v) => !Number.isInteger(v) || v < 0 || v > 2147483647)
          )
            return unavailable;
          const levels = [
            ...new Set(values.map((n) => Math.round((n * 100) / 65536) + "%")),
          ];
          return (
            "Microphone input setting · " +
            levels.join(", ") +
            (mute.trim() === "Mute: yes" ? " (muted)." : " (unmuted).")
          );
        }
        case "workspaceCount": {
          const spaces = await workspaces(signal);
          signal?.throwIfAborted();
          if (!Array.isArray(spaces)) return unavailable;
          const numbered = new Set();
          let special = 0,
            named = 0;
          for (const w of spaces) {
            // Current Hyprland can omit the ID for a special workspace.
            // Never echo workspace names or the associated window titles.
            if (w?.type === "special") special++;
            else if (w?.type === "named") named++;
            else if (!Number.isSafeInteger(w?.id)) return unavailable;
            else if (w.id > 0) numbered.add(w.id);
            else if (
              typeof w.name === "string" &&
              w.name.startsWith("special:")
            )
              special++;
            else named++;
          }
          const extras = [
            named && named + " named",
            special && special + " special",
          ].filter(Boolean);
          return (
            "Currently " +
            numbered.size +
            (numbered.size === 1
              ? " numbered workspace"
              : " numbered workspaces") +
            (extras.length ? ", " + extras.join(" and ") : "") +
            ". Hyprland creates workspaces as needed."
          );
        }
        case "graphics": {
          const [model, device] = hardware();
          const chip = /\b(M[1-9]\d?(?: Pro| Max| Ultra)?)\b/.exec(model)?.[1];
          const family = /^OF_COMPATIBLE_\d+=apple,agx-(g\d{2}[a-z])$/m.exec(
            device,
          )?.[1];
          if (!chip || !family) return unavailable;
          return (
            "Integrated Apple " +
            chip +
            " GPU · AGX " +
            family.toUpperCase() +
            "."
          );
        }
        case "memorySpeed":
          return "I can’t verify the RAM clock from the available local readings. Memory capacity and available memory are separate measurements.";
        case "memoryCapacity": {
          // Linux excludes reserved memory. Don't round up to a factory size.
          const total = ram();
          return Number.isSafeInteger(total) && total >= 2 ** 26
            ? "Linux reports " +
                gib(total) +
                " of usable RAM in total. I couldn't verify how much RAM was installed at the factory."
            : unavailable;
        }
        case "processCount": {
          const n = pids().filter((v) => /^[1-9]\d{0,8}$/.test(v)).length;
          return n
            ? n +
                (n === 1 ? " process" : " processes") +
                " visible right now, including sleeping processes."
            : unavailable;
        }
        case "shell": {
          const s =
            /^\/(?:usr\/)?bin\/(bash|zsh|fish|dash|sh|nu|ksh|tcsh|csh|xonsh)$/.exec(
              shell(),
            );
          return s ? "Default login shell · " + s[1] : unavailable;
        }
        case "editor": {
          const name = editor().trim();
          return /^(?:plain|nvim|vim|vi|nano|micro|hx|helix|fresh|code|codium|zed|emacs|subl|sublime_text|kate|gedit|mousepad|cursor)$/.test(
            name,
          )
            ? "Omarchy default editor setting · " + name
            : unavailable;
        }
        case "cycles": {
          const count = cycles().trim();
          return /^\d{1,6}$/.test(count)
            ? "Battery charge cycles · " + Number(count)
            : unavailable;
        }
        case "uptime":
          return uptimeReport(uptime());
        case "disk":
          return diskReport(
            await query("df", ["-B1", "--output=size,avail,pcent", "/"]),
          );
        case "cpuTotal": {
          // Use two monotonic samples on the same set of logical cores.
          // The kernel time fields share units. Idle is not busy time.
          const snapshot = () =>
            cores().map(({ times }) =>
              ["user", "nice", "sys", "irq", "idle"].map((k) => times[k]),
            );
          const first = snapshot();
          if (!first.length) return unavailable;
          await pause(250, undefined, { signal });
          signal?.throwIfAborted();
          const second = snapshot();
          if (first.length !== second.length) return unavailable;
          let busy = 0,
            total = 0;
          for (let i = 0; i < first.length; i++) {
            for (let j = 0; j < 5; j++) {
              const x = first[i][j],
                y = second[i][j];
              if (
                !Number.isSafeInteger(x) ||
                !Number.isSafeInteger(y) ||
                x < 0 ||
                y < x
              )
                return unavailable;
              total += y - x;
              if (j !== 4) busy += y - x;
            }
          }
          if (!Number.isSafeInteger(total) || !total) return unavailable;
          return (
            "CPU utilization · " +
            ((100 * busy) / total).toFixed(1) +
            "% across " +
            first.length +
            " logical cores in a short sample."
          );
        }
        case "cpu": {
          try {
            const hz = Number((await query("getconf", ["CLK_TCK"])).trim());
            const live = await sampleCpu(hz, signal, {
              pids,
              readStat,
              now,
              pause,
            });
            signal?.throwIfAborted();
            if (live) return live;
          } catch {
            signal?.throwIfAborted();
          }
          return consumers(
            await query("ps", ["-e", "-o", "pid=,pcpu=,comm="]),
            true,
          );
        }
        case "ram":
          return consumers(
            await query("ps", ["-e", "-o", "pcpu=,rss=,comm="]),
            false,
          );
        case "failed":
          if (value === "user" || value === "system")
            return await services(value === "user", false);
          if (value !== undefined) return unavailable;
          return (
            await Promise.all([services(false, false), services(true, false)])
          ).join("\n");
        case "service":
        case "userService":
          return safeUnit(value)
            ? await services(kind === "userService", true)
            : unavailable;
        case "which":
        case "owner": {
          if (!safeWord(value)) return unavailable;
          const file = dirs
            .map((dir) => dir + value)
            .find((file) => exists(file));
          if (!file)
            return (
              "No executable named " +
              value +
              " was found in the standard system or Omarchy command directories."
            );
          if (kind === "which") return "Executable found at " + file;
          const owner = (await query("pacman", ["-Qoq", "--", file])).trim();
          return safeWord(owner)
            ? owner + " provides " + file + "."
            : unavailable;
        }
        case "package":
        case "search": {
          if (!safeWord(value)) return unavailable;
          // Match locally. Pacman's search argument otherwise interprets a regular expression.
          const raw = await query("pacman", [
            kind === "package" ? "-Q" : "-Qq",
          ]);
          const lines = raw.trim().split("\n");
          if (!raw.trim()) return unavailable;
          if (kind === "search") {
            const names = lines.filter((n) => safeWord(n) && n.includes(value));
            if (!names.length)
              return "No installed package names contain " + value + ".";
            return (
              "Installed packages matching " +
              value +
              " (" +
              names.length +
              ") — " +
              names.slice(0, 12).join(", ") +
              (names.length > 12 ? " …" : "")
            );
          }
          const row = lines.find((line) => line.startsWith(value + " "));
          if (!row)
            return lines.some((line) =>
              /^[a-z0-9_+.-]+ [a-zA-Z0-9._+:~-]+$/.test(line),
            )
              ? "No installed pacman package named " + value + "."
              : unavailable;
          const version = row.slice(value.length + 1);
          return /^[a-zA-Z0-9][a-zA-Z0-9._+:~-]{0,90}$/.test(version)
            ? value + " is installed. Version " + version + "."
            : unavailable;
        }
        default:
          return unavailable;
      }
    } catch {
      signal?.throwIfAborted();
      return unavailable;
    }
  }
  return { parse, inspect };
}
module.exports = { createDiagnostics, ...createDiagnostics() };
