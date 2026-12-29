"use strict";
// Keeps the window a task works in above the other apps. Focus alone does not
// do that on Hyprland: a floating window stays above a tiled one that has the
// keyboard, and its buttons would take the click. The checked window is then
// shown maximized for the rest of the task and put back afterwards. The other
// window is not touched, moved or read.
const hypr = "/usr/bin/hyprctl";
const overlap = ([x, y, w, h], [a, b, c, d]) => x < a + c && a < x + w && y < b + d && b < y + h;
const visible = (c) => c.mapped === true && !c.hidden && Array.isArray(c.at) && Array.isArray(c.size);
// Hyprland says itself which windows stay above a maximized one.
const below = (w, front) => (front?.fullscreen ?? 0) > 0 && w.allowedOverFullscreen === false && w.visible === false && !w.pinned;
// Of two floating windows, Hyprland draws and presses the later one in its own
// list. The one with the keyboard can still be the lower one. Checked with
// tests/native-tasks/lab/stack.py. A tiled window is below every floating one,
// and what is pinned, fullscreen or elsewhere is never taken to be lower. A
// maximized floating one is in the same order, once the window may lie over it.
const beneath = (clients, w, front) => {
  const loose = (c) => c?.floating === true && !c.pinned && (c.fullscreen ?? 0) < 2 && c.workspace?.id === front?.workspace?.id;
  const at = clients.indexOf(w);
  return loose(w) && loose(front) && (!w.fullscreen || front.allowedOverFullscreen === true) && at >= 0 && at < clients.indexOf(front);
};

// The floating windows of other apps over these places of the window. "own": what
// belongs on top of it. Then its app's other windows count as well: all documents
// of an office program and all windows of a browser are one process.
function covering(clients, target, boxes, own) {
  const front = clients.find((c) => c.address === target.address && c.pid === target.pid);
  if (!front) return [];
  return clients.filter(
    (c) => visible(c) && c.address !== target.address && (own ? !own.includes(c.address) : c.pid !== target.pid) && c.pid !== process.pid && c.floating && !c.pinned &&
      c.workspace?.id === front.workspace?.id && !below(c, front) && !beneath(clients, c, front) && boxes.some((b) => overlap(b, [...c.at, ...c.size])),
  );
}
// What is drawn over these places of the window. A maximized one is drawn below every
// floating one that may lie over it, also when it has the keyboard and is the last in the list.
function drawn(clients, target, boxes, own = []) {
  const front = clients.find((c) => c.address === target.address && c.pid === target.pid);
  if (!front?.fullscreen) return covering(clients, target, boxes, own);
  return clients.filter(
    (c) => visible(c) && c.address !== target.address && !own.includes(c.address) && c.pid !== process.pid && c.floating && !c.pinned &&
      c.workspace?.id === front.workspace?.id && c.allowedOverFullscreen === true && boxes.some((b) => overlap(b, [...c.at, ...c.size])),
  );
}
const command = (address, action) => [
  "dispatch",
  'hl.dsp.window.fullscreen({ mode = "maximized", action = "' + action + '", window = "address:' + address + '" })',
];
// Shows the window above them. Only a tiled one: a floating one would change
// its size and place too much. Returns whether it was done.
async function above(desktop, target, boxes, signal, sleep, own) {
  if (!/^0x[0-9a-f]{1,16}$/i.test(target.address)) return false;
  const clients = await desktop.query("clients", signal);
  const front = clients.find((c) => c.address === target.address && c.pid === target.pid);
  if (!front || front.floating || front.fullscreen || front.focusHistoryID !== 0 || !covering(clients, target, boxes, own).length) return false;
  if ((await desktop.exec(hypr, command(target.address, "set"), signal)) !== "ok") return false;
  // Until it stands still.
  for (let i = 0, last = ""; i < 20; i++) {
    await sleep(30, undefined, { signal });
    const c = (await desktop.query("clients", signal)).find((c) => c.address === target.address && c.pid === target.pid);
    const now = JSON.stringify([c?.at, c?.size, c?.fullscreen]);
    if (c?.fullscreen && now === last) break;
    last = now;
  }
  return true;
}
// Back to how it was, unless the person changed it since.
async function back(desktop, target) {
  const signal = AbortSignal.timeout(1500);
  const c = (await desktop.query("clients", signal)).find((c) => c.address === target.address && c.pid === target.pid);
  if (c?.fullscreen === 1) await desktop.exec(hypr, command(target.address, "unset"), signal);
}
module.exports = { covering, drawn, below, beneath, above, back };
