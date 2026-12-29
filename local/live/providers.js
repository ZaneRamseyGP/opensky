"use strict";
// A provider chooses advice or a candidate number. It is never a desktop driver.
// No automatic retries and no prompts, responses, keys or screen data on disk.
const consent = require("./consent");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID, createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const cli = require("./cloud");
const transport = require("./model-transport");
const { priceNote, SessionUsage } = require("./usage");
const folder = () => path.join(os.homedir(), ".local/share/opensky-local");
const MAX = 32768,
  defaultCap = "unlimited";
const validId = (id) =>
  typeof id === "string" &&
  /^[a-z][a-z0-9-]{0,30}$/.test(id) &&
  !/^chatgpt|^cx-|^constructor$|^prototype$/.test(id);
const validSlug = (s) =>
  typeof s === "string" &&
  s.length <= 96 &&
  /^[a-zA-Z0-9]+(?:[-_.][a-zA-Z0-9]+)*$/.test(s);
const error = (code) =>
  Object.assign(new Error("Model connection unavailable."), { code });
function requireSafe(ok) {
  if (!ok) throw error("INVALID_PROFILE");
}
function regular(dir, basename) {
  const name = path.join(dir, basename);
  for (const [p, folder] of [
    [dir, true],
    [name, false],
  ]) {
    let st;
    try {
      st = fs.lstatSync(p);
    } catch (e) {
      if (e.code === "ENOENT") return;
      throw e;
    }
    requireSafe(
      st.uid === process.getuid() && !(st.mode & (folder ? 0o022 : 0o077)),
    );
    requireSafe(
      folder
        ? st.isDirectory()
        : st.isFile() && st.nlink === 1 && st.size <= MAX,
    );
  }
  try {
    return JSON.parse(fs.readFileSync(name, "utf8"));
  } catch {
    throw error("INVALID_PROFILE");
  }
}
function write(dir, file, data) {
  const raw = JSON.stringify(data, null, 2) + "\n";
  requireSafe(Buffer.byteLength(raw) <= MAX);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  regular(dir, file);
  const tmp = path.join(dir, ".settings-" + randomUUID());
  try {
    fs.writeFileSync(tmp, raw, { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, path.join(dir, file));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
function profile(id, p) {
  requireSafe(validId(id) && p && typeof p === "object" && !Array.isArray(p));
  if (p.kind === "codex") {
    requireSafe(Object.keys(p).length === 2 && validSlug(p.model));
  } else transport.validate(p);
  return p;
}
function profiles(o) {
  requireSafe(
    o &&
      Object.getPrototypeOf(o) === Object.prototype &&
      Object.keys(o).length <= 24,
  );
  for (const [id, p] of Object.entries(o)) profile(id, p);
  return o;
}
function readProfiles(dir = folder()) {
  const data = regular(dir, "providers.json");
  return profiles(data === undefined ? {} : data);
}
function writeProfiles(data, dir = folder()) {
  write(dir, "providers.json", profiles(data));
}
function secretArgs(id, p) {
  profile(id, p);
  requireSafe(p.kind === "anthropic" || p.kind === "compatible");
  return [
    "application",
    "opensky-local",
    "profile",
    id,
    "endpoint",
    p.kind === "anthropic" ? "https://api.anthropic.com/v1" : p.baseURL,
  ];
}
async function keyring(id, p, signal) {
  signal?.throwIfAborted();
  try {
    const r = await promisify(execFile)(
      "/usr/bin/secret-tool",
      ["lookup", ...secretArgs(id, p)],
      {
        signal,
        timeout: 12000,
        maxBuffer: 8192,
        encoding: "utf8",
        env: {
          PATH: "/usr/bin",
          LANG: "C.UTF-8",
          HOME: os.homedir(),
          DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
          XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
        },
      },
    );
    if (!r.stdout.trim()) throw error("AUTH");
    return r.stdout.trim();
  } catch {
    signal?.throwIfAborted();
    throw error("AUTH");
  }
}
function localList() {
  // Display only published model IDs from the CLI catalog. A listed entry can
  // still require a different plan. Never touch the CLI's account files.
  try {
    const file = path.join(os.homedir(), ".codex/models_cache.json");
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.uid !== process.getuid() || st.size > 4194304)
      return [];
    return JSON.parse(fs.readFileSync(file, "utf8"))
      .models.filter((m) => m?.visibility === "list" && validSlug(m.slug))
      .map((m) => m.slug)
      .slice(0, 32);
  } catch {
    return [];
  }
}
function connection(id, p) {
  const codex = p.kind === "codex",
    label = codex
      ? p.model
        ? "Codex · " + p.model
        : cli.model
      : id + " · " + p.model;
  const detail = codex
    ? "Uses your signed-in ChatGPT allowance. Plan limits and credits apply."
    : p.kind === "anthropic"
      ? "Anthropic Messages · Uses your own API billing."
      : p.kind === "loopback"
        ? "Local address " +
          p.baseURL +
          ". Its operator controls any onward processing."
        : p.baseURL + " · Uses your configured service and billing.";
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([id, p.kind, p.model, p.baseURL]))
    .digest("hex");
  return { id, p, label, detail, fingerprint };
}
function inventory(dir, models) {
  const m = new Map([["chatgpt", connection("chatgpt", { kind: "codex" })]]);
  for (const slug of models)
    if (validSlug(slug))
      m.set(
        "cx-" + slug,
        connection("cx-" + slug, { kind: "codex", model: slug }),
      );
  for (const [id, p] of Object.entries(readProfiles(dir)))
    m.set(id, connection(id, p));
  return m;
}
const validCount = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e12;
const capValid = (v) =>
  v === "unlimited" || (Number.isInteger(v) && v >= 0 && v <= 50);
const extended = (s) => s.cap === "unlimited" || s.used > 50;
// A user can restore a numeric limit after more than 50 requests. Do not
// reset usage to make it fit. Only these states and unlimited profiles need
// the explicit new format. Older numeric settings keep their exact schema.
function writeState(dir, s) {
  write(dir, "model-usage.json", extended(s) ? { ...s, v: 2 } : s);
}
const totals = () => ({ used: 0, measured: 0, input: 0, cached: 0, output: 0 });
function readState(dir, day) {
  const s = regular(dir, "model-usage.json");
  if (s === undefined)
    return {
      day,
      selected: "chatgpt",
      fingerprint: connection("chatgpt", { kind: "codex" }).fingerprint,
      cap: defaultCap,
      ...totals(),
    };
  const fields =
    "cached,cap,day,fingerprint,input,measured,output,selected,used";
  requireSafe(
    s &&
      (extended(s)
        ? s.v === 2 && Object.keys(s).sort().join(",") === fields + ",v"
        : Object.keys(s).sort().join(",") === fields) &&
      typeof s.day === "string" &&
      /^\d{4}-\d\d-\d\d$/.test(s.day) &&
      Number.isFinite(Date.parse(s.day)) &&
      new Date(s.day).toISOString().slice(0, 10) === s.day &&
      typeof s.selected === "string" &&
      /^[A-Za-z0-9_.-]{1,100}$/.test(s.selected) &&
      /^[a-f0-9]{64}$/.test(s.fingerprint) &&
      capValid(s.cap) &&
      Object.keys(totals()).every((k) => validCount(s[k])) &&
      s.measured <= s.used &&
      s.cached <= s.input,
  );
  delete s.v;
  // A backwards clock never refreshes the allowance.
  if (s.day < day) Object.assign(s, { day, ...totals() });
  return s;
}
function validUsage(u) {
  return (
    !!u &&
    [u.input, u.cached, u.output].every(
      (n) => validCount(n) && n <= 100000000,
    ) &&
    u.cached <= u.input
  );
}
// Detect a genuinely disconnected machine without pinging a third party.
// A route can still fail or be captive. Provider failures retain the normal
// local fallback. A loopback-only model needs no Internet connection.
function connected(
  interfaces = os.networkInterfaces,
  read = interfaces === os.networkInterfaces && process.platform === "linux"
    ? (path) => fs.readFileSync(path, "utf8").trim()
    : null,
) {
  try {
    const down = new Set();
    const paths = Object.entries(interfaces()).filter(([name, rows]) => {
      if (
        !Array.isArray(rows) ||
        !rows.some(
          (r) =>
            r.internal === false &&
            typeof r.address === "string" &&
            !/^(?:127\.|0\.|169\.254\.|::1$|::$|fe[89ab][0-9a-f]:)/i.test(
              r.address,
            ),
        )
      )
        return false;
      if (read && /^[a-zA-Z0-9][\w.:-]{0,14}$/.test(name)) {
        try {
          if (read("/sys/class/net/" + name + "/carrier") === "0") {
            down.add(name);
            return false;
          }
        } catch {}
      }
      return true;
    });
    if (!paths.length) return false;
    // Container bridges can keep an address after Wi-Fi goes down. Do not
    // spend a dispatch on a bridge-only machine with no external route.
    // Unknown devices and custom paths retain the bounded online attempt.
    if (
      !read ||
      paths.some(
        ([name]) =>
          !/^(?:docker\d+|veth[\da-f]+|br-[\da-f]+|virbr\d+|podman\d+|cni\d+)$/i.test(
            name,
          ),
      )
    )
      return true;
    const ipv4 = read("/proc/net/route")
      .split(/\n/)
      .some((row) => {
        const fields = row.trim().split(/\s+/);
        const flags = parseInt(fields[3], 16);
        return (
          fields.length >= 8 &&
          fields[0] !== "lo" &&
          !down.has(fields[0]) &&
          fields[1] === "00000000" &&
          fields[7] === "00000000" &&
          flags & 1 &&
          !(flags & 0x200)
        );
      });
    if (ipv4) return true;
    return read("/proc/net/ipv6_route")
      .split(/\n/)
      .some((row) => {
        const fields = row.trim().split(/\s+/);
        const flags = parseInt(fields[8], 16);
        return (
          fields.length >= 10 &&
          fields[9] !== "lo" &&
          !down.has(fields[9]) &&
          fields[0] === "0".repeat(32) &&
          fields[1] === "00" &&
          flags & 1 &&
          !(flags & 0x200)
        );
      });
  } catch {
    // Detection is only a hint. An unsupported network stack can still work.
    return true;
  }
}
class Router {
  #cooldowns = new Map();
  #usage = new SessionUsage();
  constructor({
    dir = folder(),
    now = Date.now,
    models = localList,
    query = cli.ask,
    send = transport.ask,
    secret = keyring,
    reachable = connected,
    monotonic = () => performance.now(),
    automaticTimeoutMs,
  } = {}) {
    Object.assign(this, { dir, now, models, query, send, secret, reachable });
    this.monotonic = monotonic;
    this.automaticTimeoutMs = automaticTimeoutMs;
    this.cachedList = null;
    this.listeners = new Set();
    // Turned off, but not saved yet. "Off" holds at once either way.
    this.withheld = new Set();
    this.refresh();
  }
  refresh() {
    this.cachedList = null;
    this.active = null;
    try {
      this.active = this.snapshot().item;
    } catch {}
  }
  // Only explicit user policy changes touch this preference. A corrupt or
  // unreadable saved choice never silently turns automatic routing back on.
  automatic() {
    if (this.held) return false;
    try {
      const p = regular(this.dir, "model-policy.json");
      return (
        p === undefined ||
        (!!p && Object.keys(p).length === 1 && p.auto === true)
      );
    } catch {
      return false;
    }
  }
  setAutomatic(auto) {
    requireSafe(typeof auto === "boolean");
    // Local only takes effect at once, even if saving it fails.
    if (!auto) this.held = true;
    try {
      write(this.dir, "model-policy.json", { auto });
      this.held = false;
    } finally {
      this.changed();
    }
  }
  // Open cloud sessions end as soon as a setting no longer allows them.
  watch(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  changed() {
    for (const listener of this.listeners) listener();
  }
  // Whether every step needs its own approval. Off until the user turns it
  // on. A damaged or unreadable choice asks every time.
  asksEveryStep() {
    try {
      const p = regular(this.dir, "step-policy.json");
      return !(
        p === undefined ||
        (!!p && Object.keys(p).length === 1 && p.every === false)
      );
    } catch {
      return true;
    }
  }
  setAskEveryStep(every) {
    requireSafe(typeof every === "boolean");
    write(this.dir, "step-policy.json", { every });
  }
  // What the fast cloud model may see. Missing or damaged means nothing.
  shares(scope) {
    if (this.withheld.has(scope)) return false;
    try {
      const p = regular(this.dir, "cloud-sharing.json");
      return (
        !!p &&
        ["pages,screen", "pages,screen,text"].includes(
          Object.keys(p).sort().join(","),
        ) &&
        p[scope] === true
      );
    } catch {
      return false;
    }
  }
  setShares({
    pages = this.shares("pages"),
    screen = this.shares("screen"),
    text = this.shares("text"),
  }) {
    requireSafe([pages, screen, text].every((v) => typeof v === "boolean"));
    const wanted = { pages, screen, text };
    for (const scope in wanted) if (!wanted[scope]) this.withheld.add(scope);
    try {
      write(this.dir, "cloud-sharing.json", wanted);
      for (const scope in wanted) this.withheld.delete(scope);
    } finally {
      this.changed();
    }
  }
  // Sharing was approved for Claude by name. Sending the same pages and
  // pictures to OpenAI when Claude fails is a separate choice, off at first.
  sharesOpenAI() {
    if (this.withheld.has("openai")) return false;
    try {
      const p = regular(this.dir, "cloud-fallback.json");
      return !!p && Object.keys(p).length === 1 && p.openai === true;
    } catch {
      return false;
    }
  }
  setSharesOpenAI(openai) {
    requireSafe(typeof openai === "boolean");
    if (!openai) this.withheld.add("openai");
    try {
      write(this.dir, "cloud-fallback.json", { openai });
      this.withheld.delete("openai");
    } finally {
      this.changed();
    }
  }
  fastAvailable() {
    if (!this.automatic() || !this.reachable()) return false;
    const { s } = this.snapshot();
    return s.cap === "unlimited" || s.used < s.cap;
  }
  countFast() {
    if (!this.automatic()) throw error("LOCAL_ONLY");
    const { s } = this.snapshot();
    if (s.cap !== "unlimited" && s.used >= s.cap) throw error("LIMIT");
    s.used++;
    writeState(this.dir, s);
  }
  get label() {
    return this.active?.label || "Model unavailable";
  }
  get source() {
    return this.active?.id === "chatgpt" ? "Codex · ChatGPT" : this.label;
  }
  get name() {
    return this.active?.id === "chatgpt" ? "Codex" : this.label;
  }
  snapshot() {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const s = readState(this.dir, day);
    const all = inventory(this.dir, (this.cachedList ??= this.models()));
    const current = all.get(s.selected);
    const item = current?.fingerprint === s.fingerprint ? current : null;
    return { s, all, item };
  }
  describe() {
    try {
      const { s, item } = this.snapshot();
      if (!item || item.fingerprint !== this.active?.fingerprint) return null;
      return {
        model: item.label,
        name: this.name,
        source: this.source,
        offline: item.p.kind !== "loopback" && !this.reachable(),
        notice:
          item.detail +
          " Only the text you review is sent. Screen and mic are off.",
        fingerprint: item.fingerprint,
        used: s.used,
        cap: s.cap,
      };
    } catch {
      return null;
    }
  }
  list() {
    this.cachedList = null;
    try {
      const { s, all, item } = this.snapshot();
      return {
        ...s,
        selected: item?.id || "",
        sessionUsage: this.#usage.snapshot(),
        choices: [...all.values()].map(
          ({ id, label, detail, fingerprint, p }) => ({
            id,
            label,
            detail: detail + priceNote(p),
            fingerprint,
          }),
        ),
        ...(!item && {
          error:
            "Your selected model changed. Choose a connection before sending.",
        }),
      };
    } catch {
      return {
        ...totals(),
        cap: 0,
        selected: "",
        choices: [],
        error:
          "Check your private model settings and file permissions. Requests are paused.",
      };
    }
  }
  select(id, cap, expected) {
    if (this.busy) throw error("BUSY");
    this.cachedList = null;
    const { s, all } = this.snapshot();
    const item = all.get(id);
    requireSafe(capValid(cap) && item && item.fingerprint === expected);
    writeState(this.dir, {
      ...s,
      selected: id,
      fingerprint: item.fingerprint,
      cap,
    });
    this.active = item;
    this.changed();
  }
  automaticCooldownMs() {
    const entry = this.#cooldowns.get(this.active?.fingerprint);
    return entry ? Math.max(0, Math.ceil(entry.until - this.monotonic())) : 0;
  }
  async askAutomatic(
    text,
    { signal, expected = this.active?.fingerprint } = {},
  ) {
    signal?.throwIfAborted();
    if (!this.active || this.active.fingerprint !== expected)
      throw error("INVALID_PROFILE");
    if (this.automaticCooldownMs()) throw error("COOLDOWN");
    if (this.busy) throw error("BUSY");
    const kind = this.active.p.kind;
    const budget = kind === "codex" ? 4500 : kind === "loopback" ? 12000 : 2200;
    const ms = Math.min(budget, this.automaticTimeoutMs ?? budget);
    requireSafe(Number.isInteger(ms) && ms > 0);
    const deadline = this.monotonic() + ms;
    const timer = new AbortController();
    const stop = signal
      ? AbortSignal.any([signal, timer.signal])
      : timer.signal;
    const timeout = setTimeout(() => timer.abort(error("TIMEOUT")), ms);
    // "Local only" ends a question that is still waiting, not just later ones.
    const unwatch = this.watch(() => {
      if (!this.automatic()) timer.abort(error("LOCAL_ONLY"));
    });
    let onAbort;
    const cancelled = new Promise((_, reject) => {
      onAbort = () => reject(stop.reason);
      stop.addEventListener("abort", onAbort, { once: true });
    });
    try {
      // Only the UI stops waiting. The original dispatch owns the busy lock
      // and its single usage receipt through cleanup, even if it ignores Stop.
      const reply = await Promise.race([
        this.#ask(text, { signal: stop, expected }, deadline),
        cancelled,
      ]);
      stop.throwIfAborted();
      if (!this.automatic()) throw error("LOCAL_ONLY");
      if (this.monotonic() >= deadline) throw error("TIMEOUT");
      this.#cooldowns.delete(expected);
      return reply;
    } catch (err) {
      signal?.throwIfAborted();
      const now = this.monotonic();
      const failure = !this.automatic()
        ? error("LOCAL_ONLY")
        : timer.signal.aborted || now >= deadline
          ? error("TIMEOUT")
          : err;
      if (
        [
          "TIMEOUT",
          "UNAVAILABLE",
          "NO_ANSWER",
          "RATE_LIMIT",
          "AUTH",
          "SIGN_IN_REQUIRED",
        ].includes(failure?.code)
      ) {
        // A later real question retries. Never poll or persist provider health.
        for (const [id, entry] of this.#cooldowns)
          if (entry.until + 300000 < now) this.#cooldowns.delete(id);
        const previous = this.#cooldowns.get(expected)?.duration ?? 15000;
        const duration =
          failure.code === "RATE_LIMIT"
            ? 120000
            : Math.min(120000, previous * 2);
        this.#cooldowns.set(expected, { until: now + duration, duration });
      }
      throw failure;
    } finally {
      clearTimeout(timeout);
      unwatch();
      stop.removeEventListener("abort", onAbort);
    }
  }
  ask(text, options = {}) {
    return this.#ask(text, options);
  }
  async #ask(
    text,
    { signal, purpose = "advice", expected = this.active?.fingerprint } = {},
    deadline,
  ) {
    const guard = () => {
      signal?.throwIfAborted();
      // A synchronous operation can delay delivery of a timer. Never start
      // another stage, especially a provider dispatch, past the deadline.
      if (deadline !== undefined && this.monotonic() >= deadline)
        throw error("TIMEOUT");
    };
    guard();
    if (this.busy) throw error("BUSY");
    requireSafe(
      typeof text === "string" &&
        text.trim() &&
        text.length <= 2048 &&
        !text.includes("\0") &&
        ["advice", "navigation"].includes(purpose),
    );
    this.busy = true;
    try {
      const check = () => {
        if (deadline !== undefined && !this.automatic())
          throw error("LOCAL_ONLY");
        const { s, item } = this.snapshot();
        if (
          !item ||
          item.fingerprint !== expected ||
          expected !== this.active?.fingerprint
        )
          throw error("INVALID_PROFILE");
        if (s.cap !== "unlimited" && s.used >= s.cap) throw error("LIMIT");
        if (item.p.kind !== "loopback" && !this.reachable())
          throw error("OFFLINE");
        // An automatic question, so nobody pressed Send for it. "Use Claude
        // for this" was said about Claude: no other provider gets a request
        // that may be meant to stay here.
        if (deadline !== undefined && !consent.mayElsewhere(text))
          throw error("LOCAL_ONLY");
        guard();
        return { s, item };
      };
      const { item } = check();
      const p = item.p;
      const key = ["anthropic", "compatible"].includes(p.kind)
        ? await this.secret(item.id, p, signal)
        : undefined;
      guard();
      if (
        ["anthropic", "compatible"].includes(p.kind) &&
        !transport.validProviderKey(key)
      )
        throw error("AUTH");
      // Reserve at the provider boundary. A failed login check is local.
      // After dispatch, even a cancelled request can count toward usage.
      let usage, s, finish;
      const reserve = () => {
        guard();
        if (s) throw error("BUSY");
        s = check().s;
        s.used++;
        writeState(this.dir, s);
        if (deadline !== undefined) {
          try {
            guard();
          } catch (err) {
            // A stalled synchronous write crossed the deadline before send.
            const current = this.snapshot().s;
            if (current.day === s.day && current.used > current.measured) {
              current.used--;
              writeState(this.dir, current);
            }
            s = undefined;
            throw err;
          }
        }
        finish = this.#usage.dispatch(p);
      };
      const opts = {
        signal,
        purpose,
        timeoutMs:
          deadline !== undefined
            ? Math.max(1, Math.ceil(deadline - this.monotonic()))
            : purpose === "navigation"
              ? 18000
              : 45000,
        onUsage: (u) => {
          if (!u) return;
          const { input, cached, output } = u;
          const counters = { input, cached, output };
          if (validUsage(counters)) usage = counters;
        },
      };
      if (p.kind === "codex" && this.query === cli.ask)
        opts.beforeSend = reserve;
      else reserve();
      try {
        const result =
          p.kind === "codex"
            ? await this.query(text, { ...opts, modelId: p.model })
            : await this.send(p, text, { ...opts, key });
        guard();
        if (typeof result !== "string" || !result.trim())
          throw error("NO_ANSWER");
        return result;
      } finally {
        finish?.(usage);
        if (usage && s) {
          const current = this.snapshot().s;
          if (current.day === s.day && current.measured < current.used) {
            for (const field of ["input", "cached", "output"])
              current[field] += usage[field];
            current.measured++;
            writeState(this.dir, current);
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
function unavailable(info) {
  if (!info) return "Check your selected provider in Models.";
  if (info.cap === 0)
    return "Provider requests are off. Choose No daily limit or set a positive limit in Models to enable them.";
  if (
    info.cap !== "unlimited" &&
    Number.isInteger(info.used) &&
    info.used >= info.cap
  )
    return "Daily request limit reached. Check Models or wait until 00:00 UTC.";
  if (info.offline) return "You’re offline. No provider request sent.";
  return "";
}
function automaticStatus(provider) {
  const blocked = provider?.describe ? unavailable(provider.describe()) : "";
  const ms = !blocked && provider?.automaticCooldownMs?.();
  if (ms > 0)
    return (
      "Using local reasoning for the next " +
      Math.ceil(ms / 1000) +
      " seconds while the provider recovers."
    );
  return blocked;
}
let shared;
function router() {
  if (shared) return shared;
  shared = new Router();
  // "Local only" also closes the idle Codex process. A question the person
  // sent by hand may still finish.
  shared.watch(() => {
    if (!shared.automatic() && !shared.busy) cli.disconnect();
  });
  return shared;
}
module.exports = {
  Router,
  router,
  unavailable,
  automaticStatus,
  connected,
  readProfiles,
  writeProfiles,
  profile,
  secretArgs,
  capValid,
  validUsage,
};
