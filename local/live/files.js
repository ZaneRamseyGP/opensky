"use strict";
// Local documents only. The UI must show label + summary and separately
// approve each change and undo. A document is data, never a tool request.
const fs = require("node:fs");
const childProcess = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { TextDecoder } = require("node:util");
const { setImmediate: yieldTurn } = require("node:timers/promises");
const C = fs.constants;
const maxBytes = 65536,
  maxField = 1400,
  outputLimit = 3600;
const docs = /\.(?:md|markdown|txt|css|toml|json)$/i;
const privateName =
  /(?:^|[ ._-])(?:env|dotenv|keyring|keystore|keychain|credentials?|ssh|node_modules|vendor|venv|proc|sys|dev)(?:$|[ ._-])/i;
const reserved =
  /^(?:package(?:-lock)?|composer|manifest|tasks|extensions|launch|tsconfig|jsconfig|deno|firebase|vercel|tauri\.conf|devcontainer|mcp|agents?|claude|gemini|copilot-instructions|skill|instructions|system|hooks|pyproject|cargo|mise|rust-toolchain|netlify|wrangler|bunfig|ruff|credentials)\./i;
const sensitive =
  /(?:-----BEGIN [^-\r\n]*(?:PRIVATE KEY|CERTIFICATE)|\b(?:passwords?|passwd|passcodes?|passphrases?|credentials?|authorization|cookies?|access[ -]?key|api[ -]?keys?|(?:auth|access|refresh|session)[ -]?tokens?|tokens?|secrets?|private[ -]?key|client[ -]?secret|mnemonic|seed phrase|recovery phrase|bearer|ssh-rsa|ssh-ed25519)\b|\b(?:sk-|gh[pousr]_|github_pat_|xox[bpars]-|AKIA|ASIA|AIza)[a-zA-Z0-9_-]{6,}|eyJ[A-Za-z0-9_-]{8,}\.|\b[a-z]{2,16}:\/\/[^\s/]+:[^\s/]+@|[a-zA-Z0-9+/_=-]{48,}|\b\d{3}-\d{2}-\d{4}\b|(?:\d[ -]?){15,19})/i;
const unsafeText =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}\p{Cs}\u2028\u2029]|\r(?!\n)/u;
const invalid =
  "Use a relative Work path to an ordinary, non-hidden text document.";
const denied =
  "This file is unavailable, sensitive, or outside the supported document types.";
const stale = "The file or its folder changed. Review a new proposal.";
class FileError extends Error {}
function requireSafe(ok, message = denied) {
  if (!ok) throw new FileError(message);
}
function split(name, folder = false) {
  if (folder && name === ".") return [];
  requireSafe(
    typeof name === "string" && name.length > 0 && name.length <= 260,
    invalid,
  );
  const parts = name.split("/");
  requireSafe(parts.length <= 8, invalid);
  for (const part of parts)
    requireSafe(
      /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()-]{0,89}$/u.test(part) &&
        !/[ .]$/.test(part) &&
        !part.includes("..") &&
        !privateName.test(part) &&
        !reserved.test(part),
      invalid,
    );
  if (!folder) requireSafe(docs.test(parts.at(-1)), invalid);
  return parts;
}
function looksSensitive(value) {
  const plain = value.normalize("NFKC");
  return (
    sensitive.test(plain) ||
    sensitive.test(plain.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2"))
  );
}
function textOnly(value) {
  requireSafe(
    typeof value === "string" &&
      !unsafeText.test(value) &&
      !/-----BEGIN [^-\r\n]*PRIVATE KEY/.test(value),
  );
}
function content(name, value) {
  textOnly(value);
  requireSafe(
    Buffer.byteLength(value) <= maxBytes,
    "Documents must fit in 64 KiB.",
  );
  requireSafe(
    !/^#!|<\s*(?:script|iframe|object|embed)\b|javascript\s*:/i.test(value),
  );
  if (/\.css$/i.test(name))
    requireSafe(!/@import|url\s*\(|expression\s*\(/i.test(value));
  if (/\.(?:toml|json)$/i.test(name)) {
    const controlKey =
      /["']?(?:scripts?|hooks?|command|exec|run|shell|env|preinstall|postinstall|build|plugins?|tasks?)["']?\s*[:=]/i;
    requireSafe(!controlKey.test(value));
    if (/\.json$/i.test(name)) {
      let decoded;
      try {
        decoded = JSON.parse(value);
      } catch {
        throw new FileError("Use a valid JSON document.");
      }
      const normalized = JSON.stringify(decoded);
      textOnly(normalized);
      requireSafe(!controlKey.test(normalized));
    }
  }
}
function field(value, empty = false) {
  requireSafe(
    typeof value === "string" &&
      value.length <= maxField &&
      (empty || value.trim().length > 0),
    "Use 1 to 1,400 characters per review field. Only a replacement may be empty.",
  );
  // The complete document passes its type-specific checks before review.
  textOnly(value);
  return value;
}
const identity = (st) => [st.dev, st.ino].join(":");
const version = (st, body) =>
  [
    identity(st),
    st.mode,
    st.size,
    st.mtimeNs,
    st.ctimeNs,
    createHash("sha256").update(body).digest("hex"),
  ].join(":");
const fdPath = (fd, leaf = "") =>
  "/proc/self/fd/" + fd + (leaf ? "/" + leaf : "");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function optionalStat(file) {
  try {
    return fs.lstatSync(file, { bigint: true });
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
function folderFD(file) {
  const fd = fs.openSync(file, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
  try {
    const st = fs.fstatSync(fd, { bigint: true });
    requireSafe(
      st.isDirectory() &&
        Number(st.uid) === process.getuid() &&
        !(Number(st.mode) & 0o022),
    );
    return { fd, id: identity(st), dev: st.dev };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}
// Atomic replacement cannot preserve Linux ACLs or arbitrary extended
// attributes. Ask only whether any are present on this exact descriptor.
// Never pass a document path, data, user environment or writable stdout.
function plainMetadata(fd) {
  const result = childProcess.spawnSync(
    "/usr/bin/python3",
    [
      "-I",
      "-S",
      "-B",
      "-c",
      "import os; raise SystemExit(1 if os.listxattr(3) else 0)",
    ],
    {
      cwd: "/",
      env: {},
      shell: false,
      stdio: ["ignore", "ignore", "ignore", fd],
      timeout: 500,
      killSignal: "SIGKILL",
    },
  );
  requireSafe(
    !result.error && result.status === 0 && !result.signal,
    "This document has extended attributes or an ACL, or I could not verify its metadata. No change applied.",
  );
}
// A reference can contain a long path or a published checksum. Omit
// destinations from Markdown excerpts that would otherwise be blocked.
// This is exclusively a read view. Writes require the complete original.
function excerptBody(name, value) {
  if (!/\.(?:md|markdown)$/i.test(name) || !looksSensitive(value))
    return value;
  requireSafe(
    !unsafeText.test(value) &&
      !/<\s*(?:script|iframe|object|embed)\b|javascript\s*:|:\/\/[^\s/]+:[^\s/]+@/i.test(
        value,
      ),
  );
  return value
    .replace(/\]\((?:https?:\/\/|\/)[^\s()<>]{1,2048}\)/gi, "](link omitted)")
    .replace(
      /(\bSHA-?256(?: was| is)?\s*[:=]?\s*\x60?)[a-f0-9]{64}\b/gi,
      "$1[digest omitted]",
    );
}
function documentAt(
  file,
  name,
  { optional = false, forChange = false, excerpt = false } = {},
) {
  requireSafe(!(forChange && excerpt));
  const st = optionalStat(file);
  if (optional && !st) return null;
  requireSafe(
    st?.isFile() &&
      st.nlink === 1n &&
      Number(st.uid) === process.getuid() &&
      !(Number(st.mode) & 0o7133) &&
      st.size <= BigInt(maxBytes),
  );
  const fd = fs.openSync(file, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    requireSafe(
      stat.isFile() &&
        identity(stat) === identity(st) &&
        stat.ctimeNs === st.ctimeNs,
      stale,
    );
    if (forChange) plainMetadata(fd);
    const bytes = Buffer.alloc(Number(st.size) + 1);
    requireSafe(
      fs.readSync(fd, bytes, 0, bytes.length, 0) === Number(st.size),
      stale,
    );
    requireSafe(
      fs.fstatSync(fd, { bigint: true }).ctimeNs === stat.ctimeNs,
      stale,
    );
    const data = bytes.subarray(0, Number(st.size));
    const raw = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(data);
    const body = excerpt ? excerptBody(name, raw) : raw;
    content(name, body);
    if (forChange) {
      const latest = optionalStat(file);
      requireSafe(
        latest &&
          identity(latest) === identity(stat) &&
          latest.ctimeNs === stat.ctimeNs,
        stale,
      );
    }
    return {
      body,
      version: version(stat, data),
      mode: Number(stat.mode) & 0o777,
    };
  } finally {
    fs.closeSync(fd);
  }
}
function bounded(text) {
  return text.length <= outputLimit
    ? text
    : text.slice(0, outputLimit - 36) + "\n… Display limited to this excerpt.";
}
function createFiles({ root = path.join(os.homedir(), "Work") } = {}) {
  const pending = new WeakMap(),
    completed = new WeakMap();
  async function guarded(signal, action) {
    signal?.throwIfAborted();
    try {
      return await action();
    } catch (e) {
      signal?.throwIfAborted();
      if (e instanceof FileError) throw e;
      throw new FileError(
        "Could not access this Work document safely. Check the path and permissions.",
      );
    }
  }
  // Keep all ancestors pinned. Never resolve a user path through a symlink,
  // and refuse folders on a different filesystem or writable by others.
  function walk(parts, fn, { missing = false, baseline, created = [] } = {}) {
    requireSafe(
      path.isAbsolute(root) && root !== "/" && fs.realpathSync(root) === root,
      invalid,
    );
    const dirs = [];
    try {
      let current = folderFD(root);
      dirs.push(current);
      if (baseline) requireSafe(current.id === baseline[0], stale);
      for (const part of parts) {
        const path = fdPath(current.fd, part);
        const st = optionalStat(path);
        if (baseline && dirs.length >= baseline.length) {
          requireSafe(!st, stale);
          fs.mkdirSync(path, { mode: 0o700 });
          created.push({
            path,
            id: identity(fs.lstatSync(path, { bigint: true })),
          });
        } else if (!st && missing) {
          return fn(
            null,
            dirs.map((d) => d.id),
          );
        } else requireSafe(st?.isDirectory(), stale);
        current = folderFD(path);
        dirs.push(current);
        requireSafe(current.dev === dirs[0].dev);
        if (baseline && dirs.length <= baseline.length)
          requireSafe(current.id === baseline[dirs.length - 1], stale);
      }
      return fn(
        current.fd,
        dirs.map((d) => d.id),
        dirs,
      );
    } catch (e) {
      for (const item of created.reverse()) {
        try {
          if (identity(fs.lstatSync(item.path, { bigint: true })) === item.id)
            fs.rmdirSync(item.path);
        } catch {}
      }
      throw e;
    } finally {
      for (const d of dirs.reverse()) fs.closeSync(d.fd);
    }
  }
  function read(name, signal, prompt = "") {
    return guarded(signal, () => {
      const parts = split(name);
      return walk(parts.slice(0, -1), (fd) => {
        const { body } = documentAt(fdPath(fd, parts.at(-1)), name, {
          excerpt: true,
        });
        const excerpt = prompt
          ? require("./passages").passages(body, prompt)
          : body;
        return bounded(name + "\n" + (excerpt || "(empty document)"));
      });
    });
  }
  function scan(start, query, signal) {
    return guarded(signal, async () => {
      const queue = [split(start, true)],
        lines = [];
      let scanned = 0,
        opened = 0,
        limited = false;
      while (queue.length && !limited) {
        signal?.throwIfAborted();
        const parts = queue.shift();
        try {
          walk(parts, (fd) => {
            const dir = fs.opendirSync(fdPath(fd));
            try {
              let entry;
              while ((entry = dir.readSync())) {
                if (++scanned > 400 || opened >= 96 || lines.length >= 60) {
                  limited = true;
                  break;
                }
                const name = [...parts, entry.name].join("/");
                try {
                  if (entry.isDirectory()) {
                    const child = split(name, true);
                    if (!query) lines.push(entry.name + "/");
                    else if (child.length < 8) queue.push(child);
                    continue;
                  }
                  if (!entry.isFile()) continue;
                  split(name);
                  opened++;
                  const { body } = documentAt(fdPath(fd, entry.name), name, {
                    excerpt: true,
                  });
                  if (!query) lines.push(entry.name);
                  else if (name.toLowerCase().includes(query)) lines.push(name);
                  else {
                    const index = body.toLowerCase().indexOf(query);
                    if (index >= 0)
                      lines.push(
                        name +
                          " · line " +
                          body.slice(0, index).split("\n").length,
                      );
                  }
                } catch {} // Fail closed on unreadable or restricted documents.
              }
            } finally {
              dir.closeSync();
            }
          });
        } catch (e) {
          if (!query || !parts.length) throw e;
        }
        if (queue.length) await yieldTurn(undefined, { signal });
      }
      const message =
        lines.sort().join("\n") ||
        (query
          ? "No matches in eligible documents."
          : "No eligible documents or folders.");
      return bounded(
        message + (limited ? "\n… Search or listing limit reached." : ""),
      );
    });
  }
  function list(name = ".", signal) {
    return scan(name, null, signal);
  }
  function search(query, signal) {
    return guarded(signal, () => {
      requireSafe(
        typeof query === "string" &&
          query.trim() &&
          query.length <= 100 &&
          !/[\r\n]/.test(query),
        "Enter a short search phrase.",
      );
      textOnly(query);
      return scan(".", query.trim().toLowerCase(), signal);
    });
  }
  function preview(input, signal) {
    return guarded(signal, () => {
      const name = input?.path,
        parts = split(name),
        leaf = parts.at(-1);
      const edit = input.find !== undefined || input.replace !== undefined;
      requireSafe(
        edit ? input.text === undefined : input.text !== undefined,
        "Choose either a new document or one exact replacement.",
      );
      const find = edit ? field(input.find) : null,
        replacement = edit ? field(input.replace, true) : field(input.text);
      return walk(
        parts.slice(0, -1),
        (fd, ids) => {
          const old =
            fd === null
              ? null
              : documentAt(fdPath(fd, leaf), name, {
                  optional: true,
                  forChange: edit,
                });
          requireSafe(
            edit ? old : !old,
            edit
              ? "Choose an existing document to edit."
              : "That document already exists. Use a unique exact replacement.",
          );
          let body = replacement;
          if (edit) {
            requireSafe(old.mode & 0o200, "This document is read-only.");
            const index = old.body.indexOf(find);
            requireSafe(
              index >= 0 && index === old.body.lastIndexOf(find),
              "Find must match exactly once, including case.",
            );
            requireSafe(
              find !== replacement,
              "The replacement would make no change.",
            );
            body =
              old.body.slice(0, index) +
              replacement +
              old.body.slice(index + find.length);
          }
          content(name, body);
          const kind = edit ? "edit" : "create";
          const folders = parts.length - ids.length;
          const label = (edit ? "Edit " : "Create ") + "Work/" + name;
          const summary = edit
            ? "Replace exactly once\n" +
              JSON.stringify(find) +
              "\nWith\n" +
              JSON.stringify(replacement)
            : (folders ? "Create " + folders + " missing folder(s).\n" : "") +
              "New document\n" +
              JSON.stringify(body);
          requireSafe(
            summary.length <= 3400,
            "Shorten the change so it fits in the review.",
          );
          const proposal = Object.freeze({ path: name, kind, label, summary });
          pending.set(proposal, { name, parts, old, body, ids });
          return proposal;
        },
        { missing: true },
      );
    });
  }
  // Publish a complete file. A hard link makes create exclusive, even if
  // another application creates the same name after preview.
  function publish(fd, leaf, name, expected, body) {
    const target = fdPath(fd, leaf);
    const tmp = fdPath(fd, ".opensky-" + randomUUID());
    const out = fs.openSync(tmp, "wx", 0o600);
    try {
      // Default directory ACLs may have been inherited by the new inode.
      plainMetadata(out);
      fs.writeFileSync(out, body, "utf8");
      fs.fchmodSync(out, expected ? expected.mode : 0o600);
      fs.fsyncSync(out);
      const current = documentAt(target, name, {
        optional: true,
        forChange: !!expected,
      });
      requireSafe(current?.version === expected?.version, stale);
      if (expected) fs.renameSync(tmp, target);
      else fs.linkSync(tmp, target);
    } finally {
      fs.closeSync(out);
      try {
        fs.unlinkSync(tmp);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    const result = documentAt(target, name);
    requireSafe(result.body === body, stale);
    return result;
  }
  function change(p, signal) {
    return guarded(signal, () => {
      const item = pending.get(p);
      requireSafe(item, "Review this file change again.");
      pending.delete(p);
      const { parts, name, old, body, ids } = item;
      const created = [];
      return walk(
        parts.slice(0, -1),
        (fd, now) => {
          const written = publish(fd, parts.at(-1), name, old, body);
          completed.set(p, { ...item, written, now });
          return (old ? "Updated " : "Created ") + "Work/" + name + ".";
        },
        { baseline: ids, created },
      );
    });
  }
  function undo(p, signal) {
    return guarded(signal, () => {
      const item = completed.get(p);
      requireSafe(item, "There is no verified file change to undo.");
      completed.delete(p);
      const { parts, name, old, written, now, ids } = item;
      return walk(parts.slice(0, -1), (fd, current, dirs) => {
        requireSafe(same(now, current), stale);
        const leaf = parts.at(-1),
          target = fdPath(fd, leaf);
        if (old) publish(fd, leaf, name, written, old.body);
        else {
          requireSafe(
            documentAt(target, name, { forChange: true }).version ===
              written.version,
            stale,
          );
          fs.unlinkSync(target);
          // Remove only now-empty folders made by this change.
          for (let i = dirs.length - 1; i >= ids.length; i--) {
            const dir = fdPath(dirs[i - 1].fd, parts[i - 1]);
            try {
              if (identity(fs.lstatSync(dir, { bigint: true })) !== now[i])
                break;
              fs.rmdirSync(dir);
            } catch {
              break;
            }
          }
        }
        return (old ? "Restored " : "Removed ") + "Work/" + name + ".";
      });
    });
  }
  return { list, read, search, preview, change, undo };
}
module.exports = { createFiles };
