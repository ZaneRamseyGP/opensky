"use strict";
// Small file jobs in ~/Work that fixed rules can plan: sort by name or type,
// number a set, copy one labelled amount, turn a PDF table into a CSV file.
// Nothing here uses a model or the network. Every move and value is shown
// first, nothing is ever overwritten, and the last job can be put back.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);

const most = 100;
const typeFolders = {
  photo: "Photos",
  video: "Videos",
  song: "Music",
  document: "Documents",
  spreadsheet: "Spreadsheets",
  archive: "Archives",
};
const kinds = {
  photo: "png jpg jpeg webp heic gif tif tiff bmp avif",
  video: "mp4 mov mkv webm avi m4v",
  song: "mp3 flac wav ogg m4a opus aac",
  document: "pdf doc docx odt rtf txt md",
  spreadsheet: "xls xlsx ods csv",
  archive: "zip tar gz xz zst 7z rar",
};
const names = {
  photo: "photo", picture: "photo", image: "photo", video: "video",
  movie: "video", song: "song", music: "song", audio: "song",
  document: "document", doc: "document", spreadsheet: "spreadsheet",
  sheet: "spreadsheet", archive: "archive",
};
const numbers = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");
const amount = (s) =>
  s === undefined ? undefined : /^\d+$/.test(s) ? Number(s) : numbers.indexOf(s.toLowerCase());
const count = "(?:(\\d{1,3}|" + numbers.slice(1).join("|") + ") )?";
const singular = (s) => s.toLowerCase().replace(/ies$/, "y").replace(/s$/, "");
const fail = (message) => {
  throw Object.assign(Error(message), { code: "FILES" });
};
const part = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()-]{0,89}$/u;
const good = (s) => part.test(s) && !/[ .]$/.test(s) && !s.includes("..");
// Always inside Work, given as "Work/x", "~/Work/x" or "x".
function inside(name) {
  const rel = name
    .trim()
    .replace(/^["“'](.+)["”']$/, "$1")
    .replace(/^(?:my |the )/i, "")
    .replace(/^(?:~\/)?Work(?:\/|$)/i, "")
    .replace(/ (?:folder|directory)$/i, "")
    .replace(/\/$/, "");
  const parts = rel ? rel.split("/") : [];
  return parts.length <= 6 && parts.every(good) ? parts : null;
}
const place = "((?:~/)?Work(?:/[^,\"“”]{1,120}?)?)";
const text = "((?:~/)?(?:Work/)?[^,\"“”?]{1,120}?\\.(?:txt|md))";
const pdf = "((?:~/)?(?:Work/)?[^,\"“”?]{1,120}?\\.pdf)";
const the = "(?:(?:the|my|all|all the|all my|these|those) )?";
const things = "(?:files|everything|things|stuff|it all)";
const media = "(photos|pictures|images|videos|songs|documents|files)";
const rx = (...parts) => new RegExp("^" + parts.join("") + "$", "iu");
const sorts = [
  rx("(?:sort|tidy(?: up)?|clean up|organi[sz]e|arrange|group|split|move|put|file) (?:out )?", the, count,
    "(?:", things, " )?(?:(?:in|from|inside) )?(?:the )?", place, "(?: folder)? (?:in)?to (.{3,160})"),
  rx("(?:sort|tidy(?: up)?|clean up|organi[sz]e|arrange|group|split) (?:out )?", the, count,
    "(?:", things, " )?(?:(?:in|from|inside) )?(?:the )?", place, "(?: folder)? by (?:file )?(?:type|kind)"),
];
const run1 = "([\\p{L}\\p{N}][\\p{L}\\p{N} _-]{0,40}?)([ _-]?)1 (?:to|through|thru|up to|-|–) (?:\\4\\5)?(\\d{1,3})";
const rename = rx(
  "(?:rename|number|call|name|give) ", the, count, media, " (?:in|inside|from) (?:the )?", place,
  "(?: folder)?(?: (?:to|as|the names|names))? ", run1,
  "(?:(?:,| and|,? but)? ?(?:and )?keep(?:ing)?(?: (?:the|their))?(?: (?:file|original|same))? (?:extensions?|types?))?");
const copies = [
  rx("(?:find|get|copy|take|read|grab|look up|pull) (?:the )?([\\p{L} ]{3,40}?) (?:in|from|out of|on) ", text,
    ",? (?:and|then|and then) (?:write|save|put|copy|store) (?:it|that) (?:to|in|into|as) (?:a (?:new )?file (?:called|named) )?", text),
  rx("(?:write|save|put|copy|store) (?:the )?([\\p{L} ]{3,40}?) (?:in|from|on) ", text,
    " (?:to|in|into) (?:a (?:new )?file (?:called|named) )?", text),
  rx("what(?:'s|’s| is) (?:the )?([\\p{L} ]{3,40}?) (?:in|on|from) ", text,
    "[?.,]? (?:and |then |and then )?(?:write|save|put|copy|store) (?:it|that) (?:to|in|into) (?:a (?:new )?file (?:called|named) )?", text),
];
const sheet = "(?:a |an )?(?:new )?(?:spreadsheet|csv|sheet)(?: file)?(?: in " + place + ")?";
const tables = [
  rx("(?:copy|put|turn|convert|export|extract|save|change|make|pull|get) (?:the )?table (?:(?:in|from|inside|out of) )?", pdf, " (?:in)?to ", sheet),
  rx("(?:copy|put|turn|convert|export|extract|save|change|make|pull|get) (?:the )?table (?:(?:in|from|inside|out of) )?", pdf, " as ", sheet),
  rx("(?:make|create|build) ", "(?:a |an )?(?:new )?(?:spreadsheet|csv|sheet)(?: file)? (?:from|out of|with|of) (?:the )?table (?:in|from|inside) ", pdf),
];
// One file, named with its place in Work.
const leaf = "(?:(?! (?:to|and|into) )[^/,\"“”?]){1,90}\\.[a-z\\d]{1,8}";
const one = "(?:(?:the|my) )?(?:file )?(?:(?:~/)?Work/((?:(?:(?! (?:to|and|into) )[^,\"“”?]){1,120}/)?" + leaf + ")|(" + leaf + ") (?:in|from|inside) (?:my |the )?(?:~/)?Work(?: folder)?)";
const near = "(?: (?:in|inside) (?:my |the )?(?:~/)?Work(?: folder)?)?";
const singles = [
  ["name", rx("(?:rename|call) ", one, " (?:to |as |into )?([^,\"“”?/]{1,90}?)", near)],
  ["bin", rx("(?:delete|remove|trash|bin|throw (?:away|out)|get rid of|(?:move|put) (?=.* (?:in)?to (?:the )?(?:trash|bin)$)) ?", one, "(?: (?:in)?to (?:the )?(?:trash|bin))?")],
  ["move", rx("(?:move|put) ", one, " (?:in)?to (?:the )?([^,\"“”?]{1,120}?)", near)],
  // "Move old.md to archive.md in Work": the place comes last.
  ["name", rx("(?:rename|move) (?:the )?(?:file )?()(", leaf, ") (?:to|as) (", leaf, ") (?:in|inside) (?:my |the )?(?:~/)?Work(?: folder)?")],
];
function single(q) {
  for (const [how, r] of singles) {
    const m = r.exec(q);
    if (m) return { kind: "one", how, from: m[1] || m[2], ...(m[3] && { to: m[3] }) };
  }
}
// "folders for invoices, photos and notes" names three folders.
function folderNames(s) {
  const names = s
    .replace(/^(?:(?:the |new |separate |three |two |four |five )*folders? (?:called |named |for )?:? ?)/i, "")
    .replace(/ (?:sub)?(?:folders?|folers?|foldres?)$/i, "")
    .split(/,? and |, /)
    .map((n) => n.trim());
  return names.length >= 2 && names.length <= 10 && names.every(good) ? names : null;
}
const first = (list, q) => {
  for (const r of list) {
    const m = r.exec(q);
    if (m) return m;
  }
};
function parse(input) {
  if (typeof input !== "string" || input.length > 400 || /[\p{C}]/u.test(input)) return;
  const q = input
    .trim()
    .replace(/^(?:(?:can|could|will|would) you )?(?:please )?/i, "")
    // Courtesy is not part of the last folder or file name.
    .replace(/[.!?]+$/, "")
    .replace(/(?:,? (?:please|pls|plz|thanks|thank you|thx|ta|cheers))+$/i, "")
    .replace(/[.!?,]+$/, "");
  let m = single(q);
  if (m) return m;
  m = sorts[1].exec(q);
  if (m) return { kind: "sort", count: amount(m[1]), dir: m[2] };
  if ((m = sorts[0].exec(q))) {
    const folders = folderNames(m[3]);
    return folders ? { kind: "sort", count: amount(m[1]), dir: m[2], folders } : undefined;
  }
  if ((m = rename.exec(q)))
    return {
      kind: "rename", count: amount(m[1]), what: m[2].toLowerCase(), dir: m[3],
      base: m[4] + m[5], last: Number(m[6]),
    };
  if ((m = first(copies, q))) return { kind: "copy", label: m[1], from: m[2], to: m[3] };
  if ((m = first(tables, q))) return { kind: "table", from: m[1], to: m[2] };
}

class FileJobs {
  constructor({ root = path.join(os.homedir(), "Work"), trash = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local/share"), "Trash"), exec = run } = {}) {
    Object.assign(this, { root, trash, exec, plans: new WeakMap(), last: null });
  }
  // Every folder on the way is a real folder of this user, never a link.
  #dir(parts) {
    let dir = this.root;
    for (const name of ["", ...parts]) {
      dir = path.join(dir, name);
      const st = fs.lstatSync(dir, { throwIfNoEntry: false });
      if (!st?.isDirectory() || st.uid !== process.getuid())
        fail("I couldn’t find that folder in Work.");
    }
    return dir;
  }
  #file(file) {
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    return st?.isFile() && st.uid === process.getuid() && st.nlink === 1 ? st : null;
  }
  #list(dir) {
    const all = fs
      .readdirSync(dir)
      .filter((n) => good(n) && this.#file(path.join(dir, n)))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    if (all.length > most) fail("That folder has more than " + most + " files.");
    return all;
  }
  async preview(job, signal) {
    signal?.throwIfAborted();
    const plan = await this["_" + job.kind](job, signal);
    signal?.throwIfAborted();
    // Everything that will change has to fit on the card.
    if (plan.text.length > 3900) fail("That is too much to show at once. Try a smaller folder.");
    const card = Object.freeze({ label: plan.label, text: plan.text });
    this.plans.set(card, plan);
    return card;
  }
  _sort({ dir, folders, count: wanted }) {
    const byKind = !folders;
    folders ??= Object.values(typeFolders);
    const parts = inside(dir) ?? fail("Name a folder inside Work.");
    const at = this.#dir(parts);
    const files = this.#list(at);
    const moves = [], unsure = [];
    for (const name of files) {
      const words = new Set(path.parse(name).name.split(/[^\p{L}]+/u).map(singular));
      const ext = path.extname(name).slice(1).toLowerCase();
      const byName = byKind ? [] : folders.filter((f) => words.has(singular(f)));
      const byType = folders.filter((f) =>
        kinds[names[singular(f)]]?.split(" ").includes(ext));
      const hits = byName.length ? byName : byType;
      if (hits.length === 1) moves.push([name, path.join(hits[0], name)]);
      else unsure.push(name);
    }
    if (!moves.length) fail("I couldn’t tell from the names or types which file goes where.");
    return this.#moves(at, parts, moves,
      this.#counted(wanted, files.length) +
        folders
          .map((f) => [f, moves.filter(([, to]) => path.dirname(to) === f)])
          .filter(([, m]) => m.length)
          .map(([f, m]) => f + " · " + m.map(([n]) => n).join(", "))
          .join("\n") +
        (unsure.length ? "\n\nNot sure, so left where they are · " + unsure.join(", ") : ""),
      "Move " + moves.length + " files");
  }
  #counted(wanted, found) {
    return wanted !== undefined && wanted !== found
      ? "You said " + wanted + ", but I found " + found + ".\n\n"
      : "";
  }
  // Without a last number, every matching file gets one.
  _rename({ dir, what, base, first = 1, digits = 1, last, count: wanted }) {
    const parts = inside(dir) ?? fail("Name a folder inside Work.");
    const at = this.#dir(parts);
    const types = kinds[names[singular(what)]]?.split(" ");
    const files = this.#list(at).filter(
      (n) => !types || types.includes(path.extname(n).slice(1).toLowerCase()));
    if (!files.length) fail("I found no " + what + " there.");
    if (last !== undefined && files.length !== last - first + 1)
      fail("I found " + files.length + " " + what + ", but you gave " + (last - first + 1) + " numbers. Nothing changed.");
    const moves = files
      .map((n, i) => [n, base + String(first + i).padStart(digits, "0") + path.extname(n)])
      .filter(([a, b]) => a !== b);
    if (!moves.length) fail("They already have those names.");
    return this.#moves(at, parts, moves,
      this.#counted(wanted, files.length) + moves.map(([a, b]) => a + " → " + b).join("\n"),
      "Rename " + moves.length + " files");
  }
  // One file gets another name or place, or goes to the trash.
  _one({ how, from, to }) {
    const parts = inside(from) ?? fail("Name a file inside Work.");
    const name = parts.at(-1), folder = parts.slice(0, -1);
    const at = this.#dir(folder);
    if (!this.#file(path.join(at, name))) fail("I couldn’t find “" + name + "” in Work" + (folder.length ? "/" + folder.join("/") : "") + ".");
    if (how === "bin") return this.#bin(at, parts);
    const ends = path.extname(name);
    let target = to.trim().replace(/^["“'](.+)["”']$/, "$1");
    if (how === "name") {
      if (!/\.[a-z\d]{1,8}$/i.test(target)) target += ends;
      return this.#moves(at, folder, [[name, target]], name + " → " + target, "Rename the file");
    }
    // To a folder, or to a name of its own.
    const rel = inside(target) ?? fail("Name a folder inside Work.");
    if (path.extname(target).toLowerCase() !== ends.toLowerCase() || !ends) rel.push(name);
    return this.#moves(this.root, [], [[parts.join("/"), rel.join("/")]], parts.join("/") + " → " + rel.join("/"), "Move the file");
  }
  #bin(at, parts) {
    const name = parts.at(-1), file = path.join(at, name);
    const id = () => {
      const st = this.#file(file);
      return st && [st.dev, st.ino, st.size, st.mtimeMs].join();
    };
    const seen = id();
    return {
      label: "Move to trash",
      text: "Move Work/" + parts.join("/") + " to the trash?",
      apply: () => {
        if (id() !== seen) fail("“" + name + "” changed meanwhile. Nothing changed.");
        for (const d of ["files", "info"]) fs.mkdirSync(path.join(this.trash, d), { recursive: true, mode: 0o700 });
        const { name: bare, ext } = path.parse(name);
        for (let n = 1; ; n++) {
          const as = n === 1 ? name : bare + "." + n + ext;
          const info = path.join(this.trash, "info", as + ".trashinfo"), there = path.join(this.trash, "files", as);
          const now = new Date(), when = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
          try {
            if (fs.existsSync(there)) continue;
            fs.writeFileSync(info, "[Trash Info]\nPath=" + encodeURI(file) + "\nDeletionDate=" + when + "\n", { flag: "wx", mode: 0o600 });
          } catch (e) {
            if (e.code === "EEXIST" && n < 500) continue;
            throw e;
          }
          try {
            fs.linkSync(file, there);
            fs.unlinkSync(file);
          } catch (e) {
            fs.rmSync(info, { force: true });
            throw e;
          }
          this.last = () => {
            fs.linkSync(there, file);
            fs.unlinkSync(there);
            fs.rmSync(info, { force: true });
          };
          return "Moved Work/" + parts.join("/") + " to the trash.";
        }
      },
    };
  }
  #moves(at, parts, moves, text, label) {
    const targets = moves.map(([, to]) => to.toLowerCase());
    if (new Set(targets).size !== targets.length) fail("Two files would get the same name.");
    for (const [, to] of moves) {
      if (!to.split(path.sep).every(good)) fail("One of the new names can’t be used.");
      if (fs.lstatSync(path.join(at, to), { throwIfNoEntry: false }))
        fail("“" + to + "” already exists. Nothing changed.");
      const folder = path.dirname(to);
      const st = folder !== "." && fs.lstatSync(path.join(at, folder), { throwIfNoEntry: false });
      if (st && !st.isDirectory()) fail("“" + folder + "” isn’t a folder.");
    }
    const id = (name) => {
      const st = this.#file(path.join(at, name));
      return [st.dev, st.ino, st.size, st.mtimeMs].join();
    };
    const seen = moves.map(([from]) => id(from));
    return {
      label,
      text: "In Work/" + parts.join("/") + "\n\n" + text,
      apply: () => {
        this.#dir(parts);
        moves.forEach(([from], i) => {
          if (!this.#file(path.join(at, from)) || id(from) !== seen[i])
            fail("“" + from + "” changed since I showed you the list. Nothing changed.");
        });
        const made = [], done = [];
        const back = () => {
          for (const [from, to] of done.splice(0).reverse()) this.#move(at, to, from);
          for (const dir of made.splice(0).reverse()) {
            try {
              fs.rmdirSync(dir); // Only works while it is empty.
            } catch {}
          }
        };
        try {
          for (const [from, to] of moves) {
            const folder = path.dirname(path.join(at, to));
            if (!fs.lstatSync(folder, { throwIfNoEntry: false })) {
              fs.mkdirSync(folder, { mode: 0o700 });
              made.push(folder);
            }
            if (!fs.lstatSync(folder).isDirectory()) fail("A folder changed.");
            this.#move(at, from, to);
            done.push([from, to]);
          }
          if (!moves.every(([from, to]) =>
            this.#file(path.join(at, to)) && !fs.existsSync(path.join(at, from))))
            fail("I couldn’t verify the result.");
        } catch (error) {
          back();
          throw error;
        }
        this.last = back;
        if (moves.length === 1) return (/^Rename/.test(label) ? "Renamed " : "Moved ") + moves[0][0] + " to " + moves[0][1] + " in Work" + (parts.length ? "/" + parts.join("/") : "") + ".";
        return label.replace(/^Move/, "Moved").replace(/^Rename/, "Renamed") + " in Work/" + parts.join("/") + " and checked them.";
      },
    };
  }
  // Creating the new name fails if it exists. A plain rename would replace it.
  #move(at, from, to) {
    fs.linkSync(path.join(at, from), path.join(at, to));
    fs.unlinkSync(path.join(at, from));
  }
  _copy({ label, from, to }) {
    const parts = inside(from) ?? fail("Name a text file inside Work.");
    const file = path.join(this.#dir(parts.slice(0, -1)), parts.at(-1));
    if (!(this.#file(file)?.size <= 65536)) fail("I couldn’t read that file.");
    // The last word names the line, such as "total" in "invoice total".
    const word = label.trim().split(/\s+/).at(-1);
    const lines = fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim());
    const line = new RegExp("^(?:[\\p{L}]+ ){0,2}" + word + "\\b[^\\d]{0,40}?([$€£]? ?\\d[\\d.,]*)$", "iu");
    const hits = lines.map((l) => [l, line.exec(l)?.[1]]).filter(([, v]) => v);
    if (hits.length !== 1)
      fail(hits.length
        ? "I found " + hits.length + " possible lines · " + hits.map(([l]) => l).join(" · ").slice(0, 300) + ". Which one?"
        : "I couldn’t find one line for “" + label + "” with an amount.");
    const [[source, value]] = hits;
    return this.#create([...inside(to) ?? fail("Choose a plain file name.")], value.trim() + "\n",
      "From Work/" + parts.join("/") + "\n" + source.replace(/\s+/g, " ") + "\n\nWrite " + value.trim() + " to ");
  }
  async _table({ from, to, file: named }, signal) {
    const parts = inside(from) ?? fail("Name a PDF inside Work.");
    const folder = to ? inside(to) ?? fail("Name a folder inside Work.") : parts.slice(0, -1);
    const file = path.join(this.#dir(parts.slice(0, -1)), parts.at(-1));
    if (!(this.#file(file)?.size <= 20e6)) fail("I couldn’t read that PDF.");
    let text;
    try {
      ({ stdout: text } = await this.exec("/usr/bin/pdftotext", ["-layout", "-l", "20", file, "-"], {
        signal, timeout: 8000, maxBuffer: 1e6, env: { LANG: "C.UTF-8" },
      }));
    } catch {
      signal?.throwIfAborted();
      fail("I couldn’t read text from that PDF.");
    }
    // Rows are runs of lines with the same number of columns, set apart by
    // wide gaps. More than one table is left to the person.
    const tables = [];
    let width = 0;
    for (const l of text.split(/\r?\n|\f/)) {
      if (!l.trim()) continue;
      const cells = l.trim().split(/\s{2,}|\t/);
      if (cells.length < 2) width = 0;
      else if (cells.length === width) tables.at(-1).push(cells);
      else {
        width = cells.length;
        tables.push([cells]);
      }
    }
    const real = tables.filter((t) => t.length > 1);
    if (real.length !== 1 || tables.length !== 1 || real[0].length > 500)
      fail("I couldn’t find one clear table in that PDF.");
    const cell = (s) => {
      // A leading sign can make a spreadsheet run the cell as a formula.
      const safe = /^[=+@]|^-(?![\d.,]+$)/.test(s) ? "'" + s : s;
      return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
    };
    const rows = real[0];
    const sample = rows.slice(0, 12).map((r) => r.join(" | ")).join("\n");
    const target = named
      ? inside(named.replace(/\.(?:csv|xlsx?|ods)$/i, "") + ".csv") ?? fail("Choose a plain file name.")
      : [...folder, path.parse(parts.at(-1)).name + ".csv"];
    return this.#create(target,
      rows.map((r) => r.map(cell).join(",")).join("\n") + "\n",
      "From Work/" + parts.join("/") + " · " + rows.length + " rows, " + rows[0].length + " columns\n\n" +
        sample + (rows.length > 12 ? "\n…" : "") + "\n\nCreate ");
  }
  #create(parts, body, text) {
    if (!parts.length) fail("Choose a file name.");
    const check = () => {
      const file = path.join(this.#dir(parts.slice(0, -1)), parts.at(-1));
      if (fs.lstatSync(file, { throwIfNoEntry: false }))
        fail("Work/" + parts.join("/") + " already exists. Nothing changed.");
      return file;
    };
    check();
    return {
      label: "Create file",
      text: text + "Work/" + parts.join("/") + "?",
      apply: () => {
        const file = check();
        fs.writeFileSync(file, body, { flag: "wx", mode: 0o600 });
        if (fs.readFileSync(file, "utf8") !== body) fail("I couldn’t verify the new file.");
        const st = this.#file(file);
        this.last = () => {
          const now = this.#file(file);
          if (now?.ino !== st.ino || fs.readFileSync(file, "utf8") !== body)
            fail("That file changed since, so I left it.");
          fs.unlinkSync(file);
        };
        return "Created Work/" + parts.join("/") + " and checked it.";
      },
    };
  }
  // The card from preview() works once.
  apply(card, signal) {
    signal?.throwIfAborted();
    const plan = this.plans.get(card) ?? fail("Review this change again.");
    this.plans.delete(card);
    return plan.apply();
  }
  undo(signal) {
    signal?.throwIfAborted();
    const back = this.last ?? fail("There is nothing to put back.");
    this.last = null;
    back();
    return "Put it back the way it was.";
  }
}
module.exports = { parse, FileJobs };
