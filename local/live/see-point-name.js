"use strict";
// What is really at one place of a window, from what the app says about itself
// and from the words drawn there. A wrong name is worse than none: when the two
// say different things, what is drawn on top counts, or there is no name.
const sight = require("./see-point-read");
const { plain, grow, equal, alike, holds, middle, cross, level } = sight;

// Made up by the reader for things nobody named. They describe, not name.
const stand = /^(?:icon|image|picture|button|(?:button|picture|icon) in row .*)$/i;
const fields = new Set(["textbox", "combobox"]);
const drawn = new Set(["button", "link", "tab", "menuitem", "checkbox", "radio", "row", "switch"]);
const letters = /\p{L}{2}/u;
const size = (b) => b[2] * b[3];
const within = (line, box, pad = 2) => holds(box, middle(line.box), pad);
const across = (line, p) => (p.x < line.box[0] ? line.box[0] - p.x : p.x > line.box[0] + line.box[2] ? p.x - line.box[0] - line.box[2] : 0);

// Everything the app says is at this place, the choices of an open list as well.
function claims(state, p) {
  const out = [];
  if (!state) return out;
  for (const [kind, list] of [["stated", state.controls], ["plain", state.plain], ["unnamed", state.unnamed]])
    for (const c of list ?? []) {
      if (c.box && holds(c.box, p)) out.push({ kind, control: c, role: c.role, name: stand.test(c.name ?? "") ? "" : (c.name ?? ""), box: c.box, covered: !!c.covered, by: c.by });
      for (const o of c.options ?? [])
        if (o.box && holds(o.box, p)) out.push({ kind: "stated", control: c, option: o, role: "option", name: o.name, box: o.box, covered: false });
    }
  return out;
}

// The words that name a field: on its left in the same line, or right above.
function label(pic, lines, box) {
  const [x, y, w, h] = box;
  const line = Math.min(h, 34);
  // From the field's own edge, whose frame and glow are not in the way.
  const left = lines
    .filter((l) => letters.test(l.text) && l.box[0] + l.box[2] <= x + 2 && l.box[1] < y + line && l.box[1] + l.box[3] > y)
    .map((l) => ({ l, gap: x - l.box[0] - l.box[2] }))
    .sort((a, b) => a.gap - b.gap)[0];
  const clear = (b) => b[2] < 1 || b[3] < 1 || sight.empty(pic, b);
  // Both stand on the same ground. What lies behind a dialog names nothing in it.
  const ours = sight.ground(pic, { x: x - 5, y: y + line / 2 }, 2, Math.max(4, line / 2 - 4)),
    over0 = sight.ground(pic, { x: x + Math.min(w, 120) / 2, y: y - 5 }, Math.min(w, 120) / 2, 2);
  const on = (l, g) => sight.shade(sight.ground(pic, middle(l.box), l.box[2] / 2 + 1, l.box[3] / 2 + 1), g) <= 12;
  if (left && left.gap <= 60 && on(left.l, ours)) {
    const b = left.l.box;
    if (clear([b[0] + b[2] + 2, b[1] + 2, left.gap - 7, b[3] - 4])) return { text: left.l.text, side: "left", lines: [left.l] };
  }
  const over = lines
    .filter((l) => letters.test(l.text) && l.box[1] + l.box[3] <= y + 2 && y - l.box[1] - l.box[3] <= 40)
    .filter((l) => (Math.abs(l.box[0] - x) <= 18 && y - l.box[1] - l.box[3] <= 26) || (Math.abs(middle(l.box).x - x - w / 2) <= 12 && l.box[2] <= w + 40))
    .sort((a, b) => b.box[1] + b.box[3] - a.box[1] - a.box[3])[0];
  if (over && on(over, over0)) {
    const b = over.box;
    if (clear([b[0], b[1] + b[3] + 3, Math.min(b[2], w), y - b[1] - b[3] - 8])) {
      const above = lines.find((l) => l !== over && letters.test(l.text) && Math.abs(l.box[0] - b[0]) <= 3 && b[1] - l.box[1] - l.box[3] >= -2 && b[1] - l.box[1] - l.box[3] <= 9);
      const all = above && clear([b[0], above.box[1] + above.box[3] + 2, Math.min(b[2], above.box[2]), b[1] - above.box[1] - above.box[3] - 4]) ? [above, over] : [over];
      return { text: all.map((l) => l.text).join(" · "), side: "above", lines: all };
    }
  }
  // Too far to be sure it is only for this one. It says which row it is.
  return left && on(left.l, ours) ? { row: left.l.text } : null;
}

// The words on the same height, as one row a person would read. It ends where
// another surface begins: another pane, or what lies behind a menu.
function row(pic, lines, box, own) {
  const m = middle(box);
  const list = lines.filter((l) => l !== own && !cross(l.box, box) && Math.abs(middle(l.box).y - m.y) <= Math.max(7, Math.min(box[3], 40) / 2));
  const y = m.y;
  const joined = (from, to) => {
    // Thin lines between cells may be there, on one ground.
    const x = from + 1, w = to - from - 2;
    if (w < 3) return true;
    const g = [sight.ground(pic, { x: x + 4, y }, 4, 6), sight.ground(pic, { x: x + w - 4, y }, 4, 6)];
    return sight.shade(...g) <= 12 && sight.steady(pic, [x, y - 3, w, 6], g[0].colour);
  };
  const out = [];
  let edge = box[0];
  for (const l of list.filter((l) => middle(l.box).x < m.x).sort((a, b) => b.box[0] - a.box[0])) {
    if (!joined(l.box[0] + l.box[2], edge)) break;
    out.unshift(l);
    edge = l.box[0];
  }
  edge = box[0] + box[2];
  for (const l of list.filter((l) => middle(l.box).x >= m.x).sort((a, b) => a.box[0] - b.box[0])) {
    if (!joined(edge, l.box[0])) break;
    out.push(l);
    edge = l.box[0] + l.box[2];
  }
  return out;
}

// How one claim fits what is drawn: "yes", "no", or "quiet" when nothing is
// drawn that could speak for or against it.
function judge(claim, said, lines, pic, p) {
  const { box, name, role, control: c } = claim;
  const inside = lines.filter((l) => within(l, box));
  if (fields.has(role)) {
    if (!said) return "quiet";
    if (role === "combobox" && c.selection && alike(c.selection, said.text)) return "yes";
    if (name && alike(name, said.text)) return "yes";
    if (c.choices?.some((o) => equal(o, said.text))) return c.expanded ? "no" : "yes";
    if (role === "combobox" && c.selection) return "no";
    // A value stands fully inside its field and, with one line, in its middle.
    const [x, y, w, h] = box,
      b = said.box;
    const fits = b[0] >= x - 1 && b[0] + b[2] <= x + w + 1 && b[1] >= y - 1 && b[1] + b[3] <= y + h + 1;
    if (!fits || (!c.lines && h < 50 && Math.abs(middle(b).y - y - h / 2) > h * 0.2)) return "no";
    return "quiet";
  }
  if (!name) return said && role !== "row" ? "no" : "quiet";
  const here = said ?? inside.filter((l) => level(l, p.y) && across(l, p) <= 40).sort((a, b) => across(a, p) - across(b, p))[0];
  if (here) return alike(name, here.text) || (inside.length > 1 && inside.every((l) => alike(name, l.text))) ? "yes" : "no";
  if (inside.length) {
    if (inside.some((l) => alike(name, l.text) && (claim.kind !== "plain" || across(l, p) <= 300))) return "yes";
    return claim.by === "tooltip" ? "quiet" : "no";
  }
  // A box or a switch has its words beside it.
  if (["checkbox", "radio", "switch"].includes(role)) {
    const beside = lines.filter((l) => l.box[1] < box[1] + box[3] && l.box[1] + l.box[3] > box[1] && across(l, p) <= 60);
    if (beside.some((l) => alike(name, l.text))) return "yes";
  }
  // The choices of an open list lie on top of everything.
  if (role === "option") return sight.empty(pic, box) ? "no" : "quiet";
  if (claim.kind === "plain" || role === "row" || role === "menuitem") return "no";
  // A name nobody can see drawn. There has to be something to press at least.
  return sight.empty(pic, box) ? "no" : "quiet";
}

const round = (b) => b.map((n) => Math.round(n));
// The line of words right at a place. A small space around it still counts.
function under(lines, p) {
  return lines.filter((l) => holds(l.box, p) || (across(l, p) <= 6 && p.y >= l.box[1] - 4 && p.y < l.box[1] + l.box[3] + 4)).sort((a, b) => across(a, p) - across(b, p) || size(a.box) - size(b.box))[0] ?? null;
}
// One letter alone is mostly a sign: a cross, a circle, an arrow.
const lone = (l) => /^[^\p{L}\p{N}]*\p{L}[^\p{L}\p{N}]*$/u.test(l.text);
// { name, by, kind, role, row, box, value, under, control, near, beside }
// "by" says where the name is from: "app" and "picture", or "both".
// Without a name there is still "beside", which tells only where it stands.
function name({ state, lines, pic, changed }, p) {
  let said = under(lines, p);
  const all = claims(state, p);
  const backed = (l) => all.some((c) => (c.name && alike(c.name, l.text)) || (c.control.selection && alike(c.control.selection, l.text)));
  if (said && said.sure < 75 && !backed(said)) {
    lines = lines.filter((l) => l !== said);
    said = null;
  }
  if (said && lone(said) && !all.some((c) => c.name && equal(c.name, said.text))) {
    lines = lines.filter((l) => l !== said);
    said = null;
  }
  for (const c of all) c.fits = judge(c, said, lines, pic, p);
  // Drawn at the place, and nobody could read it. Nothing around it may then
  // lend it a name.
  const mark = said ? null : sight.sign(pic, p);
  const small = !!mark && mark[2] <= 30 && mark[3] <= 30;
  const unread = !!mark && !small && mark[3] <= 34;
  let fit = all.filter((c) => c.fits !== "no");
  // Whatever came up since the last look lies on top of what the app says is
  // here. Only what is drawn there can speak for it.
  if (changed && said) fit = fit.filter((c) => c.fits === "yes");
  if (unread) fit = fit.filter((c) => c.kind !== "plain" && c.role !== "row");
  if (fit.some((c) => c.name && !c.covered)) fit = fit.filter((c) => !c.covered || c.role === "option");
  if (said && fit.some((c) => c.fits === "yes" && c.name)) fit = fit.filter((c) => c.fits === "yes" && c.name);
  fit.sort((a, b) => size(a.box) - size(b.box) || !!b.name - !!a.name);
  let best = fit[0];
  if (best && !best.name && !fields.has(best.role)) best = fit.find((c) => c.name && size(c.box) <= 1.5 * size(best.box)) ?? best;
  if (best && !best.name && size(best.box) <= 2500) best = fit.find((c) => c.name && c.by === "tooltip" && size(c.box) <= 2500) ?? best;
  // Unnamed and much larger than what is meant: an old page of the same window.
  if (best && !best.name && best.role !== "image" && size(best.box) > 9000 && !fields.has(best.role)) best = undefined;
  const f = sight.face(pic, p);
  const closed = f && !f.open && !f.wide;
  // Several cards in one line, told as one row. The card itself says more.
  if (best?.kind === "plain" && best.name.includes(" · ") && closed && size(f.box) < size(best.box) * 0.7 && lines.filter((l) => within(l, f.box)).length < best.name.split(" · ").length) best = undefined;
  const out = { place: { ...p }, control: best?.control ?? null, role: best?.role ?? null };
  const strip = (box, own) => row(pic, lines, box, own).map((l) => l.text).join(" · ") || undefined;
  const beside = (box) => {
    const y = middle(box).y;
    const next = lines.filter((l) => level(l, y) && !holds(grow(box, 1), middle(l.box))).map((l) => ({ l, gap: Math.max(l.box[0] - box[0] - box[2], box[0] - l.box[0] - l.box[2]) })).filter((n) => n.gap >= -3 && n.gap <= 90).sort((a, b) => a.gap - b.gap)[0];
    return next && { near: next.l.text, beside: `${next.l.box[0] > box[0] ? "left" : "right"} of “${next.l.text}”` };
  };
  if (best && fields.has(best.role)) {
    const guess = !best.name || best.by === "near" || best.by === "row";
    const held = said ?? lines.find((l) => within(l, best.box, 0) && l.box[3] <= best.box[3]);
    const value = best.control.selection ?? (held && !(best.name && alike(best.name, held.text)) ? held.text : undefined);
    Object.assign(out, { kind: best.role === "combobox" ? "list" : "field", box: best.box, ...(value && { value }) });
    const seen = label(pic, lines, best.box);
    if (!guess && best.by !== "placeholder") return { ...out, name: best.name, by: lines.some((l) => alike(l.text, best.name)) ? "both" : "app", ...rowOf(best) };
    if (seen?.text) {
      const agrees = best.name && alike(best.name, seen.text);
      return { ...out, name: agrees ? best.name : seen.text, by: agrees ? "both" : "picture", ...rowOf(best) };
    }
    const far = seen?.row && { row: seen.row };
    if (best.by === "placeholder" || best.by === "row") return { ...out, name: best.name, by: "app", ...far, ...rowOf(best) };
    // Named after something farther away. That is its row, and not its name, and
    // what stands in it is no name either.
    return { ...out, name: "", ...far, ...beside(best.box) };
  }
  if (best?.name) {
    return { ...out, name: best.name, by: best.fits === "yes" ? "both" : "app", kind: best.role, box: best.box, ...(!/[\p{L}\p{N}]/u.test(best.name) && beside(best.box)), ...rowOf(best) };
  }
  if (said) {
    const own = closed && holds(f.box, middle(said.box), 3) && f.box[3] <= 90 ? f : null;
    const box = own?.box ?? grow(said.box, 4);
    const above = own && own.box[3] <= 60 && !menuLike(lines, own.box) ? label(pic, lines, own.box) : null;
    return { ...out, name: said.text, by: "picture", kind: null, box, words: said, ...(above?.side === "above" && { under: above.text }), row: strip(own?.box ?? said.box, said) };
  }
  if (f && !f.open && !unread && !small) {
    const inside = lines.filter((l) => within(l, f.box, 0));
    const same = inside.filter((l) => level(l, p.y)).sort((a, b) => across(a, p) - across(b, p));
    const card = inside.length <= 4 && f.box[3] <= 150 && closed;
    const lead = card && [...inside].sort((a, b) => Math.round((a.box[0] - b.box[0]) / 12) || a.box[1] - b.box[1])[0];
    const first = same[0] && inside.length === same.length && (f.box[3] <= 60 || across(same[0], p) <= 300) ? same[0] : lead || (same[0] && across(same[0], p) <= 300 ? same[0] : null);
    if (first) {
      const above = f.box[3] <= 60 && inside.length === 1 && !menuLike(lines, f.box) ? label(pic, lines, f.box) : null;
      return { ...out, name: first.text, by: "picture", kind: null, box: f.box, words: first, ...(above?.side === "above" && { under: above.text }), row: inside.length > 1 ? inside.filter((l) => l !== first).map((l) => l.text).join(" · ") : strip(f.box, first) };
    }
    if (!inside.length && closed && f.box[3] <= 60 && f.box[3] >= 14 && f.box[2] >= 40) {
      const seen = label(pic, lines, f.box);
      if (seen?.text) return { ...out, name: seen.text, by: "picture", kind: "field", box: f.box };
    }
  }
  // Only a sign, or nothing at all.
  const box = best?.box ?? (small ? mark : null);
  if (!box) return { ...out, name: "", box: null, ...(unread && { unread: true }) };
  return { ...out, name: "", box, sign: true, ...beside(box), row: best?.control.row ?? strip(box) };
}
// A closed box with only a number, date or time in it and its label right above
// is a field, whatever the app calls it.
const filled = (text) => text.length >= 4 && /\d/.test(text) && !/\p{L}/u.test(text);
const field = (found) => (found.under && filled(found.name) ? { ...found, name: found.under, value: found.name, kind: "field", under: undefined } : found);
const rowOf = (c) => (c.control.row !== undefined ? { row: c.control.row } : {});
// A list or menu: more lines right above and below with the same left edge.
function menuLike(lines, box) {
  const inside = lines.find((l) => within(l, box));
  if (!inside) return false;
  return lines.filter((l) => l !== inside && Math.abs(l.box[0] - inside.box[0]) <= 3 && Math.abs(l.box[1] - inside.box[1]) <= 2.6 * box[3] && Math.abs(l.box[3] - inside.box[3]) <= 2).length > 1;
}
// The app names several cards of one line together. The piece that is nearly
// what was read here is how the app itself writes it.
function mend(state, p, l) {
  const bare = (t) => plain(t).replace(/ /g, "");
  const own = claims(state, p).flatMap((c) => c.name.split(" · "));
  if (own.some((t) => equal(t, l.text))) return l;
  const close = [...new Set(own)].filter((t) => bare(t).length > 3 && sight.apart(bare(t), bare(l.text), 2) <= bare(t).length / 5);
  return close.length === 1 ? { ...l, text: close[0], sure: 90 } : l;
}
// Reads close around a place once more, with more room for each letter, where
// the first reading gave nothing or nobody else says the same.
async function closer({ state, lines, pic, signal, read }, p) {
  const said = under(lines, p);
  if (said ? !lone(said) && claims(state, p).some((c) => (c.name && alike(c.name, said.text)) || (c.control.selection && alike(c.control.selection, said.text))) : !sight.sign(pic, p)) return lines;
  const mark = sight.sign(pic, p);
  const piece = said?.box ?? mark;
  if (piece[3] > 34 && !said) return lines;
  let box = sight.extent(pic, piece);
  // A button or field ends the line, whatever is drawn on its edge.
  const f = sight.face(pic, p);
  if (f && !f.open && !f.wide && f.box[3] <= 60 && f.box[3] >= 12) {
    const x = Math.max(box[0], f.box[0] + 1), y = Math.max(box[1], f.box[1] + 1);
    box = [x, y, Math.min(box[0] + box[2], f.box[0] + f.box[2] - 1) - x, Math.min(box[1] + box[3], f.box[1] + f.box[3] - 1) - y];
  }
  // Inside a menu the line ends with the menu, not with what is behind it.
  else if (f && !f.wide && f.box[0] < box[0] + box[2] && f.box[2] > 20) {
    const x = Math.max(box[0], f.box[0] + 1);
    box = [x, box[1], Math.min(box[0] + box[2], f.box[0] + f.box[2] - 1) - x, box[3]];
  }
  const now = await sight.line(pic, box, { signal, read }).catch((error) => {
    signal?.throwIfAborted();
    return null;
  });
  if (!now) return said && (said.sure < 75 || lone(said)) ? lines.filter((l) => l !== said) : lines;
  if (!said && now.sure < 75 && !claims(state, p).some((c) => c.name && alike(c.name, now.text))) return lines;
  if (!said) return [...lines.filter((l) => !cross(l.box, now.box)), now];
  // The same twice, read in two ways, is as good as one sure reading.
  if (equal(said.text, now.text)) return lines.map((l) => (l === said ? { ...(now.sure > said.sure ? now : said), sure: Math.max(plain(said.text).length > 3 && !/\d/.test(said.text) ? 80 : 0, now.sure, said.sure) } : l));
  const best = now.sure > said.sure ? now : said;
  return best.sure >= 85 ? lines.map((l) => (l === said ? best : l)) : lines.filter((l) => l !== said);
}

// The name at a place. Words it rests on are read a second time, from close by.
async function find(seen, p) {
  let lines = await closer(seen, p);
  let found = field(name({ ...seen, lines }, p));
  if (found.words && !holds(found.words.box, p, 6)) {
    const at = middle(found.words.box);
    lines = (await closer({ ...seen, lines }, at)).map((l) => (holds(l.box, at) && l.sure < 85 ? mend(seen.state, p, l) : l));
    found = field(name({ ...seen, lines }, p));
  }
  // Read badly twice is not known.
  if (found.words && found.by === "picture" && found.words.sure < 75) found = { ...found, name: "", by: undefined, unread: true };
  return { ...found, lines };
}

module.exports = { find, closer, name, under, lone, label, row, claims, judge, menuLike, round };
