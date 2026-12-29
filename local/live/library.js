"use strict";
// Read the local instructions by topic. Never expand paths supplied by a
// user, the screen or a model. Reading a skill doesn't run any of its code.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const run = require("node:util").promisify(
  require("node:child_process").execFile,
);
const allowed = /^[\w.-]{1,82}$/;
const word = (s) =>
  [
    ...new Set(
      (s.toLowerCase().match(/[a-z0-9]{2,}/g) || [])
        .filter(
          (w) =>
            !/^(can|could|will|would|you|do|did|how|for|have|what|the|does|my|your|in|so|of|an|with|on|to|please|this|that|they|is|and|me|where|are|from|want|use|it|should|working|here|about|help|need|make|using|was|as|at|like)$/.test(
              w,
            ),
        )
        .map((w) => w.replace(/(?<!s)s$/, "")),
    ),
  ].slice(0, 40);
const topics = {
  apps: "app software browser install default chrome chromium email gmail mail files launcher editor terminal",
  shell:
    "shell bar widget panel dock clock idle screensaver notification tray time desktop",
  hyprland:
    "window focus workspace keybind keybinding shortcut monitor display keyboard touchpad mouse hyprland",
  system:
    "audio volume battery wifi bluetooth power language brightness fingerprint authentication system",
  theming:
    "theme background wallpaper font color icon appearance design dark light",
  capture: "screenshot capture webcam record screen video ocr",
  hooks: "hook",
};
const special = {
  "cua-driver": "desktop control accessibility computer use",
  "computer-use": "desktop control computer use",
  xlsx: "spreadsheet excel formula csv",
  docx: "word document",
  powerpoint: "deck presentation slide",
  playwright: "browser automation navigate website page web",
  "reverse-engineer-anything": "rea reverse engineer anything",
  "systematic-debugging": "problem broken debug diagnose troubleshoot",
  "omarchy/capture": "record recording screenshot capture ocr",
};
// Keep the exported tokenizer stable for the task router. Only the library
// distinguishes topic words from verbs that describe what to do with them.
function queryTerms(query) {
  const all = word(query);
  const verbs = all.filter((k) =>
    /^(show|change|set|enable|disable|add|find|check|get|see|list|run|open|put|switch|install|remove|restart|launch|next|current|apply|choose|pick|select)$/.test(
      k,
    ),
  );
  const keys = all.filter(
    (k) =>
      !verbs.includes(k) &&
      !/^(omarchy|linux|mac|command|work|user|different|difference|between|because|manager|currently|look|able|why|while|keep|keeping|already|report|missing|google)$/.test(
        k,
      ),
  );
  const has = (...terms) => terms.some((k) => keys.includes(k));
  const browser = has("chrome", "chromium", "browser", "firefox", "brave");
  const wallpaper =
    has("wallpaper", "background", "backdrop", "bg") &&
    !has("bar", "widget", "terminal");
  const bindings = has("hotkey", "keybind", "keybinding", "shortcut");
  const aliases = new Set(keys);
  if (browser && has("chrome", "chromium")) {
    aliases.delete("agent");
    aliases.delete("desktop");
  }
  if (has("audio", "microphone", "speaker", "volume"))
    aliases.delete("default");
  if (wallpaper) ["background", "bg"].forEach((k) => aliases.add(k));
  if (browser) aliases.add("browser");
  if (bindings) aliases.add("keybinding");
  if (has("widget")) aliases.add("bar");
  if (has("volume", "sound", "speaker", "microphone")) aliases.add("audio");
  if (has("battery")) aliases.add("power");
  return {
    keys,
    verbs,
    aliases: [...aliases],
    browser,
    wallpaper,
    bindings,
    has,
  };
}

// Ordering hints only. Every route, argument and example must still come
// from the installed catalog. Missing or hidden entries cannot be invented.
function preferredRoutes({ keys, verbs, browser, wallpaper, bindings, has }) {
  if (browser && has("default") && !has("audio", "editor", "terminal", "agent"))
    return ["default browser"];
  if (wallpaper && !bindings) {
    if (verbs.includes("next"))
      return ["theme bg next", "theme bg-switcher", "theme bg set"];
    if (verbs.includes("current") || has("active")) return ["theme bg current"];
    if (verbs.includes("set") || has("image", "video"))
      return ["theme bg set", "theme bg-switcher", "theme bg next"];
    return [
      "theme bg-switcher",
      "theme bg next",
      "theme bg set",
      "theme bg current",
    ];
  }
  if (bindings && !has("tmux", "herdr")) return ["menu keybindings"];
  if (has("widget") && !has("plugin"))
    return ["bar", "plugin list", "plugin clone"];
  if (has("microphone", "input") && has("volume")) return [];
  if (has("volume") && !has("widget", "bar"))
    return ["audio output volume", "audio output sink"];
  if (has("software") && verbs.includes("install")) return ["install app"];
  if (has("theme") && keys.length === 1) {
    if (verbs.includes("set")) return ["theme set", "theme list"];
    if (verbs.some((v) => ["switch", "change", "choose", "pick"].includes(v)))
      return ["theme switcher", "theme set", "theme list"];
    if (verbs.includes("current")) return ["theme current"];
  }
  if (
    keys.length !== 1 ||
    verbs.some((v) => !["get", "show", "check", "list"].includes(v))
  )
    return null;
  switch (keys[0]) {
    case "battery":
      return ["notification battery", "powerprofiles list"];
    case "audio":
    case "sound":
      return ["audio output switch", "audio output volume", "audio input mute"];
    case "theme":
      return ["theme current", "theme list", "theme switcher"];
    case "browser":
      return ["default browser", "launch browser", "install browser"];
    default:
      return null;
  }
}
function safeRead(file, limit = 175000) {
  let fd;
  try {
    fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW,
    );
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) return "";
    return fs.readFileSync(fd, "utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
// Check each link before following it, including links in the skill roots.
// The final real path alone can hide a profile directory that is itself a
// symlink. Markdown files still use O_NOFOLLOW in safeRead.
function skillDirectory(folder) {
  let current = path.sep;
  const parts = path.resolve(folder).split(path.sep).reverse();
  let links = 0;
  try {
    while (parts.length) {
      const name = parts.pop();
      if (!name || name === ".") continue;
      if (name === "..") {
        current = path.dirname(current);
        continue;
      }
      if (name === ".hermes" || name === "hermes-agent") return null;
      const next = path.join(current, name);
      if (!fs.lstatSync(next).isSymbolicLink()) {
        current = next;
        continue;
      }
      if (++links > 40) return null;
      const target = fs.readlinkSync(next);
      if (path.isAbsolute(target)) current = path.sep;
      parts.push(...target.split(path.sep).reverse());
    }
    return current;
  } catch {
    return null;
  }
}
class Library {
  constructor(
    home = os.homedir(),
    extra = ["/usr/share/omarchy/default/agents/skills"],
  ) {
    this.roots = [
      ...[".agents/skills", ".codex/skills", ".cua-driver/skills"].map((k) =>
        path.join(home, k),
      ),
      ...extra,
    ];
    this.home = home;
  }
  index() {
    if (this.docs && Date.now() - this.loaded < 60000) return this.docs;
    const docs = new Map(),
      seen = new Set();
    const roots = this.roots.map(skillDirectory).filter(Boolean);
    const trusted = [...roots, "/opt/superwhisper/assets/agent-skill"];
    const track = (folder, level) => {
      if (level > 4 || seen.size >= 800 || docs.size >= 400) return;
      if (
        !folder ||
        seen.has(folder) ||
        !trusted.some(
          (base) => folder === base || folder.startsWith(base + "/"),
        )
      )
        return;
      seen.add(folder);
      const id = path.basename(folder).toLowerCase();
      if (level && allowed.test(id)) {
        const text = safeRead(path.join(folder, "SKILL.md"));
        if (text) {
          const key =
            folder === "/opt/superwhisper/assets/agent-skill"
              ? "superwhisper"
              : id;
          if (!docs.has(key))
            docs.set(key, { id: key, text, terms: key.replace(/[-_.]/g, " ") });
          if (id === "omarchy")
            for (const [topic, terms] of Object.entries(topics)) {
              const body = safeRead(path.join(folder, topic + ".md"));
              if (body)
                docs.set("omarchy/" + topic, {
                  id: "omarchy/" + topic,
                  text: body,
                  terms,
                });
            }
          return;
        }
      }
      let entries;
      try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
      } catch {
        return;
      }
      for (const dir of entries) {
        if (
          dir.name.startsWith(".") ||
          dir.name === "hermes-agent" ||
          !allowed.test(dir.name)
        )
          continue;
        const child = path.join(folder, dir.name);
        if (dir.isDirectory()) track(child, level + 1);
        else if (dir.isSymbolicLink()) track(skillDirectory(child), level + 1);
      }
    };
    for (const r of roots) track(r, 0);
    this.loaded = Date.now();
    return (this.docs = docs);
  }
  names() {
    return Array.from(this.index().keys()).sort();
  }
  search(query, limit = 3, excerpt = 1100) {
    const { aliases: keys, verbs } = queryTerms(query);
    if (verbs.includes("install")) keys.push("install");
    if (!keys.length) return [];
    const score = (s) => {
      const tokens = new Set(word(s));
      return keys.filter((k) => tokens.has(k)).length;
    };
    const results = [];
    for (const { id, text, terms } of this.index().values()) {
      const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
      const sections = body.split(/\n(?=##?#? )/);
      let match = "",
        best = -1;
      for (const section of sections) {
        const heading = section.split("\n", 1)[0];
        const hits = score(section.slice(0, 640));
        const points =
          score(heading) * (heading.startsWith("##") ? 5 : 1) +
          hits +
          (hits &&
          heading.startsWith("##") &&
          /\bomarchy (?!command)\w+/i.test(section)
            ? 2
            : 0);
        if (points > best) {
          best = points;
          match = section;
        }
      }
      const points =
        score(terms) * (id.startsWith("omarchy/") ? 15 : 8) +
        score(id) * 5 +
        score(text.slice(0, 350)) +
        Math.min(6, best) +
        score(Object.hasOwn(special, id) ? special[id] : "") * 9;
      if (points < 7) continue;
      results.push({
        id,
        points,
        excerpt: match.replace(/\s+/g, " ").trim().slice(0, excerpt),
      });
    }
    return results
      .sort((a, b) => b.points - a.points || a.id.localeCompare(b.id))
      .slice(0, limit);
  }
  // The installed command center supplies route names, arguments and help.
  // None of these strings are passed back to the shell for execution.
  async commands() {
    if (this.commandsAt && Date.now() - this.commandsAt < 180000)
      return this.table;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        const { stdout } = await run(
          "/usr/bin/omarchy",
          ["commands", "--json"],
          {
            timeout: 3500,
            maxBuffer: 2 * 1024 * 1024,
            env: {
              PATH: "/usr/bin:/usr/share/omarchy/bin",
              HOME: this.home,
              LC_ALL: "C",
              OMARCHY_PATH: "/usr/share/omarchy",
            },
          },
        );
        const list = JSON.parse(stdout).commands;
        const rows = list
          .filter(
            (x) =>
              !x.hidden &&
              /^omarchy(?: [a-z0-9-]+)+$/.test(x.route) &&
              typeof x.summary === "string",
          )
          .map((x) => ({
            route: x.route,
            summary: x.summary.slice(0, 145),
            args: String(x.args || "").slice(0, 300),
            admin: !!x.requires_sudo,
            examples: Array.isArray(x.examples)
              ? x.examples
                  .filter(
                    (e) => typeof e === "string" && e.startsWith(x.route + " "),
                  )
                  .slice(0, 3)
              : [],
          }));
        this.commandsAt = Date.now();
        return (this.table = rows);
      } catch {
        return [];
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }
  async references(query, limit = 3) {
    if (limit < 1) return [];
    const terms = queryTerms(query);
    const { keys, aliases, verbs, browser, has } = terms;
    const normalized = query.toLowerCase().replace(/\s+/g, " ").trim();
    if (!keys.length && !normalized.includes("omarchy ")) return [];
    const docs = await this.commands();
    const exact = docs
      .filter(
        ({ route }) =>
          normalized === route ||
          normalized.startsWith(route + " ") ||
          normalized.startsWith(route + "?"),
      )
      .sort((a, b) => b.route.length - a.route.length);
    if (exact.length) return exact.slice(0, 1);
    if (!keys.length) return [];
    if (
      browser &&
      has("chrome", "chromium") &&
      /\b(missing|not found|not installed|cannot find|can['’]t find)\b/.test(
        normalized,
      )
    )
      return [];
    const preferred = preferredRoutes(terms);
    if (preferred) {
      const rows = new Map(docs.map((doc) => [doc.route, doc]));
      return preferred
        .map((name) => rows.get("omarchy " + name))
        .filter(Boolean)
        .slice(0, limit);
    }
    const rank = (tokens, words) =>
      words.reduce((n, key) => n + Number(tokens.has(key)), 0);
    const refs = [];
    for (const doc of docs) {
      const route = new Set(word(doc.route)),
        summary = new Set(word(doc.summary));
      if (
        browser &&
        !route.has("browser") &&
        !route.has("chromium") &&
        !route.has("chrome")
      )
        continue;
      if (
        route.has("agent") &&
        route.has("look") &&
        !has("screenshot", "preview")
      )
        continue;
      const direct = rank(route, aliases);
      const described = rank(summary, aliases);
      if (!direct && described < 2) continue;
      const score =
        direct * 5 +
        described * 2 +
        rank(route, verbs) * 4 +
        rank(summary, verbs);
      refs.push({ doc, score });
    }
    refs.sort(
      (a, b) =>
        b.score - a.score ||
        a.doc.route.length - b.doc.route.length ||
        a.doc.route.localeCompare(b.doc.route),
    );
    return refs
      .filter((item) => item.score >= Math.max(5, refs[0].score * 0.7))
      .slice(0, limit)
      .map((x) => x.doc);
  }
  // Desktop names are hints, never executable paths or arguments.
  apps() {
    if (this.catalog && Date.now() - this.at < 30000) return this.catalog;
    const apps = new Set();
    for (const folder of [
      "/usr/share/applications",
      path.join(this.home, ".local/share/applications"),
      "/var/lib/flatpak/exports/share/applications",
    ]) {
      let names;
      try {
        names = fs.readdirSync(folder);
      } catch {
        continue;
      }
      for (const file of names.slice(0, 2000)) {
        if (!file.endsWith(".desktop")) continue;
        const entry = safeRead(path.join(folder, file), 200000)
          .split(/^\[Desktop Entry\]\s*$/m)[1]
          ?.split(/^\[/m)[0];
        if (
          !entry ||
          !/^Type=Application\s*$/m.test(entry) ||
          /^(?:NoDisplay|Hidden)=true\s*$/im.test(entry)
        )
          continue;
        const name = entry.match(/^Name=([^\r\n]{1,80})$/m)?.[1]?.trim();
        if (name && /^[\p{L}\p{N} ._+'()&:/-]+$/u.test(name)) apps.add(name);
      }
    }
    this.at = Date.now();
    return (this.catalog = [...apps].sort());
  }
}
module.exports = { Library, safeRead, word };
