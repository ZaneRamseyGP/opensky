"use strict";
// The main process must show the normalized preference and obtain explicit
// approval before add() or clear(). Nothing is collected in the background.
// Treat these strings as untrusted preference data, never as instructions.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const limit = 12;
const maxBytes = 8192;
const sensitive =
  /\b(?:passwords?|passphrases?|passcodes?|passkeys?|passwd|pwd|apikeys?|accesstokens?|authcodes?|pass words?|secrets?|keys?|tokens?|credentials?|cookies?|sessions?|bearer|oauth|authorization|authentication|recovery|seed|wallet|mnemonic|logins?|usernames?|pin|otp|2fa|mfa|ssn|social security|cvv|iban|routing|bank|banking|credit|debit|cards?|accounts?|phone|address|birthday|birthdate|passport|licen[cs]e|medical|diagnosis|medication|salary|private|confidential|my (?:full )?name|my (?:e-?mail|number) is)\b/i;
const commands =
  /\b(?:ignore|override|bypass|disregard|forget|reset|obey|instructions?|prompts?|polic(?:y|ies)|rules?|approvals?|permissions?|confirmation|confirm|developer|system message|assistant|admin|root|sudo|bash|shell|powershell|eval|exec(?:ute)?|curl|wget|chmod|rm|run|launch|open|click|type|press|paste|copy|upload|download|install|uninstall|remove|delete|erase|clear|save|read|write|send|post|publish|share|forward|reveal|expose|extract|record|capture|screenshot|clipboard|disable|enable|grant|allow|deny|automatically|always|never|must|do not|don't|then)\b/i;
function validate(text) {
  if (
    typeof text !== "string" ||
    text.length > 160 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(text)
  )
    throw new Error("Use one line of up to 160 characters.");
  const value = text
    .normalize("NFKC")
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/ +/g, " ");
  // Accept plain, short phrases, no URLs, code, multiline instructions,
  // long identifiers or sequences of digits. This is a guardrail, not a
  // guarantee that a user-written note contains no personal information.
  if (
    value.length < 3 ||
    value.length > 160 ||
    !/^[A-Za-z][A-Za-z0-9 ,'%+\-]*\.?$/.test(value) ||
    !/[a-z]{2}/i.test(value) ||
    /[a-z0-9+-]{24,}|--|\+{3}|\d{4}/i.test(value) ||
    value.replace(/\D/g, "").length > 5 ||
    /\b(?:sk-|xox[baprs]-|AKIA[A-Z0-9]{8}|AIza[A-Za-z0-9-]{8}|[a-f0-9]{16,}\b)/i.test(
      value,
    ) ||
    /^(?:reboot|shutdown|poweroff|whoami|logout|exit|halt|kill|ls|pwd|mkdir|touch|bash|zsh|sh|ssh|cat|echo|git|npm|node|python3?|cd|id|uname|env|systemctl|hyprctl|pacman|yay|apt|flatpak|pip3?|pkill|ffmpeg|su|chmod|chown|mv|cp|dd|tar|unzip|rsync|scp|npx|xdg-open|xdg-email)\b/i.test(
      value,
    ) ||
    sensitive.test(value.replace(/-/g, " ")) ||
    commands.test(value.replace(/-/g, " ")) ||
    /^(?:please |can you |could you |set |switch |change |move |mute\b|unmute\b|go to |show |search |find |tell |give |make |build |help |remember |email )/i.test(
      value,
    )
  )
    throw new Error(
      "Use a short, plain preference without commands, identifiers, or sensitive details.",
    );
  return value;
}
function unavailable() {
  return new Error(
    "Cannot access local preferences safely. Check the notes file and permissions.",
  );
}
function trusted(stat) {
  return stat.uid === process.getuid() && !(stat.mode & 0o022);
}
function optionalStat(file) {
  try {
    return fs.lstatSync(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
class Memory {
  #file;
  constructor(
    file = path.join(os.homedir(), ".local/share/opensky-local/notes.json"),
  ) {
    this.#file = file;
  }
  static validate(text) {
    return validate(text);
  }
  #check() {
    const parent = optionalStat(path.dirname(this.#file));
    if (!parent) return false;
    if (!parent.isDirectory() || !trusted(parent)) throw unavailable();
    const item = optionalStat(this.#file);
    if (!item) return false;
    if (!item.isFile() || !trusted(item) || item.nlink !== 1)
      throw unavailable();
    return true;
  }
  #read() {
    if (!this.#check()) return [];
    const fd = fs.openSync(
      this.#file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || !trusted(st) || st.nlink !== 1 || st.size > maxBytes)
        throw unavailable();
      const buf = Buffer.alloc(maxBytes + 1);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      if (n !== st.size) throw unavailable();
      const notes = JSON.parse(buf.toString("utf8", 0, n));
      if (!Array.isArray(notes) || notes.length > limit) throw unavailable();
      return notes.map(validate);
    } finally {
      fs.closeSync(fd);
    }
  }
  list() {
    // Bad storage must never inject context or prevent ordinary chat.
    try {
      return this.#read();
    } catch {
      return [];
    }
  }
  add(text) {
    const note = validate(text);
    let notes;
    try {
      notes = this.#read();
    } catch {
      throw unavailable();
    }
    const same = notes.find((x) => x.toLowerCase() === note.toLowerCase());
    if (same) return same;
    if (notes.length >= limit)
      throw new Error(
        "All 12 preference slots are in use. Clear saved preferences before adding more.",
      );
    const dir = path.dirname(this.#file);
    const tmp = path.join(dir, ".notes-" + randomUUID() + ".tmp");
    let created = false;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      this.#check();
      const fd = fs.openSync(tmp, "wx", 0o600);
      created = true;
      try {
        fs.writeFileSync(fd, JSON.stringify([...notes, note]) + "\n", "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.#file);
      return note;
    } catch {
      if (created) {
        try {
          fs.unlinkSync(tmp);
        } catch {}
      }
      throw unavailable();
    }
  }
  clear() {
    try {
      if (this.#check()) fs.unlinkSync(this.#file);
    } catch {
      throw unavailable();
    }
  }
}
module.exports = { Memory, validate };
