"use strict";
// LibreOffice greets at its very first start ("Welcome to LibreOffice!") and once a day ("Tip of
// the Day"). That window comes a moment after the document, takes the keyboard, and what was
// typed for the sheet pressed its buttons. Before work in a document it is closed.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const execFile = require("node:util").promisify(require("node:child_process").execFile);
const exec = (file, args, signal) => execFile(file, args, { signal, timeout: 3000 });

// The picture while it starts has a title and no class.
const starts = (w) => (!w?.class && /^LibreOffice\b/.test(w?.title ?? "")) || (office(w) && !/^libreoffice-/i.test(w.class));
const office = (w) => /^(?:libreoffice|soffice)/i.test(w?.class ?? "");
const greets = (w) => office(w) && /^(?:Welcome to LibreOffice|Tip of the Day)\b/.test(w.title ?? "");
// Whether one is still to come when a document opens now, from what LibreOffice wrote down itself.
// The tip also comes when it runs already.
function due(clients, { home = os.homedir(), now = Date.now() } = {}) {
  try {
    const kept = fs.readFileSync(path.join(home, ".config/libreoffice/4/user/registrymodifications.xcu"), "utf8");
    const of = (name) => kept.match(new RegExp(`"${name}"[^>]*><value>([^<]*)<`))?.[1];
    return (!of("ooSetupLastVersion") && !clients.some(office)) || (of("ShowTipOfTheDay") !== "false" && of("LastTipOfTheDayShown") !== String(Math.floor(now / 864e5)));
  } catch (e) {
    return e.code === "ENOENT" && !clients.some(office);
  }
}
// Closes the one that is there. With "wait", one that is due is waited for: up to so many ms
// after the document's window.
async function clear(ask, tools = {}) {
  try {
    return await shut(ask, tools);
  } catch {
    ask.signal?.throwIfAborted();
    return false;
  }
}
async function shut({ signal, wait = 0 }, { read = require("./hypr-info").read, run = exec }) {
  let since = performance.now(), document = false;
  for (;;) {
    const all = (await read("clients", signal)).filter((w) => w.mapped && !w.hidden), hit = all.filter(greets);
    if (hit.length) {
      for (const w of hit) await run("/usr/bin/hyprctl", ["dispatch", `hl.dsp.window.close({ window = "address:${w.address}" })`], signal);
      for (const end = performance.now() + 1000; performance.now() < end; await sleep(40, undefined, { signal }))
        if (!(await read("clients", signal)).some((w) => w.mapped && greets(w))) return true;
      return false;
    }
    if (!document && all.some((w) => /^libreoffice-/i.test(w.class))) (document = true), (since = performance.now());
    if (performance.now() - since >= wait) return false;
    await sleep(60, undefined, { signal });
  }
}
// Any app can put itself down for Excel, Word or CSV files, a chat app too, and a row can't be added
// there. Gives the command for work in such a file in LibreOffice, or null when what opens it is
// for that. For a table of plain text LibreOffice first asks how to read it: it is told.
const types = {
  calc: { xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ods: "application/vnd.oasis.opendocument.spreadsheet", csv: "text/csv", tsv: "text/tab-separated-values" },
  writer: { doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", odt: "application/vnd.oasis.opendocument.text", rtf: "application/rtf" },
};
function table(file) {
  const own = fs.openSync(file, "r");
  try {
    const part = Buffer.alloc(2 ** 21), n = fs.readSync(own, part, 0, part.length, 0), text = part.toString("utf8", 0, n), all = text.split(/\r?\n/).slice(0, n < part.length ? undefined : -1).filter(Boolean), lines = all.slice(0, 20);
    // Not in UTF-8 (the last sign may be cut in two): then its question is the better way.
    if (text.slice(0, -1).includes("\ufffd")) return null;
    // The sign that stands in every line. "Paint;42,5" has both: then it isn't the comma.
    const [sign, many] = ["\t", ";", ","].map((s) => [s, Math.min(...lines.map((l) => l.split(s).length - 1))]).sort((a, b) => b[1] - a[1])[0];
    // 0018, +49 30 and very long numbers are names, and as numbers they would come back as others.
    if (!lines.length || !many) return null;
    const names = new Set(), rows = all.map((l) => (l.match(new RegExp(`(?:^|${sign})(?:"(?:[^"]|"")*"|[^${sign}]*)`, "g")) ?? []).map((f) => (f.startsWith(sign) ? f.slice(1) : f).replace(/^"(.*)"$/s, "$1")));
    for (const r of rows) r.forEach((f, i) => /^(?:0\d|\+\d|\d{16,}$)/.test(f) && names.add(i));
    return { sign, rows, names };
  } finally {
    fs.closeSync(own);
  }
}
function apart(file) {
  const t = table(file), columns = t && [...t.names].sort((a, b) => a - b).map((c) => c + 1 + "/2").join("/");
  // The end: no quotes around every text and no dates made of texts, so that the file stays as it was.
  return t && [`--infilter=CSV:${t.sign.charCodeAt(0)},34,76,1,${columns},0,false,false`, "--calc", file];
}
// What saving such a file changes in rows nobody asked about: the same numbers, written otherwise.
// As texts they would stay as they are, but a sum over them would be nought.
function differs(file) {
  try {
    const t = /\.[ct]sv$/i.test(file) && table(file);
    for (const r of t ? t.rows : [])
      for (const [i, f] of r.entries()) {
        const own = f.trim(), now = /^-?(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d*)?$/.test(own) && /\d/.test(own) && !t.names.has(i) ? String(Number(own.replace(/,/g, ""))) : own;
        if (now !== own) return `Saving writes some numbers of this file in another way, such as ${own} as ${now}.`;
      }
  } catch {}
  return null;
}
async function program(file, signal, { ask = exec, dir = "/usr/share/applications" } = {}) {
  const end = path.extname(file).slice(1).toLowerCase(), kind = Object.keys(types).find((k) => types[k][end]), entry = kind && path.join(dir, `libreoffice-${kind}.desktop`);
  if (!entry || !fs.existsSync(entry)) return null;
  try {
    const set = /: (\S+\.desktop)\s*$/m.exec((await ask("/usr/bin/gio", ["mime", types[kind][end]], signal)).stdout.split("\n")[0])?.[1];
    const theirs = set && /office|calc|writer|word|excel|sheet|gnumeric|abi/i.test(set);
    if (theirs && !/^libreoffice/.test(set)) return null;
    const args = /^[ct]sv$/.test(end) ? apart(file) : null;
    return args ? ["/usr/bin/soffice", args] : theirs ? null : ["/usr/bin/gio", ["launch", entry, file]];
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
module.exports = { due, clear, greets, office, starts, program, differs };
