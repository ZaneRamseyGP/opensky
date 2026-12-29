"use strict";

// Only static routes below can start an application. A desktop file can
// identify a default, but its Exec field never becomes our command line.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const exec = promisify(execFile);
const installed = new WeakSet();
// Front-load the checks while preserving both the original maximum number
// of observations and the total waiting budget for slower applications.
// Delays are sequential. Cumulative spawn checks start at 24, 60, 102,
// 152, 208 and 276 ms. No window or focus state is cached between them.
const focusWaits = [0, 16, 32, 64, 112, 144, 192]; // 7 checks, 560 ms
const earlyWaits = [24, 36, 42, 50, 56, 68];
const primaryWaits = [...earlyWaits, ...Array(24).fill(151)]; // 30, 3900 ms
const fallbackWaits = [...earlyWaits, ...Array(9).fill(186)]; // 15, 1950 ms
const names = Object.freeze({
  hermes: "Hermes Desktop",
  codex: "Codex Desktop (ChatGPT)",
  claude: "Claude Desktop",
  chrome: "Google Chrome",
  chromium: "Chromium",
  firefox: "Firefox",
  browser: "Default browser",
  terminal: "Terminal",
  calculator: "Calculator",
  editor: "Text editor",
  files: "Files",
  email: "Email",
  mail: "Mail",
  gmail: "Gmail",
  calendar: "Calendar",
  notes: "Obsidian",
  music: "Music",
  spotify: "Spotify",
  slack: "Slack",
  camera: "Camera",
  settings: "Settings",
  textedit: "Text editor",
  notepad: "Text editor",
});
const browsers = {
  chrome: /^google-chrome(?:-stable)?$|^com\.google\.chrome$/i,
  chromium: /^(?:chromium(?:-browser)?|org\.chromium\.chromium)$/i,
  firefox: /^(?:firefox|org\.mozilla\.firefox)$/i,
};
const gmail =
  /^(?:gmail|chrome-mail\.google\.com__[a-z0-9_./-]*-[a-z0-9 _.-]+)$/i;
const spotify =
  /^(?:spotify|com\.spotify\.client|chrome-open\.spotify\.com__[a-z0-9_./-]*-[a-z0-9 _.-]+)$/i;
const terminal =
  /^(?:foot|footclient|alacritty|kitty|com\.mitchellh\.ghostty|ghostty|org\.wezfurlong\.wezterm|org\.gnome\.terminal|org\.kde\.konsole|com\.rastersoft\.kitty)$/i;
const editor =
  /^(?:plain|omawrite|org\.gnome\.texteditor|gnome-text-editor|code|code-oss|codium|dev\.zed\.zed|zed|sublime_text|org\.kde\.kate|gedit)$/i;
const desktop = "/usr/share/applications/";
const check = (file) => {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};
function read(file) {
  try {
    const st = fs.statSync(file);
    return st.isFile() && st.size <= 262144
      ? fs.readFileSync(file, "utf8")
      : "";
  } catch {
    return "";
  }
}
function error(code, message) {
  return Object.assign(new Error(message), { code });
}
function validate(id) {
  if (typeof id !== "string" || !Object.hasOwn(names, id))
    throw error(
      "UNKNOWN_APP",
      "Choose an application from the supported list.",
    );
}
function hasUserManager(env) {
  try {
    return Boolean(
      env.XDG_RUNTIME_DIR &&
      path.isAbsolute(env.XDG_RUNTIME_DIR) &&
      fs.statSync(path.join(env.XDG_RUNTIME_DIR, "systemd/private")).isSocket(),
    );
  } catch {
    return false;
  }
}
function start(file, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      env,
      stdio: "ignore",
      detached: true,
      shell: false,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
async function hyprctl(args, signal) {
  const { stdout } = await exec("/usr/bin/hyprctl", args, {
    signal,
    timeout: 1400,
    maxBuffer: 4194304,
  });
  return stdout.trim();
}

function createLauncher({
  home = os.homedir(),
  env = process.env,
  executable = check,
  readFile = read,
  run = start,
  userManager = hasUserManager,
  ctl = hyprctl,
  pause = sleep,
  menu = async (signal, file, env) =>
    exec(file, ["summon"], { timeout: 3000, signal, env }),
} = {}) {
  const omarchy = "/usr/share/omarchy/bin";
  function sessionEnv() {
    return {
      ...env,
      PATH: [
        "/usr/bin",
        omarchy,
        ...(env.PATH || "").split(":").filter(Boolean),
      ].join(":"),
    };
  }
  function startApp({ file, args, privateWindow }) {
    const childEnv = sessionEnv();
    if (privateWindow || /\/(?:google-chrome(?:-stable)?|chromium)$/.test(file))
      childEnv.ACCESSIBILITY_ENABLED = "1";
    // setsid alone does not escape a supervisor's cgroup. A sibling scope
    // inherits our session sockets without importing the manager's environment.
    const runner = "/usr/bin/systemd-run";
    if (executable(runner) && userManager(env)) {
      return run(
        runner,
        [
          "--user",
          "--scope",
          "--quiet",
          "--collect",
          ...(privateWindow ? ["--description=Opensky browser"] : []),
          "--expand-environment=no",
          "--",
          file,
          ...args,
        ],
        childEnv,
      );
    }
    return run(file, args, childEnv);
  }
  function mimeDefaults() {
    const config = env.XDG_CONFIG_HOME || path.join(home, ".config");
    const userDesktop = path.join(
      env.XDG_DATA_HOME || path.join(home, ".local/share"),
      "applications",
    );
    const mime = [
      path.join(config, "hyprland-mimeapps.list"),
      path.join(config, "mimeapps.list"),
      "/etc/xdg/mimeapps.list",
      path.join(userDesktop, "mimeapps.list"),
      desktop + "mimeapps.list",
    ].map(
      (file) =>
        readFile(file)
          .split(/^\[Default Applications\]\s*$/im)[1]
          ?.split(/^\[/m)[0] || "",
    );
    function handler(key, skipRouter = true) {
      for (const block of mime) {
        const row = block.split(/\r?\n/).find((s) => s.startsWith(key + "="));
        for (const id of row?.slice(key.length + 1).split(";") || []) {
          if (id && (!skipRouter || id !== "omarchy-browser.desktop"))
            return id;
        }
      }
      return "";
    }
    return { userDesktop, handler };
  }
  function plans() {
    const { userDesktop, handler } = mimeDefaults();
    const method = (name, file, ...args) => ({ name, file, args });
    const bin = (file, ...args) => {
      const command = "/usr/bin/" + file;
      return method(
        file,
        file.startsWith("omarchy-") && !executable(command)
          ? omarchy + "/" + file
          : command,
        ...args,
      );
    };
    const route = (match, ...methods) => ({
      match,
      methods: methods.filter((m) => m && executable(m.file)),
    });
    // GIO receives a fixed system desktop file only when its main command is
    // the corresponding installed program. No arbitrary user entry is run.
    function systemEntry(id, allowed) {
      const file = desktop + id + ".desktop";
      const main = readFile(file)
        .split(/^\[Desktop Entry\]\s*$/m)[1]
        ?.split(/^\[/m)[0];
      const command = main?.match(/^Exec=([^\s]+)(?: %[uUfF])?\r?$/m)?.[1];
      return (
        allowed.includes(command) &&
        executable(command) &&
        method(id + ".desktop", "/usr/bin/gio", "launch", file)
      );
    }
    const chrome = route(
      browsers.chrome,
      bin("google-chrome-stable"),
      bin("google-chrome"),
      systemEntry("google-chrome", [
        "/usr/bin/google-chrome-stable",
        "/usr/bin/google-chrome",
      ]),
      method("Chrome package", "/opt/google/chrome/google-chrome"),
    );
    const chromium = route(
      browsers.chromium,
      bin("chromium"),
      bin("chromium-browser"),
      systemEntry("chromium", [
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
      ]),
    );
    const firefox = route(
      browsers.firefox,
      bin("firefox"),
      systemEntry("firefox", ["/usr/bin/firefox"]),
    );
    const configuredBrowser = new Map([
      ["google-chrome.desktop", chrome],
      ["com.google.Chrome.desktop", chrome],
      ["chromium.desktop", chromium],
      ["chromium-browser.desktop", chromium],
      ["firefox.desktop", firefox],
      ["org.mozilla.firefox.desktop", firefox],
    ]).get(
      handler("x-scheme-handler/http") || handler("x-scheme-handler/https"),
    );
    const browser =
      configuredBrowser ||
      route(
        /^(?:google-chrome(?:-stable)?|chromium(?:-browser)?|firefox|brave-browser|brave|zen|vivaldi-stable|microsoft-edge|opera|librewolf|org\.mozilla\.firefox)$/i,
        bin("omarchy-launch-browser"),
        bin("xdg-open", "https://www.google.com"),
      );
    const gmailRoute = route(
      gmail,
      method("Gmail app", path.join(home, ".local/bin/omarchy-gmail")),
      (chrome.methods.length || chromium.methods.length) &&
        bin("omarchy-launch-webapp", "https://mail.google.com/mail/"),
    );
    const email =
      handler("x-scheme-handler/mailto") === "Gmail.desktop"
        ? gmailRoute
        : route(
            /^(?:thunderbird|org\.mozilla\.thunderbird|evolution|org\.gnome\.geary|geary|org\.gnome\.evolution|betterbird)$/i,
            bin("xdg-email"),
          );
    const writing = executable(bin("omarchy-launch-editor").file)
      ? route(editor, bin("omarchy-launch-editor"))
      : executable("/usr/bin/gnome-text-editor")
        ? route(
            /^(?:org\.gnome\.texteditor|gnome-text-editor)$/i,
            bin("gnome-text-editor"),
          )
        : route(/^plain$/i, bin("plain"));
    const player = route(
      spotify,
      bin("spotify"),
      /^Exec=omarchy-launch-webapp https:\/\/open\.spotify\.com\/\s*$/m.test(
        readFile(path.join(userDesktop, "Spotify.desktop")),
      ) && bin("omarchy-launch-webapp", "https://open.spotify.com/"),
    );
    const calculator = executable("/usr/bin/omacalc")
      ? route(/^omacalc$/i, bin("omacalc"))
      : route(
          /^(?:gnome-calculator|org\.gnome\.calculator)$/i,
          bin("gnome-calculator"),
        );
    const codexWrapper = readFile("/usr/bin/codex-desktop");
    const combined = codexWrapper.includes("exec /usr/lib/chatgpt/ChatGPT ");
    return {
      hermes: route(/^(?:hermes|hermes-desktop)$/i, bin("hermes-desktop")),
      claude: route(
        /^(?:claude|claude-desktop|com\.anthropic\.claude)$/i,
        bin("claude-desktop"),
      ),
      // The local codex-desktop package runs ChatGPT. Only accept its
      // class when this wrapper is installed; never run a terminal agent.
      codex: route(
        combined
          ? /^(?:chatgpt|codex|codex-desktop|com\.openai\.codex)$/i
          : /^(?:codex|codex-desktop|com\.openai\.codex)$/i,
        bin("codex-desktop"),
        combined &&
          codexWrapper === readFile("/usr/bin/chatgpt") &&
          bin("chatgpt"),
      ),
      chrome,
      chromium,
      firefox,
      browser,
      calculator,
      terminal: route(
        terminal,
        bin("omarchy-launch-terminal"),
        bin("xdg-terminal-exec"),
      ),
      editor: writing,
      textedit: writing,
      notepad: writing,
      files: route(
        /^(?:folio|nautilus|org\.gnome\.nautilus|thunar|org\.kde\.dolphin|dolphin|nemo|pcmanfm)$/i,
        bin("xdg-open", home),
      ),
      gmail: gmailRoute,
      email,
      mail: email,
      calendar: route(
        /^(?:gnome-calendar|org\.gnome\.calendar)$/i,
        bin("gnome-calendar"),
      ),
      notes: route(/^(?:obsidian|md\.obsidian\.obsidian)$/i, bin("obsidian")),
      music: player,
      spotify: player,
      slack: route(/^(?:slack|com\.slack\.slack)$/i, bin("slack")),
      camera: route(/^(?:snapshot|org\.gnome\.snapshot)$/i, bin("snapshot")),
      settings: route(null, bin("omarchy-menu", "summon")),
    };
  }

  const matchingWindow = (match) => (w) =>
    w &&
    w.mapped === true &&
    !w.hidden &&
    Number.isSafeInteger(w.pid) &&
    w.pid > 0 &&
    typeof w.address === "string" &&
    /^0x[0-9a-f]+$/i.test(w.address) &&
    typeof w.class === "string" &&
    match.test(w.class) &&
    !(
      Object.values(browsers).includes(match) &&
      /^chrome-.*__/.test(String(w.initialClass || "").toLowerCase())
    );
  function summary(id, route) {
    return {
      id,
      name: names[id],
      installed: route.methods.length > 0,
      methods: route.methods.map((m) => m.name),
    };
  }
  function inventory() {
    const apps = plans();
    return Object.keys(names).map((id) => summary(id, apps[id]));
  }
  // One read-only snapshot for a review. No active-window query, focus or
  // launcher calls. A missing compositor is different from zero matches.
  async function inspect(ids, signal) {
    signal?.throwIfAborted();
    if (!Array.isArray(ids))
      throw error("UNKNOWN_APP", "Choose a list of supported applications.");
    const requested = [...ids];
    for (const id of requested) validate(id);
    if (!requested.length) return [];
    const apps = plans();
    let clients = null;
    if (
      env.HYPRLAND_INSTANCE_SIGNATURE &&
      requested.some((id) => apps[id].match)
    ) {
      try {
        const data = JSON.parse(await ctl(["-j", "clients"], signal));
        if (Array.isArray(data)) clients = data;
      } catch {
        // Keep the static installation facts even if window access failed.
      }
    }
    signal?.throwIfAborted();
    return requested.map((id) => {
      const route = apps[id];
      return {
        ...summary(id, route),
        windows:
          clients && route.match
            ? clients.filter(matchingWindow(route.match)).length
            : null,
      };
    });
  }
  function recovery(id) {
    validate(id);
    if (!plans()[id].methods.length) {
      if (id === "chrome")
        return "Google Chrome is unavailable. Install Chrome from Omarchy’s browser menu, then retry.";
      return (
        names[id] +
        " is unavailable. Check the installation and app defaults in Omarchy."
      );
    }
    return (
      "Try opening " +
      names[id] +
      " manually, check that its window appears, then retry."
    );
  }
  async function launch(id, signal) {
    validate(id);
    signal?.throwIfAborted();
    const { methods, match } = plans()[id];
    const permission = () =>
      error(
        "PERMISSION",
        "Check Hyprland access and permissions for " + names[id] + ".",
      );
    const unavailable = () =>
      error(
        "UNVERIFIED",
        "Could not verify " + names[id] + ". " + recovery(id),
      );
    if (!env.HYPRLAND_INSTANCE_SIGNATURE) throw permission();
    if (id === "settings") {
      if (!methods.length) throw error("NOT_INSTALLED", recovery(id));
      try {
        await menu(signal, methods[0].file, sessionEnv());
        signal?.throwIfAborted();
      } catch (e) {
        signal?.throwIfAborted();
        throw e.code === "EACCES" ? permission() : unavailable();
      }
      return { id, method: "omarchy-menu", verified: true };
    }
    const query = async (...args) => {
      signal?.throwIfAborted();
      try {
        // Read via the same bounded Hyprland path as the browser. Leave
        // dispatch on the CLI and never retry an invalid socket response.
        if (
          ctl === hyprctl &&
          args.length === 2 &&
          args[0] === "-j" &&
          (args[1] === "clients" || args[1] === "activewindow")
        ) {
          const data = await require("./hypr-info").read(args[1], signal, {
            env,
            timeout: 1400,
          });
          signal?.throwIfAborted();
          return data;
        }
        const answer = await ctl(args, signal);
        signal?.throwIfAborted();
        return args[0] === "dispatch" ? answer : JSON.parse(answer);
      } catch (e) {
        signal?.throwIfAborted();
        if (e.code === "EACCES" || e.code === "EPERM") throw permission();
        throw error(
          "UNVERIFIED",
          "Could not check Hyprland windows. Verify that the desktop session is running.",
        );
      }
    };
    const suitable = matchingWindow(match);
    // On a workspace that the person asked for, a window on another one doesn't count: a new one
    // is opened. An app that only has one window is brought over, see below.
    const here = ctl === hyprctl ? await where() : null;
    let elsewhere;
    async function where() {
      if (!require("./here").at()) return null;
      const active = JSON.parse(await ctl(["-j", "activeworkspace"], signal).catch(() => "{}"));
      return require("./here").at(active.id ?? 0);
    }
    async function find() {
      const clients = await query("-j", "clients");
      if (!Array.isArray(clients)) throw unavailable();
      const rank = (w) => (w.focusHistoryID >= 0 ? w.focusHistoryID : Infinity);
      const all = clients.filter(suitable).sort((a, b) => rank(a) - rank(b));
      if (!here) return all[0];
      elsewhere = all.find((w) => w.workspace?.id !== here);
      return all.find((w) => w.workspace?.id === here);
    }
    async function fetch() {
      if (!here || !elsewhere) return null;
      if ((await query("dispatch", 'hl.dsp.window.move({ workspace = "' + here + '", follow = false, window = "address:' + elsewhere.address + '" })')) !== "ok") return null;
      await pause(60, undefined, { signal });
      return (await query("dispatch", 'hl.dsp.focus({ workspace = "' + here + '" })')) === "ok" ? find() : null;
    }
    async function confirm(w, method) {
      const active = async () => {
        const current = await query("-j", "activewindow");
        return (
          suitable(current) &&
          current.pid === w.pid &&
          current.address === w.address
        );
      };
      if (!(await active())) {
        // The only interpolation into the dispatcher is a validated hex address.
        if (
          (await query(
            "dispatch",
            'hl.dsp.focus({ window = "address:' + w.address + '" })',
          )) !== "ok"
        )
          throw unavailable();
        for (const ms of focusWaits) {
          if (ms) await pause(ms, undefined, { signal });
          if (await active()) return { id, method, verified: true };
        }
        throw unavailable();
      }
      return { id, method, verified: true };
    }
    const existing = await find();
    if (existing) return confirm(existing, "focus");
    if (!methods.length) throw error("NOT_INSTALLED", recovery(id));

    for (const method of methods) {
      signal?.throwIfAborted();
      try {
        await startApp(method);
      } catch (e) {
        signal?.throwIfAborted();
        if (["EACCES", "EPERM"].includes(e.code)) throw permission();
        continue;
      }
      // A successful spawn only means a helper started. Match an actual
      // application window, including when the launcher hands off and exits.
      const waits = method === methods[0] ? primaryWaits : fallbackWaits;
      let spent = 0;
      for (const ms of waits) {
        await pause(ms, undefined, { signal });
        const window = (await find()) ?? ((spent += ms) > 2500 ? await fetch() : null);
        if (window) return confirm(window, method.name);
      }
    }

    throw unavailable();
  }
  // The ways to start it, the usual one first. Nothing is looked up or brought to the front, also
  // when a window of it is open: where it comes up is for desk-moves.js.
  function ways(id) {
    validate(id);
    const { methods } = plans()[id];
    if (!methods.length) throw error("NOT_INSTALLED", recovery(id));
    return methods.slice(0, 3).map((method) => () => startApp(method));
  }
  // Separate from launch("gmail"). Only a dedicated user confirmation may
  // request a blank compose view. There are no fields or recipient parameters.
  const gmailWrapper = path.join(home, ".local/bin/omarchy-gmail");
  function canCompose() {
    return (
      executable(gmailWrapper) &&
      mimeDefaults().handler("x-scheme-handler/mailto", false) ===
        "Gmail.desktop"
    );
  }
  async function compose(signal) {
    const checkRoute = () => {
      signal?.throwIfAborted();
      if (!canCompose())
        throw error(
          "NOT_INSTALLED",
          "Blank drafts require the Gmail app as your default email handler.",
        );
    };
    const windows = async () => {
      signal?.throwIfAborted();
      const clients = JSON.parse(await ctl(["-j", "clients"], signal));
      signal?.throwIfAborted();
      if (
        !Array.isArray(clients) ||
        clients.some(
          (w) =>
            typeof w?.address !== "string" || !/^0x[0-9a-f]+$/i.test(w.address),
        )
      )
        throw Error("Invalid client list");
      return clients;
    };
    checkRoute();
    if (!env.HYPRLAND_INSTANCE_SIGNATURE)
      throw error(
        "PERMISSION",
        "I need access to Hyprland windows to verify Gmail.",
      );
    let before;
    try {
      // Include hidden windows and clients whose class may change while loading.
      before = new Set((await windows()).map((w) => w.address.toLowerCase()));
    } catch {
      signal?.throwIfAborted();
      throw error(
        "UNVERIFIED",
        "I couldn’t check existing windows. Gmail wasn't launched.",
      );
    }
    checkRoute();
    const suitable = matchingWindow(gmail);
    try {
      await startApp({ file: gmailWrapper, args: ["mailto:"] });
      for (let i = 0; i < 30; i++) {
        await pause(130, undefined, { signal });
        const clients = await windows();
        if (
          clients.some(
            (w) => suitable(w) && !before.has(w.address.toLowerCase()),
          )
        )
          return "A new Gmail window opened. Check that a blank draft appeared. Nothing was sent.";
      }
    } catch {
      signal?.throwIfAborted();
    }
    throw error(
      "UNVERIFIED",
      "I couldn’t verify a new Gmail window. Check Gmail for a blank draft. Nothing was sent.",
    );
  }
  // Only a direct request from the local parser can supply the destination.
  // Do not hand arbitrary schemes or model-generated URLs to an OS dispatcher.
  async function openPage(intent, signal) {
    signal.throwIfAborted();
    if (!env.HYPRLAND_INSTANCE_SIGNATURE)
      throw error("SESSION", "Desktop unavailable.");
    const mail = intent?.kind === "mail";
    let url;
    if (mail) url = require("./mail").url(intent.query);
    else {
      const { parse, publicURL } = require("./browser-commands");
      const check =
        intent?.kind === "siteSearch"
          ? parse("Search " + intent.site + " for " + intent.query)
          : intent?.kind === "openURL" && publicURL(intent.url);
      if (!check?.url || check.url !== intent.url)
        throw error("DESTINATION", "Check the website address.");
      url = check.url;
    }
    const choices = plans();
    const method = [
      ...choices.chrome.methods,
      ...choices.chromium.methods,
    ].find(({ file }) => file !== "/usr/bin/gio");
    if (!method) throw error("NOT_INSTALLED", recovery("chrome"));
    signal.throwIfAborted();
    await startApp({
      file: method.file,
      privateWindow: true,
      args: [
        "--force-renderer-accessibility",
        ...(mail ? ["--app=" + url] : ["--new-window", url]),
      ],
    });
  }
  return {
    inventory,
    inspect,
    launch,
    ways,
    recovery,
    canCompose,
    compose,
    openPage,
  };
}

const api = createLauncher();
function install(linuxModule) {
  if (installed.has(linuxModule)) return;
  const original = linuxModule.linux;
  linuxModule.linux = (...args) => {
    const driver = original(...args);
    if (driver.hypr) driver.launch = api.launch;
    return driver;
  };
  installed.add(linuxModule);
}
module.exports = { ...api, install, createLauncher };
