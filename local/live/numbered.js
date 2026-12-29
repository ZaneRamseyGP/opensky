"use strict";
// "show numbers" on Hyprland. Lists what can be pressed in the window in front,
// and looks again right before a chosen one is pressed. Nothing is sent.
const { read } = require("./hypr-info");
const { browserWindow } = require("./browser");
const tree = require("./accessible");
const { findLabel } = require("../../app/controls/map");
const gone = "Paused · The target changed. Ask again.";

function windowOf(raw) {
  if (!raw || raw.pid === process.pid || !raw.address || !raw.at || !raw.size)
    return null;
  return (
    browserWindow(raw) ?? {
      pid: raw.pid,
      address: raw.address,
      rect: [...raw.at, ...raw.size],
      class: raw.class,
    }
  );
}
const alike = (a, b) =>
  a.pid === b.pid &&
  a.address === b.address &&
  a.rect.every((n, i) => n === b.rect[i]);

class Numbered {
  constructor({ monitor, query = read, snapshot = tree.snapshot }) {
    Object.assign(this, { monitor, query, snapshot });
  }
  async look(signal) {
    const target = windowOf(await this.query("activewindow", signal));
    signal.throwIfAborted();
    if (!target) return null;
    const [seen, screen] = await Promise.all([
      this.snapshot(target, signal),
      this.monitor(),
    ]);
    signal.throwIfAborted();
    const now = windowOf(await this.query("activewindow", signal));
    signal.throwIfAborted();
    if (!now || !alike(target, now)) throw Error(gone);
    return { target, screen, controls: seen?.controls ?? [] };
  }
  // Places are in thousandths of the display, as everywhere in the app.
  async map(signal) {
    const view = await this.look(signal);
    if (!view) return [];
    const { screen, target } = view;
    return view.controls
      .filter((c) => !c.covered)
      .map((c) => {
        const [x, y, w, h] = c.box;
        const left = ((x - screen.x) * 1000) / screen.width,
          top = ((y - screen.y) * 1000) / screen.height,
          wide = (w * 1000) / screen.width,
          high = (h * 1000) / screen.height;
        return {
          name: c.name,
          role: c.role,
          left,
          top,
          w: wide,
          h: high,
          x: left + wide / 2,
          y: top + high / 2,
          box: c.box,
          target,
        };
      })
      .filter((c) => c.x >= 0 && c.y >= 0 && c.x < 1000 && c.y < 1000);
  }
  // Where the one control of that name is, or null.
  async find(target, signal) {
    const item = findLabel(await this.map(signal), target);
    return item && { x: item.x, y: item.y };
  }
  // The same window, and the same control in the same place.
  async select(item, signal) {
    const view = await this.look(signal);
    const same =
      view &&
      alike(view.target, item.target) &&
      view.controls.filter(
        (c) =>
          !c.covered &&
          c.name === item.name &&
          c.role === item.role &&
          c.box.every((n, i) => Math.abs(n - item.box[i]) <= 3),
      );
    if (same?.length !== 1) throw Error(gone);
  }
}
module.exports = { Numbered };
