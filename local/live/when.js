"use strict";
// Dates and times that mean the same, written another way. Only for checking a
// value against words that are already there. It never works out "tomorrow",
// and a day that can be read two ways counts as unclear.
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const month = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const dates = [
  /(?<![\d./-])(?<y>\d{4})[-/.](?<m>\d{1,2})[-/.](?<d>\d{1,2})(?![\d-]|[./]\d)/g,
  /(?<![\d./-])(?<a>\d{1,2})[-/.](?<b>\d{1,2})[-/.](?<y>\d{4})(?!\d|[./-]\d)/g,
  new RegExp("(?<!\\d)(?<d>\\d{1,2})(?:st|nd|rd|th)?[ -](?:of )?(?<name>" + month + ")\\.?,?[ -](?<y>\\d{4})(?!\\d)", "gi"),
  new RegExp("\\b(?<name>" + month + ")\\.? (?<d>\\d{1,2})(?:st|nd|rd|th)?,? (?<y>\\d{4})(?!\\d)", "gi"),
];
const day = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate() ? [y, m, d].join("-") : null);
// Every date in a text, with the days it can mean.
function daysIn(text) {
  const found = [];
  for (const re of dates)
    for (const m of String(text).matchAll(re)) {
      const g = m.groups;
      const [y, a, b, d] = [g.y, g.a, g.b, g.d].map(Number);
      const all = g.a
        ? [day(y, b, a), day(y, a, b)]
        : [day(y, g.name ? months.indexOf(g.name.slice(0, 3).toLowerCase()) + 1 : Number(g.m), d)];
      const can = [...new Set(all.filter(Boolean))];
      // Day first and month first, in that order, for a field that says which.
      if (can.length) found.push({ words: m[0], can, dayFirst: g.a ? all[0] : null, monthFirst: g.a ? all[1] : null });
    }
  return found;
}
const time = /(?<![\d:.,/-])(?:(?<h>\d{1,2})(?:[:.](?<m>\d{2})(?::00)?)?\s?(?<half>[ap])\.?m\b\.?|(?<h24>\d{1,2}):(?<m24>\d{2})(?::00)?(?![\d:])|\b(?<word>noon|midday|midnight)\b)/gi;
function timesIn(text) {
  const found = [];
  for (const m of String(text).matchAll(time)) {
    const g = m.groups;
    const at = g.word
      ? /midnight/i.test(g.word) ? 0 : 720
      : g.half
        ? (Number(g.h) % 12) * 60 + Number(g.m ?? 0) + (/p/i.test(g.half) ? 720 : 0)
        : Number(g.h24) * 60 + Number(g.m24);
    const fine = g.word || (g.half ? g.h >= 1 && g.h <= 12 && (g.m ?? 0) < 60 : g.h24 < 24 && g.m24 < 60);
    if (fine) found.push({ words: m[0], at });
  }
  return found;
}
// The words in "texts" that name the same day or time as this whole value.
// "unclear" when only a guess about day and month would make them the same.
function sameAs(value, texts, label = "") {
  const v = String(value).trim();
  const [d, ...others] = daysIn(v);
  if (d && !others.length && d.words === v) {
    const first = /d{1,2}\s*[-/. ]\s*m{1,2}/i.test(label) ? "dayFirst" : /m{1,2}\s*[-/. ]\s*d{1,2}/i.test(label) ? "monthFirst" : null;
    const can = first && d[first] ? [d[first]] : d.can;
    let unclear = false;
    for (const s of texts.flatMap(daysIn)) {
      if (can.length === 1 && s.can.length === 1 && s.can[0] === can[0]) return { words: s.words };
      unclear ||= s.can.some((x) => can.includes(x));
    }
    return unclear ? { unclear: true } : null;
  }
  const [t, ...more] = timesIn(v);
  if (!t || more.length || t.words.trim() !== v) return null;
  const hit = texts.flatMap(timesIn).find((s) => s.at === t.at);
  return hit ? { words: hit.words.trim() } : null;
}
module.exports = { sameAs, daysIn, timesIn };
