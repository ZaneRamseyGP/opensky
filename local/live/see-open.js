"use strict";
// Opens the app or website a request needs, when no window for it is open, and
// gives its window. Asking for something in an app is asking for the app, so
// nothing is asked here. In this order:
//   an address that stands in the request
//   launch.js     the usual apps, as "open files" does
//   catalog.js    other apps it knows
//   the menu      anything else that is installed, by its name
//   the web       the front page of the site
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");
const { words } = require("./in-front");
const greeting = require("./office-greeting");

// Front pages only. Nothing from the request goes into an address.
const sites = new Map(Object.entries({
  youtube: "www.youtube.com", whatsapp: "web.whatsapp.com", "whats app": "web.whatsapp.com", discord: "discord.com/app", telegram: "web.telegram.org",
  "google maps": "www.google.com/maps", maps: "www.google.com/maps", "google calendar": "calendar.google.com", "google drive": "drive.google.com", "google docs": "docs.google.com/document",
  "google sheets": "docs.google.com/spreadsheets", "google slides": "docs.google.com/presentation", "google photos": "photos.google.com", "google contacts": "contacts.google.com",
  "google keep": "keep.google.com", "google messages": "messages.google.com/web", "google tasks": "tasks.google.com", "google translate": "translate.google.com",
  todoist: "app.todoist.com", trello: "trello.com", notion: "www.notion.so", asana: "app.asana.com", basecamp: "launchpad.37signals.com", linear: "linear.app", airtable: "airtable.com", miro: "miro.com",
  figma: "www.figma.com", canva: "www.canva.com", github: "github.com", gitlab: "gitlab.com", slack: "app.slack.com", zoom: "app.zoom.us",
  reddit: "www.reddit.com", linkedin: "www.linkedin.com", facebook: "www.facebook.com", instagram: "www.instagram.com", twitter: "x.com", x: "x.com", bluesky: "bsky.app", pinterest: "www.pinterest.com",
  netflix: "www.netflix.com", twitch: "www.twitch.tv", soundcloud: "soundcloud.com", spotify: "open.spotify.com", amazon: "www.amazon.com", ebay: "www.ebay.com", etsy: "www.etsy.com", airbnb: "www.airbnb.com", booking: "www.booking.com",
  wikipedia: "www.wikipedia.org", dropbox: "www.dropbox.com", duolingo: "www.duolingo.com", strava: "www.strava.com",
  // For a plain kind of app that isn't installed.
  gmail: "mail.google.com", email: "mail.google.com", calendar: "calendar.google.com", notes: "keep.google.com", contacts: "contacts.google.com", photos: "photos.google.com", messages: "messages.google.com/web", music: "open.spotify.com",
}));
// These are kinds of app. "Open photos" doesn't name a site.
const general = new Set(["email", "calendar", "notes", "contacts", "photos", "messages", "music"]);
// What Claude and people call the same thing.
const plain = { mail: "email", "e mail": "email", "file manager": "files", "text editor": "editor", "web browser": "browser" };
const local = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|[a-z\d-]+\.local)(?::\d+)?(?:\/\S*)?$/i;

// ---- Everything in the menu ----
const folders = (home = os.homedir()) => [
  path.join(home, ".local/share/applications"), path.join(home, ".local/share/flatpak/exports/share/applications"),
  "/var/lib/flatpak/exports/share/applications", "/usr/local/share/applications", "/usr/share/applications",
];
function menu(dirs = folders()) {
  const seen = new Set(), list = [];
  for (const dir of dirs) {
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith(".desktop"));
    } catch {}
    for (const f of files) {
      if (seen.has(f)) continue;
      seen.add(f);
      try {
        const main = fs.readFileSync(path.join(dir, f), "utf8").split(/^\[Desktop Entry\]\s*$/m)[1].split(/^\[/m)[0];
        const of = (key) => main.match(new RegExp("^" + key + "=(.*)$", "m"))?.[1].trim();
        if (of("Type") === "Application" && of("Name") && of("NoDisplay") !== "true" && of("Hidden") !== "true") list.push({ name: of("Name"), kind: of("GenericName") ?? "", file: path.join(dir, f) });
      } catch {}
    }
  }
  return list;
}
function installed(key, list) {
  const has = (s) => words(s).join(" ");
  return list.find((e) => has(e.name) === key) ?? list.find((e) => has(path.basename(e.file, ".desktop")) === key) ?? list.find((e) => has(e.name).startsWith(key + " ")) ?? list.find((e) => key.length > 3 && has(e.kind) === key);
}

// browser.js opens most pages. It leaves mail, banks and such to the person,
// and those go to their browser as an address.
const host = /^[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)*\.[a-z]{2,}$/i;
function page(address, name) {
  const bare = String(address ?? "").replace(/^https?:\/\//i, "");
  if (!host.test(bare.split(/[/?#]/)[0]) || /[^\x21-\x7e]/.test(bare)) return null;
  const known = require("./browser-commands").publicURL("https://" + bare);
  return known ? { page: known, name } : { url: "https://" + bare, name };
}
const bare = (name) => String(name ?? "").trim().replace(/^(?:the|my) /i, "").replace(/(?<!^whats) (?:app|website|site)$/i, "");
// Where a new note or text can be written: a program of this computer in which one can begin at
// once. Obsidian shows a page for setting it up until it has a folder of its own.
const texts = /^(?:(?:new|blank|empty|plain|simple) )*(?:notes?|text|(?:text |word )?(?:document|doc)|text file|editor|notepad|word processor)$/; // "Files" is the file manager.
function vaults(home = os.homedir()) {
  try {
    return Object.values(JSON.parse(fs.readFileSync(path.join(home, ".config/obsidian/obsidian.json"), "utf8")).vaults ?? {}).some((v) => fs.existsSync(v.path));
  } catch {
    return false;
  }
}
function writers(key, goal, task, entries, ready) {
  if (!texts.test(key) || (/notes?$/.test(key) && ready())) return [];
  const all = entries(), at = (file) => all.find((e) => path.basename(e.file) === file);
  // Opened like any app of the menu when it's known there: that waits for its own window.
  const from = (e) => { const entry = task.programs.lookup(e.name); return entry ? { entry } : { file: e.file }; };
  const list = [["omawrite.desktop", true], ["libreoffice-writer.desktop", false]].map(([file, blank]) => at(file) && { ...from(at(file)), name: at(file).name, blank, fresh: true }).filter(Boolean);
  // Who says "editor" means their own. The others are for when it doesn't come up.
  return /\beditor\b/i.test(goal) ? Object.assign(list, { later: true }) : list;
}
// What to open, or { say }. Nothing is opened here. "next": what else would do.
function find(name, goal, task, { site, entries = menu, ready = vaults } = {}) {
  const key = words(bare(name)).join(" "), list = writers(plain[key] ?? key, goal, task, entries, ready);
  if (list.length && !list.later) return { ...list[0], next: list.slice(1) };
  const usual = one(name, goal, task, { site, entries });
  if (!list.length) return usual;
  return usual.say ? { ...list[0], next: list.slice(1) } : { ...usual, next: list };
}
function one(name, goal, task, { site, entries }) {
  const said = bare(name);
  const first = words(said).join(" "), key = plain[first] ?? first;
  if (!key) return { say: "I couldn’t tell which app that needs. Open it, and ask me again." };
  // An address the person gave themselves, whole, also when the answer named
  // only "browser" as the app.
  for (const at of [said, String(site ?? "").trim()]) {
    if (!/^\S+[.:]\S+$/.test(at) || !String(goal).toLowerCase().includes(at.toLowerCase())) continue;
    if (at !== said && key !== "browser" && !local.test(at)) continue;
    if (local.test(at)) return { url: /^http/i.test(at) ? at : "http://" + at, name: at };
    const typed = page(at, at);
    if (typed) return typed;
  }
  // The words "open ..." mean here what they mean in the bar.
  const route = task.usualRoute("open " + key, {});
  const app = route?.type === "app" && route.id !== "settings" && task.brain.launcher.inventory().find((a) => a.id === route.id);
  if (app?.installed) return { app: app.id, name: app.name };
  const entry = task.programs.lookup(said);
  if (entry) return { entry, name: entry.name };
  const other = installed(key, entries());
  if (other) return { file: other.file, name: other.name };
  if (sites.has(key)) return page(sites.get(key), said);
  // The front page only.
  const front = page(String(site ?? "").replace(/^https?:\/\//i, "").split(/[/?#]/)[0], said) ?? page(said, said);
  return front ?? { say: "“" + said.slice(0, 60) + "” isn’t open, and I found no way to open it. Open it, and ask me again." };
}

// Started so that it stays open when Opensky ends.
function start(file, args, env = process.env) {
  const own = env.XDG_RUNTIME_DIR && fs.existsSync(path.join(env.XDG_RUNTIME_DIR, "systemd/private"));
  const all = own ? ["/usr/bin/systemd-run", "--user", "--scope", "--quiet", "--collect", "--expand-environment=no", "--", file, ...args] : [file, ...args];
  return new Promise((resolve, reject) => {
    const child = spawn(all[0], all.slice(1), { env: { ...env, PATH: "/usr/bin:/usr/share/omarchy/bin:" + (env.PATH ?? ""), ACCESSIBILITY_ENABLED: "1" }, stdio: "ignore", detached: true });
    child.once("error", reject);
    child.once("spawn", () => (child.unref(), resolve()));
  });
}

const browsers = /chrom|firefox|librewolf|brave|vivaldi|zen|edge/i;
const blank = /^(?:New Tab|Untitled|about:blank|Google Chrome|Chromium)?(?: - .*)?$/i;
async function front(signal, read) {
  const w = await read("activewindow", signal);
  return w?.address && w.pid !== process.pid ? w : null;
}
const usable = (list) => list.filter((w) => w.mapped && !w.hidden && w.pid !== process.pid);
// The window that wasn't there before, or the one that came to the front.
// With "tabs", also a browser window that shows another title: the page came as
// a tab in it.
async function fresh(before, was, signal, read, ms, tabs) {
  for (const end = performance.now() + ms; performance.now() < end; await sleep(80, undefined, { signal })) {
    const all = usable(await read("clients", signal)), now = all.filter((w) => !before.has(w.address));
    const w = now.sort((a, b) => a.focusHistoryID - b.focusHistoryID)[0] ?? (await front(signal, read));
    if (w && w.address !== was?.address) return w;
    const tab = tabs?.size && all.find((w) => tabs.has(w.address) && tabs.get(w.address) !== w.title);
    if (tab) return tab;
  }
  return null;
}
// Gives { windows: [address] } once the window is there, or { say: "text" }
// for the person. Throws only when it was stopped.
async function open(name, { goal, site, signal, task, status = () => {} }, tools = {}) {
  const found = find(name, goal, task, { site, entries: tools.entries, ready: tools.ready });
  if (found.say) return found;
  for (const it of [found, ...(found.next ?? [])]) {
    const wait = greeting.due(usable(await (tools.read ?? require("./hypr-info").read)("clients", signal)), tools) ? 2500 : 0;
    const got = await bring(it, { signal, task, status }, tools);
    if (got?.office) await greeting.clear({ signal, wait }, { read: tools.read, run: tools.shut });
    // "Add this to my notes": nobody should look for it in the old ones.
    delete got?.office;
    if (got) return it.fresh && !/\b(?:new|blank|empty)\b/i.test(goal) ? { ...got, began: `This is a new text in ${it.name}, not one of your older notes or texts.` } : got;
  }
  return { say: "I couldn’t open " + found.name + ". Open it yourself, and ask me again." };
}
async function bring(found, { signal, task, status }, { read = require("./hypr-info").read, browser = () => new (require("./browser").Desktop)(), run = start, wait = 8000 } = {}) {
  signal.throwIfAborted();
  status("Opening " + found.name + "…");
  try {
    const all = usable(await read("clients", signal)), before = new Set(all.map((w) => w.address));
    // While the bar has the focus, the last window before it.
    const was = (await front(signal, read)) ?? all.sort((a, b) => a.focusHistoryID - b.focusHistoryID)[0];
    const tabs = new Map(found.url ? all.filter((w) => browsers.test(w.class)).map((w) => [w.address, w.title]) : []);
    let window;
    // On a workspace that was asked for, a page gets a browser window there and not a tab elsewhere.
    const place = found.page || found.url ? require("./here").at() : null;
    if (place && !all.some((w) => browsers.test(w.class) && w.workspace?.id === place)) await task.brain.launcher.launch("browser", signal);
    if (found.page) window = await browser().open(found.page, signal);
    else {
      if (found.app) await task.brain.launcher.launch(found.app, signal);
      else if (found.entry) await task.programs.open(found.entry, signal);
      else if (found.url) await run("/usr/share/omarchy/bin/omarchy-launch-browser", [found.url]);
      else await run("/usr/bin/gio", ["launch", found.file]);
      // The first two have waited for their window themselves.
      window = await fresh(before, was, signal, read, found.app || found.entry ? 300 : wait, tabs);
      window ??= found.app || found.entry ? await front(signal, read) : null;
    }
    // LibreOffice first shows a small picture while it starts, and that one closes again.
    if (greeting.starts(window))
      for (const end = performance.now() + 2 * wait; performance.now() < end; await sleep(80, undefined, { signal })) {
        const w = usable(await read("clients", signal)).find((w) => /^libreoffice-/i.test(w.class) && !before.has(w.address));
        if (w) { window = w; break; }
      }
    // A page without a title has nothing to work in yet.
    if (window && !found.blank && (found.page || found.url || found.file))
      for (const end = performance.now() + 2500; performance.now() < end; await sleep(80, undefined, { signal })) {
        const w = usable(await read("clients", signal)).find((w) => w.address === window.address);
        if (w && !blank.test(w.title)) break;
      }
    if (window) return { windows: [window.address], ...(greeting.office(window) && { office: true }) };
  } catch {
    signal.throwIfAborted();
  }
  return null;
}
// "Write the prices of this museum into a new note", with only the museum's page chosen: a place to
// write is opened beside it. Not when a window has a button or field for notes or texts
// of its own, or an app is named.
const anew = /\b(?:a|one) (?:(?:new|blank|empty|fresh) )+(note|text document|text file|document)\b(?!\s+(?:in|on|with|using)\s+(?!which\b))/i;
async function beside(goal, windows, { clients, signal, task, status }, tools = {}) {
  // LibreOffice's greeting over a document that is worked in would take the keys.
  const own = clients.filter((c) => windows?.includes(c.address));
  if (own.some(greeting.office) && !own.some(greeting.greets) && clients.some(greeting.greets)) await greeting.clear({ signal }, { read: tools.read, run: tools.shut });
  // "Add tape to the budget spreadsheet" isn't about another sheet that happens to be open.
  const { named: called, begins, toWork } = require("./plain-open");
  if (own.some((w) => greeting.office(w)) && begins("open the " + (called(goal) ?? ""), clients)) {
    const file = await toWork(called(goal), { signal, status }, tools);
    // LibreOffice puts the file in the place of the empty one.
    const now = file && usable(await (tools.read ?? require("./hypr-info").read)("clients", signal)).map((w) => w.address);
    if (file) return { ...file, windows: [...new Set([...file.windows, ...windows.filter((w) => now.includes(w))])] };
  }
  // "Add to my notes: ring the garage", while only shopping.md is open: that isn't the notes.
  const paper = (w) => /omawrite|omaedit|plain|text.?editor|gedit|mousepad|kate/i.test(w.class) && /^\W*[^/]+\.(?:md|txt)\b/i.test(w.title);
  if (/\b(?:to|in|into|on) my notes\b(?!\s+(?:about|for|on|of)\b)/i.test(goal) && own.length && own.every((w) => paper(w) && !/note|untitled/i.test(w.title) && !require("./plain-open").shares(goal, w.title))) {
    const there = (await toWork("my notes", { signal, status }, tools)) ?? (await open("notes", { goal, signal, task, status }, tools));
    if (there.windows) return there;
  }
  const kind = anew.exec(goal)?.[1];
  if (!kind || !windows?.length) return null;
  const texts = tools.texts ?? new (require("./all-text").Texts)(), theirs = /note/i.test(kind) ? /\bnotes?\b/i : /\b(?:documents?|docs?|text files?)\b/i;
  try {
    const sort = require("./see-route").sort;
    if (!own.length || clients.some((c) => c.mapped && !c.hidden && sort(/note/i.test(kind) ? "notes" : "document", c))) return null;
    const got = (await texts.ask("texts", own.map((w) => ({ address: w.address, pid: w.pid, class: w.class, title: w.title, rect: [...w.at, ...w.size], front: w.focusHistoryID === 0 })), {}, signal))?.windows;
    if (got?.length !== own.length || got.some((w) => !w?.lines?.length || (w.things ?? []).some((t) => theirs.test(t.name)))) return null;
    const list = writers(kind.toLowerCase(), goal, task, tools.entries ?? menu, tools.ready ?? vaults);
    if (!list.length) return null;
    const there = await open(kind, { goal, signal, task, status }, tools);
    return there.windows ? { windows: [...there.windows, ...windows] } : null;
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    texts.close?.();
  }
}
// "Open wikipedia", asked for as it is: the installed app of that name, or else its site. Null when
// the name is no site that is known here.
async function named(task, name, { signal, status }, tools = {}) {
  const said = bare(name), key = words(said).join(" ");
  if (!sites.has(key) || general.has(key)) return null;
  const shown = said.replace(/(?<!\S)\p{Ll}/gu, (c) => c.toUpperCase()), goal = "Open " + shown;
  const got = await open(said, { goal, signal, task, status }, tools);
  return got.say ? task.say(got.say, { source: "Opensky", goal, paused: true }) : task.say("Opened " + shown + ".", { source: "Opensky", goal, done: true });
}
module.exports = { start, open, find, menu, installed, sites, named, beside };
