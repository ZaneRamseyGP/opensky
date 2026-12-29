"use strict";
// Web pages provide evidence, never executable commands. These are the only
// browser actions a reference can corroborate. No keyboard shortcut, URL or
// search term is taken from a model or from the active document.
const web = require("./lookup");
const chromeHelp = "Chrome keyboard shortcuts Linux";
const source =
  "https://support.google.com/chrome/answer/157179?hl=en&co=GENIE.Platform%3DDesktop";
const actions = {
  history: {
    label: "Chrome history",
    row: "Open the History page in a new tab Ctrl + h",
    key: "Ctrl+H",
    title: /^(?:History|Browsing history)(?:$| [–-] )/i,
    intent: /^(?:(?:web|browser|browsing|search) )?history(?: page| tab)?$/,
  },
  downloads: {
    label: "Chrome downloads",
    row: "Open the Downloads page in a new tab Ctrl + j",
    key: "Ctrl+J",
    title: /^(?:Downloads?|Download history)(?:$| [–-] )/i,
    intent: /^downloads?(?: page| tab| list| manager)?$/,
  },
  bookmarks: {
    label: "Chrome bookmark manager",
    row: "Open the Bookmarks Manager Ctrl + Shift + o",
    key: "Ctrl+Shift+O",
    title: /^Bookmarks?(?: Manager)?(?:$| [–-] )/i,
    intent: /^bookmarks?(?: manager| page| tab| list)?$/,
  },
  printPreview: {
    label: "Print preview",
    row: "Open options to print the current page Ctrl + p",
    key: "Ctrl+P",
    title: /^Print(?: preview)?(?:$| [–-] )/i,
    intent: /^print (?:options|preview|dialog)$/,
  },
};
function procedure(input) {
  const text = input
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\bget to\b/, "go to");
  const help =
    /^(?:how (?:can|do|would) (?:you|i|we)|what(?:'s| is) the (?:keyboard )?shortcut (?:for|to)|show me how to|(?:look up|check|find out|figure out|research) (?:online )?how to) /.test(
      text,
    ) &&
    !/(?:and |then )(?:open it|do it|do that|try it|go ahead|keep going|continue)(?: for me)?$/.test(
      text,
    );
  const browse =
    /(?:\b(?:google )?chrome\b|\bbrowser\b|\bbrowsing history\b|\bbookmarks? manager\b|\bdownloads? (?:page|tab|manager)\b|\bprint preview\b)/.test(
      text,
    );
  if (!browse) return;
  let value = text
    .replace(
      /^(?:hey open ?sky[, ]+)?(?:please |(?:can|could|would|will) you )?(?:please )?/,
      "",
    )
    .replace(
      /^(?:look up|check|find out|figure out|research) (?:online )?how to /,
      "",
    )
    .replace(
      /^(?:how (?:can|do|would) (?:you|i|we)|what(?:'s| is) the (?:keyboard )?shortcut (?:for|to)|show me how to) /,
      "",
    )
    .replace(
      /[, ]+(?:and )?(?:then )?(?:open it|do it|do that|try it|go ahead|keep going|continue)(?: for me)?$/,
      "",
    )
    .replace(
      /^(?:in |on )(?:google )?(?:chrome|my browser|the browser)[, ]+/,
      "",
    )
    .replace(
      / (?:in|on|using) (?:my |the )?(?:google )?(?:chrome|browser)(?: for me)?$/,
      "",
    );
  if (
    !help &&
    !/^(?:open|bring up|show|take me to|go to|view|pull up|find|navigate to) /.test(
      value,
    )
  )
    return;
  value = value
    .replace(
      /^(?:open(?: up)?|bring up|show(?: me)?|take me to|go to|view|pull up|find|navigate to) /,
      "",
    )
    .replace(/^(?:my |the )?/, "")
    .replace(/^(?:google )?(?:browser|chrome)(?:'s)? /, "")
    .replace(/ for me$/, "");
  for (const [action, item] of Object.entries(actions))
    if (item.intent.test(value)) return { kind: "procedure", action, help };
}
// Only these fixed strings leave a task automatically. Arbitrary keywords,
// user identifiers, mailbox queries, URLs and the page are never appended.
const guides = [
  [
    /\bgmail\b.*\b(?:search|find|attachment|operator|filter)\b|\b(?:search|find|attachments?|operators?)\b.*\bgmail\b/i,
    "Gmail search operators attachments",
  ],
  [/\bgmail\b.*\b(?:shortcut|keyboard)/i, "Gmail keyboard shortcuts"],
  [
    /\b(?:google )?chrome\b.*\b(?:shortcut|tab|bookmark|print|keyboard|history|downloads?|find)\b/i,
    chromeHelp,
  ],
  [
    /\b(?:omarchy|hyprland)\b.*\b(?:background|wallpaper)\b/i,
    "Omarchy wallpaper",
  ],
  [/\b(?:omarchy|hyprland)\b.*\bthemes?\b/i, "Omarchy themes"],
  ...web.desktopGuides,
  [/\b(?:default browser|chrome default)\b/i, "Chrome default browser Linux"],
  [
    /\b(?:omarchy|hyprland)\b.*\b(?:hotkeys?|shortcuts?|bindings?|keybinds?)\b/i,
    "Omarchy keyboard shortcuts",
  ],
  [
    /\b(?:omarchy|hyprland)\b.*\b(?:monitor|screen|resolution|display)\b/i,
    "Omarchy monitors",
  ],
  [/\b(?:omarchy|hyprland)\b.*\b(?:wi-?fi|network)\b/i, "Omarchy network"],
  [
    /\b(?:omarchy|hyprland)\b.*\b(?:workspaces?|navigation)\b/i,
    "Omarchy workspaces",
  ],
  [/\b(?:omarchy|hyprland)\b.*\b(?:update|upgrade)\b/i, "Omarchy updates"],
  [/\bbluetooth\b/i, "Arch Linux Bluetooth"],
  [/\b(?:pipewire|microphone|audio)\b/i, "Arch Linux PipeWire"],
];
function manual(text) {
  return guides.find(([re]) => re.test(text))?.[1];
}
function uncertain(answer) {
  return (
    answer?.uncertain === true ||
    /\b(?:not sure|don['’]t know|do not know|not certain|could(?:n['’]t| not) (?:find|verify|determine)|unable to (?:find|verify|determine)|can(?:not|['’]t) (?:verify|confirm|tell|find)|need (?:more|current) information|no reliable (?:answer|information)|check (?:the|official) documentation)\b/i.test(
      answer?.say || "",
    )
  );
}
function corroborated(action, rows) {
  const item = Object.hasOwn(actions, action) && actions[action];
  if (!item || !Array.isArray(rows)) return false;
  return rows.some((r) => {
    if (r?.url !== source || typeof r.excerpt !== "string") return false;
    const [platform, ...lines] = r.excerpt.split("\n");
    return platform === "Windows & Linux" && lines.includes(item.row);
  });
}
class Research {
  constructor({
    lookup = web.lookup,
    provider = web.provider,
    now = Date.now,
  } = {}) {
    this.lookup = lookup;
    this.provider = provider;
    this.now = now;
    this.cache = new Map();
  }
  clear() {
    this.cache.clear();
  }
  async search(query, signal, { explicit = false, fresh = false } = {}) {
    const method = this.provider(query);
    if (
      !method ||
      (!explicit && (method !== "docs" || !guides.some(([, q]) => q === query)))
    )
      return [];
    signal.throwIfAborted();
    const cacheable = method === "docs" && guides.some(([, q]) => q === query);
    const last = cacheable && this.cache.get(query);
    if (!fresh && last && this.now() < last.until) return last.results;
    const rows = await this.lookup(query, signal);
    signal.throwIfAborted();
    if (cacheable && rows.length)
      this.cache.set(query, {
        results: rows,
        until: this.now() + 60 * 60 * 1000,
      });
    return rows;
  }
}
function sources(rows) {
  return rows
    .slice(0, 4)
    .map((row) => row.title.slice(0, 100) + " · " + row.url.slice(0, 320));
}
module.exports = {
  Research,
  manual,
  procedure,
  corroborated,
  actions,
  chromeHelp,
  uncertain,
  sources,
};
