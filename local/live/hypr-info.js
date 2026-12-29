"use strict";
// Read a fresh reply from the compositor. Never send an expression, user
// input, model output or a dispatch command. Never reuse a prior observation.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const fields = new Set([
  "clients",
  "layers",
  "monitors",
  "workspaces",
  "activewindow",
  "cursorpos",
]);
const limit = 4 * 1024 * 1024;
function unavailable() {
  return Error("Paused · Couldn't check the current desktop.");
}
function endpoint(env, name = ".socket.sock") {
  const dir = env.XDG_RUNTIME_DIR,
    signature = env.HYPRLAND_INSTANCE_SIGNATURE;
  if (!dir || !signature) return;
  if (!path.isAbsolute(dir) || !/^[A-Za-z0-9_-]{1,160}$/.test(signature))
    throw unavailable();
  const parent = path.join(dir, "hypr"),
    instance = path.join(parent, signature);
  const socket = path.join(instance, name);
  try {
    for (const folder of [dir, parent, instance]) {
      const meta = fs.lstatSync(folder);
      if (
        !meta.isDirectory() ||
        meta.uid !== process.getuid() ||
        meta.mode & 0o022
      )
        throw unavailable();
    }
    const stat = fs.lstatSync(socket);
    if (
      !stat.isSocket() ||
      stat.uid !== process.getuid() ||
      Buffer.byteLength(socket) > 107
    )
      throw unavailable();
    return socket;
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw unavailable();
  }
}
function receive(address, key, signal, timeout) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ path: address });
    let settled = false,
      bytes = 0;
    const chunks = [];
    function finish(err, raw) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      socket.destroy();
      if (err) reject(err);
      else resolve(raw);
    }
    const stop = () => finish(signal.reason);
    const fail = () => finish(unavailable());
    const timer = setTimeout(fail, timeout);
    socket.once("error", fail);
    socket.once("close", fail);
    socket.once("connect", () => {
      if (!settled) socket.write("j/" + key);
    });
    socket.on("data", (part) => {
      bytes += part.length;
      if (bytes > limit) return fail();
      chunks.push(part);
    });
    socket.once("end", () => {
      if (!settled) finish(null, Buffer.concat(chunks, bytes));
    });
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
  });
}
async function read(key, signal, { env = process.env, timeout = 1200 } = {}) {
  signal?.throwIfAborted();
  if (
    !fields.has(key) ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 1600
  )
    throw unavailable();
  const address = endpoint(env);
  // The normal CLI still works on installations without the standard socket
  // path. A failed read on an existing socket always stops this request.
  const raw = address
    ? await receive(address, key, signal, timeout)
    : (
        await exec("/usr/bin/hyprctl", ["-j", key], {
          signal,
          timeout,
          maxBuffer: limit,
          encoding: "buffer",
          env,
        })
      ).stdout;
  signal?.throwIfAborted();
  try {
    const value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(raw),
    );
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) !==
        ["clients", "monitors", "workspaces"].includes(key)
    )
      throw unavailable();
    if (
      key === "cursorpos" &&
      (!Number.isFinite(value.x) || !Number.isFinite(value.y))
    )
      throw unavailable();
    return value;
  } catch {
    throw unavailable();
  }
}
module.exports = { read, endpoint };
