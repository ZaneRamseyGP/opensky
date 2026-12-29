"use strict";
// Date fields made of small boxes, and calendars, in desktop windows. Called by
// native-input.js, which hands over its own checked ways to press and type.
const pageFields = require("./page-fields");
const MOST = 40; // Turns of a calendar for one date.

// Chromium's own date and time fields. The boxes and the typing are the same
// as on a page, so page-fields.js does the work.
async function boxes({ kit, target, item, signal, same, reach, key }, value) {
  const { desktop, hands } = kit;
  const look = async (want) => same(kit, target, item, signal, want?.expect);
  const ways = {
    point: () => reach(kit, target, item, signal),
    key: (name) => key(kit, target, name, signal),
  };
  await pageFields.enter({ desktop, hands, signal, target, look, ways }, item, value);
  return { ok: true };
}

// Qt's date box is one field with parts. It takes a new part only where one is
// marked, which the arrow keys do, and goes on by itself after two or four
// digits. A 31st has to wait for its month, so there is a second round.
async function parts({ kit, target, item, signal, same, reach, key, until }, value) {
  const { desktop, hands } = kit;
  const digits = value.replace(/[^\d]/g, "");
  const now = await same(kit, target, item, signal, value);
  if (now.match) return { ok: true, already: true };
  if (!/^(?:yyyy|MM|dd|HH|mm|ss|[-/. :,T])+$/.test(item.form ?? "") || value.length !== item.form.length) return { ok: false, why: "value" };
  if (!now.focused || !now.active) await reach(kit, target, item, signal);
  for (let i = 0; i < 2; i++) {
    if (!(await until(async () => (await same(kit, target, item, signal)).focused, signal))) return { ok: false, why: "focus" };
    await hands.still(signal);
    await key(kit, target, "Home", signal);
    await key(kit, target, "Up", signal);
    await desktop.check(target, signal, false);
    await desktop.exec("/usr/bin/wtype", ["-"], signal, digits);
    await hands.own(signal);
    if (await until(async () => (await same(kit, target, item, signal, value)).match, signal, 350)) return { ok: true };
  }
  return { ok: false, why: "value" };
}

const iso = (at) => (at ? [at[0], ...at.slice(1).map((n) => String(n).padStart(2, "0"))].join("-") : "");
// Turns to the month, presses the day, and looks whether that day is chosen.
async function calendar({ kit, target, item, signal, windows, reach, key, until, changed }, value) {
  const wanted = pageFields.exact(item, value);
  const [year, month, day] = wanted.split("-").map(Number);
  if (!year || !month || !day) return { ok: false, why: "value" };
  const read = async () => {
    const seen = await until(async () => kit.reader.read(await windows(kit, target, signal), { signal }), signal);
    const now = seen && [...seen.controls, ...seen.unnamed].find((c) => c.id === item.id);
    if (now?.role !== "calendar" || now.name !== item.name) changed();
    // A warning can come up while the months are turned. Nothing is pressed then.
    const own = seen.windows?.[now.win ?? 0];
    if (now.covered || own?.blocked) changed("Something came up over “" + item.name + "”, so I stopped there. Check what it shows.");
    return now;
  };
  const press = async (box, still) =>
    reach(kit, target, { ...item, aim: box }, signal, {
      look: async () => {
        if (!still(await read())) changed();
      },
    });
  const same = (a, b) => !!a && !!b && a.every((n, i) => n === b[i]);
  let now = await read();
  if (iso(now.cal.at) === wanted) return { ok: true, already: true };
  const folded = now.cal.fold;
  if (!now.cal.open) {
    await press(now.box, (c) => !c.cal.open && same(c.box, now.box));
    now = await until(async () => {
      const c = await read();
      return c.cal.open && c;
    }, signal);
    if (!now) return { ok: false, why: "closed" };
  }
  for (let i = 0; ; i++) {
    const [y, m] = now.cal.shown;
    const off = (year - y) * 12 + month - m;
    if (!off) break;
    if (i >= MOST) return { ok: false, why: "range" };
    const years = now.cal.years.length && Math.abs(off) >= 12;
    const box = (years ? now.cal.years : now.cal.turn)[off > 0 ? 1 : 0];
    await press(box, (c) => c.cal.open && same(c.cal.shown, [y, m]));
    const next = await until(async () => {
      const c = await read();
      return !same(c.cal.shown, [y, m]) && c;
    }, signal);
    // A calendar can stop at the first or last day it allows.
    if (!next) return { ok: false, why: "range" };
    const left = (year - next.cal.shown[0]) * 12 + month - next.cal.shown[1];
    if (Math.abs(left) >= Math.abs(off)) return { ok: false, why: "range" };
    now = next;
  }
  const spot = now.cal.days[day - 1];
  if (!spot) return { ok: false, why: "range" };
  if (iso(now.cal.at) !== wanted) await press(spot, (c) => c.cal.open && same(c.cal.shown, [year, month]) && same(c.cal.days[day - 1], spot));
  const got = await until(async () => iso((await read()).cal.at) === wanted, signal);
  if (folded && (await read()).cal.open) {
    await kit.hands.still(signal);
    await key(kit, target, "Escape", signal);
    await kit.hands.own(signal);
    await until(async () => !(await read()).cal.open, signal);
  }
  return got && iso((await read()).cal.at) === wanted ? { ok: true } : { ok: false, why: "value" };
}
module.exports = { boxes, parts, calendar };
