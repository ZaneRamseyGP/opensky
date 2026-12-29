"use strict";
// Draws what draw.js tells it: shapes in parts of the screen, 0 to 1. Everything the model wrote is
// put in as text, never as a page.
const NS = "http://www.w3.org/2000/svg";
const colors = { blue: "#268bff", red: "#ff4d4d", green: "#2ecc71", yellow: "#ffc861", orange: "#ff9b3d", purple: "#b57bff", pink: "#ff6fb5", white: "#ffffff", black: "#111827", cyan: "#35d0e6" };
const px = (s) => ({ ...s, x: s.x * innerWidth, y: s.y * innerHeight, w: (s.w ?? 0) * innerWidth, h: (s.h ?? 0) * innerHeight, x2: (s.x2 ?? s.x) * innerWidth, y2: (s.y2 ?? s.y) * innerHeight });
const clamp = (n, low, high) => Math.max(low, Math.min(n, Math.max(low, high)));
function el(parent, name, more) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(more)) e.setAttribute(k, v);
  parent.append(e);
  return e;
}
const over = (a, b, room = 0) => a.x < b.x + b.w + room && a.x + a.w > b.x - room && a.y < b.y + b.h + room && a.y + a.h > b.y - room;
// Beside the place it is about, where it covers neither that nor another note.
function put(note, about, taken) {
  const w = note.offsetWidth, h = note.offsetHeight, gap = 14;
  const at = [
    { x: about.x + about.w + gap, y: about.y + about.h / 2 - h / 2 }, { x: about.x + about.w / 2 - w / 2, y: about.y + about.h + gap }, { x: about.x - w - gap, y: about.y + about.h / 2 - h / 2 }, { x: about.x + about.w / 2 - w / 2, y: about.y - h - gap },
    { x: about.x + about.w + gap, y: about.y + about.h + gap }, { x: about.x - w - gap, y: about.y + about.h + gap }, { x: about.x + about.w + gap, y: about.y - h - gap }, { x: about.x - w - gap, y: about.y - h - gap },
  ].map((p) => ({ x: clamp(p.x, 8, innerWidth - w - 8), y: clamp(p.y, 8, innerHeight - h - 8), w, h }));
  const fit = at.find((p) => !over(p, about, 4) && !taken.some((t) => over(p, t, 6))) ?? at.find((p) => !over(p, about)) ?? at[0];
  Object.assign(note.style, { left: fit.x + "px", top: fit.y + "px" });
  taken.push(fit);
  return fit;
}
window.draw = (shapes) => {
  document.body.querySelectorAll("svg, .note").forEach((e) => e.remove());
  const svg = el(document.body, "svg", {}), taken = [], all = shapes.map(px);
  // Notes keep off every place that is marked.
  for (const s of all) if (s.w && s.h && ["circle", "box", "highlight"].includes(s.kind)) taken.push({ x: s.x, y: s.y, w: s.w, h: s.h });
  for (const s of all) {
    const c = colors[s.color] ?? colors.blue, shape = (name, more) => el(svg, name, { class: "shape", pathLength: 1, style: `--c:${c}`, ...more });
    let about = { x: s.x, y: s.y, w: s.w, h: s.h };
    if (s.kind === "circle") {
      // Around a wide thing it stays a round shape that keeps clear of its words.
      const rx = Math.max(s.w / 2 * 1.08 + 12, 20), ry = Math.max(s.h / 2 * 1.15 + 11, 20), cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      shape("ellipse", { cx, cy, rx, ry });
      about = { x: cx - rx, y: cy - ry, w: 2 * rx, h: 2 * ry };
    } else if (s.kind === "box") {
      about = { x: s.x - 7, y: s.y - 7, w: s.w + 14, h: s.h + 14 };
      shape("rect", { x: about.x, y: about.y, width: about.w, height: about.h, rx: 9 });
    } else if (s.kind === "highlight") el(svg, "rect", { class: "highlight", style: `--c:${s.color ? c : colors.yellow}`, x: s.x - 3, y: s.y - 2, width: s.w + 6, height: s.h + 4, rx: 4 });
    else if (s.kind === "underline") shape("path", { d: `M${s.x} ${s.y + s.h + 4} H${s.x + s.w}` });
    else if (s.kind === "line") shape("path", { d: `M${s.x} ${s.y} L${s.x2} ${s.y2}` });
    else if (s.kind === "cross") shape("path", { d: `M${s.x} ${s.y} L${s.x + s.w} ${s.y + s.h} M${s.x + s.w} ${s.y} L${s.x} ${s.y + s.h}` });
    else if (s.kind === "arrow") {
      // To the edge of the thing, from the side with the most room, unless it says from where.
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2, far = 120;
      let from = s.from ? { x: s.x2, y: s.y2 } : { x: cx + (cx < innerWidth / 2 ? 1 : -1) * (s.w / 2 + far), y: cy + (cy < innerHeight / 2 ? 1 : -1) * (s.h / 2 + far * 0.75) };
      from = { x: clamp(from.x, 12, innerWidth - 12), y: clamp(from.y, 12, innerHeight - 12) };
      const dx = from.x - cx, dy = from.y - cy, t = Math.min(1, Math.min((s.w / 2 + 8) / Math.max(1, Math.abs(dx)), (s.h / 2 + 8) / Math.max(1, Math.abs(dy))));
      const tip = { x: cx + dx * t, y: cy + dy * t }, a = Math.atan2(from.y - tip.y, from.x - tip.x), wing = (d) => `${tip.x + 17 * Math.cos(a + d)} ${tip.y + 17 * Math.sin(a + d)}`;
      shape("path", { d: `M${from.x} ${from.y} L${tip.x} ${tip.y}` });
      shape("path", { d: `M${wing(0.5)} L${tip.x} ${tip.y} L${wing(-0.5)}` });
      about = { x: from.x - 4, y: from.y - 4, w: 8, h: 8 };
    }
    if (!s.text && !s.n) continue;
    const note = document.createElement("div");
    note.className = "note";
    note.style.setProperty("--c", c);
    if (s.n) note.append(Object.assign(document.createElement("b"), { textContent: String(s.n) }));
    note.append(s.text ?? "");
    document.body.append(note);
    if (s.kind === "note" && !s.w) Object.assign(about, { x: s.x - 2, y: s.y - 2, w: 4, h: 4 });
    put(note, about, taken);
  }
  return shapes.length;
};
