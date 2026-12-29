"use strict";
// What a sheet made of a text that was typed into its cells. A sheet changes some entries by
// itself: a code that begins with 0, "3-4" as a date, a time that looks unlike the others.
const plain = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
const limits = { rows: 60, wide: 20 };
// The cells of a text, null for one that is left as it is, and where the caret stands after it.
// "column" is how far right of the first column of the block the text begins.
function block(text, column = 0) {
  const rows = [[]];
  let c = column, at = "";
  const put = () => (rows.at(-1)[c] = plain(at) ? at : null, (at = ""));
  for (const s of String(text ?? "")) {
    if (s === "\t") put(), c++;
    else if (s === "\n") put(), rows.push([]), (c = 0);
    else at += s;
  }
  const open = !!at;
  if (at) put();
  const last = rows.length - 1;
  if (!rows[last].length) rows.pop();
  const wide = Math.max(0, ...rows.map((r) => r.length));
  const all = rows.map((r) => Array.from({ length: wide }, (_, i) => r[i] ?? null));
  if (!all.flat().some(Boolean) || all.length > limits.rows || wide > limits.wide) return null;
  return { rows: all, wide, end: { row: last, column: c }, open };
}
const time = (s) => {
  const m = /^(\d{1,2})(?::(\d\d)(?::00)?(?:\.0+)?)? ?([ap])?\.?(?:m\.?)?$/i.exec(s);
  return m && (m[2] || m[3]) ? ((m[3] ? (Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0) : Number(m[1])) * 60 + Number(m[2] ?? 0)) : null;
};
const date = (s) => /^\d{1,4}([-./] ?)\d{1,2}\1\d{1,4}\.?$/.test(s) || (/\d/.test(s) && /(?:^|[^\p{L}])(?:jan|feb|m[aä]r|apr|ma[iy]|jun|jul|aug|sep|o[ck]t|nov|de[cz])/iu.test(s));
// The numbers a cell may mean, with a point or a comma before the decimals, and how exact each is.
function numbers(s) {
  if (!/^[^\d]{0,5}\d[\d,.' ]*(?:E[+-]\d+)?[^\d]{0,5}$/i.test(s)) return [];
  const figures = /\d[\d,.' ]*(?:E[+-]\d+)?/i.exec(s)[0].replace(/[' ]/g, ""), minus = /^[^\d]*[-−(]/.test(s) ? -1 : 1;
  return [[",", "."], [".", ","]].flatMap(([thousand, point]) => {
    const [head, tail = "", ...more] = figures.split(point);
    if (more.length || tail.includes(thousand) || (head.includes(thousand) && !/^\d{1,3}(?:.\d{2,3})*$/.test(head))) return [];
    const n = Number(`${head.split(thousand).join("")}.${tail || 0}`.replace(/\.(\d*)(E.*)$/i, ".$1$2"));
    return Number.isFinite(n) ? [{ n: n * minus, off: 0.5 * 10 ** (Number(/E(.*)$/i.exec(tail)?.[1] ?? 0) - tail.replace(/E.*$/i, "").length), share: s.includes("%") }] : [];
  });
}
// Rounded is right too: a column can show fewer decimals than were typed.
const equal = (a, b) => numbers(a).some((x) => numbers(b).some((y) => [1, ...(x.share === y.share ? [] : [100, 0.01])].some((k) => Math.abs(x.n * k - y.n) <= y.off * 1.0001 && (x.n === 0 || y.n !== 0))));
const figures = (s) => /\d/.test(s);
const soft = (s) => s.toLowerCase().replace(/[‘’´`]/g, "'").replace(/[“”„]/g, '"').replace(/[–—−]/g, "-").replace(/…/g, "...");
// How an entry looks: "04:30" and "9:15" alike, "04:30:00 AM" not. A zero in front counts.
const look = (s) => plain(s).replace(/(?<!\d)0(?=\d)/g, "z").replace(/\d+/g, "9").replace(/z9/g, "9").replace(/\p{L}+/gu, "a");
const led = (s) => /^0\d+$/.test(s);
// What became of an entry: "" when it is there, if perhaps in the way the sheet writes it.
// "text": the sheet made a number, a date or a time of it that was meant as it was typed.
// "lost": a part is missing, or something was added. "odd": something else, only to be told.
// "near": what stands in the same column outside the block. A new entry looks like the others there.
function became(typed, shown, near = []) {
  const [a, b] = [plain(typed).replace(/^'/, ""), plain(shown)], like = (s) => near.some((n) => look(n) === look(s));
  if (a === b || a.length > 390 || /^[=+@]/.test(plain(typed)) || /^#/.test(b)) return "";
  if (!b) return "lost";
  if (led(a) && !led(b) && Number(a) === Number(b)) return near.some(led) || !near.some((n) => /^\d+$/.test(plain(n))) ? "text" : "";
  if (soft(a) === soft(b)) return "";
  // A phone number without its first figure is no rounding.
  if (!/^0\d[\d ]*$/.test(a) && equal(a, b)) return "";
  const own = figures(a) && figures(b) && ((time(a) !== null && time(a) === time(b)) || (date(a) && date(b)));
  if (own) return like(a) && !like(b) ? "text" : "";
  if (figures(a) && (date(b) || time(b) !== null) && !a.includes(b)) return like(a) && !like(b) ? "text" : "odd";
  const [x, y] = [soft(a), soft(b)];
  return x.includes(y) || y.startsWith(x) || (/^['"]/.test(y) && y.slice(1) === x) ? "lost" : "odd";
}
// "got": { rows, near } as the reader gives them.
function wrong({ rows }, got) {
  return rows.flatMap((r, i) => r.flatMap((c, j) => {
    const how = c === null ? "" : became(c, got.rows?.[i]?.[j], got.near?.[j]);
    return how ? [{ row: i, column: j, typed: c, is: plain(got.rows?.[i]?.[j]), how }] : [];
  }));
}
// What to type so that it stays: an apostrophe in front makes figures a text, and isn't shown.
const again = ({ typed, how }) => (how === "text" && !/^['=]/.test(typed) ? "'" : "") + typed;
const name = (first, { row, column }) => {
  const m = /^([A-Z]+)(\d+)$/.exec(first ?? "");
  if (!m) return "";
  let n = [...m[1]].reduce((s, l) => s * 26 + l.charCodeAt(0) - 64, 0) + column, s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s + (Number(m[2]) + row);
};
function told(first, bad) {
  const list = bad.slice(0, 12).map((o) => `${name(first, o)}: you typed "${o.typed.slice(0, 40)}", and it holds ${o.is ? `"${o.is.slice(0, 40)}"` : "nothing"}`);
  return `The app read the cells back from the sheet, and ${bad.length === 1 ? "one doesn't" : `${bad.length} don't`} hold what you typed. ${list.join("; ")}${bad.length > 12 ? "; and more" : ""}. Put right only ${bad.length === 1 ? "this one" : "these"}, and save after that.`;
}
module.exports = { block, became, wrong, again, name, told };
