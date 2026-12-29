"use strict";
// Foreground-only Wayland browser controls. The caller owns the goal and
// review. Labels, process arguments and clipboard contents are never logged.
const { below, beneath } = require("./native-front");
const { execFile, execFileSync } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const { readlink } = require("node:fs/promises");
const { homedir } = require("node:os");
const path = require("node:path");
const { withStandby } = require("./accessible");
const run = promisify(execFile);
const hypr = "/usr/bin/hyprctl";
const keys = "/usr/bin/wtype";
const pointer = path.join(homedir(), ".local/bin/wlrctl");
const chromeApp = /^(?:gmail|chrome-mail\.google\.com(?:__|[-.]))/i;
const chrome =
  /^(?:google-chrome(?:-stable)?|com\.google\.chrome|chromium(?:-browser)?|org\.chromium\.chromium)$/i;
const browser =
  /^(?:org\.mozilla\.firefox|firefox|brave-browser(?:-stable)?|brave|vivaldi-stable|microsoft-edge(?:-stable)?|librewolf|zen-browser)$/i;
// Fixed key chords only. Web, page and model text cannot supply a key name.
const shortcuts = Object.freeze({
  back: ["alt", "Left"],
  forward: ["alt", "Right"],
  reload: ["ctrl", "r"],
  newTab: ["ctrl", "t"],
  nextTab: ["ctrl", "Tab"],
  previousTab: ["ctrl", "shift", "Tab"],
  closeTab: ["ctrl", "w"],
  reopenTab: ["ctrl", "shift", "t"],
  zoomIn: ["ctrl", "equal"],
  zoomOut: ["ctrl", "minus"],
  resetZoom: ["ctrl", "0"],
  top: ["ctrl", "Home"],
  bottom: ["ctrl", "End"],
  pageDown: ["Page_Down"],
  pageUp: ["Page_Up"],
  history: ["ctrl", "h"],
  downloads: ["ctrl", "j"],
  bookmarks: ["ctrl", "shift", "o"],
  printPreview: ["ctrl", "p"],
  find: ["ctrl", "f"],
  findNext: ["ctrl", "g"],
  findPrevious: ["ctrl", "shift", "g"],
  escape: ["Escape"],
});
function fail(code, message) {
  throw Object.assign(Error(message), { code });
}
function changed() {
  fail(
    "CHANGED",
    "The browser moved or lost focus. Select the intended tab and retry.",
  );
}
// Takes the pointer to a place. The person may push it away in that moment: then it goes there
// again, and nothing was pressed.
async function placed(desktop, p, signal, go) {
  for (let i = 0; ; i++) {
    try {
      return await go(i > 0);
    } catch (e) {
      signal.throwIfAborted();
      if (i === 4 || !["CHANGED", "POINTER"].includes(e.code)) throw e;
      const at = await desktop.query("cursorpos", signal);
      if (at?.x === p.x && at?.y === p.y) throw e;
    }
  }
}
function allowedWindow(w) {
  return (
    w?.mapped === true &&
    !w.hidden &&
    w.pid > 0 &&
    Number.isSafeInteger(w.pid) &&
    /^0x[0-9a-f]{1,16}$/i.test(w.address) &&
    Array.isArray(w.at) &&
    Array.isArray(w.size) &&
    w.at.length === 2 &&
    w.size.length === 2 &&
    [...w.at, ...w.size].every(Number.isSafeInteger) &&
    w.size[0] > 60 &&
    w.size[1] > 40 &&
    Number.isSafeInteger(w.workspace?.id)
  );
}
function browserWindow(w) {
  if (!allowedWindow(w) || w.pid === process.pid) return null;
  const app = chromeApp.test(w.class) || chromeApp.test(w.initialClass);
  if (!app && !(chrome.test(w.class) || browser.test(w.class))) return null;
  if (!app && /^chrome-.*__/.test(String(w.initialClass || "").toLowerCase()))
    return null;
  return {
    pid: w.pid,
    address: w.address,
    class: w.class,
    workspace: w.workspace.id,
    rect: [...w.at, ...w.size],
    title: String(w.title || ""),
    browser: true,
    app,
    chrome: app || chrome.test(w.class),
  };
}
function same(a, b, strict = true) {
  return (
    !!a &&
    !!b &&
    a.pid === b.pid &&
    a.address === b.address &&
    a.class === b.class &&
    a.workspace === b.workspace &&
    a.rect.every((n, i) => n === b.rect[i]) &&
    (!strict || a.title === b.title)
  );
}
// The person asks for work in any window, private ones too.
const protectedTitle = () => false;
function usable(w) {
  if (!w)
    fail("BROWSER", "Select the browser tab you want me to use, then retry.");
  return w;
}
async function trusted(w) {
  if (!w) return false;
  const file = await readlink("/proc/" + w.pid + "/exe").catch(() => "");
  return w.chrome
    ? /^(?:\/opt\/google\/chrome(?:-beta|-unstable)?\/chrome|\/usr\/lib\/chromium(?:-browser)?\/(?:chromium|chrome))$/.test(
        file,
      )
    : /^\/(?:usr\/lib|opt)\/(?:firefox|librewolf|brave(?:-bin)?|brave.com\/brave|microsoft\/msedge|vivaldi|zen-browser)\/(?:firefox|firefox-bin|librewolf|brave|msedge|vivaldi-bin|zen)$/.test(
        file,
      );
}
async function command(file, args, signal, stdin) {
  signal.throwIfAborted();
  // Text goes through our own helper, see native-watch.js.
  if (file === keys && args.length === 1 && args[0] === "-") ({ file, args } = require("./native-watch").typing);
  const job = run(file, args, {
    timeout: 1600,
    maxBuffer: 4 * 1024 * 1024,
    signal,
  });
  if (stdin !== undefined) {
    job.child.stdin.on("error", () => {});
    job.child.stdin.end(stdin);
  }
  const { stdout } = await job;
  signal.throwIfAborted();
  return stdout.trim();
}
async function inspect(key, signal) {
  return require("./hypr-info").read(key, signal, { timeout: 1600 });
}
function select(clients, describe = browserWindow) {
  let w = clients.find((c) => c.focusHistoryID === 0);
  const ws = w?.workspace?.id;
  for (
    let i = 1;
    i <= 2 && w?.pid === process.pid && /^Opensky(?: Live)?$/.test(w.title);
    i++
  )
    w = clients.find((c) => c.focusHistoryID === i);
  if (!w || w.workspace?.id !== ws) return null;
  return describe(w);
}
function contains([x, y, w, h], point) {
  return point.x >= x && point.x < x + w && point.y >= y && point.y < y + h;
}
// "popup" is for a menu the checked window opened. It may hang over the edge.
function uncovered(clients, layers, target, p, popup = false) {
  if (!popup && !contains(target.rect, p)) return false;
  const own = clients.find((c) => c.address === target.address && c.pid === target.pid);
  if (
    clients.some(
      (w) =>
        allowedWindow(w) &&
        w.address !== target.address &&
        (w.pinned || w.workspace?.id === target.workspace) &&
        (w.floating || w.pinned) &&
        !below(w, own) &&
        !beneath(clients, w, own) &&
        contains([...w.at, ...w.size], p),
    )
  )
    return false;
  for (const { levels } of Object.values(layers)) {
    if (!levels) return false;
    for (const level of [2, 3])
      for (const r of levels[level] || []) {
        if (r.alpha !== 0 && contains([r.x, r.y, r.w, r.h], p)) return false;
      }
  }
  return true;
}
function safeText(text) {
  return (
    typeof text === "string" &&
    text.length <= 4000 &&
    !!text.trim() &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text)
  );
}
// Where to click. The middle of a narrow number box is its minus button in
// GTK 4, and the buttons are always at the far end, so stay near the start.
// A reader that knows a safer part of the control gives it as "aim".
function aim(control) {
  const box = control.aim ?? control.box;
  if (!control.number) return center({ box });
  const [x, y, w, h] = box;
  return {
    x: x + Math.max(1, Math.min(16, Math.floor(w / 5))),
    y: y + Math.floor(h / 2),
  };
}
function center(control) {
  const [x, y, w, h] = control.box;
  return { x: x + Math.floor(w / 2), y: y + Math.floor(h / 2) };
}
class Desktop {
  // The bar's synchronous intent selector shares plain click commands with
  // the native desktop controller. Only intercept them for a browser.
  candidate() {
    if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return null;
    try {
      return !!select(
        JSON.parse(
          execFileSync(hypr, ["-j", "clients"], {
            timeout: 250,
            maxBuffer: 4 * 1024 * 1024,
            stdio: ["ignore", "pipe", "ignore"],
          }),
        ),
      );
    } catch {
      return null;
    }
  }
  constructor({
    query = inspect,
    exec = command,
    verify = trusted,
    describe = browserWindow,
    accept = usable,
    quiet = require("./quiet").waitQuiet,
    move = require("./pointer").move,
    tree = require("./accessible"),
    ocr = (...args) => require("./page-ocr").snapshot(...args),
    launcher = require("./launch"),
  } = {}) {
    Object.assign(this, {
      query,
      exec,
      verify,
      describe,
      accept,
      quiet,
      move,
      tree,
      ocr,
      launcher,
    });
  }
  async check(target, signal, strict = true) {
    const active = this.describe(await this.query("activewindow", signal));
    if (!same(target, active, strict) || !(await this.verify(active)))
      changed();
    signal.throwIfAborted();
    return this.accept(active);
  }
  async focus(signal, expected) {
    const clients = await this.query("clients", signal);
    const target = this.accept(select(clients, this.describe));
    if ((expected && !same(target, expected)) || !(await this.verify(target)))
      changed();
    if (
      !clients.some(
        (c) => c.address === target.address && c.focusHistoryID === 0,
      )
    ) {
      const prior = clients.find((c) => c.focusHistoryID === 0);
      const fresh = await this.query("activewindow", signal);
      if (
        prior?.pid !== process.pid ||
        prior.address !== fresh.address ||
        fresh.pid !== prior.pid
      )
        changed();
      const res = await this.exec(
        hypr,
        [
          "dispatch",
          'hl.dsp.focus({ window = "address:' + target.address + '" })',
        ],
        signal,
      );
      if (res !== "ok") changed();
    }
    return this.check(target, signal);
  }
  async open(intent, signal) {
    const before = await this.query("clients", signal);
    const seen = new Set(before.map((w) => w.pid + "/" + w.address));
    const existing = (w) => seen.has(w.pid + "/" + w.address);
    const prior = before.find((c) => c.focusHistoryID === 0);
    const mail = intent.kind === "mail";
    await this.launcher.openPage(intent, signal);
    const deadline = performance.now() + 4800;
    do {
      await sleep(45, undefined, { signal });
      const raw = await this.query("activewindow", signal);
      const active = browserWindow(raw);
      if (
        active &&
        !existing(active) &&
        active.chrome &&
        (!mail ? !active.app : active.app) &&
        (await this.verify(active))
      ) {
        return usable(active);
      }
      if (
        raw?.address &&
        raw.address !== prior?.address &&
        raw.pid !== process.pid &&
        !active &&
        !existing(raw)
      )
        changed();
    } while (performance.now() < deadline);
    fail(
      "OPEN",
      "I launched Chrome but couldn’t verify a new foreground window. Select it to continue.",
    );
  }
  async snapshot(
    target,
    signal,
    { ocr = false, semanticOnly = false, prepared, afterPageKey = false } = {},
  ) {
    await this.check(target, signal);
    let result =
      !ocr &&
      (await this.tree.snapshot(target, signal, prepared, afterPageKey));
    let source = "atspi";
    // Newly mapped Wayland tabs can have a title before their accessibility
    // tree is registered. Retry the read once, bound to the same active tab.
    if (
      !ocr &&
      !afterPageKey &&
      !result &&
      (this.probed !== target.pid || performance.now() - this.lastTry > 2100)
    ) {
      this.probed = target.pid;
      this.lastTry = performance.now();
      result = await withStandby(this.tree, signal, async (retry) => {
        await sleep(80, undefined, { signal });
        await this.check(target, signal);
        return this.tree.snapshot(target, signal, retry);
      });
    }
    if (!result && !semanticOnly && !afterPageKey) {
      await this.check(target, signal);
      result = await this.ocr(target, signal);
      source = "ocr";
    }
    await this.check(target, signal);
    if (!result)
      fail(
        "READ",
        "I can’t see this page clearly. Bring its controls into view and retry, or use Live to select the area.",
      );
    return {
      controls: result.controls,
      content: result.content,
      title: target.title,
      source,
      ...(result.host && { host: result.host }),
      ...(result.signIn && { signIn: true }),
      ...(result.withheld && { withheld: true }),
      ...(result.popup && { popup: result.popup }),
    };
  }
  // Until the person's hands rest for "ms". Somebody who types on and on is not waited
  // for longer than "most": the work goes on beside them.
  async idle(signal, ms = 160, most = 4000) {
    // Answers whether there was one.
    const end = performance.now() + most;
    while (!(await this.quiet(ms, signal))) {
      signal.throwIfAborted();
      if (performance.now() >= end) return false;
      await sleep(30, undefined, { signal });
    }
    return true;
  }
  // Only a reviewed Chrome page click may overlap the idle observation with
  // the post-approval read. The observation belongs to this target and turn.
  async prepareClick(target, signal) {
    const { waitQuiet, observeQuiet } = require("./quiet");
    if (
      this.quiet !== waitQuiet ||
      !target?.browser ||
      !target.chrome ||
      target.app
    )
      return;
    const idle = await observeQuiet(180, signal);
    if (!idle) return;
    return {
      click: (item, validate) =>
        this.#point(target, item, signal, true, validate, idle),
      close: () => idle.close(),
    };
  }
  // While text is typed: "moved" is called when another window gets the keyboard.
  async watch(address, moved) {
    const known = await this.query("clients").catch(() => null);
    return require("./native-watch").watch(address, moved, { known: known?.map((c) => c.address) });
  }
  // Types into the window that has the keyboard, until one of these is aborted.
  stream(signs) {
    return require("./native-watch").stream(signs);
  }
  letters(text, stops) {
    return require("./native-watch").letters(text, stops);
  }
  // The last step of a click. The caller has just checked the place.
  async press(signal) {
    await this.exec(pointer, ["pointer", "click", "left"], signal);
  }
  async pointCheck(target, p, signal, placed, popup = false) {
    const [clients, layers, pos] = await Promise.all([
      this.query("clients", signal),
      this.query("layers", signal),
      placed && this.query("cursorpos", signal),
    ]);
    if (!uncovered(clients, layers, target, p, popup))
      fail("COVERED", "Something covers the control. Move it aside and retry.");
    if (placed && (pos?.x !== p.x || pos?.y !== p.y)) changed();
    await this.check(target, signal);
  }
  // For one approved card with several inputs. The first one waits for idle
  // hands as always. From then on a watcher starts right after each input of
  // ours, and the pointer has to be where it was left.
  hands() {
    if (this.quiet === require("./quiet").waitQuiet)
      return new (require("./native-input").Hands)(this);
  }
  point(target, item, signal, click = false, validate, hands) {
    return this.#point(target, item, signal, click, validate, null, hands);
  }
  async #point(target, item, signal, click, validate, idle, hands) {
    const p = aim(item);
    if (hands) await hands.still(signal);
    else if (idle) {
      signal.throwIfAborted();
      const rests = typeof validate === "function" && (await idle.finish());
      signal.throwIfAborted();
      if (!rests) await this.idle(signal);
    } else await this.idle(signal, 180);
    await placed(this, p, signal, async (again) => {
      if (again) await this.idle(signal);
      await this.pointCheck(target, p, signal, false);
      await this.move(p, signal);
      if (hands) hands.at = p;
      if (click && validate && !(await validate()))
        fail(
          "CHANGED",
          "The control changed as I moved the pointer. I stopped before clicking.",
        );
      await this.pointCheck(target, p, signal, true);
    });
    if (click) await this.press(signal);
    await hands?.own(signal, p);
  }
  async type(target, text, signal, guard) {
    if (!safeText(text) || typeof guard !== "function")
      fail("INPUT", "Please enter this value yourself.");
    await this.idle(signal, 110);
    if (!(await guard()))
      fail(
        "FIELD",
        "I couldn’t confirm the focused field. No text was entered.",
      );
    await this.check(target, signal);
    await this.exec(keys, ["-"], signal, text);
    await this.check(target, signal, false);
  }
  // Only the two reviewed page keys can share an idle observation with
  // the fresh page read. No general key, modifier or field guard is
  // accepted by the returned single-use function.
  async preparePageKey(target, action, signal) {
    const { waitQuiet, observeQuiet } = require("./quiet");
    if (
      this.quiet !== waitQuiet ||
      !target?.browser ||
      !target.chrome ||
      target.app ||
      !["pageDown", "pageUp"].includes(action)
    )
      return;
    signal.throwIfAborted();
    const idle = await observeQuiet(160, signal);
    if (!idle) return;
    return {
      send: () => this.#key(target, action, signal, undefined, idle),
      close: () => idle.close(),
    };
  }
  async key(target, action, signal, guard) {
    return this.#key(target, action, signal, guard);
  }
  async #key(target, action, signal, guard, idle) {
    if (
      !Object.hasOwn(shortcuts, action) ||
      (target.app &&
        ![
          "find",
          "findNext",
          "findPrevious",
          "pageUp",
          "pageDown",
          "escape",
        ].includes(action))
    )
      fail("KEY", "Choose a regular browser window for this shortcut.");
    if (idle) {
      signal.throwIfAborted();
      const rests = await idle.finish();
      signal.throwIfAborted();
      if (!rests) await this.idle(signal);
    } else await this.idle(signal);
    if (guard && !(await guard()))
      fail(
        "FIELD",
        "Click a blank area of the page, away from any fields or menus, then continue.",
      );
    await this.check(target, signal);
    const chord = shortcuts[action],
      mods = chord.slice(0, -1);
    await this.exec(
      keys,
      [
        ...mods.flatMap((m) => ["-M", m]),
        "-k",
        chord.at(-1),
        ...mods.reverse().flatMap((m) => ["-m", m]),
      ],
      signal,
    );
  }
  async find(target, query, signal) {
    if (!safeText(query))
      fail("INPUT", "Please enter this search text yourself.");
    await this.key(target, "find", signal);
    if (!this.tree.findBar)
      fail(
        "FIELD",
        "I opened Find. Please type the search there while I can’t verify its focus.",
      );
    const inspect = async (prepared) => {
      await this.check(target, signal);
      return this.tree.findBar(target, signal, prepared);
    };
    // Overlap imports with the normal idle interval and any Find retries.
    // Never reuse an earlier inspection, even while the title is unchanged.
    await withStandby(this.tree, signal, (first) =>
      this.type(target, query, signal, async () => {
        if (await inspect(first)) return true;
        for (let i = 0; i < 2; i++) {
          const found = await withStandby(this.tree, signal, async (next) => {
            await sleep(70, undefined, { signal });
            return inspect(next);
          });
          if (found) return true;
        }
        return false;
      }),
    );
  }
}
module.exports = {
  Desktop,
  allowedWindow,
  browserWindow,
  protectedTitle,
  same,
  select,
  safeText,
  uncovered,
  center,
  aim,
  placed,
  fail,
  shortcuts,
};
