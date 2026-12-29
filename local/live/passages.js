"use strict";
// Local lexical retrieval for an already screened 64 KiB document.
// A word match can select source text. It cannot select a tool or a path.
const ignored = new Set(
  "a an and about according am are as at be can could did do does for from give has have how in into is it its me my of on or please reply say says should show tell than that the their then there these they this to use using was were what when where which who why with would you your file document only".split(
    " ",
  ),
);
function words(value) {
  const terms =
    value
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || [];
  return new Set(
    terms.filter(
      (w) =>
        !ignored.has(w) && w.length < 66 && (w.length > 1 || /^\d$/.test(w)),
    ),
  );
}
function sections(body) {
  const rows = [];
  let heading = "",
    table = "";
  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) {
      table = "";
      continue;
    }
    if (/^#{1,6}\s+\S/.test(raw) && raw.length <= 180) {
      heading = raw;
      table = "";
      continue;
    }
    if (/^\|.*\|$/.test(raw)) {
      if (/^\|[\s|:-]+\|$/.test(raw)) continue;
      if (/^\|[\s|:-]+\|\s*$/.test(lines[i + 1] || "")) {
        table = raw.slice(0, 210);
        continue;
      }
    } else table = "";
    const context = [heading, table].filter(Boolean).join("\n");
    // Split very long lines into bounded windows without dropping characters.
    let offset = 0;
    while (offset < raw.length) {
      let end = Math.min(offset + 860, raw.length);
      if (end !== raw.length) {
        const space = raw.lastIndexOf(" ", end);
        if (space > offset + 520) end = space + 1;
        if (/[\uD800-\uDBFF]/.test(raw[end - 1])) end--;
      }
      rows.push({ line: i + 1, text: raw.slice(offset, end), context });
      offset = end;
    }
  }
  return rows;
}
function passages(body, prompt) {
  if (!prompt || body.length <= 820) return body;
  const wanted = new Set([...words(prompt)].slice(0, 60));
  if (!wanted.size) return body;
  const rows = sections(body);
  const counts = new Map();
  for (const row of rows) {
    const terms = words(row.text);
    const heading = words(row.context);
    row.hits = [];
    for (const w of wanted) {
      if (!terms.has(w) && !heading.has(w)) continue;
      row.hits.push([w, terms.has(w) ? 1 : 0.55]);
      counts.set(w, (counts.get(w) || 0) + 1);
    }
  }
  const ranked = rows.filter((r) => r.hits.length);
  if (!ranked.length) return body;
  for (const row of ranked)
    row.score = row.hits.reduce(
      (s, [w, weight]) =>
        s + weight * (1 + Math.log((1 + rows.length) / (1 + counts.get(w)))),
      0,
    );
  ranked.sort((a, b) => b.score - a.score || a.line - b.line);
  const selected = ranked
    .filter((r) => r.score >= ranked[0].score * 0.45)
    .slice(0, 3);
  if (selected.length === 1 && selected[0].text.length < 150) {
    const best = selected[0];
    const index = rows.indexOf(best);
    const neighbors = [rows[index - 1], rows[index + 1]].filter(
      (r) => r && r.context === best.context && r.text.length < 500,
    );
    selected.push(...neighbors);
  }
  // Show the most relevant passage first. Preserve column labels in tables.
  return selected
    .map((r) =>
      ["Line " + r.line, r.context, r.text].filter(Boolean).join("\n"),
    )
    .join("\n\n");
}
module.exports = { passages };
