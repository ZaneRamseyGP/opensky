"use strict";
// One reader process for one task. native-read.py only looks. This side owns
// its life and lets through nothing but the facts listed here.
// The caller checks the windows with the compositor before and after a read.
const { spawn } = require("node:child_process");
const path = require("node:path");
const pageFields = require("./page-fields");

const LIFE = 120000; // Since the last question.
const ROLES = new Set([
  "button",
  "link",
  "textbox",
  "checkbox",
  "radio",
  "tab",
  "switch",
  "combobox",
  "menuitem",
  "slider",
  "calendar",
  "row",
  "image",
]);
const flags = [
  "editable",
  "number",
  "lines",
  "parted",
  "typing",
  "focused",
  "disabled",
  "checked",
  "selected",
  "pressed",
  "expanded",
  "placed",
  "covered",
  "onTop",
  "hidden",
  "empty",
];
// Each process counts from one again. This keeps the numbers of an earlier one
// from being taken for things the present one has seen.
const TURN = 1e6;
const whole = Number.isSafeInteger;
const words = (s, most) =>
  typeof s === "string" && !!s.trim() && s.length <= most && !/[\p{C}]/u.test(s);
const texts = (list, count, most) =>
  Array.isArray(list) ? list.filter((s) => words(s, most)).slice(0, count) : [];
const place = (box, [x, y, w, h]) =>
  Array.isArray(box) &&
  box.length === 4 &&
  box.every(whole) &&
  box[2] > 0 &&
  box[3] > 0 &&
  box[0] >= x - 2 &&
  box[1] >= y - 2 &&
  box[0] + box[2] <= x + w + 2 &&
  box[1] + box[3] <= y + h + 2;

function control(c, windows) {
  const at = windows[c?.win];
  if (!at || !whole(c.id) || !ROLES.has(c.role)) return null;
  const { rect } = at;
  const out = { id: c.id, win: c.win, address: at.address, role: c.role };
  if (c.name !== undefined) {
    if (!words(c.name, 128)) return null;
    out.name = c.name;
  }
  if (c.hidden === true) {
    // Comes up when pointed at. It has no place yet, only where to point.
    if (!place(c.over, rect)) return null;
    out.over = c.over;
  } else if (place(c.box, rect)) {
    out.box = c.box;
    if (place(c.aim, rect)) out.aim = c.aim;
  } else if (!c.away) return null;
  for (const f of flags) if (typeof c[f] === "boolean") out[f] = c[f];
  if (["tooltip", "placeholder", "near", "row"].includes(c.by)) out.by = c.by;
  if (["up", "down", "left", "right"].includes(c.away)) out.away = c.away;
  if (words(c.row, 160)) out.row = c.row;
  // The number in a number box, only when the reader was asked for it.
  if (c.number === true && typeof c.now === "string" && /^-?\d{1,6}(?:\.\d{1,2})?$/.test(c.now)) out.now = c.now;
  // Not a stated control: words that listen for a click, or only words.
  // "drawn" is a picture or a sign, with nothing known but its place.
  if (["click", "text", "drawn"].includes(c.plain)) out.plain = c.plain;
  if (out.plain && c.reacts === true) out.reacts = true;
  // Where a link of a page leads, for the check here only, and whether it stands in a menu of the page.
  if (c.role === "link" && typeof c.to === "string" && c.to.length <= 1024 && /^[\x21-\x7e]+$/.test(c.to)) (out.to = c.to), (out.nav = c.nav === true);
  if (words(c.near, 80)) out.near = c.near;
  if (words(c.hint, 80)) out.hint = c.hint;
  if (words(c.selection, 100)) out.selection = c.selection;
  const choices = texts(c.choices, 60, 100);
  if (choices.length) out.choices = choices;
  // Where a slider stands: from, now, to, and one step if the app says so.
  if (c.role === "slider" && Array.isArray(c.scale) && c.scale.length === 4 && c.scale.slice(0, 3).every(Number.isFinite))
    out.scale = [...c.scale.slice(0, 3), Number.isFinite(c.scale[3]) && c.scale[3] > 0 ? c.scale[3] : 0];
  if (typeof c.form === "string" && /^[yMdxHhmsAPap ,.:/T-]{4,40}$/.test(c.form)) out.form = c.form;
  if (c.format !== undefined) {
    const dated = pageFields.dated(c, (b) => place(b, rect));
    if (!dated) return null;
    Object.assign(out, dated);
  } else if (c.role === "calendar") return null;
  if (Array.isArray(c.options))
    out.options = c.options
      .filter((o) => words(o?.name, 100))
      .slice(0, 60)
      .map((o) => ({
        name: o.name,
        selected: o.selected === true,
        at: o.at === true,
        ...(place(o.box, rect) && { box: o.box }),
      }));
  return out;
}
function known(state, windows) {
  if (!state || state.error || state.moved || !Array.isArray(state.windows)) return null;
  const all = (list) =>
    (Array.isArray(list) ? list : []).slice(0, 200).map((c) => control(c, windows)).filter(Boolean);
  const stated = all(state.controls).filter((c) => c.name);
  const lists = (Array.isArray(state.lists) ? state.lists : [])
    .filter((l) => windows[l?.win])
    .slice(0, 24)
    .map((l) => ({
      win: l.win,
      name: words(l.name, 80) ? l.name : "",
      rows: texts(l.rows, 60, 100),
      ...(l.plain === "text" && { plain: true }),
    }));
  const answered = (r) =>
    Object.fromEntries(
      ["found", "active", "focused", "match", "unsettled", "covered"]
        .filter((k) => typeof r?.[k] === "boolean")
        .map((k) => [k, r[k]]),
    );
  return {
    windows: windows.map((w, i) => {
      const s = state.windows[i];
      if (!s || s.missing || s.address !== w.address) return { address: w.address, missing: true };
      return {
        address: w.address,
        active: s.active === true,
        kit: /^[a-z\d .-]{1,24}$/i.test(s.kit) ? s.kit : "",
        // Whole lines, to judge a warning by. The caller sends only their start.
        text: texts(s.text, 80, 1200),
        notices: texts(s.notices, 8, 240),
        tips: texts(s.tips, 4, 200),
        // Read, but its words never go to the cloud.
        password: s.password === true,
        secret: whole(s.secret) ? s.secret : 0,
        // Words it couldn't take over, or too many of them.
        odd: s.odd === true || (Array.isArray(s.text) && s.text.some((t) => !words(t, 1200))),
        terminal: s.terminal === true,
        blocked: s.blocked === true,
        partial: s.partial === true,
        covers: (Array.isArray(s.covers) ? s.covers : []).slice(0, 4).map((c) => ({
          name: words(c?.name, 80) ? c.name : "",
          text: words(c?.text, 1200) ? c.text : "",
          ...((c?.held === true || (!!c?.text && !words(c.text, 1200))) && { held: true }),
        })),
        scrolls: (Array.isArray(s.scrolls) ? s.scrolls : []).filter((way) => way === "up" || way === "down"),
        unread: (Array.isArray(s.unread) ? s.unread : []).filter((b) => place(b, w.rect)).slice(0, 8),
      };
    }),
    controls: stated.filter((c) => c.plain !== "text"),
    // Lines and cards that nobody says can be used. They are kept apart, so a
    // changed word in one is still only a changed word.
    plain: stated.filter((c) => c.plain === "text"),
    // Nothing says what these are. Only a picture can.
    unnamed: all(state.unnamed).filter((c) => !c.name),
    // Date and time fields made of small boxes, when it works by sight.
    dates: all(state.dates),
    lists: lists.filter((l) => !l.plain).slice(0, 16),
    plainLists: lists.filter((l) => l.plain),
    // Only to tell a tip that came up next to something. Never sent.
    words: (Array.isArray(state.words) ? state.words : [])
      .filter((t) => windows[t?.win] && words(t.text, 80) && place(t.box, windows[t.win].rect))
      .slice(0, 200)
      .map((t) => ({ address: windows[t.win].address, text: t.text, box: t.box })),
    // Rows that have to be scrolled into view first.
    beyond: (Array.isArray(state.beyond) ? state.beyond : [])
      .filter((c) => whole(c?.id) && windows[c.win] && words(c.name, 128) && ["up", "down"].includes(c.away))
      .slice(0, 300)
      .map((c) => ({ id: c.id, win: c.win, address: windows[c.win].address, role: "row", name: c.name, away: c.away })),
    // Windows of the same apps that the caller didn't name, such as a new dialog.
    others: (Array.isArray(state.others) ? state.others : []).slice(0, 8).map((o) => ({
      pid: whole(o?.pid) ? o.pid : 0,
      title: words(o?.title, 160) ? o.title : "",
      active: o?.active === true,
      modal: o?.modal === true,
      size: Array.isArray(o?.size) && o.size.length === 2 && o.size.every(whole) ? o.size : null,
    })),
    more: state.more === true,
    digest: /^[a-f\d]{16}$/.test(state.digest) ? state.digest : "",
    ...(typeof state.changed === "boolean" && { changed: state.changed }),
    ...(Array.isArray(state.checks) && { checks: state.checks.map(answered) }),
    ms: whole(state.ms) ? state.ms : 0,
  };
}
const local = (bus) => /^unix:(?:path=\/|abstract=)[^;\r\n]+$/.test(bus || "");
const want = (w) => ({
  address: w.address,
  pid: w.pid,
  title: String(w.title ?? ""),
  rect: w.rect,
  front: w.front === true,
});
const asked = (c) => ({
  id: c.id,
  role: c.role,
  // The reader knows a control without a name by an empty one.
  name: c.name ?? "",
  box: c.box,
  ...(typeof c.expect === "string" && { expect: c.expect }),
  ...(c.after === true && { after: true }),
  ...(c.format && { format: c.format }),
});

class NativeReader {
  // Set when the request changes a number by an amount, such as "two more".
  numbers = false;
  // Set by see-loop.js: also what can be used although nothing calls it a control.
  sight = false;
  // Set by see-loop.js in long work: also where the links of a page lead.
  links = false;
  #child = null;
  #waiting = null;
  #line = Promise.resolve();
  #count = 0;
  #turn = -1;
  constructor({ launch = spawn, env = process.env, life = LIFE } = {}) {
    Object.assign(this, { launch, env, life });
  }
  // Can be called early. A read does it when needed.
  start() {
    if (this.#child) return;
    const env = { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" };
    const session = {};
    for (const key of ["DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS"])
      if (this.env[key]) {
        if (!local(this.env[key])) throw Error("The accessibility bus is not on this computer.");
        session[key] = this.env[key];
      }
    if (!Object.keys(session).length) throw Error("No accessibility bus.");
    const child = this.launch(
      "/usr/bin/python3",
      ["-I", "-B", path.join(__dirname, "native-read.py")],
      { env, stdio: ["pipe", "pipe", "ignore"] },
    );
    this.#child = child;
    child.turn = ++this.#turn;
    const gone = () => {
      if (this.#child === child) this.#child = null;
      clearTimeout(child.life);
      if (this.#waiting?.child === child) this.#waiting.done(null);
    };
    this.#live(child);
    child.once("error", gone);
    child.once("close", gone);
    child.stdin.on("error", () => {});
    let rest = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (part) => {
      rest += part;
      if (rest.length > 2e6) return child.kill("SIGKILL");
      for (let end; (end = rest.indexOf("\n")) >= 0; ) {
        const line = rest.slice(0, end);
        rest = rest.slice(end + 1);
        let reply;
        try {
          reply = JSON.parse(line);
        } catch {
          return child.kill("SIGKILL");
        }
        if (this.#waiting?.child === child && reply?.id === this.#waiting.id) this.#waiting.done(reply);
      }
    });
    child.stdin.write(JSON.stringify(session) + "\n");
  }
  // Two minutes after the last question. A card in between never outlives it.
  #live(child) {
    clearTimeout(child.life);
    child.life = setTimeout(() => child.kill("SIGKILL"), this.life);
    child.life.unref?.();
  }
  close() {
    this.#child?.kill("SIGKILL");
    this.#child = null;
  }
  // One question at a time, in order.
  #ask(request, signal, most) {
    const turn = this.#line.then(async () => {
      signal?.throwIfAborted();
      this.start();
      const child = this.#child;
      this.#live(child);
      const id = ++this.#count;
      // Something seen by an earlier process is not known to this one.
      const own = (n) => (whole(n) && Math.floor(n / TURN) === child.turn ? n % TURN : 0);
      if (request.checks) request = { ...request, checks: request.checks.map((c) => ({ ...c, id: own(c.id) })) };
      const reply = await new Promise((done) => {
        this.#waiting = { child, id, done };
        const stop = () => {
          child.kill("SIGKILL");
          done(null);
        };
        const timer = setTimeout(stop, most);
        signal?.addEventListener("abort", stop, { once: true });
        this.#waiting.end = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", stop);
        };
        child.stdin.write(JSON.stringify({ ...request, id }) + "\n");
      });
      this.#waiting.end();
      this.#waiting = null;
      signal?.throwIfAborted();
      if (child.turn && reply)
        for (const c of [reply.controls, reply.unnamed, reply.beyond].flatMap((l) => (Array.isArray(l) ? l : [])))
          if (whole(c?.id)) c.id += child.turn * TURN;
      return reply;
    });
    this.#line = turn.catch(() => {});
    return turn;
  }
  // windows: [{ address, pid, title, rect, front }], already checked.
  async read(windows, { checks = [], signal } = {}) {
    const list = windows.map(want);
    return known(
      await this.#ask({ do: "read", windows: list, checks: checks.map(asked), ...(this.numbers && { numbers: true }), ...(this.sight && { sight: true }), ...(this.links && { links: true }) }, signal, 3000),
      list,
    );
  }
  // Answers as soon as something is different, or after ms.
  async wait(windows, from, ms, { checks = [], signal } = {}) {
    const list = windows.map(want);
    return known(
      await this.#ask({ do: "wait", windows: list, from, ms, checks: checks.map(asked), ...(this.numbers && { numbers: true }), ...(this.sight && { sight: true }), ...(this.links && { links: true }) }, signal, 3000 + ms),
      list,
    );
  }
  // Just before a press: the same control, in the same place, in the same window.
  // With expect, whether it holds that. Its content is never returned.
  async check(windows, checks, { signal } = {}) {
    const r = await this.#ask(
      { do: "check", windows: windows.map(want), checks: checks.map(asked), ...(this.sight && { sight: true }) },
      signal,
      2500,
    );
    if (!Array.isArray(r?.checks) || r.checks.length !== checks.length) return null;
    return r.checks.map((c) => ({
      found: c?.found === true,
      active: c?.active === true,
      focused: c?.focused === true,
      ...(typeof c?.match === "boolean" && { match: c.match }),
      // The same value, written the app's own way.
      ...(c?.like === true && { like: true }),
      ...(whole(c?.part) && { part: c.part }),
      ...(c?.torn === true && { torn: true }),
      ...(c?.unsettled === true && { unsettled: true }),
    }));
  }
  // Selects everything in the focused field. True only if that was seen.
  async selectAll(windows, field, { signal } = {}) {
    const r = await this.#ask(
      { do: "select", windows: windows.map(want), checks: [asked(field)] },
      signal,
      2500,
    );
    return { selected: r?.selected === true, empty: r?.empty === true };
  }
  // What the cells of a sheet show that were just written, from the one at a place on the screen
  // or with a name on, what stands near them in the same columns, and whether the caret has come
  // to the cell "end". Null where the app doesn't tell.
  async cells(window, { at, rows, wide, end, signal } = {}) {
    const r = await this.#ask({ do: "cells", windows: [want(window)], at, rows, wide, end }, signal, 1500);
    const texts = (l) => Array.isArray(l) && l.every((t) => typeof t === "string");
    if (r?.found !== true || !/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(r.first) || !Array.isArray(r.rows) || r.rows.length !== rows || !r.rows.every((l) => texts(l) && l.length === wide) || !Array.isArray(r.near) || r.near.length !== wide || !r.near.every(texts)) return null;
    return { first: r.first, rows: r.rows, near: r.near, caret: r.caret === true };
  }
  // Whether the caret is after everything in the focused field, and what has to
  // come before more words: "line", "space" or nothing.
  async atEnd(windows, field, { signal } = {}) {
    const r = await this.#ask(
      { do: "end", windows: windows.map(want), checks: [asked(field)] },
      signal,
      2500,
    );
    return { ready: r?.ready === true, gap: ["line", "space"].includes(r?.gap) ? r.gap : "" };
  }
}
module.exports = { NativeReader };
