"use strict";
// Pointing at something in a window that may not be on any list, and pressing
// only what was approved. The model gives a place. This side says what is
// really there, shows it on a card, and looks again right before the press.
//
//   const point = new SeePoint({ desktop, reader, hands });
//   const look  = await point.look(target, { signal });
//   const found = await point.find(look, { x, y }, { signal, button });
//   const card  = point.card(found);              // what the person is shown
//   const done  = await point.press(found, { signal });
//
// "target" is a window as native.js createDesktop().focus() gives it. It has to
// be one the request is about: that is decided elsewhere, and so is whether a
// card is needed. Nothing here approves anything. No picture leaves from here.
//
// find() answers { ok: false, why } with "outside", "covered" or "changed", or
//   { ok: true, name, by, kind, row, value, path, another, beside, box, ... }.
//   An empty name means that nobody could say what it is, and the card says so.
// press() answers { ok: true } or { ok: false, why, look }. Then the target was
//   not pressed. "why" is one of
//     window     it moved, changed its size or is no longer in front
//     covered    something else lies over the place. dimmed: over the window
//     gone, name, moved, state, disabled, unsettled   the app says so
//     looks, row   other words or another sign at the place, or beside it
//     around     two things look alike here, and something in the window changed
//     menu, entry, several   its menu could not be opened again as it was
//     used       pressed already, or never approved
//   "reopened" says that the menu was opened again. It may still be open.
//   A person taking over throws, as elsewhere.
// still(approved, fresh) tells whether a yes for one find counts for a later one.
const { execFile } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");
const { deflateSync, crc32 } = require("node:zlib");
const path = require("node:path");
const { homedir } = require("node:os");
const { fail } = require("./browser");
const sight = require("./see-point-read");
const naming = require("./see-point-name");
const hand = require("./see-point-hand");
const bare = require("./see-point-tap");
const { alike, equal, holds, middle, grow, cross, plain } = sight;

const wlrctl = path.join(homedir(), ".local/bin/wlrctl");
const wtype = "/usr/bin/wtype";
// How far a menu of a window may reach over its edge.
const REACH = 280;
const count = (list, ok) => list.reduce((n, l) => n + !!ok(l), 0);
const area = ([, , w, h]) => w * h;
const joined = (a, b) => {
  const x = Math.min(a[0], b[0]),
    y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};
const cut = (a, b) => {
  const x = Math.max(a[0], b[0]),
    y = Math.max(a[1], b[1]);
  return [x, y, Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x), Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y)];
};
const inside = (box, p) => holds(box, p);
// A capture takes only whole places.
const outer = ([x, y, w, h]) => [Math.floor(x), Math.floor(y), Math.ceil(x + w) - Math.floor(x), Math.ceil(y + h) - Math.floor(y)];
const contains = (a, b) => b[0] >= a[0] - 1 && b[1] >= a[1] - 1 && b[0] + b[2] <= a[0] + a[2] + 1 && b[1] + b[3] <= a[1] + a[3] + 1;
// A time or how long something plays, in seconds. Anything else is null.
const clock = (t) => {
  const m = /^[-–]?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(t.trim());
  return m && +m[3] < 60 ? (+(m[1] ?? 0) * 60 + +m[2]) * 60 + +m[3] : null;
};
// A row without what counts on by itself.
const settled = (row) => row?.split(" · ").filter((t) => !/^\d{1,2}:\d{2}:\d{2}$/.test(t.trim())).join(" · ") || undefined;
// Whether it is the time of day right now.
const today = (t) => {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t.trim());
  if (!m) return false;
  const now = new Date();
  const off = Math.abs(now.getHours() * 60 + now.getMinutes() - +m[1] * 60 - +m[2]) % 720;
  return Math.min(off, 720 - off) <= 2;
};
// Everything that would change what a press does.
const states = ["checked", "disabled", "expanded", "selection", "pressed"];

async function capture(box, scale, signal) {
  for (let i = 0; ; i++)
    try {
      return await grim(box, scale, signal);
    } catch (e) {
      // While the desktop is busy a picture can fail once.
      if (signal?.aborted || i) throw e;
    }
}
function grim([x, y, w, h], scale, signal) {
  return new Promise((done, broken) => {
    execFile(
      "/usr/bin/grim",
      ["-g", `${x},${y} ${w}x${h}`, "-s", String(scale), "-t", "ppm", "-"],
      { signal, timeout: 2500, killSignal: "SIGKILL", maxBuffer: 1 << 28, encoding: "buffer" },
      (err, out) => (err ? broken(err) : done(out)),
    );
  });
}

// The frame that shows where the keyboard is comes and goes with the question.
// The sign or the words inside of it have to be there and stay as they were.
function ringed(found, one, two) {
  const b = found.box;
  if (!b || b[2] < 18 || b[3] < 18 || b[2] > 400 || b[3] > 80) return false;
  const inner = grow(b, -5);
  return holds(inner, found.place) && !!sight.ink(one, inner) && sight.still(one, two, inner);
}

class SeePoint {
  // "quick" is the helper that takes pictures and clicks. Without it, or where it
  // fails, grim and wlrctl do the same more slowly.
  constructor({ desktop, reader, hands, grab = capture, quick = grab === capture ? hand.shared("press") : null, read, wait = sleep }) {
    Object.assign(this, { desktop, reader, hands, grab, quick, text: read, wait });
    quick?.start();
  }
  // One picture of an area, in the pixels of the screen.
  async shot(box, signal, scale) {
    const real = this.quick || scale === undefined ? (await this.screen(signal, box)).scale : 0;
    scale ??= real;
    const [x, y, w, h] = box;
    if (this.quick && real >= scale) {
      const pic = await this.quick.shot([x, y, w, h], signal);
      // A crooked scale of the screen gives other sizes. Then grim enlarges it.
      if (pic && pic.w === w * real && pic.h === h * real) return Object.assign(real === scale ? pic : sight.smaller(pic, real / scale), { x, y, scale, time: performance.now() });
    }
    const pic = sight.picture(await this.grab([x, y, w, h], scale, signal), { x, y, scale });
    pic.time = performance.now();
    return pic;
  }
  // Until nothing in this place has changed for a moment, such as after an input.
  async settle(box, { quiet = 70, first = 110, most = 450, skip = [], signal } = {}) {
    const done = await this.quick?.settle(outer(box), { quiet, first, most, skip, signal });
    if (done) return done;
    const from = performance.now();
    let last;
    while (performance.now() - from < most) {
      const now = await this.shot(outer(box), signal, 0.5);
      if (last && !sight.difference(last, now, 10, skip)) return { calm: true };
      last = now;
      await this.wait(40, undefined, { signal });
    }
    return { calm: false };
  }
  // The screen that a box is on, or else the one the person is at.
  async screen(signal, box) {
    const all = await this.desktop.query("monitors", signal);
    const at = box && middle(box), on = at && all.find((m) => holds([m.x, m.y, m.width / m.scale, m.height / m.scale], at));
    const m = on ?? all.find((m) => m.focused) ?? all[0];
    if (!m || m.transform || !(m.scale >= 1)) fail("SCREEN", "I can’t point on a turned screen.");
    // Letters need whole pixels. A crooked scale is taken at the next whole one.
    return { box: [m.x, m.y, Math.floor(m.width / m.scale), Math.floor(m.height / m.scale)], scale: Math.ceil(m.scale) };
  }
  // The windows of one app that belong together, as the reader wants them.
  #windows(target, group) {
    const list = [target, ...(group ?? []).filter((w) => w.address !== target.address)].slice(0, 4);
    return list.map((w, i) => ({ address: w.address, pid: w.pid, title: w.title, rect: w.rect, front: i === 0 }));
  }
  // The window as it is now: a picture, what the app says, and the words drawn,
  // which are read while the model is still thinking.
  // "opener" is what the task itself pressed just before: a menu it opened.
  async look(target, { group, opener, signal, still = true } = {}) {
    const { desktop } = this;
    const { box: screen, scale } = await this.screen(signal, target.rect);
    for (let i = 0; ; i++) {
      const now = await desktop.check(target, signal, false);
      const windows = this.#windows(now, group);
      const own = cut(windows.map((w) => w.rect).reduce(joined), screen);
      const whole = cut(grow(own, REACH), screen);
      const t0 = performance.now(),
        ms = {};
      const timed = (what, p) => p.then((v) => ((ms[what] = Math.round(performance.now() - t0)), v));
      const [pic, state, clients, layers] = await Promise.all([
        timed("pic", this.shot(whole, signal, scale)),
        timed("state", this.#state(windows, signal)),
        desktop.query("clients", signal),
        desktop.query("layers", signal),
      ]);
      const after = await desktop.check(target, signal, false);
      const steady = after.rect.every((n, k) => n === now.rect[k]);
      // Something was opening or fading. The next picture shows how it ends.
      const above = this.#above(clients, layers, windows);
      if ((!steady || (still && !(await this.#calm(pic, own, signal, above)))) && i < 6) {
        await this.wait(60, undefined, { signal });
        continue;
      }
      if (!steady) fail("CHANGED", "The window moved. I stopped before going on.");
      const look = { target: now, windows, own, screen, pic, state, above, ms, pointer: this.hands.at ?? null, opener: null, menu: null };
      if (opener) {
        const before = opener.after?.pic ?? opener.look.pic;
        const box = sight.difference(before, pic);
        // Only what came up is a menu. A new page changes nearly everything.
        if (box && area(cut(box, own)) < area(own) * 0.85) {
          look.opener = opener;
          look.menu = box;
        }
      }
      let lines;
      look.lines = () => (lines ??= this.#read(look, signal));
      // A look right before a press is only compared, never read.
      if (still) look.lines().catch(() => {});
      return look;
    }
  }
  // Opensky's own bar lies above and may be moving all the time.
  async #calm(pic, own, signal, above = []) {
    const again = await this.shot(own, signal, pic.scale);
    return !sight.difference(this.#part(pic, own), again, 24, above.map((b) => grow(b, 14)));
  }
  #part(pic, box) {
    const [l, t, w, h] = sight.pixels(pic, box);
    const gray = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) gray.set(pic.gray.subarray((t + y) * pic.w + l, (t + y) * pic.w + l + w), y * w);
    return { w, h, scale: pic.scale, x: box[0], y: box[1], gray, rgb: null };
  }
  async #state(windows, signal) {
    for (let i = 0; i < 4; i++) {
      const s = await this.reader.read(windows, { signal });
      if (s) return s;
      await this.wait(50, undefined, { signal });
    }
    return null;
  }
  // Windows of others that lie over these. Their words are never read out.
  #above(clients, layers, windows) {
    const { below, beneath } = require("./native-front");
    const mine = new Set(windows.map((w) => w.address));
    const own = clients.find((c) => c.address === windows[0].address);
    const high = Object.values(layers ?? {}).flatMap(({ levels }) => [2, 3].flatMap((n) => levels?.[n] ?? [])).filter((l) => l.alpha !== 0);
    return clients
      .filter((c) => c.mapped && !c.hidden && !mine.has(c.address) && (c.pinned || c.workspace?.id === own?.workspace?.id) && (c.floating || c.pinned) && !below(c, own) && !beneath(clients, c, own))
      .map((c) => [...c.at, ...c.size])
      .concat(high.map((l) => [l.x, l.y, l.w, l.h]));
  }
  // Whether what is drawn here came up with the task's own last press. A row
  // that was only marked by it has another shade, and the same letters.
  #risen(look, box) {
    if (!look.menu || !inside(look.menu, middle(box))) return false;
    const before = look.opener.after?.pic ?? look.opener.look.pic;
    return !sight.same(before, look.pic, box);
  }
  #ours(look, p) {
    if (look.above.some((b) => inside(b, p))) return false;
    return look.windows.some((w) => inside(w.rect, p)) || (!!look.menu && inside(look.menu, p));
  }
  async #read(look, signal) {
    const box = look.menu ? cut(joined(look.own, look.menu), look.screen) : look.own;
    const found = await sight.words(look.pic, { box, signal, read: this.text });
    return found.filter((l) => this.#ours(look, middle(l.box)));
  }

  // What is at a place, and everything the person and the next check need.
  async find(look, at, { button = "left", times = 1, hold = [], signal, tip = false } = {}) {
    const p = { x: Math.round(at.x), y: Math.round(at.y) };
    if (!Number.isSafeInteger(p.x) || !Number.isSafeInteger(p.y) || !this.#ours(look, p)) return { ok: false, why: look.above.some((b) => inside(b, p)) ? "covered" : "outside", look };
    const lines = await look.lines();
    let popup = false;
    if (look.menu && inside(look.menu, p)) {
      // The words at this height, in the same surface. An entry reaches farther
      // to the right than its own words.
      const f = sight.face(look.pic, p);
      const line = naming.under(lines, p) ?? lines.filter((l) => sight.level(l, p.y) && (!f || holds(f.box, middle(l.box)))).sort((a, b) => Math.abs(middle(a.box).x - p.x) - Math.abs(middle(b.box).x - p.x))[0];
      popup = this.#risen(look, line?.box ?? [p.x - 12, p.y - 7, 24, 14]);
    }
    if (!popup && !look.windows.some((w) => inside(w.rect, p))) return { ok: false, why: "outside", look };
    const got = await naming.find({ state: look.state, lines, pic: look.pic, changed: popup, signal, read: this.text }, p);
    const found = { ok: true, ...got, look, target: look.target, place: p, button, times, hold, popup };
    if (!found.name && tip) {
      const said = await this.#tip(found, signal);
      if (said) Object.assign(found, { name: said, by: "tip" });
    }
    found.name ||= "";
    if (popup) {
      // Words at the same height are mostly from behind the menu.
      if (found.control?.row === undefined) delete found.row;
      // A next page or a form came up too, but it is no menu, and no card
      // closes it.
      const { opener, menu, own } = look;
      // Measured on the window it was pressed in. The next page of a small dialog
      // over a big window is no menu either, and neither is what an arrow
      // without a name folds out in a list.
      const known = opener.control || opener.name || opener.role;
      const small = known && (area(menu) <= area(cut(opener.target?.rect ?? own, own)) * 0.35 || !contains(own, menu));
      if (small || opener.button === "right" || opener.role === "menuitem" || opener.control?.expanded !== undefined || ["menuitem", "option"].includes(found.role)) {
        found.opener = opener;
        found.path = [...(opener.path ?? [this.#title(opener)]), found.name];
      }
    }
    const more = this.#another(found);
    if (more) found.another = more;
    found.mark = this.#mark(found);
    if (found.row) found.row = settled(found.row);
    // The app told no row. The words beside it are only taken for one where
    // they are needed to tell it apart: they may belong to what lies behind.
    if (!popup && found.control?.row === undefined) {
      const told = found.row ?? found.mark.told.join(" · ");
      if ((more || !found.name) && told) found.row = told;
      else delete found.row;
    }
    return found;
  }
  #title(o) {
    const name = o.name || o.beside || "";
    // The row says whose menu it is, unless the name is the whole row already.
    const row = o.row && !alike(o.row, name) ? ` (${o.row})` : "";
    return o.button === "right" ? `Menu of ${name}${row}` : name + row;
  }
  // A tip next to the pointer. Only for what has no name: resting there costs
  // half a second and can open things.
  async #tip(found, signal) {
    if (!found.box || found.unread || ["field", "list"].includes(found.kind)) return "";
    const { look, place: p } = found;
    await this.hands.still(signal);
    await this.desktop.pointCheck(look.target, p, signal, false, found.popup);
    await this.desktop.move(p, signal);
    this.hands.at = p;
    let said = "",
      last = "";
    const moving = look.above.map((b) => grow(b, 14)).concat((await look.lines()).filter((l) => clock(l.text) !== null || /^\d{3,4}$/.test(l.text)).map((l) => grow(l.box, 5)));
    const until = performance.now() + 1500;
    while (!said && performance.now() < until) {
      await this.wait(120, undefined, { signal });
      const pic = await this.shot([look.pic.x, look.pic.y, look.pic.w / look.pic.scale, look.pic.h / look.pic.scale], signal, look.pic.scale);
      // The control itself may light up. A tip is what came up beside it.
      const close = cut([p.x - 330, p.y - 100, 660, 200], [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale]);
      // What is always moving, such as Opensky's own bar or a clock, is no tip.
      const box = sight.difference(this.#part(look.pic, close), this.#part(pic, close), 10, moving);
      // Tips come after half a second or a little more.
      if (!last && (!box || contains(grow(found.box, 6), box)) && performance.now() > until - 650) break;
      if (!box) continue;
      // The face of the tip without its frame, which reads like letters.
      const f = [7, 11].map((n) => sight.face(pic, { x: box[0] + n, y: middle(box).y })).find((f) => f && !f.open && !f.wide && holds(f.box, middle(box)) && contains(grow(box, 5), f.box));
      const inner = f?.box ?? box;
      const one = inner[3] <= 34 && (await sight.line(pic, inner, { signal, read: this.text }));
      const read = one ? [one] : await sight.words(pic, { box: inner, zoom: 2, signal, read: this.text });
      const known = await look.lines();
      const fresh = read.filter((l) => l.sure >= 75 && !holds(found.box, middle(l.box), 2) && !known.some((k) => equal(k.text, l.text) && cross(k.box, l.box)));
      // Words that only became other words, such as a clock, are no tip. A tip
      // may lie over old words, but not exactly.
      const instead = (l) => known.some((k) => Math.abs(middle(k.box).y - middle(l.box).y) <= 4 && cut(k.box, l.box)[2] > 0.7 * Math.max(k.box[2], l.box[2]));
      const text = fresh.length && fresh.length <= 3 && !fresh.some(instead) && fresh.sort((a, b) => a.box[1] - b.box[1]).map((l) => l.text).join(" ").slice(0, 100);
      // Many fade in. Only what reads the same twice was all there.
      if (text && /\p{L}{2}/u.test(text) && text === last) said = text;
      last = text;
    }
    await this.hands.own(signal, p);
    return said;
  }

  // What tells this target apart from everything like it: the target itself,
  // and the words around it until some of them are nowhere else in the window.
  #mark(found) {
    const { look, box, place: p, words } = found;
    // In a menu only its own words count, not what shows beside it.
    const lines = found.popup ? found.lines.filter((l) => this.#risen(look, l.box)) : found.lines;
    const b = box ?? [p.x - 16, p.y - 12, 32, 24];
    // Only what is drawn in it: its words, or its sign. A frame that lights up
    // under the pointer is no other target.
    const text = words ?? naming.under(lines, p) ?? lines.find((l) => holds(b, middle(l.box)) && Math.abs(middle(l.box).x - p.x) < 130 && sight.level(l, p.y));
    const drawn = text ? grow(text.box, 1) : found.sign || !box || box[2] * box[3] < 2500 ? sight.sign(look.pic, p) : null;
    const patch = drawn ?? cut(cut(grow(b, -3), [p.x - 130, p.y - 40, 260, 80]), look.windows.concat(look.menu ? { rect: look.menu } : []).map((w) => w.rect).find((r) => inside(r, p)));
    const y = middle(b).y;
    const near = lines.filter((l) => !cross(l.box, patch) || l === text);
    // The card or pane it stands on, where that ends on all sides. What is on
    // another one says nothing about this one, even at the same height.
    const pane = found.popup ? null : [{ x: b[0] - 5, y }, { x: middle(b).x, y: b[1] + b[3] + 4 }]
      .filter((q) => inside(look.own, q))
      .map((q) => sight.face(look.pic, q, { wide: 2000 }))
      .find((f) => f && !f.open && !f.wide && f.box[2] > b[2] && f.box[3] > b[3] && holds(f.box, middle(b)) && f.box[3] <= 215)?.box;
    const here = (l) => (found.popup ? inside(look.menu, middle(l.box)) : !pane || holds(pane, middle(l.box)));
    const strip = lines.filter((l) => Math.abs(middle(l.box).y - y) <= Math.max(9, Math.min(b[3], 48) / 2) && here(l));
    const within = lines.filter((l) => holds(b, middle(l.box), 1));
    const over = near.filter((l) => here(l) && l.box[1] + l.box[3] <= b[1] + 4 && b[1] - l.box[1] - l.box[3] <= 170 && l.box[0] < b[0] + b[2] + 60 && l.box[0] + l.box[2] > b[0] - 260).sort((m, n) => n.box[1] - m.box[1]);
    const once = (l) => count(lines, (o) => plain(o.text) === plain(l.text)) === 1 && plain(l.text).length > 1;
    const context = [...new Set([...strip, ...within])];
    // Something that counts tells nothing apart, unless it is all there is. The
    // time of day never does.
    const pick = (list) => {
      const own = list.filter(once),
        still = own.filter((l) => clock(l.text) === null);
      return still.length ? still : own.filter((l) => !/:\d\d:/.test(l.text) && !today(l.text));
    };
    const tell = (list) => list.filter((l) => l !== text && !equal(l.text, found.name) && !today(l.text)).slice(0, 6).map((l) => l.text);
    // Reached from the target without a long jump over nothing. Words far away
    // at the same height may belong to another list.
    const reach = (list) => {
      let [from, to] = [b[0], b[0] + b[2]];
      const out = [];
      for (let more = true; more; ) {
        more = false;
        for (const l of list) if (!out.includes(l) && l.box[0] <= to + 320 && l.box[0] + l.box[2] >= from - 320) (from = Math.min(from, l.box[0])), (to = Math.max(to, l.box[0] + l.box[2])), out.push(l), (more = true);
      }
      return out;
    };
    let keys = pick(reach(context));
    const far = !keys.length && found.control?.row === undefined && !pane;
    if (!keys.length) keys = pick(context);
    let told = keys.length ? tell(strip) : [],
      sure = keys.length > 0;
    const alone = !found.another && !!found.name;
    if (!keys.length && pane) {
      // The words of the card, if this is the only one of its kind on it.
      const own = lines.filter(here);
      const twin = own.some((l) => l !== text && found.name && equal(l.text, found.name)) || (look.state?.controls ?? []).some((c) => c !== found.control && c.box && !c.covered && found.name && equal(c.name, found.name) && holds(pane, middle(c.box)));
      for (const l of own) if (!context.includes(l)) context.push(l);
      if (!twin) (keys = pick(own)), (told = keys.length ? tell(own) : []), (sure = keys.length > 0 && !!found.name);
    }
    // The next words above it. They can stand over several of the same kind, so
    // they never keep an approval alive unless it is the only one.
    // Words far off at the same height don't replace them.
    if (!keys.length || far)
      for (const l of over) {
        context.includes(l) || context.push(l);
        if (pick([l]).length) {
          if (!keys.length) (keys = [l]), (sure = alone);
          break;
        }
      }
    // Everything on the card it stands on belongs to it, such as the number of a
    // locker, also where the number itself could only be read badly.
    if (pane) for (const l of lines) if (here(l) && !context.includes(l)) context.push(l);
    // Neither it nor anything around it is the only one of its kind: then
    // nothing in the window may be different.
    const strict = !keys.length && !alone;
    const all = strict ? lines.filter((l) => !found.popup || here(l)) : context;
    // The time of day is not looked at again: it says nothing about a target.
    // Words read together with the button beside them end at the button, which
    // may light up under the pointer.
    const clear = (l) => {
      const [x, , w] = l.box;
      if (l === text || !box || !cross(l.box, b) || holds(b, middle(l.box), 1)) return l;
      const [from, to] = middle(l.box).x < middle(b).x ? [x, b[0] - 5] : [b[0] + b[2] + 5, x + w];
      return to - from > 8 ? { ...l, box: [from, l.box[1], to - from, l.box[3]] } : null;
    };
    return { patch, word: !!text, context: [...new Set(all)].filter((l) => l === text || !today(l.text)).map(clear).filter(Boolean), ticks: lines.filter((l) => clock(l.text) !== null).map((l) => grow(l.box, 5)).concat([grow(b, 4)]), keys: keys.map((l) => l.text), told, sure, strict };
  }
  // The same name a second time, as a person would see it.
  #another(found) {
    if (!found.name) return null;
    const { look, box, popup } = found;
    // Of a menu only its own entries are of the same kind.
    const lines = popup ? found.lines.filter((l) => this.#risen(look, l.box)) : found.lines;
    const mine = (b) => !b || cross(b, box ?? [found.place.x, found.place.y, 1, 1]);
    const other = [...(look.state?.controls ?? [])].filter((c) => !c.covered && equal(c.name, found.name) && !mine(c.box) && c !== found.control && (!popup || (c.box && this.#risen(look, c.box))));
    const seen = lines.filter((l) => equal(l.text, found.name) && !mine(l.box) && !other.some((c) => c.box && holds(c.box, middle(l.box))));
    const n = other.length + seen.length;
    return n ? { name: found.name, count: n } : null;
  }

  // ---- Looking again -------------------------------------------------------
  // Whether the target of an earlier look is still there, unchanged.
  //   after: the look taken after the task's own previous step of one answer
  //   own:   what the steps before it pressed. That these changed is no surprise
  async ready(found, { after, own = [], signal } = {}) {
    let now;
    try {
      now = await this.look(found.target, { group: found.look.windows.slice(1), signal, still: false });
    } catch (e) {
      if (e.code !== "CHANGED") throw e;
      return { ok: false, why: "window" };
    }
    const no = (why) => ({ ok: false, why, look: now });
    const same = (list, other) => list.length === other.length && list.every((w, i) => w.address === other[i].address && w.pid === other[i].pid && w.rect.every((n, k) => n === other[i].rect[k]));
    if (!same(found.look.windows, now.windows)) return no("window");
    if (!inside(found.popup ? found.look.menu : now.own, found.place)) return no("window");
    try {
      await this.desktop.pointCheck(now.target, found.place, signal, false, found.popup);
    } catch (e) {
      if (!["COVERED", "CHANGED"].includes(e.code)) throw e;
      return no(e.code === "COVERED" ? "covered" : "window");
    }
    const said = this.#says(found, now, after);
    if (said) return no(said);
    // Since the last step of the task nothing at all may have moved here.
    if (after) {
      const { mark } = found;
      const why = await this.#differs(found, after.pic, now.pic, { signal, mark: { ...mark, strict: false, context: mark.strict ? [] : mark.context.filter((l) => mark.keys.includes(l.text)) } });
      if (why) return no(why);
    }
    const why = after ? await this.#later(found, after, now, own, signal) : await this.#differs(found, found.look.pic, now.pic, { signal, above: now.above });
    if (why) return no(why);
    if (!after && this.#shaded(found, now)) return { ...no("looks"), shade: true };
    return { ok: true, look: now, control: found.control && this.#control(found.control, now.state) };
  }
  // Another colour under the same letters: a seat that was taken meanwhile. The
  // pointer changes the shade of what it is on, and so does our own last step.
  #shaded(found, now) {
    const { look, place: p } = found;
    const b = grow(found.box ?? found.mark.patch, 4);
    if ([look.pointer, this.hands.at].some((at) => at && holds(b, at))) return false;
    return sight.shade(sight.ground(look.pic, p), sight.ground(now.pic, p)) > 32;
  }
  // What the app says: the same control, with the same name, row and state.
  #says(found, now, after) {
    const was = found.control;
    if (!was) return "";
    const s = now.state;
    if (!s) return "unsettled";
    const is = this.#control(was, s);
    if (!is) return "gone";
    if (is.role !== was.role || (is.name ?? "") !== (was.name ?? "")) return "name";
    if (settled(is.row) !== settled(was.row)) return "row";
    if (is.box && was.box && !is.box.every((n, i) => Math.abs(n - was.box[i]) <= (i < 2 ? 0 : 2))) return "moved";
    // A button that woke up because the form is filled is what was waited for.
    // Another state of its own is something else, except after our own step.
    for (const f of states) if (is[f] !== was[f] && !after && !(f === "disabled" && !is[f])) return "state";
    if (is.disabled) return "disabled";
    if (found.role === "option") {
      const o = (is.options ?? []).filter((o) => equal(o.name, found.name));
      if (!o.some((o) => o.box && inside(o.box, found.place))) return "gone";
    }
    return "";
  }
  // The app's own control for a target. Pages often make a new one for the same
  // thing when they draw themselves again. Then everything known has to agree.
  #control(was, s) {
    const all = [...s.controls, ...(s.plain ?? []), ...s.unnamed];
    const is = all.find((c) => c.id === was.id);
    if (is) return is;
    const twins = all.filter((c) => c.role === was.role && (c.name ?? "") === (was.name ?? "") && c.row === was.row && c.box && was.box && c.box.every((n, i) => n === was.box[i]));
    return twins.length === 1 ? twins[0] : null;
  }
  // A clock or a player that went on by the time that has passed.
  // "sure": nothing else tells the target apart. Then, and for a clock read
  // without its small colon, it has to go on counting: "114" and then "119" can
  // also be the number of another row.
  async #ticked(l, pic, since, signal, old, sure = false) {
    const bare = (t) => (/^\d{3,4}$/.test(t) && +t.slice(-2) < 60 ? +t.slice(0, -2) * 60 + +t.slice(-2) : null);
    const seen = async (from) => {
      const t = ((await sight.line(from, grow(l.box, 5, 3), { signal, read: this.text }))?.text ?? "").trim();
      if (clock(t) === null) sure = true;
      return clock(t) ?? bare(t);
    };
    const was = (sure && old ? null : clock(l.text)) ?? (old ? await seen(old) : null);
    if (was === null) return false;
    const is = await seen(pic);
    if (is === null || Math.abs(Math.abs(is - was) - since / 1000) > 2) return false;
    if (!sure || l.counts) return true;
    await this.wait(1600, undefined, { signal });
    const third = await seen(await this.shot(outer(grow(l.box, 8)), signal, pic.scale));
    l.counts = third !== null && (is === was || Math.sign(third - is) === Math.sign(is - was)) && Math.abs(third - is) >= 1 && Math.abs(third - is) <= 4;
    return l.counts;
  }
  // What is drawn: the target, and the words that tell it apart.
  async #differs(found, one, two, { signal, mark = found.mark, above = [] } = {}) {
    const { patch, context, strict } = mark;
    const field = found.kind === "field" || found.kind === "list";
    if (sight.dimmed(one, two, found.look.own)) return "dimmed";
    if (!sight.still(one, two, patch, { caret: field }) && !ringed(found, one, two)) return "looks";
    // Only words can get longer. A sign that lights up has round corners then.
    if (mark.word && found.name && !field && sight.grew(one, two, patch, found.box && holds(found.box, middle(patch)) ? [found.box[0] + 4, found.box[0] + found.box[2] - 4] : undefined)) return "looks";
    // What stands in the field itself comes and goes with the caret. The app told
    // which field it is, and whether its text is another one.
    const inside = (l) => field && found.control && found.box && holds(found.box, middle(l.box));
    for (const l of context) if (!inside(l) && !(await this.#steady(found, l, one, two, signal))) return "row";
    if (strict) {
      const all = cut(found.popup ? found.look.menu : found.look.own, [one.x, one.y, one.w / one.scale, one.h / one.scale]);
      // The lines that count were compared above.
      // A button the pointer was on, or is on now, has another shade and still
      // the same letters.
      const lit = [];
      for (const at of [found.look.pointer, this.hands.at]) {
        const f = at && holds(all, at) && (sight.face(one, at) ?? sight.face(two, at));
        if (f && !f.open && !f.wide && f.box[2] <= 260 && f.box[3] <= 60 && sight.still(one, two, f.box)) lit.push(grow(f.box, 5));
      }
      // What lies over the window, such as Opensky's own bar, has words of its own
      // that change. It hides nothing that was looked at: those places were left out.
      const lying = [...found.look.above, ...above].map((b) => grow(b, 14));
      if (!sight.identical(one, two, all, { skip: mark.ticks.concat(lit, lying) })) {
        if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("AROUND", found.name, JSON.stringify(sight.difference(one, two, 6, mark.ticks.concat(lit, lying))), JSON.stringify({ all, at: this.hands.at, was: found.look.pointer, lit }));
        return "around";
      }
    }
    return "";
  }
  // A caret beside the words is taller than any letter.
  async #steady(found, l, one, two, signal) {
    if ((sight.still(one, two, grow(l.box, 1)) || sight.same(one, two, grow(l.box, 4), { caret: true })) && !this.#longer(found, l, one, two)) return true;
    // The words that tell it apart have to stay. Those that count may go on.
    if (await this.#ticked(l, two, two.time - one.time, signal, one, clock(l.text) !== null && found.mark.keys.includes(l.text))) return true;
    found.changed = l; // Which words, for the reply to the model.
    return false;
  }
  // More letters at one end of these words. What lights up under the pointer, or
  // did when the picture was taken, is left out.
  #longer(found, l, one, two) {
    const [x, y, w, h] = l.box,
      b = found.box ?? found.mark.patch;
    let [from, to] = [-Infinity, Infinity];
    if (y < b[1] + b[3] && b[1] < y + h) {
      if (holds(b, middle(l.box))) [from, to] = [b[0] + 4, b[0] + b[2] - 4];
      else if (middle(l.box).x < middle(b).x) to = b[0] - 3;
      else from = b[0] + b[2] + 3;
    }
    const at = found.look.pointer;
    if (at && holds(grow(l.box, 70, 24), at) && !holds(grow(l.box, 2), at)) return false;
    return sight.grew(one, two, l.box, [from, to]);
  }
  // The name again, from what is drawn close to the place now. Something that
  // came up over a control hides its words, and the app still tells of it.
  async #named(found, look, signal) {
    const { place: p } = found,
      b = found.box ?? [p.x, p.y, 1, 1];
    const box = cut(joined([p.x - 170, p.y - 26, 340, 52], grow(b[2] * b[3] < 60000 ? b : [p.x, p.y, 1, 1], 6)), look.own);
    const lines = await sight.words(look.pic, { box, signal, read: this.text });
    const now = await naming.find({ state: look.state, lines, pic: look.pic, changed: false, signal, read: this.text }, p);
    return !!now.name && equal(now.name, found.name) && now.role === found.role;
  }
  // A later step of one answer. The steps before it changed the window on
  // purpose, so the picture the model saw is no measure. Name, kind, row and
  // place are, and what neither of them can say has to look the same.
  async #later(found, after, now, own, signal) {
    const boxes = own.flatMap((o) => (Array.isArray(o) ? [o] : [o.box, o.popup ? o.look.menu : null])).filter(Boolean);
    const free = (l) => !boxes.some((o) => cross(o, l.box));
    const was = found.look.pic,
      is = after.pic;
    const drawn = sight.still(was, is, found.mark.patch, { caret: true });
    // The very same thing once more, such as a minus sign.
    const last = own.at(-1);
    if (last?.place && last.place.x === found.place.x && last.place.y === found.place.y && equal(last.name || last.beside, found.name || found.beside) && drawn) return "";
    // The app gives it a name that nothing else in the window has.
    const s = now.state;
    if (found.control && found.name && ["app", "both"].includes(found.by) && s) {
      const all = [...s.controls, ...(s.plain ?? [])].filter((c) => c.box && equal(c.name, found.name));
      if (all.length === 1 || (found.row && found.control.row !== undefined && all.filter((c) => settled(c.row) === found.row).length === 1)) return drawn || (await this.#named(found, now, signal)) ? "" : "name";
    }
    if (!drawn) return "looks";
    // A choice of an open list was found by its name just now. See #says.
    // The only one of its name on the screen, with the same words in the same place.
    if (found.role === "option" || (found.name && ["picture", "both"].includes(found.by) && !found.another)) return "";
    // Only the words around it tell it apart. Where they were written to by the
    // task itself, the others have to do.
    const keys = found.mark.context.filter((l) => found.mark.keys.includes(l.text) && free(l));
    if (!keys.length || found.mark.strict) return "row";
    for (const l of keys) if (!(await this.#steady(found, l, was, is, signal))) return "row";
    return "";
  }

  // The press itself: the pointer goes there, the place is held against the picture
  // that was looked at, and the click goes out with the last of these pictures.
  async press(found, { after, own = [], signal } = {}) {
    if (!found?.ok || found.used) return { ok: false, why: "used" };
    Object.assign(found, { after, own }); // To open its menu again.
    let r = await this.#hit(found, { after, own, signal });
    // Some buttons are only drawn while the pointer is on their row, and pages draw
    // themselves again for a moment.
    if (!r.ok && !r.shade && ["looks", "unsettled"].includes(r.why)) {
      await this.wait(90, undefined, { signal });
      r = await this.#hit(found, { after, own, signal });
    }
    if (r.ok || !found.opener) return r;
    // The menu it was in is closed, such as by a card.
    const first = await this.ready(found, { after, own, signal });
    return first.ok ? this.#hit(found, { after, own, signal }) : this.#reopen(found, first, signal);
  }
  async click(button, times, signal) {
    for (let i = 0; i < Math.max(1, Math.min(3, times ?? 1)); i++) await (button === "right" ? this.desktop.exec(wlrctl, ["pointer", "click", "right"], signal) : this.desktop.press(signal));
  }
  // Without a card: see see-point-tap.js. "windows": of the picture, the one in front last.
  snap(windows, signal) {
    return bare.snap(this, windows, signal).then((s) => Object.assign(s, { pointer: this.hands.at ?? null }));
  }
  took(seen, place, signal, text, before) {
    return bare.took(this, seen, place, signal, text, before);
  }
  pick(seen, words, options) {
    return require("./see-pick").pick(this, seen, words, options);
  }
  shifted(one, p, words, signal) {
    return require("./see-pick").shifted(this, one, p, words, signal);
  }
  twofold(one, two, name, signal) {
    return require("./see-pick").twofold(this, one, two, name, signal);
  }
  added(one, two, signal, own) {
    return require("./see-pick").added(this, one, two, signal, own);
  }
  risen(one, two, at, bars) {
    return bare.risen(one, two, at, bars);
  }
  // Whether there is nothing at all to be seen at a place.
  blank(pic, at) {
    return !!pic && bare.blank(pic, at);
  }
  // The box of the field at a place, or nothing.
  framed(pic, at) {
    return bare.framed(pic, at);
  }
  stayed(zero, one, two, at) {
    return bare.stayed(zero, one, two, at);
  }
  emerged(one, two, at) {
    return bare.emerged(one, two, at);
  }
  covers(one, two, at) {
    return bare.covers(one, two, at);
  }
  stands(place, signal) {
    return require("./see-pick").stands(this, place, signal);
  }
  altered(one, two, at, row) {
    return bare.altered(one, two, at, row);
  }
  quiet(one, two, at, bars, filled, signal) {
    return bare.quiet(this, one, two, at, bars, filled, signal);
  }
  // The name the app gives to the button at a place, or nothing.
  named(state, p) {
    const all = [...(state?.controls ?? []), ...(state?.unnamed ?? [])].filter((c) => c.box && holds(c.box, p) && c.box[2] * c.box[3] < 20000);
    const one = all.sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
    return one && /button/i.test(one.role ?? "") ? one.name : undefined;
  }
  // Whether another button than the one that was named is at a place, see see-name.js.
  called(pic, p, what, signal, finishing, seen) {
    return require("./see-name").called(this, pic, p, what, signal, finishing, seen);
  }
  // Whether the row that a step names is another one than the row of its place, see see-name.js.
  elsewhere(pic, p, what, over, signal) {
    return require("./see-name").elsewhere(this, pic, p, what, over, signal);
  }
  // Whether the window shows what the last steps should have brought, see see-proof.js.
  proven(claim) {
    return require("./see-proof").proven(this, claim);
  }
  // Whether a press left the window just as it was right before it.
  flat(...args) {
    return require("./see-proof").flat(...args);
  }
  get proofs() {
    return require("./see-proof");
  }
  // The steps for one entry after the other, see see-turn.js.
  get turns() {
    return require("./see-turn");
  }
  // A field as it was before it was typed into, and whether it shows that again.
  field(...args) {
    return require("./see-proof").field(this, ...args);
  }
  asBefore(...args) {
    return require("./see-proof").asBefore(this, ...args);
  }
  turned(options) {
    return require("./see-proof").turned(this, options);
  }
  // Rows that are dragged: where they stand afterwards, and where they can be held.
  grips(...args) {
    return require("./see-pick").grips(...args);
  }
  // Where these words stand now: a list of places for each.
  where(names, box, signal) {
    return require("./see-pick").where(this, names, box, signal);
  }
  // Whether an open list moved what is at a place, see see-pick.js.
  placed(before, now, own, p) {
    return require("./see-pick").placed(before, now, own, p);
  }
  pushed(before, seen, p) {
    return require("./see-pick").pushed(before, seen, p);
  }
  // Whether a field shows this text. Undefined: that can't be told.
  // "was": the picture from right before it was typed.
  reads(place, text, signal, was) {
    return require("./see-pick").reads(this, place, text, signal, was);
  }
  // Another entry than the one that was chosen, when a list shows that, see see-pick.js.
  shows(pic, place, words, names, signal) {
    return require("./see-pick").shows(this, pic, place, words, names, signal);
  }
  // Whether an entry of a list is what stands at its place in a picture, see see-pick.js.
  entry(pic, place, box, words, signal) {
    return require("./see-pick").entry(pic, place, box, words, { signal, read: this.text });
  }
  says(place, words, signal, seen, row, before) {
    return require("./see-pick").says(this, place, words, signal, seen, row, before);
  }
  // Whether more words stand at a place than in an earlier picture, or fewer: another entry.
  async renamed(one, two, place, signal) {
    const [x, y, w, h] = (await this.screen(signal)).box, l = Math.max(x, Math.floor(place.x) - 460), t = Math.max(y, Math.floor(place.y) - 24);
    const now = two ?? (await this.shot([l, t, Math.min(x + w, l + 920) - l, Math.min(y + h, t + 48) - t], signal, one.scale));
    return require("./see-pick").renamed(this, one, now, place, signal);
  }
  // Whether the words on a button may decide where it is pressed, see see-row.js.
  followed(was, now, place, options) {
    return require("./see-row").followed(this, was, now, place, options);
  }
  moved(view, pic, place, options) {
    return require("./see-row").moved(this, view, pic, place, options);
  }
  rightful(was, place, options) {
    return require("./see-row").rightful(this, was, place, options);
  }
  tap(seen, place, options) {
    return this.#again(place, options?.signal, () => bare.tap(this, seen, place, options));
  }
  // The person's hand may push the pointer away before the press. Nothing was pressed then, and it
  // goes there once more.
  async #again(p, signal, go) {
    for (let i = 0; ; i++) {
      const r = await go();
      if (r.ok || r.came || r.why !== "window" || i === 4) return r;
      const at = await this.desktop.query("cursorpos", signal);
      if (at?.x === p.x && at?.y === p.y) return r;
    }
  }
  async #go(found, target, signal) {
    await this.hands.still(signal);
    if ((await this.quick?.move(found.place, signal)) !== true) await this.desktop.move(found.place, signal);
    this.hands.at = found.place;
  }
  #hit(found, options = {}) {
    return this.#again(found.place, options.signal, () => this.#strike(found, options));
  }
  async #strike(found, { after, own = [], signal } = {}) {
    const { place: p, mark, look, target } = found;
    const t = performance.now();
    const no = (why, more) => ({ ok: false, why, look, ...more });
    const room = [look.pic.x, look.pic.y, look.pic.w / look.pic.scale, look.pic.h / look.pic.scale];
    const near = outer(cut([mark.patch, ...mark.context.map((l) => grow(l.box, mark.word ? 14 : 5, 5))].reduce(joined), room));
    // As it is before the pointer gets there and lights it up. Where nothing tells two
    // things apart, all of the window has to be the same.
    const early = after ? null : this.shot(mark.strict ? (found.popup ? room : look.own) : near, signal, look.pic.scale);
    early?.catch(() => {});
    // A later step of one answer: whether it is still the same after the ones before.
    const late = after ? await this.#later(found, after, after, own, signal) : "";
    if (late) return no(late);
    if (early) {
      const pic = await early;
      const why = mark.strict && (await this.#differs(found, look.pic, pic, { signal }));
      if (why) return no(why);
      if (this.#shaded(found, { pic })) return no("looks", { shade: true });
    }
    await this.#go(found, target, signal);
    const t0 = performance.now();
    // What the app says counts if it says so in time. The picture always does.
    let state;
    if (found.control && !after) this.reader.read(look.windows, { signal }).then((s) => (state = s), () => {});
    const [all, there] = await Promise.all([
      this.shot(look.own, signal, look.pic.scale),
      // The helper gives the place along with the press, so the pointer may be pushed until then.
      this.desktop.pointCheck(target, p, signal, !this.quick, found.popup).then(() => "", (e) => {
        if (!["COVERED", "CHANGED"].includes(e.code)) throw e;
        return e.code === "COVERED" ? "covered" : "window";
      }),
      // What reacts to the pointer needs a moment until it shows.
      this.wait(35, undefined, { signal }),
    ]);
    if (there) return no(there);
    const base = after ?? look;
    const said = state && this.#says(found, { state }, after);
    if (said && said !== "unsettled") return no(said);
    const held = after ? { ...mark, strict: false, context: mark.strict ? [] : mark.context.filter((l) => mark.keys.includes(l.text)) } : mark;
    if (sight.dimmed(base.pic, all, look.own)) return no("dimmed");
    const t1 = performance.now();
    // Everything that can be seen at the place is judged here. The click then only
    // goes out if the place still looks as in this very picture.
    const fits = (pic) => this.#differs(found, base.pic, pic, { signal, mark: { ...held, strict: false } });
    const { button, times, hold } = found;
    const keys = this.held(hold, signal);
    if (keys) await this.wait(110, undefined, { signal });
    let rounds = 0;
    const sent = await this.guarded(near, look.pic.scale, fits, button, times, keys ? 200 : 500, signal, () => rounds++);
    if (sent.why) {
      await keys?.done;
      return no(sent.why);
    }
    if (!sent.done) {
      const why = await fits(await this.shot(near, signal, look.pic.scale));
      if (why) {
        await keys?.done;
        return no(why);
      }
      signal?.throwIfAborted();
      await this.click(button, times, signal);
    }
    found.used = true; // One answer, one press.
    const t2 = performance.now();
    await keys?.done;
    await this.hands.own(signal, p);
    if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("PRESS go", Math.round(t0 - t), "check", Math.round(t1 - t0), "click", Math.round(t2 - t1), "looks", rounds, "gap", sent.gap ?? "-", "own", Math.round(performance.now() - t2), state ? "told" : "");
    return { ok: true, sent: true };
  }
  // The click by the helper: it looks at the place once more itself and sends the
  // click with the same breath. If anything there is different it sends nothing,
  // and what it saw is judged here before it may try again.
  // Answers { done } or { why }. Neither means that it can't be done this way.
  async guarded(near, scale, fits, button, times, most, signal, round) {
    const { quick } = this;
    let pic = await quick?.guard(near, signal);
    const from = performance.now();
    while (pic) {
      round?.();
      if (pic.w !== near[2] * scale || pic.h !== near[3] * scale) return {};
      const why = await fits(Object.assign(pic, { x: near[0], y: near[1], scale, time: performance.now() }));
      if (why) return { why };
      signal?.throwIfAborted();
      // Something there never stops moving, and it is nothing that counts. Then
      // the check just made has to do, without a wait after it.
      const sent = await quick.click(button, Math.max(1, Math.min(3, times ?? 1)), performance.now() - from > most, signal);
      // It ended in the middle: it may have clicked, so nobody does it again.
      if (!sent) return { why: "unsettled" };
      if (sent.sent) return { done: true, gap: sent.gap };
      pic = sent.pic;
    }
    return {};
  }
  // Ctrl or Shift, held for a click. They are let go by the program that holds
  // them, whatever happens here.
  held(hold, signal) {
    const keys = (hold ?? []).filter((k) => ["ctrl", "shift"].includes(k));
    if (!keys.length) return null;
    const done = this.desktop.exec(wtype, [...keys.flatMap((k) => ["-M", k]), "-s", "400", ...keys.flatMap((k) => ["-m", k])], signal);
    done?.catch?.(() => {});
    return { done };
  }

  // The card closed the menu. The same menu is opened again, at the same row,
  // and only an entry with the same words in it is pressed.
  async #reopen(found, first, signal) {
    const { opener } = found;
    const none = (why, look = first.look) => ({ ok: false, why, look, reopened: why !== first.why, first: first.why });
    // A window or dialog that closed meanwhile is not opened again.
    if (!opener || !found.name) return first;
    const o = { ...opener, used: false };
    await this.hands.still(signal);
    let r = await this.ready(o, { after: opener.after, own: opener.own, signal });
    if (!r.ok && opener.opener) {
      // A menu inside a menu: the outer one first.
      const outer = await this.#reopen(o, r, signal);
      if (!outer.ok) return none(outer.why, outer.look);
    } else {
      if (!r.ok) return none(r.why, r.look);
      const kind = opener.control;
      const opens = opener.button === "right" || ["combobox", "menuitem"].includes(opener.role) || kind?.expanded !== undefined;
      // Anything else could do more than open a menu. It is pressed again only
      // if closing it left the window as it was before, but for a clock and the
      // frame around the button itself.
      if (!opens) {
        const before = opener.after ?? opener.look;
        const skip = [grow(opener.box ?? opener.mark.patch, 6)];
        for (const l of await before.lines()) if (today(l.text) || (clock(l.text) !== null && (await this.#ticked(l, r.look.pic, r.look.pic.time - before.pic.time, signal)))) skip.push(grow(l.box, 5));
        // A field that got the focus back has another frame, and the same words.
        for (const c of before.state?.controls ?? []) if (c.box && ["textbox", "combobox"].includes(c.role) && sight.same(before.pic, r.look.pic, grow(c.box, -5, -8), { caret: true })) skip.push(grow(c.box, 6));
        if (sight.difference(this.#part(before.pic, found.look.own), this.#part(r.look.pic, found.look.own), 40, skip)) return none("menu", r.look);
      }
      const sent = await this.#hit(o, { after: opener.after, own: opener.own, signal });
      if (!sent.ok) return none(sent.why, sent.look);
    }
    // A menu may still be fading in, so that its words can't be read yet.
    let got;
    for (const end = performance.now() + 2200; ; ) {
      await this.wait(90, undefined, { signal });
      got = await this.#entry(found, signal);
      if (got.again || got.why === "several" || performance.now() > end) break;
    }
    if (!got.again) return none(got.why, got.look);
    const { again } = got;
    const done = await this.#hit(again, { signal });
    return done.ok ? { ...done, reopened: true } : none(done.why, done.look);
  }

  // The one entry of the menu that is open now with the words that were approved.
  async #entry(found, signal) {
    const { opener } = found;
    const look = await this.look(found.target, { group: found.look.windows.slice(1), opener, signal });
    const none = (why) => ({ why, look });
    if (!look.menu) return none("menu");
    const spots = [];
    const add = (box) => {
      const m = middle(box);
      if (this.#risen(look, box) && !spots.some((s) => Math.abs(s.y - m.y) < 8 && Math.abs(s.x - m.x) < 200)) spots.push({ x: m.x, y: m.y, box });
    };
    const exact = (t) => plain(t) === plain(found.name);
    for (const c of look.state?.controls ?? []) {
      for (const e of c.options ?? []) if (e.box && exact(e.name)) add(e.box);
      if (c.role === "menuitem" && c.box && exact(c.name)) add(c.box);
    }
    for (const l of await look.lines()) if (exact(l.text)) add(l.box);
    // Where it was before is the best place to look, if it reads the same.
    if (!spots.length && inside(look.menu, found.place)) spots.push({ ...found.place, box: [found.place.x, found.place.y, 1, 1] });
    if (spots.length !== 1) return none(spots.length ? "several" : "entry");
    const again = await this.find(look, spots[0], { button: found.button, times: found.times, hold: found.hold, signal, tip: false });
    if (!again.ok || !exact(again.name) || again.kind !== found.kind) return none("entry");
    // Everything else in its line as well: "Print" and "Print  All pages".
    const beside = (f) => f.mark.context.filter((l) => sight.level(l, f.place.y)).sort((a, b) => a.box[0] - b.box[0]).map((l) => plain(l.text)).join(" ");
    if (beside(again) !== beside(found)) return none("entry");
    if (JSON.stringify(again.path?.slice(0, -1)) !== JSON.stringify(found.path.slice(0, -1))) return none("entry");
    return { again, look };
  }

  // Whether an approval still counts for what a new look found: the same thing
  // that only moved, told apart by words that are the only ones of their kind.
  still(approved, fresh) {
    if (!approved?.ok || !fresh?.ok || approved.used) return false;
    if (approved.target.address !== fresh.target.address || approved.target.pid !== fresh.target.pid) return false;
    if (!approved.name || plain(approved.name) !== plain(fresh.name)) return false;
    if (approved.role !== fresh.role || approved.kind !== fresh.kind || approved.row !== fresh.row || (approved.value ?? "") !== (fresh.value ?? "")) return false;
    if (approved.button !== fresh.button || approved.times !== fresh.times || String(approved.hold) !== String(fresh.hold)) return false;
    if (JSON.stringify(approved.path ?? null) !== JSON.stringify(fresh.path ?? null)) return false;
    // Ticked or opened meanwhile, or something was laid over the window.
    if (states.some((f) => approved.control?.[f] !== fresh.control?.[f])) return false;
    if (sight.dimmed(approved.look.pic, fresh.look.pic, approved.look.own)) return false;
    const [a, b] = [approved.mark, fresh.mark];
    if (!a.keys.length || !a.sure || !b.sure || a.strict || b.strict) return false;
    const words = (m) => m.keys.map(plain).sort().join("|");
    return words(a) === words(b);
  }

  // ---- For the person and the model ---------------------------------------
  // The cut-out with the place of the ring, and the words for a card. Windows
  // of others are painted over, though it is only shown on this computer.
  card(found, { width = 240, height = 108 } = {}) {
    const { look, place: p } = found;
    const room = look.menu ? cut(joined(look.own, look.menu), look.screen) : look.own;
    const x = Math.round(Math.max(room[0], Math.min(p.x - width / 2, room[0] + room[2] - width))),
      y = Math.round(Math.max(room[1], Math.min(p.y - height / 2, room[1] + room[3] - height)));
    const box = cut([x, y, width, height], room);
    const hidden = (q) => !this.#ours(look, q);
    const title = found.path ? found.path.join(" > ") : found.name;
    return {
      name: title,
      unknown: !found.name,
      from: found.by ?? "",
      row: found.row && !alike(found.row, found.name) ? found.row : "",
      value: found.value ?? "",
      under: found.under ?? "",
      beside: found.name ? "" : (found.beside ?? ""),
      another: found.another ? found.another.name : "",
      picture: png(look.pic, box, hidden),
      box,
      ring: { x: p.x - box[0], y: p.y - box[1], ...(found.box && { w: found.box[2], h: found.box[3] }) },
    };
  }
  // The same as review.js wants it: its own frame, ring and words.
  proposal(found, extra = {}) {
    const c = this.card(found, { width: 480, height: 270 });
    const part = (n, of) => (1000 * n) / of;
    return {
      ...extra,
      frame: "data:image/png;base64," + c.picture.toString("base64"),
      step: { action: found.button === "right" ? "right_click" : found.times === 2 ? "double_click" : "click", x: part(c.ring.x + 0.5, c.box[2]), y: part(c.ring.y + 0.5, c.box[3]) },
      item: c.unknown ? undefined : { name: c.name + (c.row && !found.path ? " (" + c.row + ")" : ""), ...(c.ring.w <= 230 && { w: part(c.ring.w, c.box[2]), h: part(c.ring.h, c.box[3]) }) },
    };
  }
}

// A small PNG from a part of a picture, with nothing but this program.
function png(pic, box, hidden) {
  const [l, t, w, h] = sight.pixels(pic, box);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const from = 3 * ((t + y) * pic.w + l);
    raw.set(pic.rgb.subarray(from, from + 3 * w), y * (w * 3 + 1) + 1);
    if (hidden)
      for (let x = 0; x < w; x += pic.scale)
        if (hidden({ x: pic.x + (l + x) / pic.scale, y: pic.y + (t + y) / pic.scale })) raw.fill(128, y * (w * 3 + 1) + 1 + 3 * x, y * (w * 3 + 1) + 1 + 3 * Math.min(w, x + pic.scale));
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

module.exports = { SeePoint, png };
