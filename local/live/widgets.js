"use strict";

const fs = require("node:fs");
const os = require("node:os");
const { isDeepStrictEqual: equal, promisify } = require("node:util");
const execute = promisify(require("node:child_process").execFile);
const delay = require("node:timers/promises").setTimeout;
const root = "/usr/share/omarchy";
const userDir = os.homedir() + "/.config/omarchy";
const sections = [
  "left",
  "centerBegin",
  "center",
  "centerEnd",
  "right",
  "tray",
];
const allowed = new Set(
  "microphone audio bluetooth camera keyboard-layout system-update clock network power weather active-window monitor"
    .split(" ")
    .map((n) => "omarchy." + n),
);
const aliases = {
  mic: "microphone",
  volume: "audio",
  wifi: "network",
  "wi-fi": "network",
};
const idOf = (item) => (typeof item === "string" ? item : item?.id);
const reference = /^(?:that|this|it|same|that one|this one)$/;

function parse(text, lastWidget) {
  const t = String(text)
    .trim()
    .toLowerCase()
    .replace(/[`'’]/g, "")
    .replace(/\s+/g, " ");
  if (/\bbar (?:put|move)\b/.test(t) && /\bput\b/.test(t) && /\bmove\b/.test(t))
    return { kind: "difference" };
  if (
    /\bwidgets\b/.test(t) &&
    /\b(?:list|show|what|which|available|installed)\b/.test(t) &&
    (/\b(?:bar|omarchy)\b/.test(t) ||
      /^(?:please )?(?:list|show)(?: me)? (?:the |my |available |installed )?widgets[.?!]?$/.test(
        t,
      ))
  )
    return { kind: "list" };
  const previous = typeof lastWidget === "string" ? lastWidget : lastWidget?.id;
  const contextual = /\b(?:widgets?|bar)\b|\bomarchy\./.test(t);
  if (
    !contextual &&
    !(
      previous &&
      /\b(?:add|put|enable|remove|disable|hide) (?:just )?(?:it|that|this)\b/.test(
        t,
      )
    )
  )
    return null;
  const question =
    /\?|^(?:how|what|where|can|could|would|tell|show|explain|is|does|do)\b/.test(
      t,
    );
  const verb = t.match(/\b(add|put|enable|remove|disable|hide)\b/)?.[1];
  if (!verb && !question) return null;
  const action = /^(?:remove|disable|hide)$/.test(verb) ? "remove" : "add";
  const clean = t.replace(/[.?!]+$/, "").replace(/^please /, "");
  const match = clean.match(
    /^(?:add|put|enable|remove|disable|hide) (?:just )?(?:(?:a|an|the|my) )?([a-z0-9.-]+(?: (?:layout|update|window|one))?)(?: widget)?(?: (?:on|to|from|onto) (?:(?:my|the) )?(?:omarchy )?(?:top )?bar)?(?: please)?$/,
  );
  const known = (s) => {
    if (reference.test(s)) return previous;
    const key = s.replace(/^omarchy\./, "").replace(" ", "-");
    return "omarchy." + (Object.hasOwn(aliases, key) ? aliases[key] : key);
  };
  const details = { top: /\btop bar\b/.test(t) };
  if (match && !question && !/[\r\n`'’]/.test(text)) {
    const id = known(match[1]);
    if (id && allowed.has(id)) return { kind: action, id, ...details };
    return { kind: "unknown" };
  }
  if (!contextual && !question) return null;
  const words =
    t.match(/(?:omarchy\.)?[a-z0-9-]+(?: (?:layout|window|update)\b)?/g) || [];
  const choices = new Set(
    words
      .filter((word) => !reference.test(word))
      .map(known)
      .filter((id) => allowed.has(id)),
  );
  if (
    !choices.size &&
    allowed.has(previous) &&
    words.some((word) => reference.test(word))
  )
    choices.add(previous);
  if (choices.size !== 1)
    return /\bwidgets?\b/.test(t) ? { kind: "unknown" } : null;
  return {
    kind: "help",
    action: verb ? action : "status",
    id: [...choices][0],
    ...details,
  };
}

const json = (path) => JSON.parse(fs.readFileSync(path, "utf8"));
function read() {
  const config = fs.existsSync(userDir + "/shell.json")
    ? json(userDir + "/shell.json")
    : json(root + "/config/omarchy/shell.json");
  const dir = root + "/shell/plugins";
  const builtins = fs
    .readdirSync(dir, { recursive: true })
    .filter((path) => /(?:^|[/.])manifest\.json$/.test(path))
    .map((path) => json(dir + "/" + path))
    .filter((m) => m.kinds?.includes("bar-widget"));
  const custom = [];
  if (fs.existsSync(userDir + "/plugins")) {
    for (const entry of fs.readdirSync(userDir + "/plugins")) {
      const path = userDir + "/plugins/" + entry + "/manifest.json";
      if (fs.existsSync(path)) custom.push(json(path));
    }
  }
  return { config, builtins, custom };
}

async function run(name, args, signal) {
  const result = await execute(root + "/bin/omarchy-" + name, args, {
    signal,
    timeout: 3500,
    shell: false,
    env: {
      ...process.env,
      PATH: root + "/bin:/usr/bin",
      OMARCHY_PATH: root,
      OMARCHY_SHELL_READY_ATTEMPTS: "1",
    },
  });
  return result.stdout;
}

function entries(config) {
  return sections.flatMap((section) =>
    (config.bar.layout[section] ?? []).map((item) => ({
      section,
      item,
      id: idOf(item),
    })),
  );
}
function eligible({ config, builtins, custom }, id) {
  const widget = builtins.find((m) => m.id === id);
  const locations = entries(config).filter((e) => e.id === id);
  if (
    !allowed.has(id) ||
    !equal(widget?.kinds, ["bar-widget"]) ||
    widget.barWidget?.allowMultiple !== false ||
    (config.bar.id && config.bar.id !== "omarchy.bar") ||
    custom.some((m) => m.id === id || m.omarchy?.clonedFrom === id) ||
    config.plugins?.some((p) => idOf(p) === id) ||
    config.disabledPlugins?.includes(id) ||
    locations.length > 1 ||
    locations.some(({ item }) => item !== id && !equal(item, { id }))
  )
    return null;
  return widget;
}
function invocation(kind, id) {
  return kind === "add"
    ? ["bar", ["put", id, "--section", "right"]]
    : ["plugin-disable", [id]];
}
function withoutWidget(config, id) {
  const bar = structuredClone(config.bar);
  for (const s of sections)
    bar.layout[s] = (bar.layout[s] || []).filter((item) => idOf(item) !== id);
  return { bar, plugins: config.plugins || [] };
}

function createWidgets({ snapshot = read, command = run } = {}) {
  const pending = new WeakMap();
  function inspect(intent) {
    try {
      if (intent?.kind === "difference")
        return {
          text: "omarchy bar put adds a missing widget and leaves an existing one in place. omarchy bar move repositions an existing widget within or between sections, keeping its settings. For example, omarchy bar move omarchy.weather --section right.",
        };
      if (!intent || intent.kind === "unknown")
        return {
          text: "Which built-in bar widget do you mean? Try “list bar widgets” or “add the microphone widget”.",
        };
      const state = snapshot();
      const { config, builtins } = state;
      const all = entries(config);
      const position = config.bar.position || "top";
      if (intent.kind === "list") {
        const names = new Map(builtins.map((m) => [m.id, m.name]));
        const rows = sections
          .map((s) => [
            s,
            all
              .filter((e) => e.section === s)
              .map((e) => names.get(e.id) || e.id),
          ])
          .filter(([, items]) => items.length)
          .map(([s, items]) => s + " — " + items.join(", "));
        const extra = builtins
          .filter((m) => !all.some((e) => e.id === m.id))
          .map((m) => m.name);
        return {
          text: [
            "Configured widgets on the " + position + " bar",
            ...rows,
            extra.length ? "Other built-ins — " + extra.join(", ") : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }
      const { id, kind } = intent;
      const widget = eligible(state, id);
      if (!widget)
        return {
          text: "I can only change individual built-in widgets with default settings. I left custom, shared or unavailable widgets alone.",
        };
      const location = all.find((e) => e.id === id);
      const name = widget.name;
      const status = location
        ? name + " is on the " + position + " bar in " + location.section + "."
        : name + " is absent from the " + position + " bar.";
      if (intent.top && position !== "top")
        return { text: status + " I left your bar position unchanged." };
      const action = kind === "help" ? intent.action : kind;
      if (!["add", "remove"].includes(action))
        return { text: status + " " + widget.barWidget.description };
      const [bin, args] = invocation(action, id);
      const cli = ["omarchy", bin.replace("-", " "), ...args].join(" ");
      const note =
        action === "add"
          ? "This puts it in the right section if missing."
          : "This removes only that widget from the bar and keeps it installed.";
      const hint =
        id === "omarchy.microphone" && action === "add"
          ? " The mic toggle appears when a default input is available."
          : "";
      if (kind === "help")
        return {
          text:
            status +
            " Run " +
            cli +
            "\n" +
            note +
            " Keybindings stay unchanged." +
            hint,
        };
      if (!!location === (action === "add"))
        return { text: status + " No change needed." };
      const label =
        action === "add"
          ? "Add " + name + " to the right section of the bar"
          : "Remove " + name + " from the bar";
      const proposal = Object.freeze({ kind, id, label, command: cli });
      pending.set(proposal, structuredClone(config));
      return { text: label + "? Keybindings stay unchanged." + hint, proposal };
    } catch {
      return {
        text: "I couldn’t read the installed Omarchy widgets or bar layout. Nothing changed.",
      };
    }
  }

  async function change(proposal, signal) {
    const before = pending.get(proposal);
    pending.delete(proposal);
    signal?.throwIfAborted();
    if (!before) throw Error("Review the widget change again.");
    const { id, kind } = proposal;
    const adding = kind === "add";
    const stale =
      "The Omarchy layout or widget changed. Please review it again.";
    let issued = false;
    try {
      const registry = JSON.parse(
        await command("shell", ["shell", "listPlugins"], signal),
      );
      const plugin = registry.find((m) => m.id === id);
      if (
        plugin?.firstParty !== true ||
        plugin.enabled !== !adding ||
        plugin.canDisable !== true ||
        !equal(plugin.kinds, ["bar-widget"]) ||
        registry.some((m) => m.clonedFrom === id)
      )
        throw Error(stale);
      const live = JSON.parse(
        await command("shell", ["shell", "listShellConfig"], signal),
      );
      const current = snapshot();
      if (
        !equal(live.bar.layout, before.bar.layout) ||
        (live.bar.id || "omarchy.bar") !== "omarchy.bar" ||
        (live.bar.position || "top") !== (before.bar.position || "top") ||
        !equal(current.config, before) ||
        !eligible(current, id)
      )
        throw Error(stale);
      signal?.throwIfAborted();
      issued = true;
      await command(...invocation(kind, id), signal);
      for (let i = 0; i < 20; i++) {
        signal?.throwIfAborted();
        const after = snapshot().config;
        const matches = entries(after).filter((e) => e.id === id);
        if (
          adding
            ? matches.length === 1 && matches[0].section === "right"
            : matches.length === 0
        ) {
          if (!equal(withoutWidget(before, id), withoutWidget(after, id)))
            break;
          const active = JSON.parse(
            await command("shell", ["shell", "listShellConfig"], signal),
          );
          signal?.throwIfAborted();
          if (equal(active.bar.layout, after.bar.layout))
            return (
              (adding ? "Added " : "Removed ") +
              plugin.name +
              (adding ? " on the right side of the bar." : " from the bar.")
            );
        }
        await delay(60, null, { signal });
      }
    } catch (err) {
      signal?.throwIfAborted();
      if (!issued)
        throw Error(
          err.message === stale
            ? stale
            : "I couldn’t check the running Omarchy shell. Nothing changed.",
        );
    }
    throw Error(
      "I couldn’t verify the widget change. Check the bar before trying again.",
    );
  }
  return { parse, inspect, change };
}
module.exports = { createWidgets, ...createWidgets() };
