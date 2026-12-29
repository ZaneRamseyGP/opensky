"use strict";
// The light or dark preference that apps and websites follow. It is always
// reviewed first, checked afterwards and can be undone.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const key = ["org.gnome.desktop.interface", "color-scheme"];

function parse(input) {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/^(?:(?:can|could|will|would) you )?(?:please )?/, "")
    .replace(/,? please(?=[.!?]?$)/, "")
    .replace(/[.!?]$/, "");
  const thing = "(?:mode|theme|appearance|look|colou?rs)";
  const on = new RegExp(
    "^(?:(turn on|enable|activate|use|switch to|switch on|go to|go|set|put on|change to|make it|turn it|switch it to|i want|i['’]d like|turn off|disable|switch off|deactivate) )?(?:the |a )?(?:system )?(?:to )?(dark|light)(?: " +
      thing + ")?$",
  ).exec(s);
  const m =
    // "Turn on the light" is about a lamp. Without "mode" only "go dark" and
    // "make it dark" are clear enough.
    (on && (new RegExp(" " + thing + "$").test(s) || /^(?:make it|turn it|go)$/.test(on[1]))
      ? on
      : null) ??
    /^(turn|switch|set) (?:the |my )?(?:system |computer |laptop )?(?:to )?(dark|light) mode(?: (on|off))?$/.exec(s) ??
    /^(switch|set) (?:the |my )?(?:system|computer|laptop) to (dark|light)$/.exec(s);
  if (!m) return;
  const off = /off|disable|deactivate/.test(m[1] || "") || m[3] === "off";
  return (m[2] === "dark") !== off ? "dark" : "light";
}
async function read(signal, exec = run) {
  const { stdout } = await exec("/usr/bin/gsettings", ["get", ...key], {
    signal,
    timeout: 2000,
  });
  const value = /^'(default|prefer-dark|prefer-light)'$/.exec(stdout.trim());
  if (!value) throw Error("Unknown color scheme.");
  return value[1];
}
// Returns the value it replaced.
async function change(value, signal, exec = run) {
  if (!["default", "prefer-dark", "prefer-light"].includes(value))
    throw Error("Unknown color scheme.");
  const before = await read(signal, exec);
  await exec("/usr/bin/gsettings", ["set", ...key, value], {
    signal,
    timeout: 2000,
  });
  if ((await read(signal, exec)) !== value) throw Error("It did not change.");
  return before;
}
module.exports = { parse, read, change };
