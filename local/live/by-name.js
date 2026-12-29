"use strict";
// Requests that need no model: they name something that stands in the window in front under
// exactly that name. "Open the settings page", "go to the inbox and open the mail from Nora Lind".
// Answers the steps of all-text.js, or "" when anything of it isn't plain. Nothing is sent.
const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const same = (a, b) => flat(a).toLowerCase() === flat(b).toLowerCase();
const lead = /^\W*(?:(?:please|pls|now|just|ok(?:ay)?|hey|can you|could you)\b\W*)*/i;
const verbs = "(?:open(?: up)?|go (?:back )?to|show(?: me)?|switch to|bring up|take me to|visit)";
const place = "(?: (?:on|of|in) (?:this|the) (?:site|page|web ?site|web ?page|app|window))?";
const kinds = "page|tab|link|section|screen|view|folder";
const thing = new RegExp(`^${verbs} (?:the |my )?(.{2,40}?)(?: (${kinds}))?(${place})$`, "i");
const from = new RegExp(`^(?:open|read|show(?: me)?) (?:the |my )?(?:e-?mail|mail|message|conversation|chat|entry)(?: (?:from|with|by|of)) (.{2,40}?)${place}$`, "i");
// What opens for good, or asks for more than to go somewhere.
const never = /\b(?:log ?-?(?:out|off|in)|sign ?-?(?:out|off|in)|delete|remove|unsubscribe|cancel|buy|purchase|pay|order|confirm|approve|decline|accept|send|submit|download|export|save|new|add|create|discard|reply)\b/i;
const vague = /^(?:it|this|that|them|one|first|last|next|previous|other|top|bottom|new|latest|page|site|website|file|app|window|browser|back)$|\b(?:and|or|if|when|about|with|where|which|that|from)\b/i;

// One part of the request: { name, how }, or null.
function part(text) {
  const row = flat(text).replace(lead, "").replace(/[\s.!]+$/, "").replace(/ please$/i, "");
  let m = from.exec(row);
  if (m && !vague.test(m[1])) return { name: m[1], how: "row" };
  m = thing.exec(row);
  if (!m || vague.test(m[1]) || never.test(m[1])) return null;
  // "Open Spotify" may be an app. "Go to the inbox" and "open the settings page" speak of a place.
  const sure = !!(m[2] || m[3]) || /^(?:go (?:back )?to|switch to|take me to) (?:the|my) /i.test(row);
  return sure ? { name: m[1], how: "place" } : null;
}
function parts(goal) {
  const all = flat(goal).split(/\s*(?:,\s*(?:and\s+)?(?:then\s+)?|\s+and\s+(?:then\s+)?|\s+then\s+)(?=(?:open|go|show|read|switch|visit)\b)/i).map(part);
  return all.length && all.length <= 3 && all.every(Boolean) ? all : null;
}
// "w": the window as all-text.py tells it.
function plan(goal, w) {
  if (w?.kind !== "page") return "";
  const all = parts(goal);
  if (!all) return "";
  const out = [], said = [];
  for (const [i, { name, how }] of all.entries()) {
    const hits = (w.things ?? []).filter((t) => ["link", "tab", ...(how === "place" ? ["button"] : [])].includes(t.kind) && same(t.name, name));
    const words = (w.words ?? []).filter((x) => same(x, name));
    let exact;
    if (hits.length === 1 && !(hits[0].many > 1)) exact = hits[0].name;
    else if (!hits.length && how === "row" && words.length === 1 && (w.lines ?? []).filter((l) => l.toLowerCase().includes(name.toLowerCase())).length === 1) exact = words[0];
    // What the next page holds nobody knows yet. It is pressed only if it stands there by that name.
    else if (i && !hits.length && how === "row") exact = name.replace(/(?<!\p{L})\p{Ll}/gu, (c) => c.toUpperCase());
    if (!exact || never.test(exact)) return "";
    out.push(`press 1 "${exact}"`);
    said.push(how === "row" ? `the one from ${exact}` : exact);
  }
  return `${out.join("\n")}\ndone Opened ${said.join(" and ")}.`;
}
// For the choice of the way: whether it is such a request, before any window was read.
const fits = (goal) => !!parts(goal);
module.exports = { plan, fits, parts };
