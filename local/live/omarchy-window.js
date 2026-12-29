"use strict";
const { execFile } = require("node:child_process");
const { readlink } = require("node:fs/promises");
const { promisify, isDeepStrictEqual } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { createHash } = require("node:crypto");
const { allowedWindow, protectedTitle } = require("./browser");
const run = promisify(execFile);
const hypr = "/usr/bin/hyprctl";
// The fixed IPC behind "omarchy menu summon root". Do not toggle an
// already-open menu, run a shell, choose a submenu or send any keystrokes.
const summon = [
  "ipc",
  "-n",
  "-p",
  "/usr/share/omarchy/shell",
  "call",
  "--",
  "shell",
  "summon",
  "omarchy.menu",
  '{"menu":"root"}',
];
const apps = new Map([
  ["plain", ["Plain", "/usr/bin/plain"]],
  ["folio", ["Files", "/usr/bin/folio"]],
  ["omawrite", ["Write", "/usr/bin/omawrite"]],
  ["omacalc", ["Calculator", "/usr/bin/omacalc"]],
  ["omaview", ["Omaview", "/usr/bin/omaview"]],
  ["omacut", ["Omacut", "/usr/bin/omacut"]],
  ["org.gnome.papers", ["Papers", "/usr/bin/papers"]],
  ["mpv", ["mpv", "/usr/bin/mpv"]],
  ...["writer", "calc", "impress", "draw", "math", "base"].map((k) => [
    "libreoffice-" + k,
    [
      "LibreOffice " + k[0].toUpperCase() + k.slice(1),
      "/usr/lib/libreoffice/program/soffice.bin",
    ],
  ]),
]);
function parse(text) {
  if (
    typeof text !== "string" ||
    text.length > 120 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(text)
  )
    return null;
  const q = text.trim().toLowerCase().replace(/ +/g, " ");
  if (q.endsWith("?") && !/^(?:can|could|would|will) you /.test(q)) return null;
  const s = q
    .replace(/^(?:(?:can|could|would|will) you )?(?:please )?/, "")
    .replace(/[.!?]$/, "")
    .replace(/,? (?:please|for me)$/, "");
  if (
    /^(?:open|show|show me|bring up|pull up) (?:the )?omarchy (?:main )?menu$/.test(
      s,
    )
  )
    return { type: "omarchyMenu" };
  const m =
    /^(?:move|send) (?:this|the active|the current|the focused) window to workspace (10|[1-9])$/.exec(
      s,
    );
  return m ? { type: "moveWindow", workspace: Number(m[1]) } : null;
}
async function execute(file, args, signal) {
  const { stdout } = await run(file, args, {
    signal,
    timeout: 1800,
    maxBuffer: 4194304,
    env: { ...process.env, PATH: "/usr/bin", LC_ALL: "C" },
  });
  return stdout.trim();
}
function valid(id) {
  return Number.isInteger(id) && id >= 1 && id <= 10;
}
const stale =
  "The focused window changed. Select the intended app and request a new move.";
const expired = "This window review expired or was already used. Ask again.";
const unsupported =
  "Select a regular tiled app such as Files or Plain. Panels, floating windows, terminals, browsers and unverified apps cannot be moved.";
const uncertain =
  "I could not verify the move. Check the window’s workspace before trying again.";
const offline = "I could not verify the active Hyprland workspace and window.";
const privateWindow =
  "Please handle this private or protected window yourself.";
function fail(text) {
  throw new Error(text);
}
function createWindows({
  exec = execute,
  exe = (pid) => readlink("/proc/" + pid + "/exe"),
  now = () => performance.now(),
  sleep = delay,
} = {}) {
  let approvals = new WeakMap();
  async function menu(signal) {
    signal?.throwIfAborted();
    let reply;
    try {
      reply = await exec("/usr/bin/qs", [...summon], signal);
    } catch {
      signal?.throwIfAborted();
      fail(
        "The Omarchy shell did not confirm the menu request. Check that it is running.",
      );
    }
    signal?.throwIfAborted();
    if (reply !== "ok")
      fail("The Omarchy menu plugin did not accept the request.");
    return "Omarchy accepted the request to open the main menu.";
  }
  async function inspect(key, signal) {
    signal?.throwIfAborted();
    try {
      return JSON.parse(await exec(hypr, ["-j", key], signal));
    } catch {
      signal?.throwIfAborted();
      fail(offline);
    }
  }
  async function identity(w, signal) {
    if (
      !allowedWindow(w) ||
      w.pid === process.pid ||
      typeof w.class !== "string" ||
      w.class !== w.initialClass ||
      typeof w.address !== "string" ||
      typeof w.stableId !== "string" ||
      !/^[0-9a-f]{1,20}$/i.test(w.stableId) ||
      w.workspace.type !== "normal" ||
      !valid(w.workspace.id) ||
      w.workspace.name !== String(w.workspace.id) ||
      w.hidden !== false ||
      w.floating !== false ||
      w.pinned !== false ||
      w.fullscreen !== 0 ||
      w.fullscreenClient !== 0 ||
      !Array.isArray(w.grouped) ||
      w.grouped.length ||
      w.swallowing !== "0x0" ||
      !/^0x[0-9a-f]{1,16}$/.test(w.address) ||
      /^0x0+$/.test(w.address) ||
      !Number.isSafeInteger(w.monitor) ||
      w.monitor < 0
    )
      fail(unsupported);
    const app = apps.get(w.class.toLowerCase());
    if (!app) fail(unsupported);
    for (const value of [w.title, w.initialTitle]) {
      if (
        typeof value !== "string" ||
        value.length > 1024 ||
        /[\p{C}\p{Zl}\p{Zp}]/u.test(value) ||
        protectedTitle(value) ||
        /\b(?:private|incognito|secret|password|authentication|login|sign in|passphrase|vault|confidential|credential|keyring|open.?sky)\b/i.test(
          value,
        )
      )
        fail(privateWindow);
    }
    if (!w.title.trim()) fail(unsupported);
    signal?.throwIfAborted();
    let path;
    try {
      path = await exe(w.pid);
    } catch {
      signal?.throwIfAborted();
      fail(unsupported);
    }
    if (path !== app[1]) fail(unsupported);
    return {
      stableId: w.stableId,
      pid: w.pid,
      address: w.address,
      app: app[0],
      class: w.class,
      title: createHash("sha256")
        .update(JSON.stringify([w.title, w.initialTitle]))
        .digest("hex"),
    };
  }
  async function current(signal) {
    const ws = await inspect("activeworkspace", signal);
    if (
      !valid(ws?.id) ||
      ws.type !== "normal" ||
      ws.name !== String(ws.id) ||
      !Number.isSafeInteger(ws.monitorID)
    )
      fail(offline);
    const list = await inspect("clients", signal);
    if (!Array.isArray(list)) fail(offline);
    // Skip only our own focused UI and never search past another client.
    let w;
    for (let i = 0; i <= 2; i++) {
      const matches = list.filter((c) => c?.focusHistoryID === i);
      if (matches.length !== 1) fail(offline);
      w = matches[0];
      if (w.workspace?.id !== ws.id || w.monitor !== ws.monitorID) fail(stale);
      if (w.pid !== process.pid) break;
      if (!/^Opensky(?: Live)?$/.test(w.title)) fail(unsupported);
    }
    if (w.visible !== true || w.acceptsInput !== true) fail(unsupported);
    const id = await identity(w, signal);
    const active = await inspect("activewindow", signal);
    const top = list.find((c) => c?.focusHistoryID === 0);
    if (
      active?.address !== top.address ||
      active?.pid !== top.pid ||
      active?.stableId !== top.stableId ||
      active?.workspace?.id !== ws.id ||
      active?.title !== top.title
    )
      fail(stale);
    if (list.filter((c) => c?.address === id.address).length !== 1) fail(stale);
    return {
      id,
      workspace: ws.id,
      monitor: ws.monitorID,
      rect: [...w.at, ...w.size],
    };
  }
  async function preview(workspace, signal) {
    approvals = new WeakMap();
    const book = approvals;
    if (!valid(workspace)) fail("Choose workspace 1 through 10.");
    const target = await current(signal);
    signal?.throwIfAborted();
    if (workspace === target.workspace)
      fail("That window is already on workspace " + workspace + ".");
    const proposal = Object.freeze({
      workspace,
      label:
        "Move the current " +
        target.id.app +
        " window from workspace " +
        target.workspace +
        " to workspace " +
        workspace +
        " and stay here?",
    });
    if (book !== approvals) fail(expired);
    approvals.set(proposal, { target, until: now() + 30000 });
    return proposal;
  }
  async function change(proposal, signal) {
    const book = approvals;
    const saved = approvals.get(proposal);
    approvals.delete(proposal);
    signal?.throwIfAborted();
    if (!saved || now() >= saved.until) fail(expired);
    const before = await current(signal);
    if (!isDeepStrictEqual(before, saved.target)) fail(stale);
    if (book !== approvals || now() >= saved.until) fail(expired);
    signal?.throwIfAborted();
    // Address from Hyprland is strictly hex. Destination is a checked integer
    // from the immutable proposal. Never dispatch to an implicit active window.
    const dest = proposal.workspace;
    const command =
      'hl.dsp.window.move({ workspace = "' +
      dest +
      '", follow = false, window = "address:' +
      before.id.address +
      '" })';
    try {
      if ((await exec(hypr, ["dispatch", command], signal)) !== "ok")
        fail(uncertain);
      for (let i = 0; i < 6; i++) {
        signal?.throwIfAborted();
        const list = await inspect("clients", signal);
        const matches = list.filter((w) => w.address === before.id.address);
        if (
          matches.length !== 1 ||
          !isDeepStrictEqual(await identity(matches[0], signal), before.id)
        )
          fail(uncertain);
        signal?.throwIfAborted();
        if (matches[0].workspace.id === dest)
          return before.id.app + " window moved to workspace " + dest + ".";
        if (matches[0].workspace.id !== before.workspace) fail(uncertain);
        if (i < 5) await sleep(60, undefined, { signal });
      }
    } catch {
      signal?.throwIfAborted();
      fail(uncertain);
    }
    fail(uncertain);
  }
  return { menu, preview, change };
}
module.exports = { parse, createWindows, ...createWindows() };
