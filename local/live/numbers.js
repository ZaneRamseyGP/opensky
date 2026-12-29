"use strict";
// Numbers, times and days that a value may be worked out from. They have to
// stand in the person's words or on the page. The model writes the working,
// and it is done again here, so a slip or an invented number is refused.
const { daysIn, timesIn } = require("./when");
const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const others = {
  once: 1, single: 1, first: 1, second: 2, twice: 2, double: 2, both: 2, pair: 2, couple: 2, half: 2, third: 3, thrice: 3, triple: 3, fourth: 4, quarter: 4,
  fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, dozen: 12,
};
const lengths = [[/\bthree quarters of an hour\b/i, 45], [/\b(?<!quarters of an |quarter of an |half an )(?:an|one) hour and a half\b/i, 90], [/(?<!three )\b(?:a )?quarter of an hour\b/i, 15],
  [/\bhalf (?:an )?hour\b/i, 30], [/(?<!of |half )\b(?:an|one) hour\b(?! and\b)/i, 60]];
// "Eighty five", "twice" and "half a dozen", as numbers.
function spoken(text) {
  const found = new Set();
  // Minutes, for a field that takes those.
  for (const [length, minutes] of lengths) if (length.test(text)) found.add(minutes);
  const w = String(text).toLowerCase().match(/\p{L}+/gu) ?? [];
  for (let i = 0; i < w.length; i++) {
    if (Object.hasOwn(others, w[i])) found.add(others[w[i]]);
    if (w[i] === "half" && w[i + 1] === "a" && w[i + 2] === "dozen") found.add(6);
    let total = 0, part = 0, any = false, j = i;
    for (; j < w.length; j++) {
      const s = small.indexOf(w[j]), t = tens.indexOf(w[j]);
      // "Two three" is two numbers, and "twenty three" is one.
      if (s >= 0 && (!any || part % 100 === 0 || (s > 0 && s < 10 && part % 100 >= 20 && part % 10 === 0))) part += s;
      else if (t >= 0 && (!any || part % 100 === 0)) part += (t + 2) * 10;
      else if (w[j] === "hundred" && (any ? part > 0 && part < 100 : w[i - 1] === "a")) part = (part || 1) * 100;
      else if (w[j] === "thousand" && (any ? part > 0 : w[i - 1] === "a")) (total += (part || 1) * 1000), (part = 0);
      else if (w[j] === "and" && any && part % 100 === 0 && part > 0 && (small.includes(w[j + 1]) || tens.includes(w[j + 1]))) continue;
      else break;
      any = true;
    }
    if (any) {
      if (w[j] === "dozen") found.add((total + part) * 12);
      found.add(total + part);
      i = j - 1;
    }
  }
  return found;
}
const plain = (s) => (s.match(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d.,]\d)|(?<![\d.,])\d+(?:[.,]\d+)?(?![\d]|[.,]\d)/g) ?? [])
  .map((n) => Number(/^\d{1,3}(?:,\d{3})+/.test(n) ? n.replaceAll(",", "") : n.replace(",", ".")));
const givenIn = (texts) => new Set(texts.flatMap((t) => [...plain(t), ...spoken(t)]));

const asNumber = (value) => {
  const s = String(value).trim().replace(/^[$€£]\s?|\s?[$€£%]$/g, "");
  return /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) ? Number(s.replaceAll(",", "")) : /^-?\d+(?:[.,]\d+)?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
};
// "(12.5 + 3) * 2". Nothing but numbers and the four signs.
function reckon(parts) {
  let i = 0;
  const atom = () => {
    const p = parts[i++];
    if (p === "(") {
      const v = add();
      return parts[i++] === ")" ? v : NaN;
    }
    if (p === "-") return -atom();
    return /\d/.test(p ?? "") ? Number(p) : NaN;
  };
  const times = () => {
    let v = atom();
    while (parts[i] === "*" || parts[i] === "/") v = parts[i++] === "*" ? v * atom() : v / atom();
    return v;
  };
  function add() {
    let v = times();
    while (parts[i] === "+" || parts[i] === "-") v = parts[i++] === "+" ? v + times() : v - times();
    return v;
  }
  const v = add();
  return i === parts.length ? v : NaN;
}
const minutesOf = { m: 1, min: 1, mins: 1, minute: 1, minutes: 1, h: 60, hr: 60, hrs: 60, hour: 60, hours: 60 };
const daysOf = { day: 1, days: 1, week: 7, weeks: 7, night: 1, nights: 1 };
const week = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const shift = /^(.+?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*([a-z]+)$/i;
// A length such as "45 minutes", "an hour and a half" or "the week after".
function lengthGiven(n, unit, texts) {
  const text = texts.join("\n").toLowerCase();
  if (!givenIn(texts).has(n)) {
    if (minutesOf[unit]) {
      const m = n * minutesOf[unit];
      return (
        (m === 60 && /\b(?:an|one|the|1) hour\b/.test(text)) || (m === 30 && /\bhalf (?:an )?hour\b/.test(text)) ||
        (m === 90 && /\bhour and a half\b/.test(text)) || (m === 15 && /\bquarter of an hour\b/.test(text)) || (m === 45 && /\bthree quarters of an hour\b/.test(text)) ||
        [...givenIn(texts)].some((g) => (g === m && /\bmin/.test(text)) || (g * 60 === m && /\b(?:hours?|hrs?|h)\b/.test(text)))
      );
    }
    const d = n * daysOf[unit];
    return (d === 1 && /\b(?:a|the|one) (?:day|night)|\b(?:day|night) (?:before|after|later|earlier)\b/.test(text)) || (d === 7 && /\b(?:a|the|one) week\b/.test(text)) ||
      [...givenIn(texts)].some((g) => g * 7 === d && /\bweeks?\b/.test(text));
  }
  return true;
}
const dayMonth = (s) => {
  const m = /^(?:(\d{1,2})(?:st|nd|rd|th)?\.? ([a-z]{3,9})|([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?)(?:,? (\d{4}))?$/i.exec(s.trim());
  const month = m && months.indexOf((m[2] ?? m[3]).slice(0, 3).toLowerCase());
  return m && month >= 0 ? { d: Number(m[1] ?? m[4]), m: month, y: m[5] && Number(m[5]) } : null;
};
// "09:15 + 45 min", "14 March + 2 weeks" and "Friday - 1 day".
function shifted(sum, value, texts) {
  const s = shift.exec(sum.trim());
  if (!s) return false;
  const [, from, sign] = s, n = Number(s[3]), unit = s[4].toLowerCase(), by = sign === "-" ? -n : n;
  const text = texts.join("\n");
  const stands = text.toLowerCase().includes(from.trim().toLowerCase());
  if (Object.hasOwn(minutesOf, unit)) {
    const [a] = timesIn(from), [b] = timesIn(String(value));
    if (!a || !b || b.words.trim() !== String(value).trim() || !(stands || timesIn(text).some((t) => t.at === a.at))) return false;
    return lengthGiven(n, unit, texts) && (((a.at + by * minutesOf[unit]) % 1440) + 1440) % 1440 === b.at;
  }
  if (!Object.hasOwn(daysOf, unit) || !Number.isInteger(n) || !lengthGiven(n, unit, texts)) return false;
  const days = by * daysOf[unit];
  const [w, x] = [from, value].map((d) => week.indexOf(String(d).trim().toLowerCase()));
  if (w >= 0) return stands && (((w + days) % 7) + 7) % 7 === x;
  const a = dayMonth(from), b = dayMonth(String(value));
  if (a && b && stands) {
    // Without a year, 29 February and the turn of the year stay unclear.
    if (!a.y && (a.m === 1 || (a.m === 11 && days > 0) || (a.m <= 2 && days < 0))) return false;
    const d = new Date(Date.UTC(a.y ?? 2026, a.m, a.d + days));
    return d.getUTCDate() === b.d && d.getUTCMonth() === b.m && (b.y === undefined || (a.y !== undefined && d.getUTCFullYear() === b.y));
  }
  const [c] = daysIn(from), [e] = daysIn(String(value));
  if (!c || !e || c.can.length !== 1 || e.can.length !== 1 || e.words !== String(value).trim()) return false;
  if (!daysIn(text).some((t) => t.can.length === 1 && t.can[0] === c.can[0])) return false;
  const [y, m, d] = c.can[0].split("-").map(Number);
  const after = new Date(Date.UTC(y, m - 1, d + days));
  return [after.getUTCFullYear(), after.getUTCMonth() + 1, after.getUTCDate()].join("-") === e.can[0];
}
// "Two to three in the afternoon" gives 14:00 and 15:00. A bare "at three" can
// be either, and the model says which one makes sense.
function hourMeant(value, texts) {
  const [t, ...more] = timesIn(String(value));
  if (!t || more.length || t.words.trim() !== String(value).trim()) return null;
  const minutes = t.at % 60, hour = Math.floor(t.at / 60);
  const late = hour >= 12;
  // "From nine in the morning to three in the afternoon": each part of the day
  // belongs to the words since the one before it.
  const parts = texts.flatMap((text) => {
    let from = 0;
    return [...text.matchAll(/\b(?:(?:this |that |in the |at |every |tomorrow |to)(afternoon|evening|night|morning)|([ap])\.?m\b)/gi)].map((part) => {
      const before = text.slice(from, part.index);
      from = part.index + part[0].length;
      return { part, before };
    });
  });
  for (const text of texts) if (!parts.length) parts.push({ before: text });
  for (const { part, before } of parts) {
    if (part && (late ? /^(?:morning|a$)/i : /^(?:afternoon|evening|night|p$)/i).test(part[1] ?? part[2])) continue;
    const h = hour % 12 || 12, next = (h % 12) + 1;
    const w = (n) => "(?:" + n + "|" + small[n] + ")";
    const said = minutes === 0
      ? "(?<![\\d:.])" + w(h) + "(?![:.]?\\d)(?: o['’]?clock)?"
      : minutes === 30 ? "(?:half (?:past )?" + w(h) + "|" + h + "[:.]30)"
        : minutes === 15 ? "(?:(?:a )?quarter (?:past|after) " + w(h) + "|" + h + "[:.]15)"
          : minutes === 45 ? "(?:(?:a )?quarter to " + w(next) + "|" + h + "[:.]45)"
            : h + "[:.]" + String(minutes).padStart(2, "0");
    const m = new RegExp((part ? "\\b" : "\\b(?:at|by|from|until|till|to|around|about|before|after) ") + said + "(?![\\p{L}])", "iu").exec(before + " ");
    if (m) return { words: m[0].trim() + (part ? " … " + part[0].trim() : "") };
  }
  return null;
}
// Whether "sum" gives "value" from what "texts" hold. "known" are results that
// were worked out from there before. "rounded" when only a whole number fits.
function worked(sum, value, texts, known = []) {
  if (typeof sum !== "string" || sum.length > 200) return false;
  // "12 + 8 = 20; 20 / 4 = 5". Each step has to hold before the next.
  const steps = sum.split(/\s*(?:;|\n|, then )\s*/).filter(Boolean);
  if (steps.length > 1) {
    const results = [...known];
    for (const step of steps.slice(0, -1)) {
      const said = step.slice(step.lastIndexOf("=") + 1).trim();
      if (steps.length > 4 || !step.includes("=") || worked(step, said, texts, results) !== true) return false;
      results.push(said);
    }
    return worked(steps.at(-1), value, texts, results);
  }
  if (shifted(sum, value, texts)) return true;
  const clean = sum.replace(/×/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-").replace(/=.*$/, "").replace(/(?<=\d),(?=\d{3}\b)/g, "")
    // "85 boxes / 30 per run" is 85 / 30.
    .replace(/(?<=\d)\s*x\s*(?=\d)/gi, "*").replace(/[\p{L}$€£%°]+/gu, " ").replace(/\s+(?![\d.(])|(?<![\d.)])\s+/g, "").trim();
  if (!/^[\d.+*/()-]+$/.test(clean)) return false;
  const parts = clean.match(/\d+(?:\.\d+)?|[-+*/()]/g) ?? [];
  if (parts.length < 3 || parts.join("") !== clean) return false;
  const given = givenIn(texts);
  for (const k of known) if (Number.isFinite(asNumber(k))) given.add(asNumber(k));
  const numbers = parts.filter((p) => /\d/.test(p));
  // The mean of four amounts divides by a four that nobody wrote down.
  const count = parts.filter((p) => p === "+").length + 1;
  if (!numbers.every((n) => given.has(Number(n)) || /^(?:1|2|60|100)$/.test(n) || (count > 2 && Number(n) === count && parts[parts.lastIndexOf(n) - 1] === "/"))) return false;
  const result = reckon(parts), wanted = asNumber(value);
  if (!Number.isFinite(result) || !Number.isFinite(wanted)) return false;
  // Rounded to what the value shows, as a person would.
  const places = (/[.,](\d+)$/.exec(String(value).replace(/,(?=\d{3}\b)/g, ""))?.[1] ?? "").length;
  if (Math.abs(result - wanted) <= 1e-6 || (places > 0 && Math.abs(result - wanted) <= 0.5 * 10 ** -places + 1e-9)) return true;
  // Eleven people in cars of four need three of them.
  return parts.includes("/") && Number.isInteger(wanted) && Math.abs(result - wanted) < 1 ? "rounded" : false;
}
// Lengths of time in words, as minutes: what the person said, and what it is.
const inFigures = (texts) =>
  Object.fromEntries(texts.flatMap((t) => lengths.flatMap(([words, n]) => { const hit = words.exec(t); return hit ? [[hit[0], n + " minutes"]] : []; })));
module.exports = { inFigures, counting: [...small, "twenty"], spoken, hourMeant, givenIn, worked, asNumber };
