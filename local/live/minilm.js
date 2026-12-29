"use strict";
// Only bounded text goes into the private CPU worker. Only numeric embeddings
// come back. The host application owns all matching and user interaction.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

const filename = "all-MiniLM-L6-v2-Q8_0.gguf";
const digest =
  "263215c3cadd6e16740741a7624ab4cbb6c8e777688bd5331ecfbf5681c2f8ed";
const unusedMs = 20000;
const noop = () => {};
function batch(strings) {
  if (!Array.isArray(strings) || !strings.length || strings.length > 8)
    return null;
  const input = [];
  const count = strings.length;
  for (let i = 0; i < count; i++) {
    const text = strings[i];
    if (
      !Object.hasOwn(strings, i) ||
      typeof text !== "string" ||
      text.length > 155 ||
      !text.trim() ||
      /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text)
    )
      return null;
    input.push(text);
  }
  return input;
}

function normalize(vectors, count) {
  if (!Array.isArray(vectors) || vectors.length !== count) return false;
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== 384 || !v.every(Number.isFinite))
      return false;
    const norm = Math.hypot(...v);
    if (!Number.isFinite(norm) || norm === 0) return false;
    for (let i = 0; i < v.length; i++) v[i] /= norm;
  }
  return true;
}

function parseLines(stream, limit, receive, failed) {
  let rest = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    try {
      rest += chunk;
      let end;
      while ((end = rest.indexOf("\n")) !== -1) {
        if (end > limit) throw Error();
        const line = rest.slice(0, end);
        rest = rest.slice(end + 1);
        receive(JSON.parse(line));
      }
      if (rest.length > limit) throw Error();
    } catch {
      failed();
    }
  });
  stream.on("error", failed);
}
function sandboxArgs(root) {
  const runtime = path.join(
    os.homedir(),
    ".local/share/muse-glimmer/llama-b13520",
  );
  const lab = os.homedir() === "/sandbox" && fs.existsSync("/check/inner.sh");
  const location = lab ? "/opt/llama-b13520" : runtime;
  const model = path.join(root, "decision-models", filename);
  return [
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--clearenv",
    "--ro-bind",
    "/usr",
    "/usr",
    "--symlink",
    "usr/bin",
    "/bin",
    "--symlink",
    "usr/lib",
    "/lib",
    "--symlink",
    "usr/lib",
    "/lib64",
    "--ro-bind",
    "/etc/ld.so.cache",
    "/etc/ld.so.cache",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--tmpfs",
    "/run",
    "--tmpfs",
    "/sandbox",
    "--ro-bind",
    location,
    "/llama",
    "--ro-bind",
    model,
    "/model.gguf",
    "--ro-bind",
    __filename,
    "/bridge.js",
    "--setenv",
    "HOME",
    "/sandbox",
    "--setenv",
    "PATH",
    "/usr/bin",
    "--setenv",
    "LANG",
    "C.UTF-8",
    "--setenv",
    "OUTER_NET",
    fs.readlinkSync("/proc/self/ns/net"),
    "--chdir",
    "/sandbox",
    "/usr/bin/node",
    "/bridge.js",
    "--private-minilm",
  ];
}

class MiniLM {
  constructor({ root = path.resolve(__dirname, "..") } = {}) {
    this.root = path.resolve(root);
    this.state = null;
    this.serial = 0;
    this.launch = spawn;
    this.idleMs = 60000;
    this.startMs = 6000;
    this.embedMs = 3000;
  }
  start() {
    const proc = this.launch("/usr/bin/bwrap", sandboxArgs(this.root), {
      env: { PATH: "/usr/bin", LANG: "C.UTF-8" },
      stdio: ["pipe", "pipe", "ignore"],
      shell: false,
      cwd: "/",
    });
    // The active request deadline keeps Node alive. Idle pipe handles must
    // not extend the application lifetime after its last window has closed.
    proc.unref?.();
    proc.stdin.unref?.();
    proc.stdout.unref?.();
    const state = (this.state = { proc, ready: false, job: null });
    const fail = () => {
      if (this.state === state) this.stop();
    };
    // A request that arrives during preparation inherits this launch deadline.
    state.deadline = setTimeout(fail, this.startMs);
    proc.on("error", fail);
    proc.once("exit", fail);
    proc.stdin.on("error", fail);
    proc.stdout.once("end", fail);
    parseLines(
      proc.stdout,
      96 * 1024,
      (msg) => {
        if (this.state !== state) return;
        const job = state.job;
        if (!state.ready) {
          if (msg?.ready !== true || Object.keys(msg).length !== 1)
            return fail();
          state.ready = true;
          clearTimeout(state.deadline);
          if (job) this.send(state);
          else if (!state.preparing) fail();
          return;
        }
        if (!job) return fail();
        if (msg.id !== job.id || !normalize(msg.vectors, job.count))
          return fail();
        state.job = null;
        job.finish(msg.vectors);
        state.idle = setTimeout(fail, this.idleMs);
        state.idle.unref();
      },
      fail,
    );
    return state;
  }
  // Start the private CPU worker without a request. Only the caller that
  // launched it may release it, and only until the first accepted batch.
  prepare() {
    if (this.state) return noop;
    try {
      const state = this.start();
      const release = () => {
        if (this.state === state && state.preparing) this.stop();
      };
      state.deadline.unref();
      state.preparing = setTimeout(release, unusedMs);
      state.preparing.unref();
      return release;
    } catch {
      this.stop();
      return noop;
    }
  }
  send(state) {
    state.deadline = setTimeout(() => {
      if (this.state === state) this.stop();
    }, this.embedMs);
    try {
      state.proc.stdin.write(state.job.line);
    } catch {
      this.stop();
    }
  }
  async embed(strings, signal) {
    if (
      this.state?.job ||
      signal?.aborted ||
      (signal != null &&
        (typeof signal.addEventListener !== "function" ||
          typeof signal.removeEventListener !== "function"))
    )
      return null;
    let input, state;
    try {
      input = batch(strings);
      if (!input) return null;
      state = this.state || this.start();
    } catch {
      return null;
    }
    clearTimeout(state.idle);
    clearTimeout(state.preparing);
    state.preparing = null;
    return new Promise((resolve) => {
      const id = ++this.serial;
      const abort = () => {
        if (this.state === state && state.job?.id === id) this.stop();
      };
      state.job = {
        id,
        count: input.length,
        line: JSON.stringify({ id, input }) + "\n",
        finish: (value) => {
          clearTimeout(state.deadline);
          signal?.removeEventListener("abort", abort);
          resolve(signal?.aborted ? null : value);
        },
      };
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) return abort();
      if (state.ready) this.send(state);
      else state.deadline.ref();
    });
  }
  stop() {
    const state = this.state;
    if (!state) return;
    this.state = null;
    clearTimeout(state.idle);
    clearTimeout(state.preparing);
    clearTimeout(state.deadline);
    state.job?.finish(null);
    state.job = null;
    state.proc.stdin.destroy();
    state.proc.stdout.destroy();
    if (state.proc.exitCode == null && state.proc.signalCode == null)
      state.proc.kill("SIGKILL");
  }
}

async function privateBridge() {
  if (
    __filename !== "/bridge.js" ||
    process.cwd() !== "/sandbox" ||
    !process.env.OUTER_NET ||
    fs.readlinkSync("/proc/self/ns/net") === process.env.OUTER_NET ||
    Object.keys(os.networkInterfaces()).join(",") !== "lo" ||
    ["/home", "/run/user", "/dev/input", "/dev/uinput", "/dev/dri"].some((p) =>
      fs.existsSync(p),
    )
  )
    throw Error();
  // Fingerprint the read-only model bind mount once per private process.
  const fd = fs.openSync("/model.gguf", "r");
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size !== 25008064) throw Error();
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let length;
    while ((length = fs.readSync(fd, buffer)))
      hash.update(buffer.subarray(0, length));
    if (hash.digest("hex") !== digest) throw Error();
  } finally {
    fs.closeSync(fd);
  }

  const server = spawn(
    "/usr/bin/nice",
    [
      "-n", "8", "/llama/llama-server",
      "--offline", "--device", "none", "--no-op-offload", "--no-kv-offload",
      "--host", "127.0.0.1", "--port", "18083",
      "-m", "/model.gguf", "--embeddings", "--pooling", "mean",
      // A single server slot can process every input in one HTTP batch.
      "--parallel", "1", "-t", "4", "-tb", "4", "-ngl", "0",
      "--threads-http", "2", "--no-webui", "--no-warmup",
      "--poll", "0", "--poll-batch", "0",
      "-c", "512", "-b", "512", "-ub", "512",
    ],
    { stdio: "ignore", shell: false },
  );
  const quit = () => process.exit(1);
  server.once("error", quit);
  server.once("exit", quit);
  process.stdin.once("end", quit);
  process.stdout.once("error", quit);
  const deadline = Date.now() + 5000;
  while (true) {
    if (Date.now() > deadline) throw Error();
    try {
      await request("/health");
      break;
    } catch {}
    await delay(10);
  }

  let busy = false;
  const respond = async ({ id, input }) => {
    if (busy || !Number.isSafeInteger(id) || id < 1 || !batch(input))
      throw Error();
    busy = true;
    const { data } = await request("/v1/embeddings", { input });
    if (!Array.isArray(data) || data.length !== input.length) throw Error();
    const vectors = new Array(input.length);
    for (const { index, embedding } of data) {
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= input.length ||
        Object.hasOwn(vectors, index) ||
        !Array.isArray(embedding) ||
        embedding.length !== 384
      )
        throw Error();
      vectors[index] = embedding;
    }
    busy = false;
    process.stdout.write(JSON.stringify({ id, vectors }) + "\n");
  };
  parseLines(process.stdin, 4096, (msg) => respond(msg).catch(quit), quit);
  process.stdout.write('{"ready":true}\n');
}

// Use the local HTTP client directly. Never follow redirects or use a proxy.
function request(pathname, payload) {
  const http = require("node:http");
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port: 18083,
      path: pathname,
      method: payload ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(payload ? 2500 : 300),
    });
    req.once("error", reject);
    req.once("response", (res) => {
      const chunks = [];
      let length = 0;
      res.once("error", reject);
      res.on("data", (chunk) => {
        length += chunk.length;
        if (length > 96 * 1024) return res.destroy(new Error());
        chunks.push(chunk);
      });
      res.once("end", () => {
        try {
          if (res.statusCode !== 200) throw Error();
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.end(payload ? JSON.stringify(payload) : undefined);
  });
}

if (require.main === module && process.argv[2] === "--private-minilm")
  privateBridge().catch(() => process.exit(1));
module.exports = { MiniLM, filename };
