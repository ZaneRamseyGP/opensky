"use strict";
// What can be done with the windows of this desktop, wherever they are: moved, closed, laid out,
// opened on a workspace that nobody looks at. Everything goes to Hyprland, nothing uses the pointer,
// and the person stays where they are unless they asked to go somewhere.
const { setTimeout: sleep } = require("node:timers/promises");
const path = require("node:path");
const run = require("node:util").promisify(require("node:child_process").execFile);
const hyprctl = async (args, signal) => (await run("/usr/bin/hyprctl", args, { signal, timeout: 3000, maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
const address = /^0x[0-9a-f]{1,16}$/i;
const browsers = /chrom|firefox|librewolf|brave|vivaldi|zen|edge/i;
const usable = (list) => list.filter((w) => w.mapped && !w.hidden && w.pid !== process.pid && address.test(w.address)).sort((a, b) => a.focusHistoryID - b.focusHistoryID);
// A page made into an app of its own has no tabs.
const tabbed = (w) => browsers.test(w.class) && !/^(?:chrome|msedge|brave|chromium)-.+__/.test(w.class);

class Moves {
  constructor({ signal, ctl = hyprctl, wait = 1500, env = process.env, start = null } = {}) {
    Object.assign(this, { signal, ctl, wait, env, begin: start });
  }
  async json(what) {
    return JSON.parse(await this.ctl(["-j", what], this.signal));
  }
  async windows() {
    return usable(await this.json("clients"));
  }
  async at() {
    return (await this.json("activeworkspace")).id;
  }
  async send(code) {
    return (await this.ctl(["dispatch", code], this.signal)) === "ok";
  }
  async until(is, ms = this.wait) {
    for (const end = performance.now() + ms; ; await sleep(25, undefined, { signal: this.signal })) {
      const got = await is();
      if (got || performance.now() > end) return got;
    }
  }
  async window(a) {
    return (await this.windows()).find((w) => w.address === a);
  }
  // Each answers whether it is so now, never whether it was asked for.
  async go(to) {
    if ((await this.at()) === to) return true;
    await this.send(`hl.dsp.focus({ workspace = "${+to}" })`);
    return this.until(async () => (await this.at()) === to);
  }
  async show(w) {
    await require("./see-loop").bring({ exec: async (_, args) => this.ctl(args, this.signal) }, w.address, this.signal);
    return this.until(async () => (await this.json("activewindow")).address === w.address);
  }
  async move(w, to) {
    await this.send(`hl.dsp.window.move({ workspace = "${+to}", follow = false, window = "address:${w.address}" })`);
    return this.until(async () => (await this.window(w.address))?.workspace.id === to);
  }
  // Asks the window to close, as its own X does. "asks" when it is still there with a question.
  async close(w) {
    const before = new Set((await this.windows()).map((c) => c.address));
    await this.send(`hl.dsp.window.close({ window = "address:${w.address}" })`);
    const got = await this.until(async () => {
      const all = await this.windows();
      if (!all.some((c) => c.address === w.address)) return "closed";
      return all.some((c) => c.pid === w.pid && !before.has(c.address)) && "asks";
    }, 2500);
    return got || "open";
  }
  async full(w, mode) {
    const now = { fullscreen: 2, maximized: 1 }[mode] ?? 0;
    if (now) await this.send(`hl.dsp.window.fullscreen({ mode = "${mode}", action = "set", window = "address:${w.address}" })`);
    else for (const m of ["fullscreen", "maximized"]) if ((await this.window(w.address))?.fullscreen) await this.send(`hl.dsp.window.fullscreen({ mode = "${m}", action = "unset", window = "address:${w.address}" })`);
    return this.until(async () => ((await this.window(w.address))?.fullscreen ?? 0) === now);
  }
  async float(w, on) {
    await this.send(`hl.dsp.window.float({ action = "${on ? "on" : "off"}", window = "address:${w.address}" })`);
    return this.until(async () => (await this.window(w.address))?.floating === !!on);
  }
  async pin(w, on) {
    if (on && !w.floating) await this.float(w, true);
    await this.send(`hl.dsp.window.pin({ action = "${on ? "on" : "off"}", window = "address:${w.address}" })`);
    return this.until(async () => (await this.window(w.address))?.pinned === !!on);
  }
  async center(w) {
    if (!w.floating) await this.float(w, true);
    return this.send(`hl.dsp.window.center({ window = "address:${w.address}" })`);
  }
  // By so many parts of the screen: 0.1 is a tenth of it.
  async grow(w, x, y) {
    const m = (await this.json("monitors")).find((m) => m.id === w.monitor) ?? (await this.json("monitors"))[0];
    const by = [m.width / m.scale * x, m.height / m.scale * y].map(Math.round);
    await this.send(`hl.dsp.window.resize({ x = ${by[0]}, y = ${by[1]}, relative = true, window = "address:${w.address}" })`);
    return this.until(async () => {
      const now = await this.window(w.address);
      return now && (now.size[0] !== w.size[0] || now.size[1] !== w.size[1]);
    }, 500);
  }
  async swap(a, b) {
    const was = a.at.join();
    await this.send(`hl.dsp.window.swap({ target = "address:${b.address}", window = "address:${a.address}" })`);
    return this.until(async () => (await this.window(a.address))?.at.join() !== was, 700);
  }
  // The first beside the second, the first on the left. Other windows of the workspace stay out of
  // it: with some there, the two get an empty one. Answers the workspace, or null.
  async beside(pair, to, over = false) {
    const all = await this.windows(), mine = new Set(pair.map((w) => w.address));
    to ??= pair.some((w) => w.workspace.id === all[0]?.workspace.id) ? all[0].workspace.id : pair[0].workspace.id;
    if (all.some((w) => w.workspace.id === to && !w.floating && !mine.has(w.address))) to = free(all, to) ?? to;
    for (const w of pair) {
      if (w.fullscreen) await this.full(w, "none");
      if (w.floating) await this.float(w, false);
      if (w.workspace.id !== to && !(await this.move(w, to))) return null;
    }
    const now = async () => {
      const all = await this.windows();
      return pair.map((w) => all.find((c) => c.address === w.address));
    };
    let [a, b] = await now();
    if (!a || !b) return null;
    const beside = (a, b) => over ? Math.abs(a.at[1] - b.at[1]) > 40 : Math.abs(a.at[0] - b.at[0]) > 40;
    if (!beside(a, b)) {
      // It splits the window that has the keyboard, so only where the person is.
      const front = await this.json("activewindow");
      if ((await this.at()) === to) {
        await this.show(b);
        await this.send(`hl.dsp.layout("togglesplit")`);
        await this.until(async () => beside(...(await now())), 700);
        if (front?.address && mine.has(front.address)) await this.show(front);
      }
      [a, b] = await now();
    }
    if (beside(a, b) && (over ? a.at[1] > b.at[1] : a.at[0] > b.at[0])) await this.swap(a, b);
    return beside(...(await now())) ? to : null;
  }
  // ---- Opening ----
  // What "start" opens comes up on that workspace, and the person's own stays as it is.
  async open(start, to, { ms = 9000, splash = () => false, notThis = null } = {}) {
    const before = new Set((await this.json("clients")).map((w) => w.address)), here = await this.at();
    const quiet = to !== here;
    if (quiet) await this.#rule(to, notThis);
    try {
      // Another way to start it comes in when the first brought up nothing.
      const ways = [start].flat(), first = ways.length > 1 ? 4000 : ms;
      const fresh = async () => (await this.windows()).find((c) => !before.has(c.address) && !splash(c)) ?? null;
      let w = null;
      for (const [i, way] of ways.entries()) {
        try {
          await way();
        } catch (e) {
          this.signal?.throwIfAborted();
          if (i === ways.length - 1) throw e;
          continue;
        }
        if ((w = await this.until(fresh, i ? ms : first))) break;
      }
      if (!w) return null;
      // Some draw nothing and tell nothing while nobody sees them, unless they are told otherwise.
      if (quiet) await this.awake(w, true);
      if (w.workspace.id !== to) await this.move(w, to);
      if (quiet && (await this.at()) !== here) await this.go(here);
      return (await this.window(w.address)) ?? null;
    } finally {
      if (quiet) await this.ctl(["eval", "if opensky_place then opensky_place:set_enabled(false) end"]).catch(() => {});
    }
  }
  #rule(to, notThis) {
    const cls = notThis ? `negative:^(${notThis.replace(/[^\w.-]/g, ".")})$` : ".*";
    // Should Opensky end in between, it ends by itself.
    return this.ctl(["eval", `if opensky_place then opensky_place:set_enabled(false) end opensky_place = hl.window_rule({ name = "opensky-place", match = { class = "${cls}" }, workspace = "${+to} silent", no_initial_focus = true }) local own = opensky_place hl.timer(function() own:set_enabled(false) end, { timeout = 15000, type = "oneshot" })`], this.signal);
  }
  async awake(w, on) {
    for (const [prop, value] of [["focus_on_activate", on ? "0" : "unset"], ["render_unfocused", on ? "1" : "unset"]])
      await this.ctl(["dispatch", `hl.dsp.window.set_prop({ window = "address:${w.address}", prop = "${prop}", value = "${value}" })`]).catch(() => {});
  }
  // ---- Tabs ----
  // The tabs of these browser windows by the address of the window: { "0x…": [[name, selected], …] }.
  async tabs(list) {
    const all = list.filter(tabbed);
    if (!all.length) return {};
    const frames = (await this.#ask([[...new Set(all.map((w) => w.pid))]])) ?? [];
    this.frames = new Map();
    const got = {};
    for (const w of all) {
      // Two windows can show the same page: each gets a frame of its own.
      const i = frames.findIndex((f) => f.pid === w.pid && (f.title === w.title || w.title.startsWith(f.title + " - ") || f.tabs.some(([name, on]) => on && name && w.title.startsWith(name))));
      if (i < 0) continue;
      const [f] = frames.splice(i, 1);
      got[w.address] = f.tabs;
      this.frames.set(w.address, f.title);
    }
    return got;
  }
  async #ask(words) {
    const env = { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" };
    for (const key of ["DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS", "XDG_RUNTIME_DIR"]) if (this.env[key]) env[key] = this.env[key];
    try {
      return JSON.parse((await run("/usr/bin/python3", ["-I", "-B", path.join(__dirname, "window-tabs.py"), ...words.map((w) => JSON.stringify(w))], { env, signal: this.signal, timeout: 2500, maxBuffer: 1024 * 1024 })).stdout);
    } catch {
      this.signal?.throwIfAborted();
      return null;
    }
  }
  // Brings a tab up inside its window, also where nobody sees it. A browser takes the keys for it
  // only in front, but its own action for the tab always.
  async tab(w, n, count) {
    const was = (await this.window(w.address))?.title, fox = /firefox|librewolf|zen/i.test(w.class);
    const key = (mods, key) => this.send(`hl.dsp.send_shortcut({ mods = "${mods}", key = "${key}", window = "address:${w.address}" })`);
    const mod = fox ? "ALT" : "CTRL", is = async () => ((await this.window(w.address))?.title ?? was) !== was;
    if (this.frames?.has(w.address) && (await this.#ask([[], [w.pid, this.frames.get(w.address), n]])) && (await this.until(is, 1200))) {
      this.frames.set(w.address, (await this.window(w.address))?.title);
      return true;
    }
    if (n <= 8) await key(mod, String(n));
    else {
      await key(mod, "9"); // The last one.
      for (let i = count; i > n; i--) await key("CTRL", "Page_Up");
    }
    return this.until(is, 1200);
  }
}
// The first workspace with nothing on it.
const free = (windows, ...not) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].find((n) => !not.includes(n) && !windows.some((w) => w.workspace?.id === n)) ?? null;
module.exports = { Moves, free, usable, tabbed, browsers };
