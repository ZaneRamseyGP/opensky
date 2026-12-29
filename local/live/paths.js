"use strict";
// No browsing history. The operator supplies only independently verified
// controls, reviews the normalized path, and reviews every future navigation.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Memory } = require("./memory");
const limit = 12;
const maxBytes = 8192;
const labels = new Set([
  "home",
  "dashboard",
  "overview",
  "menu",
  "main menu",
  "navigation",
  "settings",
  "preferences",
  "general",
  "privacy",
  "privacy settings",
  "privacy controls",
  "privacy and security",
  "privacy & security",
  "appearance",
  "display",
  "themes",
  "accessibility",
  "language",
  "languages",
  "help",
  "help center",
  "support",
  "documentation",
  "docs",
  "guides",
  "getting started",
  "tutorials",
  "reference",
  "faq",
  "faqs",
  "frequently asked questions",
  "about",
  "about us",
  "shipping",
  "shipping information",
  "shipping policy",
  "returns",
  "returns policy",
  "return policy",
  "returns and refunds",
  "refund policy",
  "terms",
  "terms of service",
  "privacy policy",
  "resources",
  "more",
  "tools",
]);
function crumb(item) {
  if (
    !item ||
    typeof item.name !== "string" ||
    !labels.has(item.name.toLowerCase()) ||
    !["button", "link", "tab"].includes(item.role) ||
    item.hidden ||
    item.offscreen ||
    item.showing === false ||
    item.verified === false ||
    item.disabled ||
    item.editable ||
    item.visible === false ||
    item.enabled === false ||
    item.mailRow ||
    item.sensitive ||
    item.protected ||
    item.source === "ocr" ||
    ["value", "checked", "selection", "literal"].some((k) => k in item)
  )
    return null;
  if (
    item.box !== undefined &&
    (!Array.isArray(item.box) ||
      item.box.length !== 4 ||
      !Array.from(item.box).every(Number.isFinite) ||
      item.box[2] <= 0 ||
      item.box[3] <= 0)
  )
    return null;
  return { label: item.name, role: item.role };
}
function invalid() {
  return new Error(
    "Use a short browser path name and two to six simple navigation controls.",
  );
}
function nameOf(raw) {
  if (
    typeof raw !== "string" ||
    raw.length > 64 ||
    !/^[a-zA-Z0-9 -]+$/.test(raw)
  )
    throw invalid();
  const name = raw.trim().replace(/ +/g, " ");
  if (
    !/^[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+){0,3}$/.test(name) ||
    name.length > 32 ||
    /\b(?:and|then|or|instead|use|go|tap|check|visit|navigate|gmail|mail|emails?|inbox|outlook|contacts?|payment|buy|pay|reply|submit|approve|token|yes|no|cancel)\b/i.test(
      name.replace(/-/g, " "),
    )
  )
    throw invalid();
  // Known labels can also be names, including “Help Center”. For other
  // aliases apply the same command and sensitive-text checks as notes.
  if (labels.has(name.toLowerCase())) return name;
  try {
    Memory.validate(name);
  } catch {
    throw invalid();
  }
  return name;
}
function parsePath(input) {
  if (
    typeof input !== "string" ||
    input.length > 160 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(input)
  )
    return null;
  const q = input
    .trim()
    .replace(/^(?:(?:could|can|would) you )?(?:please )?/i, "")
    .replace(/[.!?]$/, "");
  if (/^(?:show|list)(?: me)? (?:the |my )?(?:saved )?browser paths$/i.test(q))
    return { kind: "paths" };
  if (/^clear (?:all )?(?:the |my )?saved browser paths$/i.test(q))
    return { kind: "clearPaths" };
  const save =
    /^(?:remember|save) (?:this|the current) (?:browser )?path as (.+)$/i.exec(
      q,
    );
  const use =
    /^(?:use|follow) (?:the |my )?saved (?:browser )?path (.+)$/i.exec(q);
  if (!save && !use) return null;
  try {
    return {
      kind: save ? "savePath" : "usePath",
      name: nameOf((save || use)[1]),
    };
  } catch {
    return null;
  }
}
function exact(o, keys) {
  return (
    !!o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).length === keys.length &&
    keys.every((k) => Object.hasOwn(o, k))
  );
}
function validate(record) {
  if (
    !exact(record, ["name", "items"]) ||
    !Array.isArray(record.items) ||
    record.items.length < 2 ||
    record.items.length > 6
  )
    throw invalid();
  const name = nameOf(record.name);
  const items = Array.from(record.items, (item) => {
    if (!exact(item, ["label", "role"])) throw invalid();
    const control = crumb({ name: item.label, role: item.role });
    if (!control) throw invalid();
    return control;
  });
  return { name, items };
}
function unavailable() {
  return new Error("Cannot access saved browser paths safely.");
}
function check(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  if (stat.uid !== process.getuid() || stat.mode & 0o022) throw unavailable();
  return stat;
}
class Paths {
  #file;
  constructor(
    file = path.join(
      os.homedir(),
      ".local/share/opensky-local/browser-paths.json",
    ),
  ) {
    this.#file = file;
  }
  // Memory stores preference strings only. Keep its private file safeguards
  // for the separate, strictly validated array of structured browser paths.
  #read() {
    try {
      const parent = check(path.dirname(this.#file));
      if (!parent) return [];
      if (!parent.isDirectory()) throw unavailable();
      const st = check(this.#file);
      if (!st) return [];
      if (
        !st.isFile() ||
        st.nlink !== 1 ||
        st.mode & 0o077 ||
        st.size > maxBytes
      )
        throw unavailable();
      const fd = fs.openSync(
        this.#file,
        fs.constants.O_RDONLY |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK,
      );
      try {
        const current = fs.fstatSync(fd);
        if (
          st.dev !== current.dev ||
          st.ino !== current.ino ||
          current.nlink !== 1 ||
          current.size !== st.size
        )
          throw unavailable();
        const buf = Buffer.alloc(maxBytes + 1);
        if (fs.readSync(fd, buf, 0, buf.length, 0) !== st.size)
          throw unavailable();
        const data = JSON.parse(buf.toString("utf8", 0, st.size));
        if (!Array.isArray(data) || data.length > limit) throw unavailable();
        const rows = data.map(validate);
        if (new Set(rows.map((x) => x.name.toLowerCase())).size !== rows.length)
          throw unavailable();
        return rows;
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      throw unavailable();
    }
  }
  list() {
    try {
      return this.#read();
    } catch {
      return [];
    }
  }
  #append(rows, entry) {
    if (rows.some((row) => row.name.toLowerCase() === entry.name.toLowerCase()))
      throw new Error("That path name is already in use.");
    if (rows.length >= limit)
      throw new Error("All 12 browser paths are in use.");
    return entry;
  }
  prepare(name, items) {
    return this.#append(this.#read(), validate({ name, items }));
  }
  save(record) {
    const rows = this.#read();
    const entry = this.#append(rows, validate(record));
    const dir = path.dirname(this.#file);
    const tmp = path.join(dir, ".paths-" + randomUUID() + ".tmp");
    let created = false;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (!check(dir)?.isDirectory()) throw unavailable();
      const data = JSON.stringify([...rows, entry]) + "\n";
      if (Buffer.byteLength(data) > maxBytes) throw unavailable();
      const fd = fs.openSync(tmp, "wx", 0o600);
      created = true;
      try {
        fs.writeFileSync(fd, data, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (JSON.stringify(this.#read()) !== JSON.stringify(rows))
        throw unavailable();
      fs.renameSync(tmp, this.#file);
      return entry;
    } catch {
      if (created)
        try {
          fs.unlinkSync(tmp);
        } catch {}
      throw unavailable();
    }
  }
  clear() {
    try {
      new Memory(this.#file).clear();
    } catch {
      throw unavailable();
    }
  }
}
module.exports = { Paths, parsePath, crumb };
