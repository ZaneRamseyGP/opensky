"use strict";
// Keeps see-point/hand running: pictures, moving the pointer and the click that
// is only sent if nothing changed since the last look. It decides nothing. Where
// it can't run, every function answers null and the caller goes the slower way.
//
// A picture comes through a file without a name that only this process and the
// helper have open, in memory. It is never on a disk.
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const fs = require("node:fs");
const path = require("node:path");

const IDLE = 90000; // It ends by itself when nobody has asked for this long.
const file = path.join(__dirname, "see-point/hand");
const whole = (l) => l.every(Number.isSafeInteger);

class Hand {
  #child = null;
  #line = Promise.resolve();
  #said = [];
  #wake = null;
  #broken = 0;
  constructor({ launch = spawn, env = process.env, pace = require("./pace") } = {}) {
    Object.assign(this, { launch, env, pace, was: null });
  }
  // Can be called early. A question does it when needed.
  start() {
    if (this.#child || this.#broken > 2) return this.#child;
    const { XDG_RUNTIME_DIR, WAYLAND_DISPLAY } = this.env;
    if (!XDG_RUNTIME_DIR || !WAYLAND_DISPLAY) return null;
    let fd;
    try {
      const name = path.join(XDG_RUNTIME_DIR, "opensky-" + randomBytes(12).toString("hex"));
      fd = fs.openSync(name, "wx+", 0o600);
      fs.unlinkSync(name);
      const child = this.launch(file, [], { stdio: ["pipe", "pipe", "ignore", fd], shell: false, env: { XDG_RUNTIME_DIR, WAYLAND_DISPLAY } });
      child.file = fd;
      child.windows = false;
      this.#child = child;
      const gone = () => {
        if (child.gone) return;
        child.gone = true;
        clearTimeout(child.idle);
        // A read of it may still be under way.
        setTimeout(() => fs.close(fd, () => {}), 2000).unref?.();
        if (this.#child === child) {
          this.#child = null;
          this.#said = [];
          this.#wake?.(null);
        }
      };
      child.once("error", gone);
      child.once("close", gone);
      child.stdin.on("error", () => {});
      let rest = "";
      child.stdout.setEncoding("latin1");
      child.stdout.on("data", (part) => {
        if (this.#child !== child) return;
        const lines = (rest + part).split("\n");
        rest = lines.pop();
        for (const l of lines)
          if (l.startsWith("ready")) child.windows = l === "ready 1";
          else if (this.#wake) this.#wake(l);
      });
      for (const s of [child, child.stdin, child.stdout]) s.unref?.();
      return child;
    } catch {
      if (fd !== undefined && !this.#child) fs.close(fd, () => {});
      this.#broken = 9;
      return null;
    }
  }
  close() {
    const child = this.#child;
    this.#child = null;
    this.#wake?.(null);
    // Never killed in the middle: it ends after what it is doing.
    child?.stdin.end();
  }
  // One question at a time. "take" reads the pixels before the next one.
  // "until": ends early when the signal says so, see settle().
  #ask(text, signal, most, take, until = false) {
    const turn = this.#line.then(async () => {
      signal?.throwIfAborted();
      const child = this.start();
      if (!child) return null;
      clearTimeout(child.idle);
      // Node ends while nobody waits for it, so it has to be held for this answer.
      child.stdout.ref?.();
      let timer;
      const enough = () => child.stdin.write("X\n");
      const said = await new Promise((done) => {
        this.#wake = done;
        timer = setTimeout(() => done(null), most);
        child.stdin.write(text + "\n");
        if (until) signal?.addEventListener("abort", enough, { once: true });
      });
      signal?.removeEventListener("abort", enough);
      clearTimeout(timer);
      this.#wake = null;
      child.stdout.unref?.();
      if (said === null || !this.#child) {
        // Late or gone. Its next answer could be taken for another one.
        this.#broken++;
        if (this.#child === child) this.#child = null;
        child.kill("SIGKILL");
        signal?.throwIfAborted();
        return null;
      }
      child.idle = setTimeout(() => this.#child === child && this.close(), IDLE);
      child.idle.unref?.();
      const words = said.split(" ");
      const out = words[0] === "E" && text[0] !== "C" ? null : take ? await take(words, child) : words;
      if (out) this.#broken = 0;
      signal?.throwIfAborted();
      return out;
    });
    this.#line = turn.catch(() => {});
    return turn;
  }
  #pixels(child, size) {
    return new Promise((done) => {
      // A buffer of its own, so that its numbers can also be read four bytes at a time.
      const buffer = Buffer.from(new ArrayBuffer(size));
      const go = (from) =>
        fs.read(child.file, buffer, from, size - from, from, (e, n) => (e || !n ? done(null) : from + n < size ? go(from + n) : done(buffer)));
      go(0);
    });
  }
  async #picture([, w, h], child) {
    const n = w * h;
    if (!(n > 0)) return null;
    const all = await this.#pixels(child, 4 * n);
    return all && { w: +w, h: +h, rgb: all.subarray(0, 3 * n), gray: new Uint8Array(all.buffer, 3 * n, n) };
  }
  // A part of the screen, in its own pixels: { w, h, rgb, gray } or null.
  shot(box, signal) {
    return whole(box) ? this.#ask("S " + box.join(" "), signal, 1500, (w, c) => this.#picture(w, c)) : Promise.resolve(null);
  }
  // One window, drawn alone by the compositor: { px, width, height, raw } or null.
  // "size": its size in points. On a screen with twice as many pixels it is then
  // made that size right away.
  window(id, signal, size = [0, 0]) {
    if (!/^[0-9a-f]{1,32}$/i.test(id ?? "")) return Promise.resolve(null);
    return this.#ask(["T", id, ...(whole(size) ? size : [0, 0])].join(" "), signal, 1500, async ([, w, h], child) => {
      const raw = await this.#pixels(child, 4 * w * h);
      return raw && { px: new Uint32Array(raw.buffer), width: +w, height: +h, raw };
    });
  }
  // Whether a window still looks as in the picture that window() gave last, one refresh of the
  // screen later. If not, waits until two looks in a row agree, "most" ms at the longest.
  // Answers { calm, changes, ms } or null.
  async agree(id, signal, most = 350) {
    if (!/^[0-9a-f]{1,32}$/i.test(id ?? "")) return null;
    const w = await this.#ask(["Q", id, most].join(" "), signal, most + 1200, undefined, true);
    return w && { calm: w[1] === "1", changes: +w[2], ms: +w[3] };
  }
  // Until nothing has changed for "quiet" ms, or for "first" ms when nothing
  // changed at all. Answers { calm, changes, ms } or null.
  async settle(box, { quiet = 80, first = 120, most = 500, skip = [], signal } = {}) {
    if (!whole(box)) return null;
    const free = skip.slice(0, 16).map((b) => b.map(Math.round));
    const w = await this.#ask(["W", ...box, quiet, first, most, free.length, ...free.flat()].join(" "), signal, most + 1200, undefined, true);
    return w && { calm: w[1] === "1", changes: +w[2], frames: +w[3], ms: +w[4] };
  }
  async move({ x, y }, signal) {
    if (!whole([x, y])) return false;
    const { was } = this;
    this.was = { x, y };
    if (this.pace?.slow() && (was?.x !== x || was?.y !== y)) {
      if (was) for (const p of this.pace.way(was, { x, y }).slice(0, -1)) await this.#ask(`M ${p.x} ${p.y}`, signal, 800), await sleep(16, undefined, { signal });
      const there = (await this.#ask(`M ${x} ${y}`, signal, 800))?.[0] === "Y";
      await sleep(this.pace.REST, undefined, { signal });
      return there;
    }
    return (await this.#ask(`M ${x} ${y}`, signal, 800))?.[0] === "Y";
  }
  // The picture that a click will be held against.
  guard(box, signal) {
    return whole(box) ? this.#ask("G " + box.join(" "), signal, 1500, (w, c) => this.#picture(w, c)) : Promise.resolve(null);
  }
  // Clicks if the place still looks as in the picture just given out. If not,
  // nothing was pressed, and "pic" is how it looks now. Null: it ended, and nobody
  // knows whether it clicked.
  // "anyway" leaves out the comparison, for a place that never stops moving.
  click(button, times, anyway, signal) {
    const code = button === "right" ? 0x111 : 0x110;
    return this.#ask(`C ${code} ${times} ${anyway ? 1 : 0}`, signal, 1800, async (w, child) => {
      if (w[0] === "Y") return { sent: true, gap: +w[1] };
      // Without a picture it could not look, and nothing was pressed.
      return { sent: false, pic: w[0] === "N" ? await this.#picture(w, child) : null };
    });
  }
}
// One for pressing and one for the pictures of the model, so that neither waits
// for the other. Both stay warm between two requests.
const all = {};
const shared = (what) => (all[what] ??= new Hand());
module.exports = { Hand, shared };
