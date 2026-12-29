"use strict";
// "Open boiler-service.txt" and "switch to the inbox window", without any model: a file by its
// name in the usual folders, and a window by its title or its app. What isn't clear is asked,
// what isn't there is left to the usual way.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const execFile = require("node:util").promisify(require("node:child_process").execFile);
const exec = async (file, args, signal) => (await execFile(file, args, { signal, timeout: 3000 })).stdout.trim();

const please = "^\\W*(?:(?:hey|ok(?:ay)?|now|then|please|pls|just|(?:can|could|would|will) you)\\b\\W*)*";
const switches = [
  new RegExp(please + "(?:switch|change|flip|jump|go)(?: back)?(?: over)? to (?:the |my )?(.+?)( window| app)?(?: please)?\\W*$", "iu"),
  new RegExp(please + "(?:focus(?: on)?|show(?: me)?|bring up|raise|activate) (?:the |my )?(.+?)( window)(?: please)?\\W*$", "iu"),
  new RegExp(please + "(?:bring|put|get|move) (?:the |my )?(.+?)( window)? (?:to the front|to the top|in front|forward|up)(?: please)?\\W*$", "iu"),
];
const opens = new RegExp(please + "(?:(?:find|look for)(?: and|,)? )?(?:open(?: up)?|show me|bring up|pull up|find) (?:(?:the|my|a|an|that) )?(.+?)(?: for me)?(?: please)?\\W*$", "iu");
// More than one thing to do, or a thing that isn't a window or a file of its own.
const more = /[,;:?!]|\b(?:and|then|but|so|if|when|workspace|desktop|tab|next|previous|last|other)\b/i;
const inApps = /\b(?:e-?mails?|mails?|messages?|chats?|threads?|events?|links?|attachments?|tabs?|pages?|sites?|websites?|windows?|folders?|settings?|menus?|dialogs?|buttons?|apps?|albums?|playlists?|posts?|orders?|terminal|browser)\b/i;
const ending = /\.(txt|md|log|rtf|tex|od[tspg]|csv|tsv|pdf|xlsx?|docx?|pptx?|png|jpe?g|gif|webp|svg|heic|tiff?|zip|tar|gz|xz|7z|json|xml|ya?ml|html?|ics|epub|eml|mp[34]|m4a|wav|flac|ogg|opus|mkv|mov|webm|blend|kra|xcf|psd)$/i;
const text = ["txt", "md", "rtf", "odt", "doc", "docx", "pdf", "tex"], sheet = ["ods", "xls", "xlsx", "csv", "tsv"], show = ["odp", "ppt", "pptx"];
const image = ["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "tif", "tiff"], sound = ["mp3", "m4a", "wav", "flac", "ogg", "opus"], film = ["mp4", "mkv", "mov", "webm"];
// The words for a kind of file, and its endings. "Letter" and "note" are part of the name too.
const kinds = [
  [/^(?:files?)$/, null], [/^(?:documents?|docs?)$/, text], [/^pdfs?$/, ["pdf"]], [/^(?:spreadsheets?|sheets?|tables?)$/, sheet], [/^(?:presentations?|slides?)$/, show],
  [/^(?:photos?|pictures?|images?|screenshots?)$/, image], [/^(?:songs?|recordings?)$/, sound], [/^(?:videos?|films?|movies?)$/, film], [/^text$/, ["txt", "md"]],
];
const small = new Set("the my a an of to for from with about in on at called named and".split(" "));
const words = (s) => String(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const stem = (w) => (w.length > 3 ? w.replace(/s$/, "") : w);
// "Shoping" is the shopping: one letter of a longer word, only where nothing has the right name.
const like = (a, b) => a === b || (Math.min(a.length, b.length) > 4 && require("./see-name").near(a, b));
const has = (all, some, slip) => some.length > 0 && some.every((w) => all.some((a) => (slip ? like(stem(a), stem(w)) : stem(a) === stem(w))));

// { kind: "window", name, said } or { kind: "file", name, exact } or null. "said": the word window was used.
function wants(input) {
  if (typeof input !== "string" || input.length > 200 || /\n/.test(input)) return null;
  const s = input.trim();
  for (const form of switches) {
    const [, name, said] = form.exec(s) ?? [];
    if (!name || more.test(name) || (/^\W*(?:.*\b)?go\b/i.test(s) && !/window/i.test(said ?? ""))) continue;
    return { kind: "window", name, said: /window/i.test(said ?? "") };
  }
  const name = opens.exec(s)?.[1].replace(/^(?:files?|documents?) (?:called |named )?(?=\S)/i, "").replace(/^["“'‘]|["”'’]$/g, "").trim();
  if (!name) return null;
  // A name with its ending is taken as it is, spaces and all. A path isn't one.
  const whole = name.replace(/ (?:files?|documents?)$/i, "");
  if (ending.test(whole) && !/[\\/]|:\/\/|\b(?:and|then)\b/i.test(whole)) return { kind: "file", name: whole, exact: true };
  if (more.test(name) || inApps.test(name) || /[\\/.@]/.test(name)) return null;
  const parts = words(name), type = parts.map((w) => kinds.find(([is]) => is.test(w))).filter(Boolean);
  const rest = parts.filter((w) => !small.has(w) && !kinds.some(([is]) => is.test(w)));
  return rest.length ? { kind: "file", name, words: rest, ends: type.map((t) => t[1]).find(Boolean) ?? null, plain: !type.length } : null;
}

// ---- Files ----
// The folders of the person as the desktop names them, and the top of the home folder.
function folders(home = os.homedir()) {
  const list = ["Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos", "Work"].map((d) => path.join(home, d));
  try {
    for (const [, dir] of fs.readFileSync(path.join(home, ".config/user-dirs.dirs"), "utf8").matchAll(/^XDG_\w+_DIR="\$HOME\/([^"]+)"/gm)) list.push(path.join(home, dir));
  } catch {}
  return [...new Set(list.map((d) => path.normalize(d).replace(/\/$/, "")))].filter((d) => d !== home && d.startsWith(home + "/"));
}
const skipped = /^(?:\.|node_modules$|__pycache__$|venv$)|~$|\.desktop$/;
async function search(want, { home = os.homedir(), signal, depth = 8, most = 20000, ms = 1500 } = {}) {
  const found = new Map(), end = performance.now() + ms, name = want.name.toLowerCase();
  const fits = (file) => {
    if (want.exact) return file.toLowerCase() === name;
    const dot = file.lastIndexOf("."), end = dot > 0 ? file.slice(dot + 1).toLowerCase() : "", own = words(dot > 0 ? file.slice(0, dot) : file).filter((w) => !small.has(w));
    if (want.ends && !want.ends.includes(end)) return false;
    // Without a word for a file it can be anything, so the whole name has to be said.
    if (want.any) return true;
    // "WorkshopCosts.ods" is the workshop costs.
    if (own.join("") === want.words.join("")) return true;
    return has(own, want.words, want.slip) && (!want.plain || has(want.words, own, want.slip));
  };
  let queue = [[home, 0], ...folders(home).map((d) => [d, depth])], seen = 0;
  while (queue.length && seen < most && performance.now() < end) {
    signal?.throwIfAborted();
    const [dir, left] = queue.shift();
    let list = [];
    try {
      list = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {}
    for (const e of list) {
      seen++;
      if (skipped.test(e.name)) continue;
      const file = path.join(dir, e.name);
      if (e.isDirectory() && left > 0) queue.push([file, left - 1]);
      else if ((e.isFile() || e.isSymbolicLink()) && fits(e.name) && !found.has(file))
        try {
          const stat = await fs.promises.stat(file);
          if (stat.isFile()) found.set(file, stat.mtimeMs);
        } catch {}
    }
  }
  // "part": it was too much to look through all of it.
  return Object.assign([...found].sort((a, b) => b[1] - a[1]).map(([file]) => file), { part: queue.length > 0 });
}

// ---- Windows ----
const usable = (list) => (list ?? []).filter((w) => w.mapped && !w.hidden && w.pid !== process.pid && /^0x[0-9a-f]+$/i.test(w.address)).sort((a, b) => a.focusHistoryID - b.focusHistoryID);
// The best kind of match only: the title says it as it was asked, all its words, or the app.
function match(name, clients, titles = false) {
  const list = usable(clients), ask = words(name).filter((w) => !small.has(w)), flat = " " + ask.map(stem).join(" ") + " ";
  if (!ask.length) return [];
  const title = (w) => words(w.title).filter((t) => !small.has(t));
  for (const is of [(w) => (" " + title(w).map(stem).join(" ") + " ").includes(flat), (w) => has(title(w), ask), ...(titles ? [] : [(w) => has([...title(w), ...words(w.class)], ask), (w) => require("./see-route").sort(name, w)])]) {
    const fit = list.filter(is);
    if (fit.length) return fit;
  }
  return [];
}

const label = (s) => (s.length > 44 ? s.slice(0, 43) + "…" : s);
// Does it and gives what to say, or null when there is no such file or window. "sure": only
// when nothing has to be asked or chosen.
async function act(task, want, { signal, status = () => {}, sure = false }, { read = require("./hypr-info").read, focus = (address, signal) => require("./see-loop").bring({ exec }, address, signal), run = require("./see-open").start, home = os.homedir(), wait = 6000 } = {}) {
  // One of several files was chosen for a job, see file-work.js.
  if (want.job) return require("./file-work").act(task, want.job, { signal, status, clients: await read("clients", signal).catch(() => []) }, { home });
  const goal = want.kind === "window" ? "Switch to " + want.name : "Open " + want.name;
  const say = (text, more) => task.say(text, { source: "Opensky", goal, ...more });
  const ask = (text, steps) => say(text, { paused: true, steps: [...steps.slice(0, 3), { type: "cancel", label: "Cancel" }] });
  const front = async () => (await read("activewindow", signal))?.address;
  const to = async (w) => {
    await focus(w.address, signal);
    for (const end = performance.now() + 1000; performance.now() < end; await sleep(40, undefined, { signal })) if ((await front()) === w.address) return true;
    return false;
  };
  const shown = (w) => w.title || w.class;
  let clients;
  try {
    clients = usable(await read("clients", signal));
  } catch {
    signal?.throwIfAborted();
    return null;
  }
  if (want.kind === "window") {
    let fit = want.address ? clients.filter((w) => w.address === want.address) : match(want.name, clients, sure);
    // Of two such windows, the one that isn't in front is meant.
    if (fit.length > 1 && fit.includes(clients[0])) fit = fit.filter((w) => w !== clients[0]);
    if (!fit.length) return want.said && !sure ? say(`I don’t see a window called “${want.name}”.` + (clients.length ? " Open now: " + clients.slice(0, 6).map((w) => label(shown(w))).join(", ") + "." : ""), { paused: true }) : null;
    if (fit.length > 1) return sure ? null : ask("Which window?", fit.map((w) => ({ type: "plain", want: { ...want, name: shown(w), address: w.address }, label: label(shown(w)) })));
    return (await to(fit[0])) ? say(`“${shown(fit[0])}” is in front.`, { done: true }) : say(`I couldn’t bring “${shown(fit[0])}” to the front.`, { paused: true });
  }
  status("Looking for the file…");
  const files = want.path ? [want.path] : await search(want, { home, signal });
  if (!files.length || (sure && files.length > 1)) return null;
  // The same name in several folders: the newest. Different names are asked about.
  const each = files.filter((f, i) => files.findIndex((g) => path.basename(g).toLowerCase() === path.basename(f).toLowerCase()) === i);
  if (each.length > 1)
    return ask(each.length > 3 ? "Several files have that name. Which one? These are the newest." : "Which file?", each.map((f) => ({ type: "plain", want: { kind: "file", name: path.basename(f), path: f }, label: label(path.basename(f)) })));
  const [file] = files, name = path.basename(file), dir = path.dirname(file), place = dir === home ? "your home folder" : path.relative(home, dir);
  const open = files.length === 1 && clients.find((w) => w.title.toLowerCase().includes(name.toLowerCase()) && !/chrom|firefox|browser/i.test(w.class));
  if (open && (await to(open))) return say(`“${name}” was open already. It is in front now.`, { done: true });
  status("Opening " + name + "…");
  const before = new Set(clients.map((w) => w.address)), was = await front().catch(() => null);
  try {
    await run(...(want.with ?? ["/usr/bin/gio", ["open", file]]));
  } catch {
    signal?.throwIfAborted();
    return say(`I couldn’t open “${name}”.`, { paused: true });
  }
  const titles = new Map(clients.map((w) => [w.address, w.title]));
  for (const end = performance.now() + wait; performance.now() < end; await sleep(80, undefined, { signal })) {
    const all = usable(await read("clients", signal).catch(() => []));
    const now = all.find((w) => !before.has(w.address)) ?? all.find((w) => titles.get(w.address) !== w.title && w.title.toLowerCase().includes(name.toLowerCase().replace(/\.[^.]*$/, "")));
    if (now) return (now.address !== (await front()) && now.address !== was && (await to(now)), say(`Opened “${name}” from ${place}.`, { done: true }));
  }
  return say(`I asked the computer to open “${name}” from ${place}, but no window came up.`, { paused: true });
}
// "Put milk on my shopping list": no app or site has that name, but shopping.md is there. It is
// opened to work in, when only one file can be meant. Gives { windows: [address] } or null.
const sorts = /^(?:lists?|notes?|files?|documents?|docs?|spreadsheets?|sheets?|tables?|text)$/;
// The words of the request that can name such a file, unless it names the app itself.
function named(goal, app) {
  const m = /\b(?:my|the|our) ((?:[\p{L}\p{N}-]+ ){1,3}?(?:lists?|notes?|files?|documents?|docs?|spreadsheets?|sheets?))\b/iu.exec(goal);
  const rest = m ? words(goal.replace(m[0], " ")) : words(goal);
  if (app && has(rest, words(app))) return null;
  return m?.[1] ?? app ?? null;
}
// "Open the boiler file and tell me ...": it is that file, whatever else is open, unless a window has its name.
const pdf = [/\b(?:make|create|save|export|get|give me)(?: me)? (?:a |an )?pdf(?: file| version| copy)? (?:of|from|out of) (?:the|my) ([\p{L}\p{N}._ -]+?)[\s.!?]*$/iu, /\b(?:make|turn|convert|export|save) (?:the|my) ([\p{L}\p{N}._ -]+?) (?:in)?(?:to|as) (?:a |an )?pdf\b[\s.!?]*$/iu];
function begins(goal, clients) {
  const paper = pdf.map((form) => form.exec(goal)?.[1]).find(Boolean)?.replace(ending, ""), of = words(paper ?? "").filter((w) => !small.has(w) && !sorts.test(w));
  if (of.length) return usable(clients).some((w) => has(words(w.title), of)) ? null : paper;
  if (!new RegExp(please + "(?:open|find|look (?:in|at|into)|check)\\b", "iu").test(goal)) return null;
  const name = named(goal), said = words(name ?? "").filter((w) => !small.has(w) && !sorts.test(w));
  return said.length && !usable(clients).some((w) => has(words(w.title), said)) ? name : null;
}
// The windows of the files that were opened here for work. The person didn't have them open, so
// what is written in them is saved at the end.
const brought = new Map(); // The file of each, by the address of its window.
async function toWork(name, { signal, status = () => {} }, { read = require("./hypr-info").read, home, named = 8000, shut, program, keys = (key, address, signal) => exec("/usr/bin/hyprctl", ["dispatch", `hl.dsp.send_shortcut({ mods = "CTRL", key = "${key}", window = "address:${address}" })`], signal), ...more } = {}) {
  const all = words(name).filter((w) => !small.has(w)), rest = all.filter((w) => !sorts.test(w));
  const ends = all.some((w) => /^(?:spreadsheets?|sheets?|tables?)$/.test(w)) ? sheet : [...text, ...sheet];
  try {
    let file;
    // "The boiler file" can be boiler-service.txt. A list or a note has to have the whole name.
    const loose = all.some((w) => /^(?:files?|documents?|docs?|spreadsheets?|sheets?)$/.test(w));
    for (const [said, plain, slip] of [[all, true], [rest, true], ...(loose ? [[rest, false]] : [[rest, true, true]])]) {
      if (!said.length || file) continue;
      const files = await search({ name, words: said, ends, plain, slip }, { signal, ...(home && { home }) });
      if (files.length > 1 || files.part) return null;
      [file] = files;
    }
    if (!file) return null;
    const were = usable(await read("clients", signal)), greeting = require("./office-greeting"), wait = greeting.due(were, { home }) ? 2500 : 0;
    const got = await act({ say: (_, o) => o }, { kind: "file", name: path.basename(file), path: file, with: await (program ?? greeting.program)(file, signal) }, { signal, status }, { read, ...(home && { home }), ...more });
    if (!got?.done) return null;
    // A large program shows a small picture of itself first. The one with the file's name is meant.
    const own = path.basename(file).replace(/\.[^.]*$/, "").toLowerCase();
    for (const end = performance.now() + named; performance.now() < end; await sleep(80, undefined, { signal })) {
      const w = usable(await read("clients", signal)).find((c) => c.title.toLowerCase().includes(own));
      if (!w) continue;
      if (greeting.office(w)) await greeting.clear({ signal, wait }, { read, run: shut });
      const now = !were.some((c) => c.address === w.address && c.title === w.title);
      if (now) brought.set(w.address, file);
      // A text opens at its top, and what is added belongs to its end.
      if (now && !greeting.office(w) && /\.(?:md|txt)$/i.test(file)) await keys("End", w.address, signal).catch(() => {});
      const began = greeting.office(w) && greeting.differs(file);
      return { windows: [w.address], ...(began && { began }) };
    }
    const w = await read("activewindow", signal);
    return w?.address && w.pid !== process.pid ? { windows: [w.address] } : null;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
// "Add tape to the workshop costs spreadsheet", and there is no such file: then it isn't written into
// another one, whether that is open or could be opened. Gives what to tell, or null when the file is
// there, when a window can be meant, or when the words only describe it ("the new spreadsheet").
const calls = /\b(?:my|the|our) ((?:(?!(?:in|into|to|on|onto|of|from|for|with|and|or|then|my|the|our|a|an|at|by|as|is|are|that|which|this|your|his|her|their|it|if)\b)[\p{L}\p{N}-]+ ){1,4})(spreadsheet|sheet|document|doc|file)\b/iu;
const describes = /^(?:new|open|opened|current|active|front|same|other|first|second|third|last|next|previous|whole|entire|full|attached|attachment|shared|empty|blank|existing|old|older|latest|newest|recent|downloaded|saved|finished|original|big|small|long|short|right|correct|google|microsoft|libreoffice|excel|word|calc|writer|office|text|pdf|csv|markdown|plain|log|config|image|video|audio|music|photo|zip|source|output|input)$/i;
async function absent(goal, got, { clients, signal }, { home, texts } = {}) {
  const whole = new RegExp(`(?<![\\p{L}\\p{N}@/.-])([\\p{L}\\p{N}_-]+)\\.(${[...sheet, ...text, ...show].join("|")})(?![\\p{L}\\p{N}])`, "iu").exec(goal);
  const after = !whole && /(?<!\b(?:new|blank|empty) )\b(spreadsheet|sheet|document|doc|file) (?:called|named) ["“'‘]?((?:(?!and\b|then\b)[\p{L}\p{N}-]+ ?){1,4})/iu.exec(goal);
  const m = whole ? [whole[0], whole[1], sheet.includes(whole[2].toLowerCase()) ? "spreadsheet" : "file"] : after ? [after[0], after[2], after[1]] : calls.exec(goal), said = words(m?.[1] ?? "").filter((w) => !small.has(w)), papers = /\.[a-z\d]{2,4}\b|^\W*untitled\b/i;
  if (!said.length || said.some((w) => describes.test(w)) || /\b(?:create|make|start|call|name|export|rename|save (?:it |this |that |them )?(?:as|to|in))\b/i.test(goal)) return null;
  const all = usable(clients), own = all.filter((w) => got.windows?.includes(w.address)), paper = (w) => !/chrom|firefox|browser/i.test(w.class) && (papers.test(w.title) || require("./office-greeting").office(w));
  // Only for work in a document. A mail can be about one that isn't here.
  if (got.open ? !/sheet|calc|excel|office|writer|word|docs?\b|document|files?\b|editor|text/i.test(got.open) || has(words(goal.replace(m[0], " ")), words(got.open)) : !own.some(paper)) return null;
  if (all.some((w) => has(words(w.title), said) || words(w.title).join("").includes(said.join("")))) return null;
  const type = m[2].toLowerCase(), sheets = /sheet/.test(type), ends = sheets ? sheet : /^doc/.test(type) ? [...text, ...sheet, ...show] : null;
  const look = (want) => search({ name: m[1].trim(), ...(ends && { ends }), ...want }, { signal, ...(home && { home }) });
  try {
    const there = await look({ words: said });
    if (there.length || there.part) return null;
    if (own.length) {
      const reader = texts ?? new (require("./all-text").Texts)();
      try {
        const read = (await reader.ask("texts", own.map((w) => ({ address: w.address, pid: w.pid, class: w.class, title: w.title, rect: [...w.at, ...w.size], front: w.focusHistoryID === 0 })), {}, signal))?.windows;
        // Another name for what is in it, such as "the costs spreadsheet", or a sheet of it.
        if (read?.some((w) => has(words(JSON.stringify([w?.lines, w?.things, w?.tabs, w?.cells])), said))) return null;
      } finally {
        reader.close?.();
      }
    }
    const pairs = (s) => new Set([...s].slice(1).map((c, i) => s[i] + c)), like = (a, b) => ((x, y) => (2 * [...x].filter((p) => y.has(p)).length) / (x.size + y.size || 1))(pairs(a), pairs(b));
    const others = ends ? [...await look({ any: true, words: said })] : [], stemOf = (f) => words(path.basename(f).replace(/\.[^.]*$/, ""));
    const near = others.map((f) => [f, Math.max(like(stemOf(f).join(""), said.join("")), ...stemOf(f).flatMap((a) => said.map((b) => (a.length > 3 && stem(a) === stem(b) ? 0.9 : like(a, b)))))]).sort((a, b) => b[1] - a[1])[0];
    const hint = near?.[1] >= 0.5 ? ` The nearest name is “${path.basename(near[0])}”.` : others.length === 1 ? ` The only one I see is “${path.basename(others[0])}”.` : "";
    return `I don’t find a ${type === "doc" ? "document" : type} called “${whole ? whole[0] : m[1].trim()}”, so I wrote nothing.${hint} Ask again with the right name.`;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
// "Open the garden photo" with no such file: said at once, instead of a long search by sight.
// Only when nothing open can be meant: no window's text has one of the words, each could be read,
// and none is for looking at such things. "The sheet with the costs" tells what is in it, not its name.
async function missing(task, want, { signal, status = () => {} }, { read = require("./hypr-info").read, home, texts = new (require("./all-text").Texts)() } = {}) {
  if (want.kind !== "file" || want.plain || (!want.exact && /\b(?:with|about|where|that|which|from|containing|i|we|latest|newest|recent|new)\b/i.test(want.name))) return null;
  try {
    const files = await search(want, { signal, ...(home && { home }) });
    if (files.length || files.part) return null;
    const clients = usable(await read("clients", signal)), said = want.words ?? words(want.name.replace(ending, "")).filter((w) => !small.has(w));
    const { sort } = require("./see-route");
    if (clients.some((w) => sort(want.exact ? "file" : want.name + " file", w) || said.some((s) => has(words(w.title), [s])))) return null;
    status("Looking for the file…");
    const got = clients.length ? (await texts.ask("texts", clients.map((w) => ({ address: w.address, pid: w.pid, class: w.class, title: w.title, rect: [...w.at, ...w.size], front: w.focusHistoryID === 0 })), {}, signal))?.windows : [];
    if (got?.length !== clients.length || got.some((w) => !w?.lines?.length || said.some((s) => has(words(JSON.stringify([w.lines, w.things])), [s])))) return null;
    const type = want.exact ? "file" : (words(want.name).find((w) => kinds.some(([is]) => is.test(w))) ?? "file").replace(/s$/, "");
    return task.say(`I don’t find a ${type} called “${want.exact ? want.name : want.words.join(" ")}” in your folders.`, { source: "Opensky", goal: "Open " + want.name, paused: true });
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    texts.close?.();
  }
}
// A request that no other way takes. An app that isn't there is looked for in task.js.
function route(input, found) {
  const want = found ? null : wants(input);
  return want && (want.said || want.exact) ? { type: "plain", want } : null;
}
// Whether a window's title has one of the longer words of the request.
const shares = (goal, title) => words(title.replace(/\.[a-z]{2,4}\b.*/i, "")).some((w) => w.length > 2 && has(words(goal), [w]));
module.exports = { wants, shares, folders, search, match, act, missing, named, begins, toWork, brought, absent, route };
