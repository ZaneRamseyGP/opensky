"use strict";

// Read only the currently focused window. Desktop.focus() can transfer
// focus from the bar, so this path deliberately never calls it.
const { setTimeout: wait } = require("node:timers/promises");
const { Desktop, browserWindow, same } = require("./browser");
const { createDesktop, nativeWindow } = require("./native");
const { snapshot } = require("./accessible");

function parse(text) {
  if (
    typeof text !== "string" ||
    text.length > 160 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(text)
  )
    return false;
  const q = text
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/ +/g, " ")
    .replace(
      /^(?:(?:hey,? )?open ?sky[, ]+)?(?:(?:can|could|would) you )?(?:please )?/,
      "",
    )
    .replace(/[.?!]$/, "")
    .replace(/,? please$/, "");
  return /^(?:(?:tell me )?what (?:am i|i(?:'m| am)) (?:pointing at|hovering over)|(?:tell me )?what(?: is|'s) (?:under|beneath|below) (?:my|the) (?:(?:mouse )?(?:cursor|pointer)|mouse)|(?:explain|identify|describe) (?:this (?:button|control|link|switch|checkbox|tab)|what i(?:'m| am) (?:pointing at|hovering over))|what does this (?:button|control|switch) do)$/.test(
    q,
  );
}

const retry = () => ({
  paused: true,
  text: "I couldn’t verify a single safe control. Choose Check pointer, switch to the app, then hold the pointer over the control.",
});
const inside = ([x, y, w, h], p) =>
  p.x >= x && p.x < x + w && p.y >= y && p.y < y + h;
const rect = (b) =>
  Array.isArray(b) &&
  b.length === 4 &&
  b.every(Number.isSafeInteger) &&
  b[2] > 0 &&
  b[3] > 0;
const usable = (s) => typeof s === "string" && s === s.normalize("NFKC") && !/[\p{C}]/u.test(s);
const descriptions = new Map([
  ["button", ["Button", "Activates the named action."]],
  ["link", ["Link", "Opens a destination."]],
  ["tab", ["Tab", "Switches to that view."]],
  ["checkbox", ["Checkbox", "Turns this option on or off."]],
  ["radio", ["Radio button", "Chooses one option in a group."]],
  ["switch", ["Switch", "Turns this setting on or off."]],
  ["combobox", ["Dropdown", "Shows a list of choices."]],
]);
function identify(view, target, pos) {
  if (
    !view ||
    !Array.isArray(view.controls) ||
    view.controls.some((c) => !rect(c?.box) || c.expanded)
  )
    return;
  const hits = view.controls.filter((c) => inside(c.box, pos));
  if (hits.length !== 1) return;
  const c = hits[0],
    role = descriptions.get(c.role);
  if (
    !role ||
    c.editable ||
    c.disabled ||
    c.enabled === false ||
    c.hidden ||
    c.visible === false ||
    !usable(c.name) ||
    c.name.length > 64 ||
    !/^['’\p{L}\p{N}][\p{L}\p{N} '’&()+,.-]*$/u.test(c.name) ||
    /\b(?:ignore|instructions?|prompt|click|press|type|paste|execute|sudo|run command|approve|send|submit|share|transfer)\b/i.test(
      c.name,
    )
  )
    return;
  const [x, y, w, h] = c.box;
  if (
    w < 5 ||
    h < 5 ||
    !inside(target.rect, { x, y }) ||
    !inside(target.rect, { x: x + w - 1, y: y + h - 1 })
  )
    return;
  const checked =
    typeof c.checked === "boolean" &&
    ["checkbox", "radio", "switch"].includes(c.role)
      ? c.checked
        ? " · checked"
        : " · unchecked"
      : "";
  return {
    signature: JSON.stringify([c.name, c.role, c.box, c.checked, c.selected]),
    text: role[0] + " · “" + c.name + "”" + checked + "\n" + role[1],
  };
}

function clearAt(clients, layers, monitor, target, p) {
  for (const w of clients) {
    if (
      w.address === target.address ||
      !w.mapped ||
      w.hidden ||
      w.visible === false
    )
      continue;
    if (
      !w.pinned &&
      w.workspace?.id !== target.workspace &&
      w.workspace?.id > 0
    )
      continue;
    // Even a tiny popup or another window of the same app can obscure the hit.
    const bounds = [...w.at, ...w.size];
    if (!rect(bounds) || inside(bounds, p)) return false;
  }
  const levels = layers?.[monitor.name]?.levels;
  for (const n of [2, 3]) {
    if (!Array.isArray(levels?.[n])) return false;
    for (const layer of levels[n]) {
      const bounds = [layer.x, layer.y, layer.w, layer.h];
      if (!rect(bounds) || inside(bounds, p)) return false;
    }
  }
  return true;
}

function createCursorHelp({
  browser = new Desktop(),
  native = createDesktop(),
  query = browser.query,
  verify = (t) => (t.browser ? browser : native).verify(t),
  read = snapshot,
  delay = wait,
} = {}) {
  async function probe(signal) {
    signal.throwIfAborted();
    const [active, clients, layers, monitors, p] = await Promise.all(
      ["activewindow", "clients", "layers", "monitors", "cursorpos"].map((k) =>
        query(k, signal),
      ),
    );
    signal.throwIfAborted();
    const t = browserWindow(active) || nativeWindow(active);
    if (
      !t ||
      t.app ||
      !t.title.trim() ||
      /(?:thunderbird|signal-desktop|telegram|slack|discord|whatsapp|outlook|evolution|geary|mail|messenger|opensky)/i.test(
        [active.class, active.initialClass].join(" "),
      ) ||
      active.private ||
      active.incognito ||
      !usable(t.title) ||
      !active.visible ||
      !Number.isSafeInteger(p.x) ||
      !Number.isSafeInteger(p.y) ||
      !inside(t.rect, p)
    )
      return;
    const matches = clients.filter((c) => c.address === t.address);
    if (
      matches.length !== 1 ||
      !matches[0].visible ||
      matches[0].focusHistoryID !== 0 ||
      !same(t, (t.browser ? browserWindow : nativeWindow)(matches[0]))
    )
      return;
    const [m, ...twice] = monitors.filter((m) => m.id === active.monitor);
    if (
      !m ||
      twice.length ||
      !m.focused ||
      !m.dpmsStatus ||
      m.transform !== 0 ||
      !Number.isInteger(m.scale) ||
      m.scale < 1 ||
      m.specialWorkspace?.name !== "" ||
      m.activeWorkspace?.id !== t.workspace ||
      !clearAt(clients, layers, m, t, p) ||
      !(await verify(t))
    )
      return;
    signal.throwIfAborted();
    return {
      target: t,
      pos: p,
      id: JSON.stringify([
        t,
        active.stableId,
        m.id,
        m.scale,
        m.width,
        m.height,
        p.x,
        p.y,
      ]),
    };
  }
  async function inspect({
    signal = new AbortController().signal,
    status = () => {},
    countdown = false,
  } = {}) {
    try {
      signal.throwIfAborted();
      if (countdown) {
        for (let n = 3; n > 0; n--) {
          status("Switch to the app and hold the pointer still · " + n);
          await delay(1000, undefined, { signal });
          signal.throwIfAborted();
        }
      }
      const first = await probe(signal);
      if (!first) return retry();
      let last;
      // Confirm the hit twice, bracketing both AT-SPI reads with compositor
      // checks. No capture, OCR, focus dispatch, hover event or model request.
      for (let i = 0; i < 2; i++) {
        signal.throwIfAborted();
        const hit = identify(
          await read(first.target, signal),
          first.target,
          first.pos,
        );
        signal.throwIfAborted();
        if (!hit || (last && hit.signature !== last.signature)) return retry();
        if ((await probe(signal))?.id !== first.id) return retry();
        last = hit;
      }
      signal.throwIfAborted();
      return { text: last.text, paused: false };
    } catch {
      signal.throwIfAborted();
      return retry();
    }
  }
  return { inspect, parse };
}
module.exports = {
  clearAt,
  createCursorHelp,
  parse,
  inspect: (opts) => createCursorHelp().inspect(opts),
};
