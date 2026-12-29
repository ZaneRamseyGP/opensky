"use strict";
// Date and time fields, sliders and drop-downs that a page draws itself, for
// task-loop.js. page-fields.py reads them. This side turns the approved value
// into what the field takes, enters it, and has the result read back.
// The caller owns the approval, the choice of field and the checks of the
// window. No position, key or command comes from a page or a model.
const { setTimeout: delay } = require("node:timers/promises");
const { daysIn, timesIn } = require("./when");
const keys = "/usr/bin/wtype";
const formats = ["date", "time", "datetime", "month", "week"];
const partNames = ["year", "month", "named", "day", "week", "hour", "minute", "second", "half"];
const months = "January February March April May June July August September October November December".split(" ");
const weekdays = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const plain = (s) => String(s).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const words = (s, most) => typeof s === "string" && !!s.trim() && s.length <= most && !/[\p{C}]/u.test(s);
const fail = (code, message) => {
  throw Object.assign(Error(message), { code });
};

// ---- What the reader says ----
const within = (b, rect) =>
  Array.isArray(b) && b.length === 4 && b.every(Number.isSafeInteger) && b[2] > 0 && b[3] > 0 &&
  b[0] >= rect[0] && b[1] >= rect[1] && b[0] + b[2] <= rect[0] + rect[2] && b[1] + b[3] <= rect[1] + rect[3];
function field(c, rect) {
  if (!words(c?.name, 128) || !within(c.box, rect)) return null;
  const out = { role: c.role, name: c.name, box: c.box, ...(c.focused === true && { focused: true }) };
  if (c.role === "slider") {
    const s = c.scale;
    if (!Array.isArray(s) || s.length !== 4 || !s.every(Number.isFinite) || s[0] >= s[2]) return null;
    return { ...out, scale: s };
  }
  if (c.role === "combobox") {
    if (c.custom !== true || typeof c.expanded !== "boolean") return null;
    return { ...out, custom: true, ...(c.native === true && { native: true }), expanded: c.expanded, selection: words(c.selection, 100) ? c.selection : "" };
  }
  if (c.role !== "textbox") return null;
  out.editable = true;
  if (c.format === undefined) return { ...out, ...(c.suggests === true && { suggests: true }), ...(c.digits === true && { digits: true }) };
  const more = dated(c, (b) => within(b, rect));
  return more && { ...out, ...more };
}
// A date field made of small boxes, or a calendar in a desktop window.
function dated(c, fits) {
  if (!formats.includes(c.format)) return null;
  if (c.role === "textbox")
    return fits(c.aim) && Array.isArray(c.order) && c.order.length > 1 && c.order.length <= 7 && c.order.every((p) => partNames.includes(p))
      ? { format: c.format, order: c.order, aim: c.aim }
      : null;
  const { open, at, fold, shown, turn, years, days } = c.cal ?? {};
  const day = (d, n) => Array.isArray(d) && d.length === n && d.every((x) => Number.isSafeInteger(x) && x > 0 && x < 10000);
  if (c.role !== "calendar" || c.format !== "date" || typeof open !== "boolean" || !(at === null ? open : day(at, 3))) return null;
  const cal = { open, at, fold: fold === true };
  if (!open) return { format: "date", cal };
  const places = (list, counts) => Array.isArray(list) && counts.includes(list.length) && list.every(fits);
  if (!day(shown, 2) || !places(turn, [2]) || !places(years, [0, 2]) || !places(days, [28, 29, 30, 31])) return null;
  return { format: "date", cal: { ...cal, shown, turn, years, days } };
}
// The page's controls with the ones that accessible.py leaves out.
function merge(controls, extra, rect) {
  const more = (extra ?? []).map((c) => field(c, rect)).filter(Boolean);
  const over = (a, b) => a.box.every((n, i) => Math.abs(n - b.box[i]) <= 2);
  // A drop-down made from a button is listed once, as what it is.
  const own = controls.filter((c) => !(["button", "combobox"].includes(c.role) && more.some((m) => m.custom && over(m, c))));
  const known = new Set(own.map((c) => c.role + "\n" + c.name));
  return [...own, ...more.filter((c) => !known.has(c.role + "\n" + c.name))];
}
// "dd/MM/yyyy" is how a field in a desktop window writes what it holds.
const kindOf = (c) => c.format ?? (c.form && (/y/.test(c.form) ? "date" : "") + (/m/.test(c.form) ? "time" : ""));
const takes = { date: "a date", time: "a time", datetime: "a date and a time", month: "a month and year", week: "a week number and year" };
// What the model is told about such a field besides its name.
function tell(c, now = new Date()) {
  const format = kindOf(c);
  if (format) return { takes: takes[format], ...(format !== "time" && { today: weekdays[now.getDay()] + ", " + dayText(ofDate(now)) }) };
  if (c.role === "slider" && c.scale) return { from: c.scale[0], to: c.scale[2], ...(c.scale[3] > 0 && { step: c.scale[3] }) };
  return {};
}

// ---- Values ----
const ofDate = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
const plus = (now, n) => ofDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
const dayText = ([y, m, d]) => d + " " + months[m - 1] + " " + y;
const two = (n) => String(n).padStart(2, "0");
const clockText = (at) => two(Math.floor(at / 60)) + ":" + two(at % 60);
const sameDay = (a, b) => a.every((n, i) => n === b[i]);
const monthWord = "(" + months.map((m) => m.toLowerCase() + "|" + m.slice(0, 3).toLowerCase()).join("|") + "|sept)";
// Days said without a year, or from today: [{ words, days }]. Several days mean
// that the words can be read more than one way.
function loosely(text, now) {
  const found = [];
  const add = (m, days) => days.length && found.push({ words: m[0].trim(), days });
  const s = String(text);
  const real = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate();
  // The next time that day comes round, today included.
  const coming = (m, d) => {
    for (let y = now.getFullYear(); y < now.getFullYear() + 5; y++)
      if (real(y, m, d) && new Date(y, m - 1, d) >= new Date(now.getFullYear(), now.getMonth(), now.getDate())) return [[y, m, d]];
    return [];
  };
  const month = (w) => months.findIndex((n) => n.toLowerCase().startsWith(w.slice(0, 3).toLowerCase())) + 1;
  for (const m of s.matchAll(new RegExp("(?<![\\d./-])(\\d{1,2})(?:st|nd|rd|th)?(?: of)? " + monthWord + "\\b\\.?(?!,? ?\\d{4})", "gi"))) add(m, coming(month(m[2]), Number(m[1])));
  for (const m of s.matchAll(new RegExp("\\b" + monthWord + "\\.? (\\d{1,2})(?:st|nd|rd|th)?(?!\\d|:|,? ?\\d{4})", "gi"))) add(m, coming(month(m[1]), Number(m[2])));
  for (const m of s.matchAll(/\b(?:the )?day after tomorrow\b|\btomorrow\b|\btoday\b|\btonight\b|\byesterday\b/gi)) {
    const w = m[0].toLowerCase();
    add(m, [plus(now, /after/.test(w) ? 2 : w === "tomorrow" ? 1 : w === "yesterday" ? -1 : 0)]);
  }
  for (const m of s.matchAll(/\bin (\d{1,3}|an?|one|two|three|four) (day|week)s?\b|\b(\d{1,3}|an?|one|two|three|four) (day|week)s? from (?:now|today)\b/gi)) {
    const count = (m[1] ?? m[3]).toLowerCase();
    const n = /^\d/.test(count) ? Number(count) : { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 }[count];
    add(m, [plus(now, n * (/week/i.test(m[2] ?? m[4]) ? 7 : 1))]);
  }
  for (const m of s.matchAll(/\b(?:(this|next|coming) )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi)) {
    const ahead = (weekdays.indexOf(m[2].toLowerCase()) - now.getDay() + 7) % 7;
    // "Next Friday" can be this week's or the one after.
    const near = plus(now, ahead || 7);
    add(m, /next/i.test(m[1] ?? "") ? [near, plus(now, (ahead || 7) + 7)] : ahead ? [near] : [plus(now, 0), near]);
  }
  return found;
}
// The day a value names, as far as the words it rests on allow it.
function dayOf(value, texts, hint, now) {
  const v = String(value);
  const [full, second] = daysIn(v);
  const order = /d{1,2}\s*[-/. ]\s*m{1,2}/i.test(hint) ? "dayFirst" : /m{1,2}\s*[-/. ]\s*d{1,2}/i.test(hint) ? "monthFirst" : null;
  const options = full
    ? (order && full[order] ? [full[order]] : full.can).map((d) => d.split("-").map(Number))
    : loosely(v, now)[0]?.days ?? [];
  if (second || !options.length) return null;
  // Said in full, or as "tomorrow", by the person or in the text.
  const known = texts.flatMap((t) => [
    ...daysIn(t).map((d) => ({ words: d.words, days: d.can.map((x) => x.split("-").map(Number)) })),
    ...loosely(t, now),
  ]);
  const backed = options
    .map((day) => ({ day, by: known.filter((k) => k.days.some((d) => sameDay(d, day))).sort((a, b) => a.days.length - b.days.length)[0] }))
    .filter((o) => o.by);
  if (!backed.length) return null;
  // One reading that somebody spelled out settles the other.
  const sure = backed.filter((o) => o.by.days.length === 1);
  const pick = sure.length === 1 ? sure[0] : backed.length === 1 ? backed[0] : null;
  return pick ? { day: pick.day, words: pick.by.words } : { unclear: true };
}
function clockOf(value, texts) {
  const [t, second] = timesIn(value);
  if (!t || second) return null;
  const by = texts.flatMap(timesIn).find((x) => x.at === t.at);
  return by ? { at: t.at, words: by.words.trim() } : null;
}
const unbacked = (value) => ({ bad: "The value “" + String(value).slice(0, 60) + "” was refused and not entered, because the goal, corrections or text do not give it." });
// The value as the field takes it: { value, as }, with "as" when it had to be
// put another way. { bad } says why not. Nothing for an ordinary field.
function fit(control, value, texts, now = new Date()) {
  const v = String(value).trim();
  if (control.form && !control.format) return fitForm(control, v, texts, now);
  if (control.role === "slider") return control.scale?.length && !control.address ? fitSlider(control, v, texts) : null;
  if (!control.format) return null;
  const said = (text, by) => ({ value: text, ...(plain(by) !== plain(text) && { as: by }) });
  const unclear = { bad: "“" + v.slice(0, 40) + "” can be two different days. Nothing was entered. Ask which one is meant, unless the goal or the text settles it." };
  const day = ["date", "datetime"].includes(control.format) ? dayOf(v, texts, control.hint ?? "", now) : null;
  if (day?.unclear) return unclear;
  if (control.format === "date") return day ? said(dayText(day.day), day.words) : unbacked(v);
  if (control.format === "time") {
    const t = clockOf(v, texts);
    return t ? said(clockText(t.at), t.words) : unbacked(v);
  }
  if (control.format === "datetime") {
    const t = clockOf(v, texts);
    if (day && !timesIn(v).length) return { bad: "“" + control.name + "” takes a date and a time. Nothing was entered. Give both, or ask for the one that is missing." };
    return day && t ? said(dayText(day.day) + ", " + clockText(t.at), day.words + ", " + t.words) : unbacked(v);
  }
  if (control.format === "month") {
    const read = (s) => {
      const m = new RegExp("\\b" + monthWord + "\\.?,? (\\d{4})\\b", "i").exec(s);
      const n = m ? null : /\b(\d{4})-(\d{2})\b(?!-)/.exec(s) ?? /(?<![\d/])(\d{1,2})\/(\d{4})\b/.exec(s);
      if (m) return { words: m[0], key: m[2] + "-" + two(months.findIndex((x) => x.toLowerCase().startsWith(m[1].toLowerCase())) + 1) };
      return n && { words: n[0], key: n[1].length === 4 ? n[1] + "-" + n[2] : n[2] + "-" + two(n[1]) };
    };
    const own = read(v);
    const by = own && texts.map(read).find((x) => x?.key === own.key);
    if (!by || !(Number(own.key.slice(5)) >= 1 && Number(own.key.slice(5)) <= 12)) return unbacked(v);
    return said(months[Number(own.key.slice(5)) - 1] + " " + own.key.slice(0, 4), by.words);
  }
  const read = (s) => {
    const m = /\bweek (\d{1,2}),? (?:of |in )?(\d{4})\b/i.exec(s) ?? /\b(\d{4})-w(\d{1,2})\b/i.exec(s);
    return m && { words: m[0], key: /^\d{4}$/.test(m[1]) ? [Number(m[2]), m[1]] : [Number(m[1]), m[2]] };
  };
  const own = read(v);
  const by = own && texts.map(read).find((x) => x && String(x.key) === String(own.key));
  return by && own.key[0] >= 1 && own.key[0] <= 53 ? said("week " + own.key[0] + ", " + own.key[1], by.words) : unbacked(v);
}
// A field that shows a date or time takes a new one written the same way.
function fitForm(control, v, texts, now) {
  const format = kindOf(control);
  const got = fit({ ...control, form: undefined, format, role: "textbox" }, v, texts, now);
  // Such a field can take other words too. They are judged like any others.
  if (got.bad && !/two different days/.test(got.bad)) return daysIn(v).length || timesIn(v).length ? got : null;
  if (got.bad) return got;
  const [day, clock] = [daysIn(got.value)[0]?.can[0]?.split("-").map(Number), timesIn(got.value)[0]?.at];
  if (/x/.test(control.form) && day[1] !== day[2]) {
    // The person's own figures can stand, in either order.
    if (got.value !== v && texts.some((t) => t.includes(v)) && /^[\d./ -]+$/.test(v)) return null;
    return { bad: "“" + control.name + "” shows a date that can be read day first or month first, so nothing was entered. Ask how the new date should be written there." };
  }
  const text = write(control.form, day, clock);
  return { value: text, ...(plain(got.as ?? got.value) !== plain(text) && { as: got.as ?? texts.flatMap(daysIn).find((d) => d.can[0] === day?.join("-"))?.words ?? got.value }) };
}
function write(form, [y, m, d] = [], at = 0) {
  const h = Math.floor(at / 60);
  const size = (n, w) => String(n).padStart(w.length, "0");
  return form.replace(/yyyy|M+|d+|x+|H+|h+|mm|ss|AP|ap/g, (w) =>
    w === "yyyy" ? String(y)
    : w === "MMMM" ? months[m - 1]
    : w === "MMM" ? months[m - 1].slice(0, 3)
    : w[0] === "M" ? size(m, w)
    : w[0] === "d" || w[0] === "x" ? size(d, w)
    : w[0] === "H" ? size(h, w)
    : w[0] === "h" ? size(h % 12 || 12, w)
    : w === "mm" ? two(at % 60)
    : w === "ss" ? "00"
    : w === "AP" ? (h >= 12 ? "PM" : "AM") : h >= 12 ? "pm" : "am");
}
function fitSlider(control, v, texts) {
  const [low, , high, step] = control.scale;
  const n = /^[-+]?\d+(?:[.,]\d+)?\s?%?$/.test(v) ? Number(v.replace("%", "").replace(",", ".").trim()) : NaN;
  if (!Number.isFinite(n)) return { bad: "“" + control.name + "” takes one number from " + low + " to " + high + "." };
  if (n < low || n > high) return { bad: "“" + control.name + "” only goes from " + low + " to " + high + ". Nothing was entered." };
  const text = String(n);
  // Whole steps from the start, as the slider itself counts.
  if (step > 0 && Math.abs((n - low) / step - Math.round((n - low) / step)) > 1e-6)
    return { bad: "“" + control.name + "” moves in steps of " + step + " from " + low + ". Nothing was entered. Ask which value to use." };
  const holds = texts.some((t) => [...t.matchAll(/(?<![\d.,])[-+]?\d+(?:[.,]\d+)?(?![\d]|[.,]\d)/g)].some((m) => Number(m[0].replace(",", ".")) === n));
  if (holds) return { value: text };
  const all = texts.join("\n");
  const word = (n === high && /\b(?:max(?:imum)?|full(?:y)?|highest|all the way up|top)\b/i.exec(all)) || (n === low && /\b(?:min(?:imum)?|lowest|all the way down|zero)\b/i.exec(all));
  if (word) return { value: text, as: word[0] };
  const share = [...all.matchAll(/(\d{1,3}(?:\.\d+)?) ?(?:%|percent\b)/gi)].find((m) => Math.abs(low + ((high - low) * m[1]) / 100 - n) < 1e-6);
  return share ? { value: text, as: share[0] } : unbacked(v);
}
// What the reader compares with: 2027-09-12 21:30.
function exact(control, value) {
  if (!control?.format) return value;
  const day = daysIn(value)[0]?.can[0]?.split("-").map(Number);
  const at = timesIn(value)[0]?.at;
  if (control.format === "week") {
    const m = /^week (\d+), (\d{4})$/.exec(value);
    return m ? m[2] + "-W" + two(m[1]) : "";
  }
  if (control.format === "month") {
    const m = /^(\w+) (\d{4})$/.exec(value);
    return m ? m[2] + "-" + two(months.indexOf(m[1]) + 1) : "";
  }
  return [
    control.format !== "time" && day && [day[0], two(day[1]), two(day[2])].join("-"),
    control.format !== "date" && at !== undefined && clockText(at),
  ].filter(Boolean).join(" ");
}
// What is typed into each small box, in the order of the screen. The year and a
// month that is spelled out do not move on by themselves, so a new piece starts
// after them.
function pieces(control, value) {
  const [day, clock] = exact(control, value).split(" ").length === 2 ? exact(control, value).split(" ") : control.format === "time" ? ["", exact(control, value)] : [exact(control, value), ""];
  const [y, m, d] = day.split("-");
  const [h, min] = clock.split(":").map(Number);
  const half = control.order.includes("half");
  const text = {
    year: y, named: months[Number(m) - 1], month: m, day: d, week: m?.replace("W", ""),
    hour: two(half ? h % 12 || 12 : h), minute: two(min), second: "00", half: h >= 12 ? "p" : "a",
  };
  const out = [];
  control.order.forEach((part, i) => {
    if (!i || ["year", "named"].includes(control.order[i - 1]) || part === "named") out.push({ at: i, text: "" });
    out.at(-1).text += text[part];
  });
  return out;
}

// ---- Setting them ----
// x: { desktop, hands, signal, target, look, alive }. "look" asks the reader
// about this one field and says where it is and what lies over it.
async function until(look, signal, ms, gap = 30) {
  const end = performance.now() + ms;
  for (;;) {
    const got = await look();
    signal.throwIfAborted();
    if (got || performance.now() >= end) return got;
    await delay(gap, undefined, { signal });
  }
}
async function send(x, args, stdin) {
  const { desktop, hands, signal, target } = x;
  if (x.ways && args[0] === "-k") {
    await hands.still(signal);
    await x.ways.key(args[1]);
    return hands.own(signal);
  }
  if (hands) await hands.still(signal);
  else await desktop.idle(signal, 110);
  await desktop.check(target, signal, false);
  await desktop.exec(keys, args, signal, stdin);
  await hands?.own(signal);
  await desktop.check(target, signal, false);
}
const key = (x, name) => send(x, ["-k", name]);
const free = (r) => !!r?.found && !r.covered;

// Types a date or time into its small boxes, one after the other.
async function enter(x, control, value) {
  const expect = exact(control, value);
  if (!expect) fail("INPUT", "Please enter this value yourself.");
  let now = await x.look({ expect });
  if (!free(now)) fail("FIELD", "Something covers “" + control.name + "”, or it moved. Nothing was entered.");
  if (now.match) return;
  const at = (i) => until(async () => (now = await x.look()) && free(now) && now.part === i, x.signal, 400);
  if (now.part !== 0) {
    if (x.ways) await x.ways.point();
    else await x.desktop.point(x.target, control, x.signal, true, async () => free(await x.look()), x.hands);
  }
  for (const piece of pieces(control, value)) {
    if (!(await at(piece.at))) {
      if (piece.at && now?.part === piece.at - 1) await key(x, "Right");
      if (!(await at(piece.at))) fail("FIELD", "I couldn’t confirm the focused part of “" + control.name + "”. Check what it shows.");
    }
    await x.hands?.still(x.signal);
    await send(x, ["-"], piece.text);
  }
}
// Moves a slider with a press where the number is, then arrow keys.
async function slide(x, control, value) {
  const { slide: move, Hands } = require("./native-input");
  const item = { ...control, id: 1 };
  const see = async () => {
    const r = await x.look();
    if (!r?.found) return null;
    return { controls: [{ ...item, scale: r.scale, focused: r.focused === true, covered: r.covered }], unnamed: [], windows: [{ kit: "chromium" }] };
  };
  const kit = {
    desktop: x.desktop,
    hands: x.hands ?? new Hands(x.desktop),
    reader: {
      read: see,
      check: async () => {
        const r = await x.look();
        return [{ found: free(r), active: true, focused: r?.focused === true }];
      },
    },
  };
  return move(kit, x.target, item, value, x.signal);
}
// Waits for the choices of an open list. Many load only once it is open.
const settle = async (x, control, option, { ms, quiet, gone = 0, hold = 0 }) => {
  const start = performance.now();
  let last = "",
    since = start,
    r;
  for (;;) {
    r = await x.look({ option });
    x.signal.throwIfAborted();
    const now = performance.now();
    if (!r?.found) fail("FIELD", "“" + control.name + "” moved while its list was open. I chose nothing.");
    // A list that was open before the typing can be filled once more.
    if (!last && !r.open) hold = 0;
    if (r.open && r.hits?.length === 1 && !r.busy && !r.hits[0].off && now - start >= hold) return r;
    const state = JSON.stringify([r.open, r.busy, r.count, r.names]);
    if (state !== last) {
      last = state;
      since = now;
    }
    if (now - start > ms || (r.open && !r.busy && now - since > quiet) || (gone && !r.open && now - start > gone)) return r;
    await delay(40, undefined, { signal: x.signal });
  }
};
// Presses the one choice that reads exactly like the approved value.
async function take(x, control, option, r) {
  let hit = r.hits[0];
  // A long list shows only a part of itself.
  for (let i = 0; !hit.box && i < 60; i++) {
    await key(x, "Down");
    const next = await x.look({ option });
    if (!next?.open || next.hits?.length !== 1) fail("FIELD", "The list of “" + control.name + "” changed. I chose nothing.");
    hit = next.hits[0];
  }
  if (!hit.box || !within(hit.box, x.target.rect)) fail("FIELD", "I couldn’t bring “" + option + "” into view, so I chose nothing.");
  await x.desktop.point(
    x.target,
    { role: "choice", name: hit.name, box: hit.box },
    x.signal,
    true,
    async () => {
      const now = await x.look({ option });
      return !!now?.open && now.hits?.length === 1 && !now.hits[0].off && !!now.hits[0].box?.every((n, i) => n === hit.box[i]);
    },
    x.hands,
  );
}
const names = (r) => (r?.names ?? []).filter((n) => words(n, 100));
// Opens a drawn drop-down and takes one exact choice. Returns its choices when
// the wanted one is not among them.
async function choose(x, control, value) {
  let r = await x.look({ option: value });
  if (!free(r)) fail("FIELD", "Something covers “" + control.name + "”, or it moved. I didn’t press it.");
  const shows = (c) => !c.expanded && plain(c.selection ?? "") === plain(value);
  if (shows(r)) return;
  if (!r.expanded && !r.open) await x.desktop.point(x.target, control, x.signal, true, async () => free(await x.look()), x.hands);
  r = await settle(x, control, value, { ms: 5000, quiet: 700, gone: 1500 });
  if (r.hits?.length !== 1 || r.hits[0].off || r.busy) {
    if (r.expanded || r.open) await key(x, "Escape");
    const found = names(r);
    if (!found.length || r.busy || r.hits?.length) fail("FIELD", "I couldn’t find that exact choice in “" + control.name + "”. I chose nothing.");
    return found;
  }
  if (control.native) await highlight(x, control, value);
  else await take(x, control, value, r);
  await until(async () => shows((await x.look({ option: value })) ?? {}), x.signal, 800);
}
// The open menu of a real <select>: its own search finds the choice, and Enter
// takes it once the reader says that exactly this one is highlighted.
async function highlight(x, control, value) {
  const on = async () => {
    const r = await x.look({ option: value });
    return !!r?.open && r.hits?.length === 1 && !r.hits[0].off && r.hits[0].focused === true;
  };
  if (!(await on())) {
    if (!(await x.look({ option: value }))?.open) fail("FIELD", "The menu of “" + control.name + "” closed again. I chose nothing.");
    await send(x, ["-"], value);
    if (!(await until(on, x.signal, 800))) {
      await key(x, "Escape");
      fail("FIELD", "I couldn’t reach “" + value + "” in “" + control.name + "”. I chose nothing.");
    }
  }
  await key(x, "Return");
}
// After typing into a field that offers matches: takes the one that reads the
// same. Without any list the typed words stand. Returns the choices when there
// are some, but not that one.
async function pick(x, control, value, query = value) {
  const r = await settle(x, control, value, { ms: 5000, quiet: 900, gone: 1300, hold: 800 });
  if (!r.open) return;
  if (r.hits?.length === 1 && !r.hits[0].off && !r.busy) {
    await take(x, control, value, r);
    await until(async () => (await x.look({ expect: value, also: query }))?.match, x.signal, 800);
    return;
  }
  return r.busy ? undefined : names(r);
}
// Whether a control shows what was entered, where it says so itself.
const shows = (c, f) =>
  c.role === "slider"
    ? Math.abs(c.scale[1] - Number(f.value)) <= Math.max(1e-6, (c.scale[2] - c.scale[0]) * 1e-4)
    : plain(c.selection) === plain(f.value);
module.exports = { merge, dated, tell, fit, exact, pieces, enter, slide, choose, pick, shows, loosely };
