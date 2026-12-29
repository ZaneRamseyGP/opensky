"use strict";
// Explicit requests against the previous foreground app. Native controls
// never use a website, the planner, OCR text, or a saved browser route.
const { setTimeout: delay } = require("node:timers/promises");
const { withStandby } = require("./accessible");
const {
  Desktop,
  allowedWindow,
  browserWindow,
  safeText,
  same,
} = require("./browser");
const { permitted, normalize } = require("./browser-goal");

// Any app the person works in is an ordinary one.
const ordinaryKind = async () => true;
function nativeWindow(w) {
  if (
    !allowedWindow(w) ||
    w.pid === process.pid ||
    browserWindow(w) ||
    !w.class
  )
    return null;
  return {
    native: true,
    browser: false,
    pid: w.pid,
    address: w.address,
    class: w.class,
    workspace: w.workspace.id,
    rect: [...w.at, ...w.size],
    title: String(w.title || ""),
    ...(w.xwayland === true && { x11: true }),
  };
}
async function trusted(target) {
  return !!target?.native;
}
function createDesktop(options = {}) {
  return new Desktop({
    describe: nativeWindow,
    verify: trusted,
    accept: (target) => {
      if (!target?.native)
        throw Object.assign(Error("Select a regular desktop app first."), {
          code: "NATIVE",
        });
      return target;
    },
    ...options,
  });
}
function signature(c) {
  return JSON.stringify([
    normalize(c.name),
    c.role,
    c.box,
    c.checked,
    c.editable,
    c.selected,
  ]);
}
function available(c) {
  return (
    !!c &&
    c.box[2] >= 5 &&
    c.box[3] >= 5
  );
}
function stateLabel(c) {
  return (
    c.name +
    " · " +
    c.role +
    (typeof c.checked === "boolean"
      ? c.checked
        ? " · checked"
        : " · unchecked"
      : "")
  );
}
const visible = (snap) => snap.controls.filter(available).slice(0, 24);
function resolve(snap, request) {
  if (!request || request.kind !== "interact") return [];
  return visible(snap).filter(
    (c) =>
      normalize(c.name) === normalize(request.label) &&
      (!request.role || request.role === c.role),
  );
}
function usable(item, request) {
  if (!available(item) || !permitted(item, request.action)) return false;
  if (request.action === "type")
    return safeText(request.literal);
  if (request.action === "toggle")
    return (
      typeof request.checked === "boolean" &&
      (item.role !== "radio" || request.checked)
    );
  return ["click", "hover"].includes(request.action);
}

class Native {
  // "fields" starts a reader that can tell whether a field holds a value.
  constructor(desktop, fields) {
    this.desktop = desktop ?? createDesktop();
    this.fields =
      fields ??
      (desktop ? null : () => new (require("./native-read").NativeReader)());
  }
  // Puts a value into one field in place of the old one, and says it is there
  // only after reading it back. Undefined when this field needs the other way:
  // unknown here, or a longer text, which is never replaced.
  async #fill(target, request, approval, signal) {
    const { createKit, fill } = require("./native-input");
    let reader, kit;
    try {
      reader = this.fields();
    } catch {
      return; // Without a reader the older way still works.
    }
    try {
      const { pid, address, rect, title } = target;
      const window = { pid, address, rect, title, front: true };
      const seen = await reader.read([window], { signal });
      const matches = resolve(
        { controls: (seen?.controls ?? []).filter((c) => c.box && !c.covered && !c.disabled) },
        request,
      );
      const [item] = matches;
      if (matches.length !== 1 || item.lines) return;
      if (!usable(item, request)) return;
      const label = "“" + item.name + "”",
        app = target.class;
      if (!approval)
        return {
          text: "Type “" + request.literal + "” into " + label + " in " + app + "?\nIt replaces what is there now.",
          list: { target, items: [] },
          button: "Type once",
          approval: { kind: "native", target, request, signature: signature(item) },
        };
      if (signature(item) !== approval.signature) return { stale: true };
      kit = createKit({ desktop: this.desktop, reader });
      const done = await fill(kit, target, item, request.literal, signal);
      if (done.ok)
        return {
          text:
            label + " in " + app + (done.already ? " already holds “" : " now holds “") +
            request.literal + "”" + (done.like ? ", written the app’s own way" : "") + ". I left it unsubmitted.",
        };
      return {
        text:
          ["value", "torn"].includes(done.why)
            ? "I typed into " + label + " once, but it doesn’t hold “" + request.literal + "”. Check it before going on."
            : "I couldn’t select what is in " + label + ", so I typed nothing.",
        paused: true,
      };
    } catch (e) {
      signal.throwIfAborted();
      if (e.code === "COVERED") return { text: e.message, paused: true };
      // Before any input of ours, the ordinary way explains what is wrong.
      if (!kit?.hands.since) return approval ? { stale: true } : undefined;
      return {
        text: "The window or field changed while I was filling it in, so I stopped. Check the field before retrying.",
        paused: true,
      };
    } finally {
      await kit?.hands.rest();
      reader.close();
    }
  }
  async handle(step, approval, signal) {
    const desktop = this.desktop;
    let sent = false,
      target;
    const stale = () => ({
      text: "That window or control changed. Nothing was sent. Select the intended app and ask again.",
      paused: true,
    });
    const read = (prepared) =>
      desktop.snapshot(target, signal, {
        semanticOnly: true,
        ...(prepared && { prepared }),
      });
    try {
      const expected = approval?.target || step.target;
      target = await desktop.focus(signal, expected);
      if (!target.native || (expected && !same(expected, target)))
        return stale();
      if (
        this.fields &&
        step.request?.kind === "interact" &&
        step.request.action === "type"
      ) {
        const filled = await this.#fill(target, step.request, approval, signal);
        if (filled) return filled.stale ? stale() : filled;
      }
      const snap = await read();
      const items = visible(snap);
      const list = { target, items };
      // "unfit" says that this one control needs another way.
      const show = (lead = "", unfit = false) => ({
        text: [
          lead,
          items.length
            ? target.class +
              "\n" +
              items.map((c, i) => i + 1 + ". " + stateLabel(c)).join("\n") +
              "\nName a control or say “click item 2”."
            : "I couldn’t verify any ordinary controls here. In Live, select the area, type a click request and choose Act… to review the target. Use Click text… for a visible label.",
        ]
          .filter(Boolean)
          .join("\n\n"),
        list,
        paused: !!lead,
        ...(unfit && { unfit }),
      });
      let request = step.request;
      if (!request) return show();
      if (request.kind === "index") {
        const item = items[request.index];
        if (!item || !step.item || signature(item) !== signature(step.item))
          return stale();
        request = {
          kind: "interact",
          action: request.action,
          label: item.name,
          role: item.role,
          index: request.index,
        };
      }
      const locate = (s) => {
        if (request.index != null) {
          const c = visible(s)[request.index];
          return c &&
            normalize(c.name) === normalize(request.label) &&
            c.role === request.role
            ? [c]
            : [];
        }
        return resolve(s, request);
      };
      const matches = locate(snap);
      const item = matches[0];
      if (
        approval &&
        (matches.length !== 1 || signature(item) !== approval.signature)
      )
        return stale();
      if (request.action === "choose")
        return show(
          "This app’s menu choices aren’t exposed here. Open the dropdown and select the option in Live. I can recheck the window afterward.",
          true,
        );
      if (matches.length !== 1)
        return show(
          matches.length
            ? "Several controls have that name. Choose a number."
            : items.length
              ? "I couldn’t find that control. Try a name below, or open Live and use Act… to preview a visual click."
              : "I couldn’t find that control.",
          true,
        );
      if (!usable(item, request))
        return show(
          "I’ll leave that control to you. I can check other controls in this window.",
          true,
        );
      const label = "“" + item.name + "”",
        app = target.class;
      if (request.action === "toggle" && item.checked === request.checked)
        return {
          text:
            label +
            " is already " +
            (item.checked ? "checked" : "unchecked") +
            " in " +
            app +
            ".",
          list,
        };
      if (!approval) {
        const [verb, button] =
          request.action === "type"
            ? ["Type “" + request.literal + "” into ", "Type once"]
            : request.action === "toggle"
              ? [request.checked ? "Check " : "Uncheck ", "Change once"]
              : request.action === "hover"
                ? ["Point to ", "Point once"]
                : ["Click ", "Click once"];
        return {
          text:
            verb +
            label +
            " in " +
            app +
            "?" +
            (matches.length && request.index != null
              ? "\nControl " + (request.index + 1)
              : ""),
          list,
          button,
          approval: {
            kind: "native",
            target,
            request,
            signature: signature(item),
          },
        };
      }
      // Only imports overlap the existing idle and settle intervals. Each
      // guard gets a separate reader after the approved control matches.
      const verify = async (prepared, focused = false) => {
        const matches = locate(await read(prepared));
        return (
          matches.length === 1 &&
          signature(matches[0]) === approval.signature &&
          usable(matches[0], request) &&
          (!focused || matches[0].focused === true)
        );
      };
      if (request.action === "hover") {
        await desktop.point(target, item, signal, false, () => verify());
        return { text: "Pointed to " + label + " in " + app + ".", list };
      }
      await withStandby(desktop.tree, signal, async (prepared) => {
        await desktop.point(target, item, signal, true, () => verify(prepared));
        sent = true;
      });
      if (request.action === "type") {
        await withStandby(desktop.tree, signal, (prepared) =>
          desktop.type(target, request.literal, signal, () =>
            verify(prepared, true),
          ),
        );
        return {
          text:
            "Typed into " +
            label +
            " in " +
            app +
            ". I couldn’t read it back, so check it. I left the field unsubmitted.",
        };
      }
      if (request.action === "toggle") {
        for (let i = 0; i < 3; i++) {
          const after = await withStandby(
            desktop.tree,
            signal,
            async (prepared) => {
              await delay(65, undefined, { signal });
              return read(prepared);
            },
          );
          const matches = locate(after);
          if (matches.length === 1 && matches[0].checked === request.checked)
            return {
              text:
                "Verified " +
                label +
                " is " +
                (request.checked ? "checked" : "unchecked") +
                " in " +
                app +
                ".",
              list: { target, items: visible(after) },
            };
        }
        return {
          text:
            "I clicked " +
            label +
            " once, but couldn’t verify the new state. Check it before trying again.",
          paused: true,
        };
      }
      return {
        text:
          "Clicked " +
          label +
          " in " +
          app +
          ". I can check the new controls or take another direction.",
      };
    } catch (e) {
      signal.throwIfAborted();
      if (sent)
        return {
          text: "I clicked once. I couldn’t verify the next state, so I stopped there. Check the app before retrying.",
          paused: true,
        };
      if (e.code === "CHANGED") return stale();
      if (e.code === "COVERED")
        return { text: e.message, paused: true };
      return {
        text: "I couldn’t verify this app’s controls. Select a regular app window and try again. For a visual click, open Live, type the request and choose Act… to review it.",
        paused: true,
        unfit: true,
      };
    }
  }
}
module.exports = { Native, nativeWindow, createDesktop, ordinaryKind, trusted };
