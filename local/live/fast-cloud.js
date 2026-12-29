"use strict";
// A small, fast cloud model for bounded decisions. It runs through the
// signed-in Claude CLI with no tools, plugins, MCP servers or saved session.
// The reply is only ever text for the caller to validate. OpenAI, through the
// signed-in Codex CLI, can take over when Claude fails, if the user allowed it.
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const consent = require("./consent");
const model = "claude-haiku-5-5";
// Slower and dearer. Only for work that the first one got stuck in, see see-loop.js.
const strongModel = "claude-sonnet-5-6";
const openaiModel = "gpt-6.1-terra";
const scopes = ["pages", "screen", "text"];
const unusedMs = 120000;
const maxTurns = 20;
// Long work over several windows goes back to what it read in its first pictures.
// A new conversation has none of them. About 2000 tokens for each turn.
const patientTurns = 60;
// Starting Codex takes about two seconds before its first answer. The backup
// gets this much on top, but one question never waits longer than the most.
const backupMs = 2500;
const openaiMs = 5000;
const mostMs = 8000;
// After an engine was late, the next question waits less and tries the other
// one first. The local model is waiting behind both.
const lateMs = 10000;
const shortMs = 4000;
// Nearly every reply begins within a second. When nothing has come by then,
// the backup's process starts, which sends nothing. A little later the question
// also goes to a second Claude process, and the first good reply counts. OpenAI
// hears it only once Claude has failed or its time is up, as the setting says.
const wakeMs = 900;
const quietMs = 1800;
// A process that has answered a fixed example first answers the real question
// about half a second sooner. One that has only just been given its example is
// not worth waiting for, nor is one that takes this long over it.
const barelyMs = 400;
const primeMs = 1000;
const newTask = "A new task starts here. The one before was only an example.\n";
// What the CLI calls a problem while it is still trying again.
const retries = {
  rate_limit: "RATE_LIMIT",
  billing_error: "RATE_LIMIT",
  authentication_failed: "SIGN_IN_REQUIRED",
  oauth_org_not_allowed: "SIGN_IN_REQUIRED",
  account_on_hold: "SIGN_IN_REQUIRED",
};
const failure = (code) => Object.assign(Error(code), { code });
// The user's own limit or choice. Trying another engine would ignore it.
const final = ["LIMIT", "LOCAL_ONLY", "ENDED", "KEPT"];

function program() {
  for (const dir of [
    path.join(os.homedir(), ".local/state/omarchy/agent-accounts/bin"),
    path.join(os.homedir(), ".local/bin"),
    "/usr/bin",
  ]) {
    const file = path.join(dir, "claude");
    if (fs.existsSync(file)) return file;
  }
}
const until = (promise, signal, ms) => {
  let timer, abort;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    abort = () => reject(signal.reason);
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => reject(failure("TIMEOUT")), ms);
    promise.then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  });
};
const picture = (image) =>
  Buffer.isBuffer(image) &&
  image.length <= 4000000 &&
  image[0] === 0xff &&
  image[1] === 0xd8;
// One picture, or two that belong to one question.
const pictures = (image) => (image ? [image].flat() : []);

// One conversation about one task and one window. A picture is sent once and
// stays current until the caller passes a new one, or a different "state" of
// the screen. Once closed it never reopens, so nothing from it can reach
// another task. "also" names other kinds of content its questions carry.
class Session {
  #cloud;
  #line;
  #image;
  #digest;
  #state;
  #timer;
  // "patient": the caller can wait, so an earlier slow answer doesn't cut this one short.
  constructor(cloud, { scope, system, once = false, also = [], owner, patient = false, long = false }) {
    this.#cloud = cloud;
    Object.assign(this, { scope, system, once, owner, patient, most: long ? 16000 : 4000 });
    this.carries = [...new Set([scope, ...also])];
    this.turns = 0;
    this.closed = false;
    this.busy = false;
    this.source = "";
  }
  get engine() {
    return this.#line?.engine;
  }
  // Whether every kind of content in it may still go to this engine.
  allowed(engine) {
    // "Use Claude for this" was said about Claude and not about the backup,
    // "Use ChatGPT for this" the other way round.
    return (!this.only || engine === this.only) && this.carries.every((scope) => this.#cloud.permits(scope, engine));
  }
  // "whole" is the same question for someone who has heard nothing so far. It
  // is used if another process or engine has to take over.
  // "heard" is told what there is of the answer so far, each time it gets longer.
  // What it hears is always the beginning of the answer that counts.
  // "twice": the question goes to two processes at once, and the one that begins
  // to write first is the answer. How long the model thinks before its first
  // answer of a conversation differs a lot from one time to the next.
  async ask({ text, whole = text, image, state, signal, ms = 2000, heard, twice = false }) {
    signal?.throwIfAborted();
    if (this.closed) throw failure("ENDED");
    if (this.busy) throw failure("BUSY");
    if (!this.carries.every((scope) => this.#cloud.ready(scope))) {
      this.close();
      throw failure("LOCAL_ONLY");
    }
    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 24000 ||
      (image && (this.scope !== "screen" || pictures(image).length > 13 || !pictures(image).every(picture)))
    )
      throw failure("INVALID_QUESTION");
    // The last check for a plain "keep this on this computer", for every
    // caller, engine, picture and early question. See consent.js.
    if (!consent.maySend(text) || (typeof whole === "string" && !consent.maySend(whole))) {
      this.close();
      throw failure("KEPT");
    }
    if (consent.here()?.go) this.only = consent.here().engine;
    // The same check for the longer one. If it fails, it is never sent.
    if (whole !== text && (typeof whole !== "string" || whole.length > 24000))
      whole = text;
    if (this.turns >= (this.patient ? patientTurns : maxTurns)) {
      this.close();
      throw failure("ENDED");
    }
    // A picture of an earlier screen must never pass for the current one.
    if (state !== undefined && state !== this.#state) {
      this.#image = this.#digest = null;
      this.#state = state;
    }
    // The same picture again adds nothing. It is already in this session.
    const digest = image && pictures(image).reduce((h, i) => h.update(i), createHash("sha256")).digest("hex");
    const fresh = image && digest !== this.#digest;
    if (fresh) {
      this.#image = image;
      this.#digest = digest;
    }
    clearTimeout(this.#timer);
    this.busy = true;
    try {
      const reply = await this.#answer(text, whole, fresh, signal, ms, heard, twice);
      this.turns++;
      if (!this.once) {
        this.#timer = setTimeout(() => this.close(), unusedMs);
        this.#timer.unref?.();
      }
      return reply;
    } catch (error) {
      // A late reply could be mistaken for the next one.
      this.close();
      throw error;
    } finally {
      this.busy = false;
    }
  }
  async #answer(text, whole, fresh, signal, ms, heard, twice) {
    let error = failure("UNAVAILABLE");
    this.asked = true;
    const tried = new Set();
    const usable = () =>
      this.#cloud
        .usable(this.scope)
        .filter((name) => !tried.has(name) && this.allowed(name));
    // One limit for the question, whoever answers it.
    const end = performance.now() + (this.patient ? ms : this.#cloud.patience(usable(), ms));
    for (;;) {
      // Stay with the engine that already has the picture.
      const names = usable();
      const engine = names.find((name) => name === this.engine) ?? names[0];
      const left = end - performance.now();
      if (!engine || (tried.size && left < 200))
        throw Object.assign(error, { tried: [...tried] });
      tried.add(engine);
      if (this.#line?.dead || this.engine !== engine) {
        this.#line?.end();
        // It knows nothing that was said before.
        if (this.#line) text = whole;
        this.#line = this.#cloud.take(engine, this.system);
        fresh = !!this.#image;
      }
      try {
        if (this.#line.priming) {
          const line = await this.#cloud.settled(this.#line, this.system, signal);
          this.#line = line;
          if (this.closed) throw failure("ENDED");
        }
        return await this.#race(this.#line, { text, whole, fresh }, { signal, ms, end, names, tried, heard, twice });
      } catch (caught) {
        this.#line?.end();
        signal?.throwIfAborted();
        if (this.closed) throw failure("ENDED");
        if (final.includes(caught?.code)) throw caught;
        error = caught;
      }
    }
  }
  // Asks one line. If it stays silent, a second one gets the same question, and
  // the other engine does when this one's own time is up.
  // Only one reply is ever used, so nothing can happen twice.
  async #race(line, { text, whole, fresh }, { signal, ms, end, names, tried, heard, twice }) {
    // Two processes that both stay silent are one slow question, not an outage.
    const blamed = new Set();
    // The one whose words were passed on. Nobody else can be the answer then.
    let first;
    const telling = (one) => (said) => {
      if (over || this.closed || signal?.aborted || (first ??= one) !== one) return;
      for (const other of lines) if (other !== one && !other.dead) (other.beaten = true), other.end();
      heard(said);
    };
    const put = async (one, question, image) => {
      const { engine } = one;
      try {
        const reply = await one.ask(
          { text: question, image: image ? this.#image : null },
          signal,
          end - performance.now(),
          () => {
            // Settings can change while an engine starts. Count it before
            // anything leaves. A cancelled request still counts.
            if (this.closed) throw failure("ENDED");
            if (!this.allowed(engine)) throw failure("LOCAL_ONLY");
            this.#cloud.policy.countFast();
          },
          names.length > 1,
          heard && telling(one),
        );
        if (this.closed) throw failure("ENDED");
        if (!reply.trim() || reply.length > this.most) throw failure("NO_ANSWER");
        return { one, reply: reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, "") };
      } catch (caught) {
        one.end();
        if (!signal?.aborted && !this.closed && !final.includes(caught?.code) && !one.beaten && !(this.patient && caught?.code === "NO_ANSWER") && !(caught?.code === "TIMEOUT" && blamed.has(engine))) {
          blamed.add(engine);
          this.#cloud.failed(engine, caught?.code);
        }
        throw caught;
      }
    };
    const lines = [line];
    const other = names.find((name) => name !== line.engine);
    let wake, timer, last, over;
    const joined = new Set();
    try {
      const won = await new Promise((resolve, reject) => {
        // It is lost only when nobody is left who could still answer.
        let running = 1;
        const lost = (caught) => {
          running--;
          if (final.includes(caught?.code) || signal?.aborted || this.closed) return reject(caught);
          // A process that dropped is replaced once, when nobody else is there.
          if (!running && !(!other && caught?.dropped && start())) reject(caught);
        };
        const second = async (engine) => {
          tried.add(engine);
          let extra = this.#cloud.take(engine, this.system);
          lines.push(extra);
          if (extra.priming) lines.push((extra = await this.#cloud.settled(extra, this.system, signal)));
          if (over || first) {
            extra.end();
            throw failure("ENDED");
          }
          return put(extra, whole, !!this.#image);
        };
        const next = other === "openai" ? line.engine : (other ?? line.engine);
        const start = (engine = next) => {
          if (joined.has(engine) || this.closed || end - performance.now() < 500) return false;
          joined.add(engine);
          running++;
          second(engine).then(resolve, lost);
          return true;
        };
        // Starting the backup's process sends nothing.
        if (other === "openai") {
          wake = setTimeout(() => !line.begun && this.#cloud.warm(), Math.min(wakeMs, ms * 0.4));
          last = setTimeout(() => start(other), Math.min(ms, (end - performance.now()) * 0.6));
        }
        timer = setTimeout(() => {
          if (!line.begun) start();
          else timer = setTimeout(() => start(), Math.max(0, ms - quietMs));
        }, Math.min(quietMs, ms));
        put(line, text, fresh).then(resolve, lost);
        // Only one that is waiting already: a new one would come too late.
        if (twice && line.engine === "claude" && this.#cloud.waits(this.system)) start("claude");
      });
      this.#line = won.one;
      this.#cloud.worked(won.one.engine);
      this.source = won.one.engine === "openai" ? "ChatGPT" : "Claude";
      const late = new Set();
      for (const one of lines)
        if (one !== won.one && !one.dead) {
          one.beaten = true;
          one.end();
          if (one.engine !== won.one.engine) late.add(one.engine);
        }
      for (const engine of late) this.#cloud.failed(engine, "TIMEOUT");
      return won.reply;
    } catch (caught) {
      for (const one of lines) one.end();
      throw caught;
    } finally {
      over = true;
      clearTimeout(wake);
      clearTimeout(timer);
      clearTimeout(last);
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.#timer);
    this.#line?.end();
    this.#image = this.#line = null;
    this.#cloud.live.delete(this);
  }
}

class FastCloud {
  constructor({
    launch = spawn,
    find = program,
    policy = require("./providers").router(),
    now = () => performance.now(),
    connect = () => new (require("./cloud").Connection)(),
  } = {}) {
    Object.assign(this, { launch, find, policy, now, connect });
    this.spare = new Map();
    this.second = new Map(); // One more of the same, see "twice".
    this.live = new Set();
    const calm = () => ({ until: 0, ms: 15000, missed: 0, late: 0 });
    this.calm = calm;
    this.pause = { claude: calm(), openai: calm() };
    policy.watch?.(() => this.review());
  }
  // Off until the user allows this kind of content. Local-only mode, the
  // request limit and a missing connection all still apply.
  permits(scope, engine = "claude") {
    try {
      return (
        scopes.includes(scope) &&
        this.policy.shares(scope) === true &&
        (engine === "claude" ||
          (scopes.includes(scope) &&
            this.policy.sharesOpenAI?.() === true)) &&
        this.policy.fastAvailable() === true
      );
    } catch {
      return false;
    }
  }
  #late(name) {
    return this.now() < this.pause[name].late;
  }
  // Claude first, unless it was just late and ChatGPT was not.
  usable(scope) {
    return ["claude", "openai"]
      .filter(
        (name) =>
          this.now() >= this.pause[name].until &&
          (name === "openai" || !!this.find()) &&
          this.permits(scope, name),
      )
      .sort((a, b) => this.#late(a) - this.#late(b));
  }
  // How long one question may take in all.
  patience(names, ms) {
    const total =
      names.length > 1
        ? Math.min(ms + backupMs, mostMs)
        : names[0] === "openai" && !this.codex?.usable
          ? Math.max(ms, openaiMs)
          : ms;
    return names.some((name) => this.#late(name))
      ? Math.min(total, shortMs)
      : total;
  }
  // Status text that names who gets the next question.
  get asking() {
    const answer = consent.here();
    if (answer?.go) return answer.engine === "openai" ? "Asking ChatGPT…" : "Asking Claude…";
    const up = (name) => this.now() >= this.pause[name].until;
    const claude =
      up("claude") &&
      !!this.find() &&
      !(this.#late("claude") && up("openai") && !this.#late("openai"));
    return !claude && this.policy.sharesOpenAI?.() === true
      ? "Asking ChatGPT…"
      : "Asking Claude…";
  }
  ready(scope) {
    try {
      return this.usable(scope).length > 0;
    } catch {
      return false;
    }
  }
  // Who would get the next question of this kind: "claude", "openai" or nobody.
  next(scope) {
    try {
      return this.usable(scope)[0];
    } catch {}
  }
  // What stands in the way, in words for the person: no connection or no program to ask.
  // Empty when that isn't it, or when the person's own settings keep things here.
  unreachable(scope = "screen") {
    try {
      const { policy } = this;
      if (policy.shares(scope) !== true || policy.automatic?.() === false) return "";
      if (policy.reachable?.() === false) return "There is no internet connection, and I need it for this. Connect, then ask again.";
      if (!this.find() && policy.sharesOpenAI?.() !== true) return "I can’t find the claude command on this computer. Install Claude Code and sign in, then ask again.";
    } catch {}
    return "";
  }
  // The same after a question failed.
  trouble(scope = "screen") {
    const code = this.pause.claude.code;
    // With ChatGPT as the backup there is still somebody to ask.
    if (this.policy.shares(scope) !== true || (this.ready(scope) && this.next(scope) === "openai")) return "";
    return this.unreachable(scope) || (code === "SIGN_IN_REQUIRED"
      ? "You’re signed out of Claude. Open a terminal, run claude and sign in there. Then ask again."
      : code === "RATE_LIMIT"
        ? "Your Claude limit is used up for now. Ask again when it has been reset."
        : ["TIMEOUT", "UNAVAILABLE"].includes(code) ? "Claude isn’t answering at the moment. Ask again in a minute." : "");
  }
  // The person asks something. What was missing may be there by now, such as the sign-in.
  again() {
    if (scopes.some((scope) => this.ready(scope))) return;
    for (const pause of Object.values(this.pause)) pause.until = 0;
  }
  worked(engine) {
    this.pause[engine] = this.calm();
  }
  failed(engine, code) {
    // One slow reply is common. Two in a row suggest a real outage. A missing
    // sign-in or a used-up allowance does not fix itself in seconds.
    const last = this.pause[engine];
    const certain = ["SIGN_IN_REQUIRED", "RATE_LIMIT"].includes(code);
    const missed = last.missed + 1;
    const ms = certain
      ? 120000
      : missed < 2
        ? last.ms
        : Math.min(120000, last.ms * 2);
    this.pause[engine] = {
      until: missed < 2 && !certain ? 0 : this.now() + ms,
      ms,
      code: code || "UNAVAILABLE",
      missed,
      late: code === "TIMEOUT" ? this.now() + lateMs : last.late,
    };
  }
  #claude(system) {
    // Each reply is one short choice. Hidden reasoning mostly adds delay.
    // Claude Code can't turn it off for this model, so the effort is the
    // lowest. The advisor would be a tool with another model behind it, and a
    // refused question must not go on to a slower one.
    const env = {
      LANG: "C.UTF-8", MAX_THINKING_TOKENS: "0",
      CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1", CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1",
    };
    for (const k of [
      "HOME", "PATH", "USER", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME",
      "XDG_STATE_HOME", "XDG_DATA_HOME", "DBUS_SESSION_BUS_ADDRESS",
    ])
      if (process.env[k]) env[k] = process.env[k];
    if (this.alone?.has(system)) env.DISABLE_PROMPT_CACHING = "1";
    // Its next question comes within seconds. Keeping the pictures for an hour costs more.
    else if (this.strong?.has(system)) env.FORCE_PROMPT_CACHING_5M = "1";
    const proc = this.launch(
      this.find(),
      [
        "-p", "--safe-mode", "--model", this.strong?.has(system) ? strongModel : model, "--effort", "low",
        "--input-format", "stream-json", "--output-format", "stream-json",
        "--verbose", "--include-partial-messages", "--tools", "", "--strict-mcp-config",
        "--setting-sources", "", "--no-session-persistence",
        "--system-prompt", system,
      ],
      { cwd: os.tmpdir(), env, stdio: ["pipe", "pipe", "ignore"], shell: false },
    );
    const line = { engine: "claude", dead: false };
    let settle;
    const finish = (dropped) => {
      line.dead = true;
      clearTimeout(line.timer);
      if (this.spare.get(system) === line) this.spare.delete(system);
      if (this.second.get(system) === line) this.second.delete(system);
      settle?.(Object.assign(failure("UNAVAILABLE"), { dropped }));
    };
    line.end = () => {
      if (line.dead) return;
      finish();
      proc.kill("SIGTERM");
    };
    let backed, said, tell;
    line.ask = async ({ text, image }, signal, ms, count, backup, telling) => {
      if (line.dead) throw failure("UNAVAILABLE");
      signal?.throwIfAborted();
      if (line.ready) text = newTask + text;
      line.ready = line.begun = false;
      backed = backup;
      said = "";
      tell = telling;
      const reply = new Promise((resolve, reject) => {
        settle = (error, value) => (error ? reject(error) : resolve(value));
      });
      count();
      proc.stdin.write(
        JSON.stringify({
          type: "user",
          message: {
            role: "user",
            content: [
              ...pictures(image).map((one) => ({
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/jpeg",
                  data: one.toString("base64"),
                },
              })),
              { type: "text", text },
            ],
          },
        }) + "\n",
      );
      try {
        return await until(reply, signal, ms);
      } finally {
        settle = tell = null;
      }
    };
    // It went away by itself, unlike one that was ended here.
    const gone = () => line.dead || finish(true);
    proc.once("error", gone);
    proc.once("exit", gone);
    proc.stdin.on("error", gone);
    createInterface({ input: proc.stdout }).on("line", (row) => {
      let item;
      try {
        item = JSON.parse(row);
      } catch {
        return;
      }
      // Never use a process that turns out to have tools of any kind.
      if (
        item?.type === "system" &&
        item.subtype === "init" &&
        (item.tools?.length || item.mcp_servers?.length)
      )
        line.end();
      else if (item?.type === "stream_event" && item.event?.type === "message_start") line.begun = true;
      else if (item?.type === "stream_event" && item.event?.type === "content_block_delta" && item.event.delta?.type === "text_delta") {
        said += item.event.delta.text;
        if (said.length <= 16000) tell?.(said);
      }
      // The CLI waits and tries again by itself, up to ten times. That can
      // take longer than the backup needs, and a used-up allowance or a
      // missing sign-in does not come back at all.
      else if (item?.type === "system" && item.subtype === "api_retry") {
        const code = retries[item.error];
        // With nobody else to ask, a short wait may still help against a limit.
        if (code === "SIGN_IN_REQUIRED" || (code && backed)) settle?.(failure(code));
        else if (backed && item.attempt > 1) settle?.(failure("UNAVAILABLE"));
        else if (backed) this.warm();
      } else if (item?.type === "result") {
        const said = String(item.result ?? "");
        if (item.stop_reason === "refusal") return settle?.(failure("REFUSED"));
        settle?.(
          item.is_error || typeof item.result !== "string"
            ? failure(
                /log ?in|sign ?in|authenticat|api key|oauth/i.test(said)
                  ? "SIGN_IN_REQUIRED"
                  : /limit/i.test(said)
                    ? "RATE_LIMIT"
                    : "UNAVAILABLE",
              )
            : null,
          item.result,
        );
      }
    });
    return line;
  }
  // One that can no longer be used is closed here, never left running.
  #link() {
    if (this.codex?.usable) return this.codex;
    this.codex?.close();
    return (this.codex = this.connect());
  }
  // Starts the backup's process, if the user allowed it. Nothing is sent.
  warm() {
    if (this.policy.sharesOpenAI?.() !== true || this.codex?.usable) return;
    try {
      this.#link()
        .start()
        .catch(() => {});
    } catch {
      // Then there is no backup.
    }
  }
  // The Codex process starts only when it is needed. Each session is its own
  // temporary thread there, without tools.
  #openai(system) {
    let thread, connection;
    const over = new AbortController();
    const line = { engine: "openai" };
    Object.defineProperty(line, "dead", {
      get: () => over.signal.aborted || !!connection?.closed,
    });
    line.end = () => over.abort(failure("ENDED"));
    line.ask = ({ text, image }, signal, ms, count) => {
      const late = new AbortController();
      const stop = AbortSignal.any(
        [signal, over.signal, late.signal].filter(Boolean),
      );
      const work = async () => {
        if (!thread) {
          connection = this.#link();
          await connection.start();
          stop.throwIfAborted();
          await connection.account();
          stop.throwIfAborted();
          // The Claude CLI tells this by itself, Codex is told nothing but these instructions.
          const now = new Date(), day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
          thread = await connection.thread(`${system}\n\nToday's date is ${day}.`, openaiModel);
        } else await connection.account();
        const input = [
          ...pictures(image).map((one) => ({
            type: "image",
            url: "data:image/jpeg;base64," + one.toString("base64"),
          })),
          { type: "text", text, text_elements: [] },
        ];
        return (await connection.turn(thread, input, stop, count)).answer;
      };
      const ended = AbortSignal.any([signal, over.signal].filter(Boolean));
      return until(work(), ended, ms).catch((error) => {
        late.abort(error);
        throw error;
      });
    };
    return line;
  }
  take(engine, system) {
    if (engine === "openai") return this.#openai(system);
    let line = this.spare.get(system) ?? this.second.get(system);
    (this.spare.get(system) === line ? this.spare : this.second).delete(system);
    if (line?.priming && this.now() - line.since < barelyMs) {
      line.end();
      line = null;
    }
    line ??= this.#claude(system);
    clearTimeout(line.timer);
    return line;
  }
  // Waits for the end of a fixed example that is still being answered. If that
  // takes too long, a new process gets the question without one.
  async settled(line, system, signal) {
    if (!line.priming) return line;
    const left = Math.max(0, primeMs - (this.now() - line.since));
    await until(line.priming, signal, left).catch(() => signal?.throwIfAborted());
    if (line.ready && !line.dead) return line;
    line.beaten = true;
    line.end();
    return this.take(line.engine, system);
  }
  // The first answer of a conversation takes the longest, because the model
  // thinks before it. So a process can answer a fixed, made-up example ahead
  // of time. That holds nothing from the user or the screen. It is sent only
  // if this kind of content may go to Claude, and it counts as a question.
  prime(system, example, scope) {
    if (!this.permits(scope) || this.now() < this.pause.claude.until) return this.prepare(system);
    this.prepare(system);
    const line = this.spare.get(system);
    if (!line) return;
    this.#keep(line);
    if (line.priming || line.ready) return;
    line.since = this.now();
    line.priming = line
      .ask({ text: example }, null, lateMs, () => this.policy.countFast())
      .then(
        () => (line.ready = true),
        (error) => {
          line.end();
          // Good to know before the question comes.
          if (!line.beaten && ["RATE_LIMIT", "SIGN_IN_REQUIRED"].includes(error?.code)) this.failed("claude", error.code);
        },
      )
      .finally(() => (line.priming = null));
  }
  // Starting the CLI takes longer than the answer. Keep one unused process
  // per fixed instruction. It has received nothing from the user or screen.
  // "both": two of them. "strong": of the better model, for one question, see ask().
  // "talk": of the better model, for a whole conversation.
  prepare(system, { both = false, strong = false, talk = false } = {}) {
    if (talk) (this.strong ??= new Set()).add(system);
    else if (strong) this.#single(system);
    if (both && this.spare.has(system) && !this.second.has(system) && this.now() >= this.pause.claude.until && this.find()) {
      const line = this.#claude(system);
      this.second.set(system, line);
      this.#keep(line);
    }
    if (this.spare.has(system)) return;
    if (this.now() < this.pause.claude.until || !this.find()) {
      // Claude is out. Overlap the other engine's start, if it is allowed.
      if (this.policy.sharesOpenAI?.() !== true || this.codex?.usable) return;
      this.warm();
      return;
    }
    if (this.spare.size >= 4) this.spare.values().next().value.end();
    const line = this.#claude(system);
    this.spare.set(system, line);
    this.#keep(line);
    if (both) this.prepare(system, { both });
  }
  // Whether a process is waiting for a question under this instruction.
  waits(system) {
    return this.spare.has(system) || this.second.has(system);
  }
  // Nobody asks it a second time, and keeping a question for that costs as much again.
  #single(system) {
    for (const kind of ["strong", "alone"]) (this[kind] ??= new Set()).add(system);
  }
  #keep(line) {
    clearTimeout(line.timer);
    line.timer = setTimeout(() => line.end(), unusedMs);
    line.timer.unref?.();
  }
  // Keep one session for one task and window, and close it when either
  // changes. Opening another for the same kind of content ends the first one
  // of the same owner.
  // "beside": the others stay, such as early questions about two windows.
  open({ scope, system, also, owner, patient, strong, beside, long }) {
    if (strong) (this.strong ??= new Set()).add(system);
    if (![scope, ...(also ?? [])].every((s) => this.ready(s)))
      throw failure("LOCAL_ONLY");
    if (typeof system !== "string" || !system) throw failure("INVALID_QUESTION");
    for (const session of beside ? [] : this.live)
      if (session.scope === scope && !session.once && session.owner === owner)
        session.close();
    const session = new Session(this, { scope, system, also, owner, patient, long });
    this.live.add(session);
    return session;
  }
  // One question on its own. Nothing before or after it can see it.
  // "strong": by the dearer model, which is not kept ready for another one.
  async ask({ scope, system, text, image, signal, ms, used, owner, strong, patient }) {
    signal?.throwIfAborted();
    if (strong) this.#single(system);
    if (!this.ready(scope)) throw failure("LOCAL_ONLY");
    if (typeof system !== "string") throw failure("INVALID_QUESTION");
    const session = new Session(this, { scope, system, once: true, owner, patient });
    this.live.add(session);
    const { stops } = this;
    try {
      const reply = await session.ask({ text, image, signal, ms });
      used?.(session.source);
      return reply;
    } finally {
      session.close();
      // Stop means stop. Do not start another process after it.
      if (
        session.asked &&
        !strong &&
        !signal?.aborted &&
        !session.stopped &&
        stops === this.stops &&
        this.ready(scope)
      )
        this.prepare(system);
    }
  }
  // A setting changed. End whatever it no longer allows, right away.
  review() {
    for (const session of [...this.live])
      if (!session.allowed(session.engine)) session.close();
    if (!scopes.some((scope) => this.permits(scope))) this.#idle();
    else if (this.policy.sharesOpenAI?.() !== true) this.#hangUp();
  }
  #hangUp() {
    this.codex?.close();
    this.codex = null;
  }
  #idle() {
    for (const line of [...this.spare.values(), ...this.second.values()]) line.end();
    this.#hangUp();
  }
  stops = 0;
  // Everything, for every owner.
  stop() {
    this.stops++;
    for (const session of [...this.live]) session.close();
    this.#idle();
  }
  // Only what this owner asked. Unused processes go too when nobody else is
  // waiting for an answer.
  stopFor(owner) {
    for (const session of [...this.live])
      if (session.owner === owner) {
        session.stopped = true;
        session.close();
      }
    if (!this.live.size) this.stop();
  }
  client() {
    return new Client(this);
  }
}
// Live and the bar share one connection, its limits and its pauses. Each has
// its own questions, so stopping one never ends an answer in the other.
class Client {
  constructor(cloud) {
    this.cloud = cloud;
  }
  ready(scope) {
    return this.cloud.ready(scope);
  }
  next(scope) {
    return this.cloud.next(scope);
  }
  get asking() {
    return this.cloud.asking;
  }
  prepare(system, more) {
    this.cloud.prepare(system, more);
  }
  prime(system, example, scope) {
    this.cloud.prime(system, example, scope);
  }
  open(options) {
    return this.cloud.open({ ...options, owner: this });
  }
  ask(options) {
    return this.cloud.ask({ ...options, owner: this });
  }
  stop() {
    this.cloud.stopFor(this);
  }
  stopAll() {
    this.cloud.stop();
  }
}
let one;
module.exports = { FastCloud, shared: () => (one ??= new FastCloud()), scopes };
