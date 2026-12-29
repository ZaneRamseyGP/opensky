"use strict";
const { normalize } = require("./browser-goal");
const { protectedTitle } = require("./browser");
function parse(input) {
  const s = input
    .trim()
    .replace(/^(?:(?:can|could|would) you )?(?:please )?/i, "")
    .replace(/[.!?]+$/, "");
  if (
    /^(?:(?:show|list)(?: me)? (?:all )?(?:my |the )?(?:open |current |visible )?(?:(?:google )?chrome |browser )?tabs|what tabs (?:are open|do i have open)|which tabs are open)$/i.test(
      s,
    )
  )
    return { kind: "tabs" };
  const match =
    /^(?:go|jump|switch|return|move) to (?:my |the )?(?:(?:(?:chrome|browser) )?tab (?:called |named |number |titled )?(.+?)|(.+?) (?:chrome |browser )?tab)$/i.exec(
      s,
    );
  if (!match) return;
  const label = (match[1] || match[2])
    .trim()
    .replace(/^["“](.+)["”]$/, "$1")
    .trim();
  if (
    !label ||
    label.length > 180 ||
    /^(?:next|previous|prior|last|current|another|new|a new|active|other|prev)(?: browser)?$/i.test(
      label,
    ) ||
    /\b(?:then|and|after that)\s+(?:open|close|visit|type|click|search|go|select|send|press)\b/i.test(
      label,
    ) ||
    protectedTitle(label)
  )
    return;
  if (/^[1-9]\d?$/.test(label))
    return { kind: "tabSwitch", index: Number(label) - 1 };
  return { kind: "tabSwitch", label };
}
function match(rows, step) {
  if (!rows?.length) return;
  if (Number.isSafeInteger(step.index)) return rows[step.index];
  const q = normalize(step.label);
  if (!q) return;
  const exact = rows.filter((item) => normalize(item.name) === q);
  if (exact.length === 1) return exact[0];
  if (exact.length || q.length < 3) return;
  const hits = rows.filter((item) =>
    normalize(item.name)
      .split(/ +(?:[|\-–—]|·) +/)
      .includes(q),
  );
  return hits.length === 1 ? hits[0] : null;
}
module.exports = { parse, match };
