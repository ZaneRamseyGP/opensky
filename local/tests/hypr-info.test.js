"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const { once } = require("node:events");
const { read, endpoint } = require("../live/hypr-info");

async function lab(t, onData) {
  const dir = fs.mkdtempSync("/tmp/opensky-hypr-check-");
  const env = { XDG_RUNTIME_DIR: dir, HYPRLAND_INSTANCE_SIGNATURE: "test_123" };
  const session = dir + "/hypr/test_123";
  fs.mkdirSync(session, { recursive: true, mode: 0o700 });
  const path = session + "/.socket.sock";
  const open = new Set(),
    keys = [];
  const server = net.createServer((sock) => {
    open.add(sock);
    sock.on("error", () => {});
    sock.on("close", () => open.delete(sock));
    sock.once("data", (command) => {
      keys.push(command.toString());
      onData(sock, keys);
    });
  });
  server.listen(path);
  await once(server, "listening");
  t.after(async () => {
    for (const socket of open) socket.destroy();
    const closed = once(server, "close");
    server.close();
    await closed;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(endpoint(env), path);
  return { env, dir, path, keys };
}
test("the desktop query protocol only transmits named reads and never caches replies", async (t) => {
  const { env, keys } = await lab(t, (sock, keys) => {
    sock.write('{"x":');
    setImmediate(() => sock.end(keys.length + ',"y":15}'));
  });
  for (let n = 1; n <= 3; n++)
    assert.deepEqual(await read("cursorpos", undefined, { env }), {
      x: n,
      y: 15,
    });
  for (const key of [
    "dispatch",
    "activewindow; dispatch",
    "clients\n",
    "version",
    "j/clients",
    null,
    {},
  ])
    await assert.rejects(read(key, undefined, { env }), /Paused/);
  assert.deepEqual(keys, Array(3).fill("j/cursorpos"));
});
test("cancellation and timeout release a stalled query, without reissuing it", async (t) => {
  const stop = new AbortController();
  const { env, keys } = await lab(t, () => stop.abort());
  await assert.rejects(read("layers", stop.signal, { env }), {
    name: "AbortError",
  });
  await assert.rejects(read("clients", stop.signal, { env }), {
    name: "AbortError",
  });
  await assert.rejects(
    read("activewindow", undefined, { env, timeout: 50 }),
    /Paused/,
  );
  assert.deepEqual(keys, ["j/layers", "j/activewindow"]);
});
test("malformed, truncated, oversized, UTF-8 and mismatched responses pause", async (t) => {
  const chunks = [
    "{",
    "wrong",
    "[]",
    "null",
    "3",
    Buffer.from([123, 34, 255, 34, 58, 49, 125]),
    '{"x":1}',
    " ".repeat(4194305) + "{}",
  ];
  const { env, keys } = await lab(t, (sock, keys) =>
    sock.end(chunks[keys.length - 1]),
  );
  for (const _ of chunks)
    await assert.rejects(read("cursorpos", undefined, { env }), /Paused/);
  assert.equal(keys.length, chunks.length);
});
test("untrusted paths and non-socket endpoints are refused", async (t) => {
  const { env, dir, keys } = await lab(t, () => {});
  for (const s of ["..", "/absolute", "../second", "bad\nname"])
    assert.throws(
      () => endpoint({ ...env, HYPRLAND_INSTANCE_SIGNATURE: s }),
      /Paused/,
    );
  fs.symlinkSync(dir + "/hypr/test_123", dir + "/hypr/alias");
  assert.throws(
    () => endpoint({ ...env, HYPRLAND_INSTANCE_SIGNATURE: "alias" }),
    /Paused/,
  );
  fs.mkdirSync(dir + "/hypr/fake", { mode: 0o700 });
  fs.writeFileSync(dir + "/hypr/fake/.socket.sock", "");
  assert.throws(
    () => endpoint({ ...env, HYPRLAND_INSTANCE_SIGNATURE: "fake" }),
    /Paused/,
  );
  fs.chmodSync(dir + "/hypr", 0o777);
  assert.throws(() => endpoint(env), /Paused/);
  assert.deepEqual(keys, []);
});

test("workspace counts only accept a workspace list from the named local read", async (t) => {
  const { env, keys } = await lab(t, (socket, seen) =>
    socket.end(seen.length === 1 ? '[{"id":2}]' : '{"id":3}'),
  );
  assert.deepEqual(await read("workspaces", undefined, { env }), [{ id: 2 }]);
  await assert.rejects(read("workspaces", undefined, { env }), /Paused/);
  assert.equal(keys.length, 2);
});
