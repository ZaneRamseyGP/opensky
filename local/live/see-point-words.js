"use strict";
// The installed text reader, kept warm: starting tesseract took about 80 ms for
// every piece of a picture. A few processes at most, which end when nobody asks.
// Same reader, same letters, same table as the program itself gives.
const { spawn } = require("node:child_process");
const path = require("node:path");
const file = path.join(__dirname, "see-point/words");
const IDLE = 90000;

class Words {
  constructor({ most = 5, launch = spawn } = {}) {
    Object.assign(this, { most, launch, free: [], all: new Set(), waiting: [], broken: 0 });
  }
  get usable() {
    return this.broken < 3;
  }
  #start() {
    const child = this.launch("/usr/bin/nice", ["-n", "5", file], {
      env: { LANG: "C.UTF-8", OMP_THREAD_LIMIT: "1", HOME: "/nonexistent", PATH: "/usr/bin" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.all.add(child);
    child.parts = [];
    child.size = 0;
    child.fresh = true;
    const gone = () => {
      if (!this.all.delete(child)) return;
      clearTimeout(child.idle);
      this.free = this.free.filter((c) => c !== child);
      if (child.fresh) this.broken++;
      child.done?.(null);
      this.#next();
    };
    child.once("error", gone);
    child.once("close", gone);
    child.stdin.on("error", () => {});
    child.stdout.on("data", (d) => {
      child.parts.push(d);
      child.size += d.length;
      this.#take(child);
    });
    for (const s of [child, child.stdin, child.stdout]) s.unref?.();
    return child;
  }
  #take(child) {
    let all = Buffer.concat(child.parts, child.size);
    if (child.fresh) {
      const end = all.indexOf(10);
      if (end < 0) return;
      child.fresh = false;
      this.broken = 0;
      all = all.subarray(end + 1);
      child.parts = [all];
      child.size = all.length;
    }
    const end = all.indexOf(10);
    if (end < 0) return;
    const n = Number(all.subarray(0, end));
    if (n > 0 && all.length < end + 1 + n) return;
    child.parts = [];
    child.size = 0;
    child.done?.(n < 0 ? null : all.subarray(end + 1, end + 1 + n).toString("utf8"));
  }
  // Starts some before they are needed.
  warm(n = this.most) {
    if (!this.usable) return;
    while (this.all.size < Math.min(n, this.most)) this.#rest(this.#start());
  }
  #rest(child) {
    this.free.push(child);
    child.idle = setTimeout(() => {
      if (this.free.includes(child)) child.stdin.end();
    }, IDLE);
    child.idle.unref?.();
  }
  #next() {
    while (this.waiting.length) {
      const child = this.free.pop() ?? (this.all.size < this.most ? this.#start() : null);
      if (!child) return;
      clearTimeout(child.idle);
      this.waiting.shift()(child);
    }
  }
  // image: { w, h, data }. Answers the table, or null when it could not be read.
  async read({ w, h, data }, mode, { signal, ms = 6000 } = {}) {
    signal?.throwIfAborted();
    const child = await new Promise((got) => {
      this.waiting.push(got);
      this.#next();
    });
    if (!this.all.has(child)) return null;
    let timer, stop;
    const text = await new Promise((done) => {
      child.done = done;
      stop = () => {
        child.kill("SIGKILL");
        done(null);
      };
      if (signal?.aborted) return stop();
      timer = setTimeout(stop, ms);
      signal?.addEventListener("abort", stop, { once: true });
      child.stdout.ref?.();
      child.stdin.write(`${mode} ${w} ${h}\n`);
      child.stdin.write(data);
    });
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    child.done = null;
    child.stdout.unref?.();
    if (this.all.has(child) && !child.killed) this.#rest(child);
    this.#next();
    signal?.throwIfAborted();
    return text;
  }
  close() {
    for (const c of this.all) c.stdin.end();
  }
}
let one;
const shared = () => (one ??= new Words());
module.exports = { Words, shared };
