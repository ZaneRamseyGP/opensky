"use strict";
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const run = promisify(execFile);
const message = "Leave space for the panel outside the selection.";
function disjoint([x, y, width, height], bounds, pad = 8) {
  return (
    bounds.x + bounds.width + pad <= x ||
    bounds.x >= x + width + pad ||
    bounds.y + bounds.height + pad <= y ||
    bounds.y >= y + height + pad
  );
}
function corners(display, box) {
  const options = [];
  for (const x of [
    display.x + display.width - box.width - 16,
    display.x + 16,
  ]) {
    for (const y of [
      display.y + 65,
      display.y + display.height - box.height - 18,
    ]) {
      if (y >= display.y && y + box.height <= display.y + display.height)
        options.push({ ...box, x, y });
    }
  }
  return options;
}
async function bounds(panel) {
  if (!panel || panel.isDestroyed()) throw Error("Window closed.");
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return panel.getBounds();
  // slurp and hyprctl both use compositor logical coordinates at every scale.
  const { stdout } = await run("/usr/bin/hyprctl", ["-j", "clients"], {
    timeout: 1000,
    maxBuffer: 4194304,
  });
  const matches = JSON.parse(stdout).filter(
    (w) =>
      w.pid === process.pid &&
      w.mapped &&
      !w.hidden &&
      w.title === "Opensky Live",
  );
  if (matches.length !== 1)
    throw Error("Cannot verify the panel position. Try again.");
  const [
    {
      at: [x, y],
      size: [width, height],
    },
  ] = matches;
  if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1)
    throw Error(message);
  return { x, y, width, height };
}
async function place(panel, screen, area, signal) {
  const [x, y, width, height] = area;
  const here = await bounds(panel);
  signal?.throwIfAborted();
  if (disjoint(area, here)) return;
  const display = screen.getDisplayMatching({ x, y, width, height }).workArea;
  const target = corners(display, here).find((b) => disjoint(area, b));
  if (!target) throw Error(message);
  panel.setPosition(target.x, target.y);
  // A compositor may animate, ignore or constrain a ConfigureRequest.
  for (let i = 0; i < 6; i++) {
    await delay(75, undefined, { signal });
    const observed = await bounds(panel);
    if (disjoint(area, observed)) {
      await delay(80, undefined, { signal });
      if (disjoint(area, await bounds(panel))) return;
    }
  }
  throw Error(message);
}

function displayGeometry(monitors, windows, pid) {
  const active = monitors.filter((m) => !m.disabled);
  if (active.length !== 1 || active[0].transform !== 0)
    throw Error("Use one unrotated display for this mode.");
  const { x, y, scale, width, height, reserved } = active[0];
  const w = Math.round(width / scale),
    h = Math.round(height / scale);
  const visible = windows.filter((c) => c.pid === pid && c.mapped && !c.hidden);
  const panel = visible.find((c) => c.title === "Opensky Live");
  if (
    !panel ||
    ![x, y, w, h].every(Number.isSafeInteger) ||
    Math.min(w, h) < 4 ||
    Math.max(w, h) > 16384
  )
    throw Error("Cannot verify the display and Live panel.");
  // Keep the panel out of the video model and avoid feedback loops. Do not
  // pass titles, process information or window lists to the capture worker.
  const overlays = [];
  const add = (left, top, right, bottom) => {
    if (![left, top, right, bottom].every(Number.isSafeInteger))
      throw Error("Invalid desktop geometry.");
    const l = Math.max(0, left - x),
      t = Math.max(0, top - y);
    const r = Math.min(w, right - x),
      b = Math.min(h, bottom - y);
    if (l < r && t < b) overlays.push([l, t, r, b]);
  };
  for (const c of visible.filter((c) =>
    ["Opensky Live", "Opensky"].includes(c.title),
  )) {
    const [left, top] = c.at,
      [cw, ch] = c.size;
    add(left - 12, top - 12, left + cw + 12, top + ch + 12);
  }
  // Ignore a clock or telemetry in the reserved top edge.
  if (reserved?.[1] > 0 && reserved[1] < h / 4)
    add(x, y, x + w, y + reserved[1]);
  if (!overlays.length) throw Error("Cannot locate the Live panel.");
  return {
    region: x + "," + y + " " + w + "x" + h,
    overlays,
    panel: {
      x: panel.at[0],
      y: panel.at[1],
      width: panel.size[0],
      height: panel.size[1],
    },
  };
}
async function desktop(signal) {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE)
    throw Error("Display view requires Hyprland.");
  const read = async (key) =>
    JSON.parse(
      (
        await run("/usr/bin/hyprctl", ["-j", key], {
          signal,
          timeout: 1200,
          maxBuffer: 4194304,
        })
      ).stdout,
    );
  const [monitors, windows] = await Promise.all([
    read("monitors"),
    read("clients"),
  ]);
  return displayGeometry(monitors, windows, process.pid);
}
// Moves Opensky's own bar out of the way of the controls it is about to use.
// "need" are their boxes, "rather" the other controls it should not hide.
// Nothing else on the desktop is moved. Returns where the bar was, or nothing
// when it was not in the way.
const over = (a, b, pad = 0) =>
  a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;
function spot(area, size, need, rather) {
  const left = area.x + 8,
    right = area.x + area.width - size.width - 8,
    middle = Math.round(area.x + (area.width - size.width) / 2),
    top = area.y + 7,
    bottom = area.y + area.height - size.height - 8;
  const free = [[right, top], [left, top], [middle, top], [right, bottom], [left, bottom], [middle, bottom]]
    .map(([x, y]) => ({ ...size, x, y }))
    .filter((b) => b.y >= area.y && !need.some((n) => over(b, n, 6)))
    .map((b) => ({ b, hides: rather.filter((r) => over(b, r)).length }));
  // The first of the best ones.
  return free.sort((a, b) => a.hides - b.hides)[0]?.b ?? null;
}
// "title" says which of Opensky's own windows it is: the bar or the Live panel.
async function aside(bar, screen, clients, need, rather = [], signal, title = "Opensky") {
  if (!bar || bar.isDestroyed() || !bar.isVisible() || !need.length) return;
  const find = async () =>
    (await clients()).find((c) => c.pid === process.pid && c.title === title && c.mapped && !c.hidden);
  const at = await find();
  if (!at) return;
  const rect = (c) => ({ x: c.at[0], y: c.at[1], width: c.size[0], height: c.size[1] });
  const boxes = (list) => list.map(([x, y, width, height]) => ({ x, y, width, height }));
  if (!boxes(need).some((n) => over(rect(at), n, 2))) return;
  // The desktop and this window may count in different units.
  const now = bar.getBounds();
  const f = now.width / at.size[0];
  const here = (b) => ({
    x: now.x + (b.x - at.at[0]) * f,
    y: now.y + (b.y - at.at[1]) * f,
    width: b.width * f,
    height: b.height * f,
  });
  const to = spot(
    screen.getDisplayMatching(now).workArea,
    { width: now.width, height: now.height },
    boxes(need).map(here),
    boxes(rather).map(here),
  );
  if (!to) return;
  bar.setPosition(Math.round(to.x), Math.round(to.y));
  for (let i = 0; i < 25; i++) {
    await delay(20, undefined, { signal });
    const c = await find();
    if (!c || !boxes(need).some((n) => over(rect(c), n, 2))) break;
  }
  return now;
}
module.exports = {
  aside,
  spot, place, disjoint, bounds, corners, desktop, displayGeometry };
