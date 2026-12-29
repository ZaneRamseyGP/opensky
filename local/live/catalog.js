"use strict";
// Additional graphical apps only. The caller must obtain "Open once" approval
// for the exact lookup result. No user-supplied command, argument or file path
// is accepted. Never dispatch a .desktop action, URL or document.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const exec = promisify(execFile);
const directory = "/usr/share/applications";
const gio = "/usr/bin/gio";
const runner = "/usr/bin/systemd-run";
const dll = "/usr/lib/pinta/Pinta.dll";
const dotnet = "/usr/share/dotnet/dotnet";
// No bare interpreter, terminal, generic launch service or system control.
// The package list is deliberately narrower than all menu entries.
const graphical = new Set([
  "pinta",
  "gimp",
  "gimp-3.0",
  "krita",
  "inkscape",
  "blender",
  "darktable",
  "digikam",
  "shotwell",
  "eog",
  "loupe",
  "gwenview",
  "nomacs",
  "papers",
  "evince",
  "okular",
  "xournalpp",
  "libreoffice",
  "abiword",
  "gnumeric",
  "scribus",
  "omawrite",
  "kate",
  "gedit",
  "mousepad",
  "geany",
  "fantasi",
  "audacity",
  "vlc",
  "kdenlive",
  "shotcut",
  "omacut",
  "flowtunes",
  "rhythmbox",
  "lollypop",
  "elisa",
  "totem",
  "cmake-gui",
  "qtcreator",
  "builder",
  "meld",
  "gnome-clocks",
  "gnome-weather",
  "kcalc",
  "gnome-maps",
  "gnome-characters",
  "gucharmap",
]);
const pintaWrapper =
  '#!/bin/sh\nprefix=/usr\nexec_prefix=${prefix}\n\nexec dotnet ${exec_prefix}/lib/pinta/Pinta.dll "$@"\n';
const normalize = (name) =>
  typeof name === "string" &&
  name.length <= 76 &&
  /^[a-zA-Z0-9 +.()_-]+$/.test(name)
    ? name.trim().toLowerCase().replace(/ +/g, " ")
    : "";
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.desktop$/;
function parse(body) {
  if (!body.startsWith("[Desktop Entry]\n") || /[\x00\r\uFFFD]/.test(body))
    return;
  const main = Object.create(null);
  let action = false;
  for (const line of body.split("\n").slice(1)) {
    if (!line || line.startsWith("#")) continue;
    if (/^\[Desktop Action [A-Za-z0-9_-]+\]$/.test(line)) {
      action = true;
      continue;
    }
    if (!/^[A-Za-z0-9-]+(?:\[[A-Za-z0-9_.@-]+\])?=/.test(line)) return;
    if (action) continue;
    const at = line.indexOf("="),
      key = line.slice(0, at);
    if (
      Object.hasOwn(main, key) ||
      /^(?:Exec|TryExec|Path|Terminal|DBusActivatable)\[/.test(key)
    )
      return;
    main[key] = line.slice(at + 1);
  }
  if (
    main.Type !== "Application" ||
    !normalize(main.Name) ||
    main.Name.trim() !== main.Name
  )
    return;
  if (
    [
      "Hidden",
      "NoDisplay",
      "Terminal",
      "DBusActivatable",
      "X-KDE-SubstituteUID",
    ].some((k) => k in main && main[k] !== "false")
  )
    return;
  if (
    [
      "Path",
      "OnlyShowIn",
      "NotShowIn",
      "X-KDE-Username",
      "X-GNOME-Autostart-enabled",
    ].some((k) => k in main)
  )
    return;
  if (
    /(?:shutdown|reset|elevat|reboot|restart|power off|logout|uninstall|terminal|restore|installer|administrator|format disk)/i.test(
      main.Name,
    )
  )
    return;
  const categories = (main.Categories || "").split(";");
  if (
    !categories.some((s) =>
      /^(Graphics|AudioVideo|Audio|Video|Development|Utility|Office|Education|Science)$/.test(
        s,
      ),
    ) ||
    categories.some((s) =>
      /^(System|Settings|Network|TerminalEmulator|ConsoleOnly|Security|PackageManager|RemoteAccess|Recorder)$/.test(
        s,
      ),
    )
  )
    return;
  const cmd = main.Exec?.match(
    /^(?:\/usr\/bin\/)?([a-z0-9.-]+)(?: %[uUfF])?$/,
  )?.[1];
  if (
    !graphical.has(cmd) ||
    ("TryExec" in main && ![cmd, "/usr/bin/" + cmd].includes(main.TryExec))
  )
    return;
  if (
    "StartupWMClass" in main &&
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(main.StartupWMClass)
  )
    return;
  return { cmd, name: main.Name, wm: main.StartupWMClass };
}
function trusted(st) {
  return st.uid === 0 && !(st.mode & 0o6022);
}
function regular(file, execute = false) {
  const st = fs.lstatSync(file);
  if (!st.isFile() || !trusted(st) || (execute && !(st.mode & 1)))
    throw Error();
  for (let d = path.dirname(file); d !== "/"; d = path.dirname(d)) {
    const dir = fs.lstatSync(d);
    if (!dir.isDirectory() || !trusted(dir)) throw Error();
  }
  return st;
}
function program(file) {
  const st = regular(file, true);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(4);
    if (
      fs.readSync(fd, header, 0, 4, 0) !== 4 ||
      header.readUInt32BE(0) !== 0x7f454c46
    )
      throw Error();
  } finally {
    fs.closeSync(fd);
  }
  return st;
}
function executable(cmd) {
  const file = "/usr/bin/" + cmd;
  if (cmd === "pinta") {
    // Arch's Pinta is an exact, packaged wrapper for a managed application.
    const wrapper = regular(file, true);
    if (
      wrapper.size !== pintaWrapper.length ||
      fs.readFileSync(file, "utf8") !== pintaWrapper ||
      fs.readlinkSync("/usr/bin/dotnet") !== dotnet ||
      fs.lstatSync("/usr/bin/dotnet").uid !== 0
    )
      throw Error();
    return {
      exe: dotnet,
      managed: dll,
      stats: [wrapper, program(dotnet), regular(dll)],
    };
  }
  if (cmd === "libreoffice") {
    const entry = fs.realpathSync(file);
    if (
      ![
        "/usr/bin/libreoffice",
        "/usr/lib/libreoffice/program/soffice",
      ].includes(entry) ||
      fs.lstatSync(file).uid !== 0
    )
      throw Error();
    const exe = "/usr/lib/libreoffice/program/soffice.bin";
    return { exe, stats: [regular(entry, true), program(exe)] };
  }
  return { exe: file, stats: [program(file)] };
}
function inspect(id) {
  const file = directory + "/" + id;
  const st = regular(file);
  if (st.size > 131072) return;
  return fs.readFileSync(file, "utf8");
}
function matchesProcess(pid, app) {
  try {
    if (fs.readlinkSync("/proc/" + pid + "/exe") !== app.exe) return false;
    if (!app.managed) return true;
    return (
      fs.readFileSync("/proc/" + pid + "/cmdline", "utf8").split("\0", 2)[1] ===
      app.managed
    );
  } catch {
    return false;
  }
}
async function control(args, signal) {
  const result = await exec("/usr/bin/hyprctl", args, {
    timeout: 1600,
    signal,
    maxBuffer: 4194304,
  });
  return result.stdout.trim();
}
function nativeLaunch(args) {
  program(gio);
  const env = { PATH: "/usr/bin" };
  for (const key of [
    "HOME",
    "USER",
    "LOGNAME",
    "LANG",
    "LC_ALL",
    "DISPLAY",
    "XAUTHORITY",
    "WAYLAND_DISPLAY",
    "HYPRLAND_INSTANCE_SIGNATURE",
    "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP",
    "XDG_SESSION_TYPE",
    "DBUS_SESSION_BUS_ADDRESS",
  ])
    if (process.env[key]) env[key] = process.env[key];
  let file = gio;
  // A separate scope keeps launched apps alive after the supervisor stops.
  if (
    env.XDG_RUNTIME_DIR &&
    fs.existsSync(env.XDG_RUNTIME_DIR + "/systemd/private")
  ) {
    program(runner);
    file = runner;
    args = [
      "--user",
      "--scope",
      "--quiet",
      "--collect",
      "--expand-environment=no",
      "--",
      gio,
      ...args,
    ];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: "/",
      env,
      shell: false,
      stdio: "ignore",
      detached: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
function createCatalog({
  files = () => fs.readdirSync(directory),
  read = inspect,
  binary = executable,
  processMatches = matchesProcess,
  ctl = control,
  launch = nativeLaunch,
  pause = sleep,
} = {}) {
  function entries() {
    const list = [];
    let ids;
    try {
      ids = files();
    } catch {
      return [];
    }
    for (const id of ids) {
      if (!idPattern.test(id)) continue;
      try {
        const body = read(id);
        if (!body) continue;
        const meta = parse(body);
        if (!meta) continue;
        const { exe, managed, stats } = binary(meta.cmd);
        const version = createHash("sha256")
          .update(body)
          .update(
            JSON.stringify(stats.map((s) => [s.dev, s.ino, s.size, s.ctimeMs])),
          )
          .digest("hex");
        const classes = [meta.wm, id.slice(0, -8), meta.cmd];
        if (meta.cmd === "libreoffice")
          classes.push("libreoffice-startcenter", "soffice");
        list.push({
          id,
          name: meta.name,
          exe,
          managed,
          version,
          classes: classes.filter(Boolean).map((s) => s.toLowerCase()),
        });
      } catch {} // A single missing or untrusted package must not break lookup.
    }
    return list;
  }
  function resolve(name) {
    const key = normalize(name);
    if (!key) return null;
    const matches = entries().filter((e) => normalize(e.name) === key);
    return matches.length === 1 ? matches[0] : null;
  }
  function lookup(name) {
    const app = resolve(name);
    if (!app) return null;
    const { id, version } = app;
    return Object.freeze({ id, name: app.name, version });
  }
  function names() {
    return entries()
      .map((e) => e.name)
      .sort();
  }
  async function open(entry, signal) {
    signal?.throwIfAborted();
    const app = resolve(entry?.name);
    if (
      !app ||
      entry.id !== app.id ||
      entry.name !== app.name ||
      entry.version !== app.version
    )
      throw new Error(
        "That app changed or is unavailable. Ask again to review it.",
      );
    const suitable = (w) =>
      w?.mapped === true &&
      !w.hidden &&
      typeof w.class === "string" &&
      app.classes.includes(w.class.toLowerCase()) &&
      Number.isSafeInteger(w.pid) &&
      w.pid > 0 &&
      typeof w.address === "string" &&
      /^0x[0-9a-f]{1,16}$/i.test(w.address) &&
      processMatches(w.pid, app);
    async function query(...args) {
      signal?.throwIfAborted();
      const value = await ctl(args, signal);
      signal?.throwIfAborted();
      return args[0] === "dispatch" ? value : JSON.parse(value);
    }
    async function find() {
      const clients = await query("-j", "clients");
      return clients
        .filter(suitable)
        .sort(
          (a, b) =>
            (a.focusHistoryID ?? Infinity) - (b.focusHistoryID ?? Infinity),
        )[0];
    }
    try {
      let win = await find();
      const latest = resolve(app.name);
      if (!latest || latest.id !== app.id || latest.version !== app.version)
        throw Error();
      signal?.throwIfAborted();
      if (!win) {
        await launch(["launch", directory + "/" + app.id]);
        for (let i = 0; i < 45 && !win; i++) {
          await pause(140, undefined, { signal });
          win = await find();
        }
      }
      if (!win || !suitable(win)) throw Error();
      const active = async () => {
        const w = await query("-j", "activewindow");
        return suitable(w) && w.pid === win.pid && w.address === win.address;
      };
      if (!(await active())) {
        if (
          (await query(
            "dispatch",
            'hl.dsp.focus({ window = "address:' + win.address + '" })',
          )) !== "ok"
        )
          throw Error();
        for (let i = 0; i < 8; i++) {
          await pause(90, undefined, { signal });
          if (await active()) return app.name + " is active.";
        }
        throw Error();
      }
      return app.name + " is active.";
    } catch {
      signal?.throwIfAborted();
      throw new Error(
        "Could not verify " +
          app.name +
          " in Hyprland. Check the app menu and open windows.",
      );
    }
  }
  return { lookup, names, open };
}
module.exports = { ...createCatalog(), createCatalog };
