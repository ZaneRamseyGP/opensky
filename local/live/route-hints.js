"use strict";

const { createHmac, randomBytes } = require("node:crypto");
const { browserWindow, protectedTitle } = require("./browser");
const lifetime = 10 * 60 * 1000;
const capacity = 64;

// The planner checks the complete live snapshot before consulting this cache.
// No window metadata or page text can establish an origin or authorize a click.
function exact(value, keys) {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}
function safe(s, limit, label = false) {
  if (
    typeof s !== "string" ||
    s.length > limit ||
    !s.trim() ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)
  )
    return false;
  const normal = s.normalize("NFKC");
  return (
    !protectedTitle(normal) &&
    !/\b(?:private|inprivate|guest|vault|banks?|banking|medical|health records?|tax returns?|chats?|webmail|protonmail|hotmail|yahoo mail|calendar invite|personal|confidential|ssn|social security|credit cards?)\b|\d(?:[ -]?\d){8,}/i.test(
      normal,
    ) &&
    require("./page-plan").safeHintText(normal, label)
  );
}
function ordinary(t) {
  if (
    t?.browser !== true ||
    t.app !== false ||
    t.private ||
    t.incognito ||
    t.ambiguous ||
    t.focused === false ||
    t.active === false ||
    t.hidden ||
    t.mapped === false ||
    !Array.isArray(t.rect) ||
    t.rect.length !== 4 ||
    typeof t.class !== "string" ||
    typeof t.address !== "string" ||
    /^0x0+$/i.test(t.address) ||
    !safe(t.title, 500) ||
    /^(?:new tab|new window|untitled|about:blank|google chrome|chromium|mozilla firefox|firefox|brave|microsoft edge|blank page)(?:$| [–—-] )/i.test(
      t.title.trim(),
    )
  )
    return false;
  const w = browserWindow({
    ...t,
    mapped: true,
    workspace: { id: t.workspace },
    at: t.rect.slice(0, 2),
    size: t.rect.slice(2),
  });
  return !!w && !w.app && (t.chrome === undefined || t.chrome === w.chrome);
}
function context(t, p) {
  if (
    !ordinary(t) ||
    !exact(p, ["goal", "previous", "options", "lines"]) ||
    !safe(p.goal, 500) ||
    !Array.isArray(p.previous) ||
    p.previous.length > 8 ||
    !Array.isArray(p.lines) ||
    p.lines.length > 28 ||
    !Array.isArray(p.options) ||
    !p.options.length ||
    p.options.length > 16
  )
    return null;
  const seen = new Set();
  function unique(label) {
    if (!safe(label, 64, true) || !/^[a-z]+(?:[ -][a-z]+){0,5}$/i.test(label))
      return false;
    const key = label.toLowerCase().replaceAll("-", " ");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }
  for (const label of p.previous) if (!unique(label)) return null;
  const labels = [],
    indices = new Set();
  for (const o of p.options) {
    if (
      !exact(o, ["index", "label"]) ||
      !Number.isInteger(o.index) ||
      o.index < 0 ||
      o.index >= 64 ||
      indices.has(o.index) ||
      !unique(o.label)
    )
      return null;
    indices.add(o.index);
    labels.push(o.label);
  }
  const lines = [];
  for (const l of p.lines) {
    if (
      !exact(l, ["line", "text"]) ||
      l.line !== lines.length ||
      !safe(l.text, 300)
    )
      return null;
    lines.push(l.text);
  }
  return [
    t.pid,
    t.address,
    t.class,
    t.workspace,
    [...t.rect],
    t.title,
    p.goal,
    [...p.previous],
    lines,
    labels.sort(),
  ];
}

class RouteHints {
  #entries = new Map();
  #salt = randomBytes(32);
  #now;
  constructor({ now = Date.now } = {}) {
    this.#now = now;
  }
  #digest(data) {
    return createHmac("sha256", this.#salt)
      .update(JSON.stringify(data))
      .digest("hex");
  }
  #expire() {
    const time = this.#now();
    for (const [key, { at }] of this.#entries) {
      if (!Number.isFinite(time) || time < at || time - at >= lifetime)
        this.#entries.delete(key);
    }
    return time;
  }
  get(target, payload) {
    this.#expire();
    const data = context(target, payload);
    if (!data) return null;
    const hash = this.#entries.get(this.#digest(data))?.hash;
    if (!hash) return null;
    return (
      payload.options.find((o) => this.#digest(o.label) === hash)?.label ?? null
    );
  }
  learn(target, payload, label) {
    const save = this.prepare(target, payload, label);
    return save ? save() : false;
  }
  prepare(target, payload, label) {
    const at = this.#expire();
    const data = context(target, payload);
    if (
      !Number.isFinite(at) ||
      !data ||
      !payload.options.some((o) => o.label === label)
    )
      return false;
    const key = this.#digest(data),
      hash = this.#digest(label);
    return this.#commit(key, hash, at);
  }
  #commit(key, hash, at) {
    const salt = this.#salt;
    let used = false;
    return () => {
      if (used || salt !== this.#salt || this.#now() >= at + lifetime)
        return false;
      used = true;
      this.#expire();
      const old = this.#entries.get(key);
      // Conflicting reviewed paths make this context ambiguous until expiry.
      if (old && old.hash !== hash) {
        old.hash = null;
        return false;
      }
      this.#entries.delete(key);
      if (this.#entries.size >= capacity)
        this.#entries.delete(this.#entries.keys().next().value);
      this.#entries.set(key, { at, hash });
      return true;
    };
  }
  clear() {
    this.#salt = randomBytes(32);
    this.#entries.clear();
  }
}
module.exports = { RouteHints };
