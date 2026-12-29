"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const child = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");
assert.equal(__dirname, "/opt/opensky/local/tests");
assert.equal(process.env.HOME, "/sandbox");
assert.equal(process.env.XDG_RUNTIME_DIR, "/run/w");
assert.ok(fs.existsSync("/check/inner.sh") && fs.existsSync("/run/w/session"));
for (const path of ["/home", "/run/user", "/dev/input", "/dev/dri/card0"])
  assert.ok(!fs.existsSync(path));
const ctl = (k) =>
  JSON.parse(child.execFileSync("/usr/bin/hyprctl", ["-j", k]));
assert.deepEqual(
  ctl("monitors").map((m) => m.name),
  ["WAYLAND-1"],
);
assert.deepEqual(ctl("clients"), []);
const api = require("../live/omarchy-window");
async function test() {
  const app = child.spawn("/usr/bin/plain", [], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    let w;
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      w = ctl("clients").find((c) => c.pid === app.pid);
      if (w?.mapped && w.title) break;
    }
    assert.ok(w?.mapped);
    await sleep(400);

    const signal = AbortSignal.timeout(5000);
    const source = ctl("activeworkspace").id;
    const proposal = await api.preview(4, signal);
    console.log(proposal.label);
    assert.equal(ctl("activewindow").workspace.id, source);
    await assert.rejects(api.change({ ...proposal }, signal), /review/);
    console.log(await api.change(proposal, signal));
    await assert.rejects(api.change(proposal, signal), /review/);
    assert.equal(ctl("clients").find((c) => c.pid === app.pid).workspace.id, 4);
    assert.equal(ctl("activeworkspace").id, source);
    console.log("PASS one reviewed, targeted, silent move");
  } finally {
    app.kill();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
