"use strict";
// Which part of the screen is the window the person is working in. A picture
// for a cloud model is cut to it, and anything floating over it is covered.
// Titles and contents are never read here. Any doubt means "don't send".
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const box = (x, y, width, height) =>
  [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0
    ? { x, y, width, height }
    : null;
const overlaps = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

// The notification layer always covers the right side, usually with nothing
// in it. The Omarchy shell can say how many are showing.
async function toasts(signal) {
  try {
    const { stdout } = await exec(
      "/usr/bin/omarchy-shell",
      ["notifications", "probe"],
      { signal, timeout: 400, maxBuffer: 65536 },
    );
    const { toasts: count } = JSON.parse(stdout);
    return Number.isSafeInteger(count) ? count : -1;
  } catch {
    signal?.throwIfAborted();
    return -1;
  }
}

async function current(
  signal,
  read = require("./hypr-info").read,
  showing = toasts,
) {
  const [active, clients, layers, monitors, count] = await Promise.all([
    read("activewindow", signal),
    read("clients", signal),
    read("layers", signal),
    read("monitors", signal),
    showing(signal),
  ]);
  // The screen that the window in front is on.
  const m = monitors.length > 1 ? monitors.find((m) => m.id === active.monitor) : monitors[0];
  if (!(m?.scale > 0) || m.transform) return null;
  const display = box(m.x, m.y, m.width / m.scale, m.height / m.scale);
  const win = box(...(active.at || []), ...(active.size || []));
  if (
    !display ||
    !win ||
    !active.address ||
    !(active.pid > 0) ||
    active.pid === process.pid ||
    active.mapped !== true ||
    active.hidden !== false
  )
    return null;
  // A scratchpad sits over the normal workspace.
  const special = m.specialWorkspace?.id || 0;
  const shown = special || m.activeWorkspace?.id;
  if (active.workspace?.id !== shown && !active.pinned) return null;
  const covers = [];
  for (const c of clients) {
    if (c.address === active.address || c.mapped !== true || c.hidden) continue;
    if (c.pid === process.pid) continue; // Covered by the caller.
    if (!c.pinned && ![shown, m.activeWorkspace?.id].includes(c.workspace?.id))
      continue;
    const other = box(...(c.at || []), ...(c.size || []));
    if (!other) return null;
    if (!overlaps(other, win)) continue;
    // Tiled windows are always under a floating one, and the normal
    // workspace is always under a scratchpad.
    if (!c.floating && !c.pinned && (active.floating || special)) continue;
    // Otherwise the order isn't certain.
    if (active.floating || active.fullscreen || special || !c.floating)
      return null;
    covers.push(other);
  }
  for (const { levels } of Object.values(layers))
    for (const level of ["2", "3"])
      for (const l of levels?.[level] || []) {
        if (l.namespace === "omarchy-notifications" && count === 0) continue;
        const layer = box(l.x, l.y, l.w, l.h);
        if (layer && overlaps(layer, win)) covers.push(layer);
      }
  const left = Math.max(win.x, display.x),
    top = Math.max(win.y, display.y);
  const rect = box(
    left,
    top,
    Math.min(win.x + win.width, display.x + display.width) - left,
    Math.min(win.y + win.height, display.y + display.height) - top,
  );
  return (
    rect && {
      id: [active.address, active.pid, shown].join(),
      display,
      rect,
      covers,
    }
  );
}
const same = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
module.exports = { current, same };
