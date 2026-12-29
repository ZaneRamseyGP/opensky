"use strict";
// The days that a request names without their year, reckoned here, so that the model needn't.
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const week = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const month = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const named = (d) => `${iso(d)} (${week[d.getDay()][0].toUpperCase()}${week[d.getDay()].slice(1)})`;
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
// { "14 January": "2027-01-14 (Thursday)", today: ... }, or null.
function days(text, now = new Date()) {
  const today = plus(now, 0), out = {}, all = String(text ?? "");
  const back = /\b(?:was|were|did|had|last|past|ago|previous|been|sent|got|received|happened|since|history|born|birth\w*|old|spent|paid|invoice|receipt|from)\b/i.test(all.replace(/\bfrom (?=\d)/gi, ""));
  const real = (y, m, d) => ((x) => (x.getMonth() === m && x.getDate() === d ? x : null))(new Date(y, m, d));
  const put = (words, d, m) => {
    // 29 February may be some years away.
    let next, last;
    for (let i = 0; i < 9 && !next; i++) next = ((x) => (x && x >= today ? x : null))(real(today.getFullYear() + i, m, d));
    for (let i = 0; i < 9 && !last; i++) last = ((x) => (x && x < today ? x : null))(real(today.getFullYear() - i, m, d));
    // The one to come, unless the request looks back or could: then both, and the reader decides.
    if (next && last) out[words] = back ? `next ${named(next)}, last ${named(last)}` : named(next);
  };
  for (const m of all.matchAll(new RegExp(`(?<![\\d.:/-])(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${month}\\b\\.?(?!,? ?\\d{4})`, "gi"))) put(m[0], +m[1], months.indexOf(m[2].slice(0, 3).toLowerCase()));
  for (const m of all.matchAll(new RegExp(`\\b${month}\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?!,? ?\\d{4}|[:.]\\d)`, "gi"))) put(m[0], +m[2], months.indexOf(m[1].slice(0, 3).toLowerCase()));
  if (/\btomorrow\b/i.test(all)) out.tomorrow = named(plus(today, /\bday after tomorrow\b/i.test(all) ? 2 : 1));
  if (/\bday after tomorrow\b/i.test(all)) (out["day after tomorrow"] = out.tomorrow), (out.tomorrow = named(plus(today, 1)));
  if (/\byesterday\b/i.test(all)) out.yesterday = named(plus(today, -1));
  // "Next Friday" means different days to different people: that stays open.
  for (const m of all.matchAll(new RegExp(`(?<!\\b(?:next|last|every|each|on) )\\b(?:on |this )?(${week.join("|")})\\b`, "gi"))) {
    const n = (week.indexOf(m[1].toLowerCase()) - today.getDay() + 7) % 7;
    out[m[1]] = `the coming one is ${named(plus(today, n || 7))}${n ? "" : ", today is one too"}`;
  }
  return Object.keys(out).length || /\btoday\b|\btonight\b/i.test(all) ? { today: named(today), ...out } : null;
}
module.exports = { days };
