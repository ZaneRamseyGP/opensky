"use strict";
// The program that starts everything, with stand-ins for the services and the app. A part that
// isn't installed is left out. A part that breaks is not kept quiet.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const HEALTHY = `#!/usr/bin/python3
import http.server, os, socket
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b'{"status":"ok"}'
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H, bind_and_activate=False)
s.socket = socket.socket(fileno=int(os.environ["OPENSKY_LISTEN_FD"]))
s.serve_forever()
`;
// The app: looks at both services after a while, writes down what it found and ends.
const APP = `#!/usr/bin/python3
import os, socket, time
time.sleep(1.2)
out = []
for port in (18086, 18178):
    s = socket.socket(); s.settimeout(1)
    try:
        s.connect(("127.0.0.1", port)); s.sendall(b"GET /health HTTP/1.0\\r\\n\\r\\n"); out.append("answers" if s.recv(12).endswith(b"200") else "?")
    except ConnectionRefusedError: out.append("refused")
    except TimeoutError: out.append("hangs")
open(os.path.join(os.environ["HOME"], "seen"), "w").write(" ".join(out))
`;

function start(t, vision, speech) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "launcher-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, text) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: 0o755 });
  };
  // Other ports, so that a running Opensky doesn't matter, and no message on the desktop.
  const source = fs.readFileSync(path.join(__dirname, "../launcher/opensky"), "utf8");
  const changed = source.replace("(8086, ", "(18086, ").replace("(8178, ", "(18178, ").replace("/usr/bin/notify-send", "/usr/bin/true");
  assert.equal((changed.match(/\(18\d{3}, /g) ?? []).length, 2);
  put("repo/local/launcher/opensky", changed);
  put("repo/local/vision/serve", vision);
  put("repo/local/speech/serve", speech);
  put("repo/node_modules/electron/dist/electron", APP);
  fs.mkdirSync(path.join(dir, "home"));
  const run = spawnSync("/usr/bin/python3", [path.join(dir, "repo/local/launcher/opensky")], {
    env: { PATH: "/usr/bin", HOME: path.join(dir, "home") }, encoding: "utf8", timeout: 20000,
  });
  const seen = path.join(dir, "home/seen");
  return { code: run.status, said: run.stderr, seen: fs.existsSync(seen) && fs.readFileSync(seen, "utf8") };
}
const exits = (code) => `#!/bin/sh\nexit ${code}\n`;

test("with everything there, both services answer", (t) => {
  assert.deepEqual(start(t, HEALTHY, HEALTHY), { code: 0, said: "", seen: "answers answers" });
});
test("the app runs without what isn't installed, and nothing waits for it", (t) => {
  assert.deepEqual(start(t, exits(3), HEALTHY), { code: 0, said: "", seen: "refused answers" });
  assert.deepEqual(start(t, exits(3), exits(3)), { code: 0, said: "", seen: "refused refused" });
});
test("a service that breaks still ends the start with a message", (t) => {
  const got = start(t, HEALTHY, exits(1));
  assert.equal(got.code, 1);
  assert.match(got.said, /port 18178 stopped unexpectedly/);
});
test("the services say themselves that they aren't installed", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "services-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const part of ["vision", "speech"]) {
    fs.mkdirSync(path.join(dir, part));
    for (const file of ["serve", "vision_host.py", "server.py", "server-fast.py"]) {
      const from = path.join(__dirname, "..", part, file);
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dir, part, file));
    }
    const run = spawnSync(path.join(dir, part, "serve"), { env: { PATH: "/usr/bin", HOME: dir }, encoding: "utf8", timeout: 20000 });
    assert.equal(run.status, 3, part + ": " + run.stderr);
    assert.match(run.stderr, /isn't installed\. See local\/BUILD\.md/);
  }
});
