"use strict";
const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");
const run = promisify(execFile);
const python = "/usr/bin/python3";
const args = ["-I", "-B", path.join(__dirname, "accessible.py")];
const limits = { killSignal: "SIGKILL", maxBuffer: 160 * 1024 };
const base = { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" };
const roles = new Set([
  "button",
  "link",
  "textbox",
  "checkbox",
  "radio",
  "tab",
  "switch",
  "combobox",
]);
function valid(rect) {
  return (
    Array.isArray(rect) &&
    rect.length === 4 &&
    rect.every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 100000) &&
    rect[2] > 0 &&
    rect[3] > 0
  );
}
function local(bus) {
  return /^unix:(?:path=\/|abstract=)[^;\r\n]+$/.test(bus || "");
}
// Start only the interpreter and imports while waiting for idle. No target,
// display or session bus is provided until the usual verified snapshot.
function prepare(signal, launch = run) {
  signal.throwIfAborted();
  let job;
  try {
    job = launch(python, [...args, "--standby"], {
      ...limits,
      env: { ...base },
    });
  } catch {
    return null;
  }
  const result = job.catch(() => null);
  const child = job.child;
  let waiting = true;
  const stop = () => {
    waiting = false;
    if (
      child.pid &&
      !child.killed &&
      child.exitCode == null &&
      child.signalCode == null
    )
      child.kill("SIGKILL");
  };
  let timer = setTimeout(stop, 2000);
  const closed = new Promise((resolve) => {
    child.once("close", () => {
      waiting = false;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve();
    });
  });
  child.stdin?.on("error", stop);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  return {
    start(request, env) {
      signal.throwIfAborted();
      if (!waiting || !child.stdin?.writable) return;
      waiting = false;
      clearTimeout(timer);
      timer = setTimeout(stop, 1600);
      child.stdin.end(JSON.stringify([request, env]) + "\n");
      return result;
    },
    close() {
      stop();
      return closed;
    },
  };
}
// Each wait owns a separate one-shot worker. Preparation is optional. Its
// startup receives neither the chosen target nor the session environment.
async function withStandby(tree, signal, work) {
  signal.throwIfAborted();
  const prepared = tree?.prepare?.(signal);
  try {
    return await work(prepared);
  } finally {
    await prepared?.close();
  }
}
// The caller must verify compositor focus and identity on both sides of
// this read. The returned labels and excerpts are untrusted page content.
async function inspect(
  target,
  signal,
  find,
  scroll = false,
  prepared,
  afterPageKey = false,
) {
  signal?.throwIfAborted();
  const { pid, address, rect } = target || {};
  if (
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    pid > 4194304 ||
    typeof address !== "string" ||
    !/^0x[0-9a-f]{1,16}$/i.test(address) ||
    !valid(rect)
  )
    return null;
  const mail =
    !find &&
    target.app === true &&
    target.chrome === true &&
    target.browser === true;
  const env = { ...base };
  for (const key of ["DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS"]) {
    if (process.env[key]) {
      if (!local(process.env[key])) return null;
      env[key] = process.env[key];
    }
  }
  if (!env.DBUS_SESSION_BUS_ADDRESS && !env.AT_SPI_BUS_ADDRESS) return null;
  if (process.env.XDG_RUNTIME_DIR?.startsWith("/"))
    env.XDG_RUNTIME_DIR = process.env.XDG_RUNTIME_DIR;
  const browser =
    target.browser === true ||
    /chrome|chromium|firefox|brave|vivaldi|msedge|librewolf|zen-browser|opera/i.test(
      target.class || target.app || "",
    );
  try {
    const refresh =
      afterPageKey === true &&
      !find &&
      !scroll &&
      target.browser === true &&
      target.chrome === true &&
      !target.app;
    const request = [
      pid,
      rect,
      browser,
      find,
      scroll ? "scroll" : refresh ? "afterPageKey" : mail,
    ];
    // If standby expired before dispatch, start the usual one-shot reader.
    // A dispatched read is never replayed here, even if the process failed.
    const { stdout } = await (prepared?.start(request, env) ??
      run(python, [...args, JSON.stringify(request)], {
        ...limits,
        signal,
        timeout: 1600,
        env,
      }));
    signal?.throwIfAborted();
    if (find || scroll) return JSON.parse(stdout) === true;
    const { controls, content, host, signIn, popup } = JSON.parse(stdout);
    if (
      !Array.isArray(controls) ||
      controls.length > 64 ||
      typeof content !== "string" ||
      content.length > 3600
    )
      return null;
    const [x, y, w, h] = rect;
    const safe = [];
    for (const control of controls) {
      const {
        name,
        role,
        box,
        editable,
        focused,
        checked,
        selected,
        expanded,
        selection,
        options,
        url,
        covered,
      } = control;
      if (
        (!roles.has(role) && !(mail && role === "table-row")) ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 256 ||
        /[\p{C}]/u.test(name) ||
        !valid(box) ||
        !!editable !== (role === "textbox")
      )
        return null;
      const [a, b, c, d] = box;
      if (a < x || b < y || a + c > x + w || b + d > y + h) return null;
      const state = {};
      if (
        ["checkbox", "radio", "switch"].includes(role) &&
        typeof checked === "boolean"
      )
        state.checked = checked;
      if (role === "radio" && typeof selected === "boolean")
        state.selected = selected;
      if (role === "combobox") {
        const label = (s) =>
          typeof s === "string" &&
          !!s.trim() &&
          s.length <= 100 &&
          !/[\p{C}]/u.test(s);
        if (!browser || typeof expanded !== "boolean" || !label(selection))
          return null;
        state.expanded = expanded;
        state.selection = selection;
        if (expanded) {
          if (!Array.isArray(options) || !options.length || options.length > 40)
            return null;
          state.options = [];
          for (const option of options) {
            if (
              !label(option.name) ||
              !valid(option.box) ||
              typeof option.selected !== "boolean" ||
              typeof option.focused !== "boolean"
            )
              return null;
            const [left, top, width, height] = option.box;
            if (
              left < x ||
              top < y ||
              left + width > x + w ||
              top + height > y + h
            )
              return null;
            state.options.push({
              name: option.name,
              box: option.box,
              selected: option.selected,
              focused: option.focused,
            });
          }
          const selected = state.options.filter((o) => o.selected);
          if (
            selected.length !== 1 ||
            selected[0].name !== selection ||
            state.options.filter((o) => o.focused).length !== 1
          )
            return null;
        } else if (options !== undefined) return null;
      }
      safe.push({
        ...state,
        name,
        role,
        box,
        ...(editable === true && { editable: true }),
        ...(focused === true && { focused: true }),
        // Under a pop-up. A click there would meet the pop-up instead.
        ...(browser && covered === true && { covered: true }),
        // Where a link leads. An unusable address is left out, so it asks.
        ...(role === "link" &&
          browser &&
          typeof url === "string" &&
          url.length <= 1024 &&
          /^[\x21-\x7e]+$/.test(url) && { url }),
      });
    }
    return safe.length || content
      ? {
          controls: safe,
          content,
          // For the local check of whether this page may be shared at all.
          ...(typeof host === "string" &&
            /^[a-z\d.-]{1,253}$/.test(host) && { host }),
          ...(signIn === true && { signIn: true }),
          // Something lies over the page. Its name is the page's own words.
          ...(browser &&
            popup &&
            typeof popup.name === "string" &&
            popup.name.length <= 128 &&
            !/[\p{C}]/u.test(popup.name) && {
              popup: { name: popup.name, modal: popup.modal === true },
            }),
        }
      : null;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
async function snapshot(target, signal, prepared, afterPageKey) {
  return inspect(target, signal, false, false, prepared, afterPageKey);
}
async function findBar(target, signal, prepared) {
  return (await inspect(target, signal, true, false, prepared)) === true;
}
async function canScroll(target, signal, prepared) {
  return (
    target?.browser === true &&
    target.chrome === true &&
    !target.app &&
    (await inspect(target, signal, false, true, prepared)) === true
  );
}
module.exports = { snapshot, findBar, canScroll, prepare, withStandby };
