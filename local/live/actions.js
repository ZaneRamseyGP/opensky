"use strict";

// Main process only. The caller validates its sender and obtains a separate
// explicit confirmation for the exact text. No model or watcher can submit.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const exec = promisify(execFile);
const stock = require("../../app/main").companion;
const listeners = new Set();
let current;

function onState(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
function emit(state, text) {
  for (const listener of listeners) {
    try {
      listener({ state, text: String(text || "") });
    } catch {
      /* A closed panel must not interrupt the stock guard. */
    }
  }
}
const busy = () => !!current;
function cancel() {
  const job = current;
  if (!job || job.signal.aborted) return;
  job.abort();
  emit("cancelled", "Stopped");
}

const changed = "Paused · Select the target window and try again.";
async function handoff(panel, signal, fullDisplay = false) {
  // Read only the compositor focus order, keeping neither titles nor a log.
  // Never guess a target if the compositor changed it during the handoff.
  const hypr = !!process.env.HYPRLAND_INSTANCE_SIGNATURE;
  const isolated =
    /^\/tmp\/opensky-test\.\w{8}$/.test(process.env.XDG_RUNTIME_DIR) &&
    process.env.SWAYSOCK?.startsWith(
      process.env.XDG_RUNTIME_DIR + "/sway-ipc.",
    );
  if (!hypr && !isolated) throw Error("Paused · Cannot verify desktop focus.");
  async function query(program, args) {
    const { stdout } = await exec(program, args, {
      timeout: 1200,
      signal,
      maxBuffer: 4194304,
    });
    signal.throwIfAborted();
    return JSON.parse(stdout);
  }
  const info = async (key) => {
    const value = await require("./hypr-info").read(key, signal);
    signal.throwIfAborted();
    return value;
  };
  const activeWindow = () => info("activewindow");
  async function focused() {
    if (hypr) {
      const win = await activeWindow();
      return win.address && win.pid !== process.pid && win.pid > 0
        ? win.address
        : null;
    }
    const tree = await query("/usr/bin/swaymsg", ["-t", "get_tree", "-r"]);
    const find = (node) =>
      node.focused && ["con", "floating_con"].includes(node.type)
        ? node.id
        : [...node.nodes, ...node.floating_nodes].map(find).find(Boolean);
    return find(tree);
  }
  // Asked by voice, the person's own window has the keyboard all the time.
  const had = panel.isFocused();
  const released = () => !panel.isDestroyed() && !panel.isFocused();
  let expected;
  const options = { timeout: 1200, signal };
  if (hypr) {
    const clients = await info("clients");
    const byOrder = (n) => clients.find((w) => w.focusHistoryID === n);
    const panelWindow = had ? byOrder(0) : clients.find((w) => w.pid === process.pid && w.title === "Opensky Live");
    const last = byOrder(had ? 1 : 0);
    // At launch only the bar may sit between the panel and the app.
    // Never go further back or bring a hidden workspace into view.
    const previous =
      last?.pid === process.pid && last.title === "Opensky" ? byOrder(had ? 2 : 1) : last;
    if (
      panel.isFocused() !== had ||
      panelWindow?.pid !== process.pid ||
      !previous ||
      previous.pid === process.pid ||
      !(previous.pid > 0) ||
      !previous.mapped ||
      previous.hidden ||
      previous.workspace?.id !== panelWindow.workspace?.id ||
      !/^0x[0-9a-f]+$/i.test(previous.address)
    )
      throw Error(changed);
    expected = previous.address;
    const workspace = previous.workspace?.id;
    async function matches(early) {
      const win = await activeWindow();
      const fields = [
        [win.address, expected],
        [win.pid, previous.pid],
        [win.workspace?.id, workspace],
        [win.mapped, true],
        [win.hidden, previous.hidden],
      ];
      // A different window is a takeover, even if focus later comes back.
      if (fields.some(([a, b]) => a !== undefined && a !== b))
        throw Error(changed);
      if (fields.some(([a, b]) => a !== b)) return false;
      if (!early) return true;
      const samePair = (a, b) =>
        Array.isArray(a) &&
        a.length === 2 &&
        a.every((value, i) => Number.isFinite(value) && value === b?.[i]);
      return (
        Number.isSafeInteger(workspace) &&
        win.hidden === false &&
        samePair(win.at, previous.at) &&
        samePair(win.size, previous.size) &&
        win.size.every((value) => value > 0)
      );
    }
    // A single visual click is bound to the window that had focus before
    // Live took the command. Never raise or refocus a window after review.
    focused.singleClick = {
      async captureReady() {
        // A full-display guide can still be drawing its own status or
        // microphone animation. Preserve the full settle time in this case.
        if (fullDisplay) {
          await delay(300, undefined, { signal });
          if (!released() || !(await matches(true))) throw Error(changed);
          return;
        }
        // Let the hidden bar disappear. An incomplete layout keeps the
        // original 300 ms delay. Never treat a focus change as a delay.
        for (let i = 1; i <= 2; i++) {
          await delay(32, undefined, { signal });
          if (!released()) throw Error(changed);
          const [layout, list] = await Promise.all([
            matches(true),
            info("clients"),
          ]);
          if (!released()) throw Error(changed);
          const stable =
            layout &&
            Array.isArray(list) &&
            list.some(
              (w) =>
                w.address === expected &&
                w.mapped &&
                !w.hidden &&
                w.focusHistoryID === 0 &&
                w.pid === previous.pid &&
                w.title === previous.title &&
                w.class === previous.class,
            ) &&
            list.every(
              (w) =>
                w.pid !== process.pid ||
                w.address === panelWindow.address ||
                w.mapped === false ||
                w.hidden === true,
            );
          if (!stable) {
            await delay(300 - 32 * i, undefined, { signal });
            if (!released() || !(await matches(true))) throw Error(changed);
            return;
          }
        }
      },
      async settle() {
        // Let the review close, then require two independent observations.
        // Incomplete data keeps the old delay. A different window cancels.
        for (let i = 1; i <= 2; i++) {
          await delay(16, undefined, { signal });
          if (!released()) throw Error(changed);
          if (!(await matches(true))) {
            await delay(85 - 16 * i, undefined, { signal });
            if (!released() || !(await matches(true))) throw Error(changed);
            break;
          }
        }
        if (!released()) throw Error(changed);
      },
      async verify(p) {
        if (
          !released() ||
          !Number.isSafeInteger(p?.x) ||
          !Number.isSafeInteger(p?.y)
        )
          throw Error(changed);
        const [clients, layers] = await Promise.all(
          ["clients", "layers"].map((k) => info(k)),
        );
        const monitors = Object.keys(layers || {});
        const current = clients.filter((w) => w.address === expected);
        const fg = current[0];
        if (
          !monitors.length ||
          current.length !== 1 ||
          fg.focusHistoryID !== 0 ||
          fg.pid !== previous.pid ||
          fg.workspace?.id !== workspace ||
          !fg.mapped ||
          fg.hidden !== false ||
          fg.visible === false ||
          fg.class !== previous.class ||
          fg.title !== previous.title ||
          !previous.at?.every((v, i) => v === fg.at?.[i]) ||
          !previous.size?.every((v, i) => v === fg.size?.[i]) ||
          p.x < fg.at[0] ||
          p.y < fg.at[1] ||
          p.x >= fg.at[0] + fg.size[0] ||
          p.y >= fg.at[1] + fg.size[1]
        )
          throw Error(changed);
        // A floating client or a layer can intercept a click without focus.
        // Other tiled clients are underneath the focused floating client.
        const covering = clients.filter(
          (w) =>
            !fg.floating || w.floating || w.pinned || !(w.workspace?.id > 0),
        );
        if (
          !require("./cursor-help").clearAt(
            covering,
            layers,
            // The one whose layers lie where the window is.
            { name: monitors.length === 1 ? monitors[0] : (await info("monitors")).find((m) => m.id === fg.monitor)?.name },
            { address: expected, workspace },
            p,
          )
        )
          throw Error(
            "Paused · Something covers the point. Move it aside and try again.",
          );
        if (!(await matches(true)) || !released()) throw Error(changed);
      },
    };
    let blurred = !had;
    const onBlur = () => {
      blurred = true;
    };
    panel.once("blur", onBlur);
    try {
      const { stdout } = await exec(
        "/usr/bin/hyprctl",
        ["dispatch", 'hl.dsp.focus({ window = "address:' + expected + '" })'],
        options,
      );
      if (stdout.trim() !== "ok") throw Error(changed);
      // Require an Electron blur and two matching compositor observations.
      // On missing or unsettled evidence, keep the original 125 ms wait.
      let waited = 0;
      let stable = false;
      while (waited < 40) {
        await delay(20, undefined, { signal });
        waited += 20;
        stable = released() && (await matches(true)) && blurred;
        if (!stable) break;
      }
      if (!stable) {
        await delay(125 - waited, undefined, { signal });
        if (!released() || !(await matches(false))) throw Error(changed);
      }
    } finally {
      panel.removeListener("blur", onBlur);
    }
  } else {
    const tree = await query("/usr/bin/swaymsg", ["-t", "get_tree", "-r"]);
    function history(node) {
      const children = [...node.nodes, ...node.floating_nodes];
      if (children.some((c) => c.focused))
        return node.focus.map((id) => children.find((c) => c.id === id));
      return children.map(history).find(Boolean);
    }
    const windows = history(tree);
    expected = (windows?.[1]?.name === "Opensky" ? windows[2] : windows?.[1])
      ?.id;
    if (!had || !panel.isFocused() || !Number.isSafeInteger(expected))
      throw Error(changed);
    await exec(
      "/usr/bin/swaymsg",
      ["[con_id=" + expected + "] focus"],
      options,
    );
    await delay(125, undefined, { signal });
    if (!released() || (await focused()) !== expected) throw Error(changed);
  }
  if (!released()) throw Error(changed);
  focused.expected = expected;
  return focused;
}

function preloadPoint(panel) {
  try {
    if (
      !current &&
      stock?.ready() &&
      !panel.isDestroyed() &&
      panel.isVisible() &&
      !panel.isMinimized() &&
      panel.isFocused()
    )
      return require("./point-guard").preloadVerifier();
  } catch {
    // A missing optional preflight leaves the ordinary handoff in place.
  }
}

// While the person reads the command, start an idle process for the fast
// cloud model if they allow it to see the screen. It gets fixed rules only.
// No request or picture is sent until the command is confirmed.
function prepareClick() {
  try {
    if (!current && stock?.ready()) require("./cloud-click").prepare();
  } catch {
    // The local model still works.
  }
}

// Local models stay unloaded while the cloud model may see the screen.
function cloudSees() {
  try {
    return require("./cloud-click").ready();
  } catch {
    return false;
  }
}

async function run(input, panel, point, fullDisplay = false, ticket) {
  if (current) return false;
  if (
    typeof input !== "string" ||
    !input.trim() ||
    input.length > 2048 ||
    input.includes("\0")
  ) {
    emit("error", "Enter a command of up to 2048 characters.");
    return false;
  }
  const job = (current = new AbortController());
  const { signal } = job;
  let result,
    guided,
    previousStatus,
    lowered = false;
  function restore() {
    if (lowered && !panel.isDestroyed()) panel.setAlwaysOnTop(true);
    lowered = false;
  }
  function notify(name, data) {
    if (signal.aborted || job !== current) return;
    if (name === "review") {
      if (data && !panel.isDestroyed() && panel.isAlwaysOnTop()) {
        panel.setAlwaysOnTop(false);
        lowered = true;
      }
      // A guided job can only click once. Raising Live as its review
      // is destroyed can steal focus during the compositor handoff.
      // Keep it lowered through verification. Finally restores it on
      // success, takeover, cancellation and all failed checks.
      if (!data && !guided) restore();
      emit(
        data ? "approval" : "status",
        data
          ? "Review the action in Opensky"
          : previousStatus || "Checking the result",
      );
    } else if (name === "end") {
      const said = data.text || data.notice?.text || data.notice?.title;
      // Meant for a model that goes on from there.
      const text = /^The screen changed\. Check the result/.test(said) ? "Done" : said;
      result = [
        data.kind === "thread"
          ? data.paused
            ? "paused"
            : "answer"
          : data.kind === "reply"
            ? "answer"
            : ["paused", "notice", "missed"].includes(data.kind)
              ? "paused"
              : "done",
        text,
      ];
    } else if (name === "cancel") {
      result = [data ? "paused" : "cancelled", data || "Stopped"];
    } else if (typeof data === "string") {
      // Restore this exact status after approval so the panel looks the
      // same to the full-screen input guard on desktops without field IDs.
      previousStatus = data;
      emit("status", data);
    }
  }
  try {
    guided =
      point === undefined
        ? undefined
        : require("./point-guard").guided(input, point);
    if (!stock?.ready())
      throw Error("Paused · Use the idle local bar with all reviews enabled.");
    // Launching a reviewed application by name needs no previous window.
    // Focus-sensitive controls still have to pass the full handoff below.
    if (!guided && stock.discuss) {
      panel.once("closed", cancel);
      const handled = await stock.discuss(input, true, signal, notify, true);
      signal.throwIfAborted();
      if (handled) return ["done", "answer"].includes(result?.[0]);
      panel.removeListener("closed", cancel);
    }
    emit("running", "Returning focus to your app");
    require("./see-show").start({ goal: input, cancel });
    panel.on("focus", cancel);
    panel.once("closed", cancel);
    // Only pre-load the OCR libraries. No screen data is available until
    // the foreground handoff and the fresh target verification succeed.
    guided?.warm?.(signal, ticket);
    const focused = await handoff(panel, signal, fullDisplay);
    signal.throwIfAborted();
    await stock.submit(input, signal, notify, focused, guided);
    return !signal.aborted && ["done", "answer"].includes(result?.[0]);
  } catch (error) {
    result = error.message?.startsWith("Paused · ")
      ? ["paused", error.message]
      : [
          "error",
          "Could not start the local command. Check focus and the Opensky bar.",
        ];
    return false;
  } finally {
    require("./see-show").end();
    guided?.dispose?.();
    panel.removeListener("focus", cancel);
    panel.removeListener("closed", cancel);
    restore();
    current = null;
    if (!signal.aborted)
      emit(...(result || ["paused", "Check the Opensky bar."]));
  }
}

function stopAll() {
  stock.stopAll();
  require("./cloud-click").stop();
  cancel();
}
module.exports = {
  preloadPoint,
  prepareClick,
  cloudSees,
  run,
  cancel,
  stopAll,
  busy,
  onState,
  muteBar: stock?.muteBar,
  discuss: stock?.discuss,
  routing: stock?.routing,
  pauseTask: stock?.pauseTask,
  collapseChat: stock?.collapseChat,
  setVisualPaused: stock?.setVisualPaused,
  interruptRead() {
    require("./task").active()?.interruptReview();
    stock?.interruptRead?.();
  },
};
