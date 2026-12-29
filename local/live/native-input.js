"use strict";
// Input for one approved control in a checked desktop window. The caller owns
// the goal, the choice of control and the approval. Nothing here reads a
// model's reply, and no key, position or command can be passed in.
//
// A "kit" holds what a task keeps for its whole length:
//   desktop  native.js createDesktop(), which checks the window every time
//   reader   native-read.js new NativeReader(), one process for the task.
//            Values are compared there and never come back
//   hands    new Hands(desktop), below
// An item is a control exactly as that reader's last "read" gave it.
// Every function returns { ok }, with "why" when the result isn't confirmed.
// A changed window or a person taking over throws, as in browser.js.
const { setTimeout: sleep } = require("node:timers/promises");
const { fail, safeText, aim, placed } = require("./browser");
const hypr = "/usr/bin/hyprctl";
const keys = "/usr/bin/wtype";
// Returns false when a letter of the text can't be typed in this window, and
// "cut" when it was stopped for a window that then never showed.
// Stops in the middle of it when a window comes up and takes the keyboard.
// "by": types it in place of the desktop, see stream() in native-watch.js.
async function typeText({ desktop, by }, target, text, signal) {
  if (target.x11) {
    await desktop.check(target, signal, false);
    return (desktop.typeX11 ?? require("./x11-text").type)(target, text, signal);
  }
  const moved = new AbortController();
  let early = false,
    cut = false;
  const watching = await desktop.watch?.(target.address, (first) => {
    early = first === true && (early || !moved.signal.aborted);
    moved.abort();
  });
  try {
    await desktop.check(target, signal, false);
    if (watching || by) cut = !(await (by ?? desktop).letters(text, [signal, moved.signal]));
    else await desktop.exec(keys, ["-"], signal, text);
    signal.throwIfAborted();
  } finally {
    watching?.close();
  }
  // A window that is only being made. It shows in a moment, or never.
  if (early) {
    await sleep(160, undefined, { signal });
    await desktop.check(target, signal, false);
  } else if (moved.signal.aborted) changed();
  return cut ? "cut" : true;
}
const fixed = ["Tab", "BackSpace", "Home", "Up", "Down", "Left", "Right", "End", "Return", "Escape", "CTRLa", "CTRLEnd", "SHIFTReturn"];
const maxSteps = 40;
const plain = (s) => String(s).normalize("NFKC").replace(/\s+/g, " ").trim();
const alike = (a, b) => plain(a).toLowerCase() === plain(b).toLowerCase();
const changed = (why) =>
  fail("CHANGED", why ?? "The window or control changed. I stopped before going on.");

async function until(look, signal, ms = 600, gap = 20) {
  const end = performance.now() + ms;
  for (;;) {
    const found = await look();
    signal.throwIfAborted();
    if (found) return found;
    if (performance.now() >= end) return found;
    await sleep(gap, undefined, { signal });
  }
}

// The person and Opensky share one pointer and one keyboard. Nobody has to stop for the other:
// before its own input Opensky waits for a gap in the person's, then goes on. A watcher starts as
// soon as our own input ends, so that a step costs no extra wait while nobody touches anything.
// One watcher lives 1.4 s, so the next one starts before it ends, for as long as the turn lasts.
// "stirred" tells that the person did something since our last input: a window that came to the
// front meanwhile may be theirs.
const WATCH = 1200; // Older than this, a watcher may have ended by itself.
const GAP = 120; // This long without the person's input is a gap.
const PATIENCE = 4000; // Somebody who types on and on is not waited for longer than this,
// and not again before every single step.
class Hands {
  stirred = false;
  constructor(desktop, { observe, now = () => performance.now(), renew = 850 } = {}) {
    this.desktop = desktop;
    this.observe = observe ?? ((ms, s) => require("./quiet").observeQuiet(ms, s));
    this.now = now;
    this.renew = renew;
  }
  async #cursor(signal) {
    const { x, y } = await this.desktop.query("cursorpos", signal);
    return { x, y };
  }
  async #watch(ms, signal) {
    this.since = this.now();
    this.gate = await this.observe(ms, signal).catch(() => null);
    signal.throwIfAborted();
    this.#next(signal);
  }
  #next(signal) {
    clearTimeout(this.timer);
    if (!this.gate) return;
    this.timer = setTimeout(() => (this.turning = this.#turn(signal).catch(() => (this.lost = true))), this.renew);
    this.timer.unref?.();
  }
  // No answer from one that may have ended by itself says nothing.
  #saw(ok) {
    if (!ok && this.now() - this.since < 1390) this.stirred = true;
    if (!ok) this.lost = true;
  }
  // Asks the watcher what it saw, with the next one already watching.
  async #turn(signal) {
    const { gate } = this;
    if (!gate) return;
    this.gate = null;
    const begun = this.now();
    const next = await this.observe(40, signal).catch(() => null);
    this.#saw(await gate.finish());
    this.gate = next;
    this.since = begun;
    if (!next) this.lost = true;
    if (!signal.aborted) this.#next(signal);
  }
  async #settle() {
    clearTimeout(this.timer);
    await this.turning;
    this.turning = null;
    clearTimeout(this.timer);
  }
  // Right before our own input: until the person's hands rest for a moment.
  async still(signal) {
    await this.#settle();
    const { gate, at, since } = this;
    this.gate = null;
    if (gate && !this.lost) this.#saw(await gate.finish());
    else await gate?.close();
    signal.throwIfAborted();
    if (!gate || this.lost || this.now() - since >= WATCH) this.restless = (await this.desktop.idle(signal, GAP, this.restless ? PATIENCE / 8 : PATIENCE)) === false;
    this.lost = false;
    this.due = true;
    this.at = await this.#cursor(signal);
    if (at && (at.x !== this.at.x || at.y !== this.at.y)) this.stirred = true;
    // Where the person has it when nothing of ours needs it, see back().
    if (!this.left || this.left.x !== this.at.x || this.left.y !== this.at.y) this.home = this.at;
  }
  // Whether the person did anything since our last input, as of now.
  async look(signal) {
    await this.#settle();
    if (!this.stirred) await this.#turn(signal);
    return this.stirred;
  }
  // Whether they are typing: they did something, and the pointer is where it was.
  async typing(signal) {
    const { at } = this;
    if (!at || !(await this.look(signal))) return false;
    const { x, y } = await this.#cursor(signal);
    return x === at.x && y === at.y;
  }
  // For a step nobody is asked about: true only if it is known that nobody
  // touched anything. Every doubt means the person is asked.
  async quiet(signal) {
    await this.#settle();
    if (this.stirred || this.lost || !this.gate || this.now() - this.since >= WATCH) return false;
    await this.#turn(signal);
    if (this.stirred || this.lost) return false;
    const { x, y } = await this.#cursor(signal);
    return !this.at || (x === this.at.x && y === this.at.y);
  }
  // Right after our own input. "at" is where we left the pointer.
  async own(signal, at) {
    await this.#settle();
    await this.gate?.close();
    this.gate = null;
    this.stirred = this.lost = false;
    // "acted": when something was last pressed or typed here. A look alone is no such thing.
    if (this.due) this.acted = this.now();
    this.due = false;
    if (at) this.at = this.left = { x: at.x, y: at.y };
    await this.#watch(40, signal);
    this.at ??= await this.#cursor(signal);
  }
  // While there is time anyway, such as during an answer: the next input then need not wait.
  async begin(signal) {
    const { stirred } = this;
    await this.rest();
    this.stirred = stirred;
    const [at] = await Promise.all([this.#cursor(signal), this.#watch(GAP, signal)]);
    this.at ??= at;
  }
  // A new card, or the end of the task. The pointer may be anywhere now.
  async rest() {
    await this.#settle();
    const { gate } = this;
    this.gate = this.at = null;
    this.stirred = this.lost = false;
    await gate?.close();
  }
  // The end of the work: the pointer goes back to where the person had it, unless they
  // have taken it somewhere else since.
  async back(signal) {
    const { home, left } = this;
    this.home = this.left = null;
    if (!home || !left) return;
    const now = await this.#cursor(signal);
    if (Math.hypot(now.x - left.x, now.y - left.y) < 2 && Math.hypot(home.x - left.x, home.y - left.y) > 2) await this.desktop.move(home, signal);
  }
}

// The window as it is now, for the reader. Its title may have gained an
// unsaved mark since the first change, so only the window itself has to match.
async function windows({ desktop }, target, signal) {
  const { pid, address, rect, title } = await desktop.check(target, signal, false);
  return [{ address, pid, title, rect, front: true }];
}
// The same control, in the same place, in the window in front. Or stop.
async function same(kit, target, item, signal, expect) {
  const list = await windows(kit, target, signal);
  const checks = [{ ...item, expect }];
  const [now] = (await kit.reader.check(list, checks, { signal })) ?? [];
  if (!now?.found) changed();
  return now;
}
// A button that every row of a list has must still be in the row the person
// saw. Lists use the same button again for another row while they scroll.
async function sameRow(kit, target, item, signal) {
  if (item.row === undefined) return;
  const seen = await until(async () => kit.reader.read(await windows(kit, target, signal), { signal }), signal);
  const now = seen && [...seen.controls, ...seen.unnamed].find((c) => c.id === item.id);
  if (!now || now.row !== item.row) changed();
}
// A drop-down with its value, and its choices while it is open.
async function menu(kit, target, item, signal) {
  const seen = await kit.reader.read(await windows(kit, target, signal), { signal });
  if (!seen) return null; // Something was still opening or closing.
  const now = [...seen.controls, ...seen.unnamed].find((c) => c.id === item.id);
  // An open list can hide the label it is named after, never the control.
  if (now?.role !== item.role) changed();
  const toolkit = seen.windows[0].kit;
  // A Qt list that was left with Escape still says what was under the pointer.
  // Without a name of its own, such a box is called what it holds.
  const own = toolkit === "qt" && !now.expanded && now.choices?.includes(now.name);
  return { ...now, kit: toolkit, ...(own && { selection: now.name }) };
}

// Moves to a control, looks once more, and only then presses.
async function reach(kit, target, item, signal, { press = true, look } = {}) {
  const { desktop, hands } = kit;
  const popup = !!look;
  look ??= async () => {
    await same(kit, target, item, signal);
    await sameRow(kit, target, item, signal);
  };
  const p = aim(item);
  await placed(desktop, p, signal, async () => {
    await hands.still(signal);
    await desktop.pointCheck(target, p, signal, false, popup);
    await desktop.move(p, signal);
    hands.at = p;
    await look();
    await desktop.pointCheck(target, p, signal, true, popup);
  });
  if (press) await desktop.press(signal);
  await hands.own(signal, p);
}
// One fixed key, sent by the compositor to the checked window and no other.
// GTK 3 ignores such keys from a virtual keyboard, and Ctrl+A as well.
async function key(kit, target, name, signal, mods = "") {
  if (!fixed.includes(mods + name) || !/^0x[0-9a-f]{1,16}$/i.test(target.address))
    fail("KEY", "Choose a different step.");
  await kit.desktop.check(target, signal, false);
  const sent = await kit.desktop.exec(
    hypr,
    [
      "dispatch",
      `hl.dsp.send_shortcut({ mods = "${mods}", key = "${name}", window = "address:${target.address}" })`,
    ],
    signal,
  );
  if (sent !== "ok") changed();
}

// One press on one control the caller has just read and may use.
const press = (kit, target, item, signal) => reach(kit, target, item, signal);

// A field made of small date boxes or parts, or a calendar.
const dated = (kit, target, item, value, signal) =>
  require("./native-dates")[item.cal ? "calendar" : item.parted ? "parts" : "boxes"]({ kit, target, item, signal, windows, same, reach, key, until, changed }, value);

// Replaces what a field holds, or with "add" puts the value after it.
async function fill(kit, target, item, value, signal, { commit = true, add = false, clear = false } = {}) {
  if ((item.format || item.parted) && !add) return dated(kit, target, item, value, signal);
  const { desktop, hands } = kit;
  if (
    item.role !== "textbox" ||
    !item.editable ||
    (clear ? value !== "" : !safeText(value)) ||
    (add && item.number) ||
    (item.number && !clear && !/^[-+]?\d{1,15}(?:[.,]\d{1,10})?$/.test(value))
  )
    fail("INPUT", "Please enter this value yourself.");
  const now = await same(kit, target, item, signal, value);
  if (now.match && !add) return { ok: true, already: true };
  if (!now.focused || !now.active) {
    await reach(kit, target, item, signal);
    const ready = async () => (await same(kit, target, item, signal)).focused;
    if (!(await until(ready, signal))) return { ok: false, why: "focus" };
  }
  if (add) {
    await hands.still(signal);
    await key(kit, target, "End", signal, item.lines ? "CTRL" : "");
    await hands.own(signal);
    const end = await until(async () => {
      const r = await kit.reader.atEnd(await windows(kit, target, signal), item, { signal });
      return r.ready ? r : null;
    }, signal);
    if (!end) return { ok: false, why: "end" };
    if (end.gap === "line") {
      // Return alone sends what is in many message boxes.
      await hands.still(signal);
      await key(kit, target, "Return", signal, "SHIFT");
      await hands.own(signal);
    }
    await hands.still(signal);
    await desktop.check(target, signal, false);
    await desktop.exec(keys, ["-"], signal, (end.gap === "space" ? " " : "") + value);
    await hands.own(signal);
    const there = async () => {
      const list = await windows(kit, target, signal);
      return (await kit.reader.check(list, [{ ...item, expect: value, after: true }], { signal }))?.[0]?.match;
    };
    return (await until(there, signal)) ? { ok: true } : { ok: false, why: "value" };
  }
  // Typing over anything but the whole old value would leave a wrong one.
  const whole = async () =>
    (await kit.reader.selectAll(await windows(kit, target, signal), item, { signal })).selected;
  if (!(await whole())) {
    await key(kit, target, "a", signal, "CTRL");
    if (!(await until(whole, signal, 250))) return { ok: false, why: "select" };
  }
  await hands.still(signal);
  await desktop.check(target, signal, false);
  if (clear) await key(kit, target, "BackSpace", signal);
  else await desktop.exec(keys, ["-"], signal, value);
  await hands.own(signal);
  // Many apps take a value over only when the focus leaves the field. In a
  // text area Tab would be typed instead.
  if (commit && !item.lines) {
    await hands.still(signal);
    await key(kit, target, "Tab", signal);
    await hands.own(signal);
  }
  let own = 0;
  const holds = async () => {
    const c = await same(kit, target, item, signal, value);
    // Some apps write a time, a number or a code their own way. That has to
    // stay so for a moment. A longer look may still find the exact value.
    return c.match || (c.like && ++own > 5) ? c : null;
  };
  const got = await until(holds, signal);
  return got ? { ok: true, ...(!got.match && { like: true }) } : { ok: false, why: "value" };
}

// Moves a slider to a number: a press where that number is, then arrow keys,
// with the app's own number read after each one.
async function slide(kit, target, item, value, signal) {
  const { hands } = kit;
  const [low, , high, by] = item.scale ?? [];
  const wanted = Number(String(value).replace(",", "."));
  if (item.role !== "slider" || !(low < high) || !Number.isFinite(wanted))
    fail("INPUT", "Please set this yourself.");
  if (wanted < low || wanted > high) return { ok: false, why: "range" };
  const read = async () => {
    const seen = await until(async () => kit.reader.read(await windows(kit, target, signal), { signal }), signal);
    const now = seen?.controls.find((c) => c.id === item.id && c.role === "slider" && c.name === item.name && c.row === item.row);
    if (!now?.scale) changed();
    return now;
  };
  const fits = (v) => Math.abs(v - wanted) <= Math.max(1e-6, (high - low) * 1e-4);
  let now = await read();
  if (fits(now.scale[1])) return { ok: true, already: true };
  const [x, y, w, h] = now.box;
  const level = w >= h;
  const part = (wanted - low) / (high - low);
  const long = level ? w : h,
    pad = Math.min(level ? h / 2 : w / 2, long / 6);
  const along = pad + (long - 2 * pad) * (level ? part : 1 - part);
  const spot = level ? [Math.round(x + along), y + Math.floor(h / 2), 1, 1] : [x + Math.floor(w / 2), Math.round(y + along), 1, 1];
  // Presses that many points beside the place where the number should be.
  const at = async (off) => {
    now = await read();
    const was = now.scale[1];
    const [px, py] = [spot[0] + (level ? off : 0), spot[1] + (level ? 0 : off)];
    if (px < x || py < y || px >= x + w || py >= y + h) return;
    await reach(kit, target, { ...now, aim: [px, py, 1, 1] }, signal);
    await until(async () => (await read()).scale[1] !== was, signal, off ? 120 : 300);
    return (await read()).scale[1];
  };
  let up = "Right",
    turned = false,
    gap = by > 0 ? by : 0; // What one arrow key changes, once it is known.
  const press = async (name, from) => {
    await hands.still(signal);
    await key(kit, target, name, signal);
    await hands.own(signal);
    const moved = await until(async () => (await read()).scale[1] !== from, signal, 300);
    if (moved && name !== "Home") gap = Math.abs((await read()).scale[1] - from);
    return moved;
  };
  // Arrow keys towards the number: true once it is met, "focus" without the
  // focus, false when it lies between two steps or the slider stays put.
  const walk = async () => {
    let was;
    for (let i = 0; i < maxSteps; i++) {
      now = await read();
      const here = now.scale[1];
      if (fits(here)) return true;
      if (!now.focused) return "focus";
      if (was !== undefined) {
        if ((was - wanted) * (here - wanted) < 0) {
          // It stepped over the number. The nearer side of it is kept.
          if (Math.abs(was - wanted) < Math.abs(here - wanted)) await press(was < here === (up === "Right") ? "Left" : "Right", here);
          return false;
        }
        // Some sliders count the other way round.
        if (Math.abs(here - wanted) > Math.abs(was - wanted)) {
          if (turned) return false;
          turned = true;
          up = up === "Right" ? "Left" : "Right";
        }
      }
      was = here;
      if (!(await press(here < wanted === (up === "Right") ? "Right" : "Left", here))) return false;
    }
    return fits((await read()).scale[1]);
  };
  const steps = (v) => gap > 0 && Math.abs((v - wanted) / gap - Math.round((v - wanted) / gap)) < 1e-3;
  await at(0);
  let met = await walk();
  // A press can land between two steps, and then no arrow key ever meets the
  // number. A press right beside it can land on one. Never by way of the far
  // end: a volume must not be full for a moment on its way to a half.
  let last = (await read()).scale[1];
  for (const off of met ? [] : [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7]) {
    const here = await at(off);
    if (here === undefined) continue;
    if (here === last && Math.abs(off) > 2) break; // Presses change nothing here.
    last = here;
    if (fits(here) || steps(here)) {
      met = await walk();
      if (met) break;
    }
  }
  // Close to the low end it can be counted from there.
  if (!met && gap > 0 && (wanted - low) / gap <= maxSteps && steps(low)) {
    const here = (await read()).scale[1];
    if (here === low || (await press("Home", here))) met = await walk();
  }
  if (met === true) return { ok: true };
  if (met === "focus") return { ok: false, why: "focus" };
  await walk(); // As near as it gets.
  const near = (await read()).scale[1];
  return fits(near) ? { ok: true } : { ok: false, why: "value", step: by, near: Number(near.toFixed(3)) };
}

// Picks one exact choice of a drop-down, with a click or single keys.
async function choose(kit, target, item, option, signal) {
  const { hands } = kit;
  if (item.role !== "combobox" || !safeText(option))
    fail("INPUT", "Please choose this yourself.");
  const look = async () =>
    (await until(() => menu(kit, target, item, signal), signal)) ?? changed();
  const holds = (c) => !c.expanded && !!c.selection && alike(c.selection, option);
  let now = await look();
  if (now.name !== item.name || (item.row !== undefined && now.row !== item.row)) changed();
  if (holds(now)) return { ok: true, already: true };
  if (!now.expanded) {
    await reach(kit, target, now, signal);
    now = await until(async () => {
      const c = await look();
      return c.expanded && c.options?.length ? c : null;
    }, signal, 1000);
  }
  if (!now) return { ok: false, why: "closed" };
  // Escape would close a dialog behind it, so only while the list is open.
  const leave = async (why) => {
    const choices = now.options.map((c) => c.name);
    // A list that has only just appeared can miss the first one.
    for (let i = 0; i < 3 && (await look()).expanded; i++) {
      await hands.still(signal);
      await key(kit, target, "Escape", signal);
      await hands.own(signal);
      await until(async () => !(await look()).expanded, signal, 250);
    }
    return { ok: false, why, choices };
  };
  const find = (c) => (c.options ?? []).filter((o) => alike(o.name, option));
  if (find(now).length > 1) return leave("several");
  // GTK 4 builds only the rows near the visible ones.
  if (!find(now).length && (now.placed || now.options.length < 20))
    return leave("missing");
  const on = (c) => c.options.findIndex((o) => o.at);
  for (let step = 0; ; step++) {
    const [wanted] = find(now);
    // Qt draws its list where it says, and Return there can also press the
    // default button of the dialog behind it. Elsewhere the highlight counts.
    if (wanted?.box && now.kit === "qt") {
      await reach(kit, target, { role: "choice", box: wanted.box }, signal, {
        look: async () => {
          const [again] = find(await look());
          if (!again?.box?.every((n, i) => n === wanted.box[i])) changed();
        },
      });
      break;
    }
    if (wanted?.at && now.kit !== "qt") {
      await hands.still(signal);
      if (!find(await look())[0]?.at) changed();
      await key(kit, target, "Return", signal);
      await hands.own(signal);
      break;
    }
    if (step >= maxSteps) return leave("far");
    const was = on(now);
    const before = now.options[was]?.name;
    const marked = now.options[was]?.selected;
    const up = wanted && was > now.options.indexOf(wanted);
    await hands.still(signal);
    await key(kit, target, up ? "Up" : "Down", signal);
    await hands.own(signal);
    const next = await until(async () => {
      const c = await look();
      if (!c.expanded) changed();
      const o = c.options[on(c)];
      // The first key in GTK 4 can only mark the row that has the highlight.
      return o && (o.name !== before || o.selected !== marked) ? c : null;
    }, signal, 300, 8);
    if (!next) return leave("stuck");
    now = next;
  }
  const shown = await until(async () => holds(await look()), signal, 900);
  return shown ? { ok: true } : { ok: false, why: "value" };
}

// Rests the pointer on something, for controls or a tip that appear only then.
// "seen" says when they have. A tip takes about half a second.
async function hover(kit, target, item, signal, { seen, ms = 1000 } = {}) {
  await reach(kit, target, item, signal, { press: false });
  if (!seen) return { ok: true };
  const found = await until(seen, signal, ms, 40);
  return found ? { ok: true, found } : { ok: false, why: "nothing" };
}

// The order after moving one name next to another.
function reordered(order, name, beside, side) {
  const rest = order.filter((n) => n !== name);
  const i = rest.indexOf(beside);
  return [...rest.slice(0, i + (side === "after")), name, ...rest.slice(i + (side === "after"))];
}
const equal = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);

// Drags "item" by its handle (or the row itself) to just before or after "to".
// "order" reads the names of all rows. "name" and "beside" are these two rows
// in it. The result counts only if every other row kept its place.
async function reorder(
  kit,
  target,
  { item, to, name, beside, side, order },
  signal,
  move = require("./pointer").drag,
) {
  const { desktop, hands } = kit;
  if (!["before", "after"].includes(side)) throw RangeError("side");
  const first = await order();
  const once = (n) => first.filter((other) => other === n).length === 1;
  if (name === beside || !once(name) || !once(beside))
    return { ok: false, why: "several" };
  const wanted = reordered(first, name, beside, side);
  if (equal(first, wanted)) return { ok: true, already: true };
  await same(kit, target, to, signal);
  const from = aim(item);
  const [x, y, w, h] = to.box;
  // Rows can also sit side by side.
  const across = from.y >= y && from.y < y + h && (from.x < x || from.x >= x + w);
  const near = (start, size) =>
    Math.round(start + size * (side === "before" ? 0.2 : 0.8));
  const end = across
    ? { x: near(x, w), y: from.y }
    : { x: from.x >= x && from.x < x + w ? from.x : Math.round(x + w / 2), y: near(y, h) };
  await hands.still(signal);
  await desktop.pointCheck(target, from, signal, false);
  await desktop.pointCheck(target, end, signal, false);
  const dropped = await move(from, end, signal, {
    // The rows must be where they were when the person said yes.
    start: async () =>
      (await same(kit, target, item, signal)).found && equal(await order(), first),
    // Still the same window, with the row under the pointer.
    end: async () => (await same(kit, target, to, signal)).found,
  });
  await hands.own(signal, dropped ? end : undefined);
  if (!dropped) {
    await hands.rest();
    changed();
  }
  const ok = await until(async () => equal(await order(), wanted), signal, 1200, 40);
  return ok ? { ok: true } : { ok: false, why: "order", first, order: await order() };
}

const createKit = ({ desktop, reader, hands = new Hands(desktop) }) => ({
  desktop,
  reader,
  hands,
});
module.exports = { createKit, Hands, typeText, press, fill, slide, choose, hover, reorder, reordered };
