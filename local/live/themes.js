"use strict";
// The installed picker owns preview and selection, including custom themes
// with hooks. A requested name is only compared with the local inventory.
// It never becomes a command argument or a synthetic keypress.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const name = (s) =>
  s
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
function parse(input) {
  if (typeof input !== "string" || input.length > 120 || /[\p{C}]/u.test(input))
    return;
  const q = input
    .toLowerCase()
    .trim()
    .replace(/^(?:please |(?:can|could|would) you (?:please )?)/, "")
    .replace(/[.!?]$/, "");
  if (
    /^(?:(?:show|list|check)(?: me)? (?:my |the )?|what |which )?(?:(?:installed|available|desktop|omarchy) ){0,2}themes(?: (?:do i have|are (?:installed|available)))?$/.test(
      q,
    )
  )
    return { kind: "themes" };
  if (
    /^(?:open|launch|show|bring up)(?: the)? (?:omarchy |desktop )?theme (?:picker|switcher|chooser|selector)$/.test(
      q,
    )
  )
    return { kind: "themes", picker: true };
  const m =
    /^(?:set|switch|change|preview|try) (?:the |my )?(?:omarchy |desktop )?theme (?:to )?([a-z0-9]+(?:[ -][a-z0-9]+)*)$/.exec(
      q,
    );
  if (
    !m ||
    /\b(?:and|or|then|please|also|except|if|instead|field|box|dropdown|switch|menu|button|input|settings?|in|on|picker|list|this|to|is|are)\b/.test(
      m[1],
    )
  )
    return;
  const requested = m[1].replaceAll(" ", "-");
  if (requested.length <= 48) return { kind: "themes", requested };
}
async function command(cmd, args, signal) {
  const { stdout } = await run("/usr/bin/" + cmd, args, {
    signal,
    timeout: 4000,
    maxBuffer: 65536,
    env: {
      ...process.env,
      LC_ALL: "C",
      PATH: "/usr/bin:/usr/share/omarchy/bin",
      OMARCHY_PATH: "/usr/share/omarchy",
    },
  });
  return stdout.trim();
}
class Themes {
  constructor(call = command) {
    this.call = call;
  }
  async perform(step, signal) {
    signal.throwIfAborted();
    const [raw, current] = await Promise.all([
      this.call("omarchy-theme-list", ["--folders"], signal),
      this.call("omarchy-theme-current", [], signal),
    ]);
    signal.throwIfAborted();
    const themes = [
      ...new Set(raw.split("\n").filter((s) => s.length <= 48 && slug.test(s))),
    ];
    const active = current.toLowerCase().trim().replaceAll(" ", "-");
    if (!themes.length || !themes.includes(active))
      throw Error("Theme list unavailable");
    const target = themes.includes(step.requested) ? step.requested : null;
    const lead = "Current theme · " + name(active) + ".";
    if (step.picker) {
      const ack = await this.call(
        "omarchy-shell",
        ["shell", "summon", "omarchy.image-picker", '{"source":"themes"}'],
        signal,
      );
      signal.throwIfAborted();
      return {
        opened: ack === "ok",
        text:
          ack === "ok"
            ? "Omarchy accepted the picker request. " +
              (target ? "Type “" + name(target) + "” to filter. " : "") +
              "Press Enter to apply your choice. Escape clears a filter or closes the picker. Ask “current theme” to verify."
            : "The theme picker didn’t confirm that it opened. " + lead,
      };
    }
    if (target === active)
      return { text: lead + " This theme is already active." };
    if (target)
      return {
        text:
          lead +
          " " +
          name(target) +
          " is installed. Use Open picker to preview it, type its name and press Enter to apply. Your theme stays unchanged until you select one.",
        target,
      };
    return {
      text:
        lead +
        (step.requested ? " I couldn’t match that name." : "") +
        "\n\n" +
        themes.length +
        " available · " +
        themes.slice(0, 60).map(name).join(", ") +
        (themes.length > 60 ? " …" : ""),
    };
  }
}
module.exports = { parse, Themes };
