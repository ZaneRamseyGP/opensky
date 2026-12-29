"use strict";
// Only tests/hypr-mic.sh may start this fixture. No real user bus, devices,
// network, credentials, microphones, model servers or browser profiles.
const { app, BrowserWindow } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
assert.equal(process.env.OPENSKY_PRIVATE_LAB, "yes");
assert.equal(process.env.HOME, "/sandbox");
assert.equal(process.env.XDG_RUNTIME_DIR, "/run/w");
assert.equal(fs.realpathSync(process.cwd()), "/opt/opensky/local");
assert.ok(process.argv.includes("--bar-only"));
assert.ok(app.getPath("userData").startsWith("/tmp/"));
assert.ok(process.env.HYPRLAND_INSTANCE_SIGNATURE && !process.env.SWAYSOCK);
for (const f of [
  "/dev/input",
  "/home",
  "/run/user",
  "/usr/bin/firefox",
  "/run/w/pulse/native",
])
  assert.ok(!fs.existsSync(f), f);
const ctl = (...args) =>
  JSON.parse(
    execFileSync("/usr/bin/hyprctl", ["-j", ...args], {
      encoding: "utf8",
      timeout: 1800,
    }),
  );
const displays = ctl("monitors");
assert.equal(displays.length, 1);
assert.equal(displays[0].name, "WAYLAND-1");
assert.equal(displays[0].scale, 2);
let bar, target;
const modeName = process.env.TEST_MIC;
assert.ok(["silent", "speech"].includes(modeName));
assert.ok(app.commandLine.hasSwitch("use-fake-device-for-media-stream"));
assert.ok(app.commandLine.hasSwitch("use-fake-ui-for-media-stream"));
assert.equal(
  app.commandLine.getSwitchValue("use-file-for-fake-audio-capture"),
  "/tmp/" + modeName + ".wav%noloop",
);
assert.equal(process.env.OPENSKY_WHISPER_PORT, "18178");
assert.ok(!fs.existsSync("/dev/snd"));
const task = require("../live/task");
require("../main");
const js = (code) =>
  bar.webContents.executeJavaScript(
    "(()=>{const $=s=>document.querySelector(s);" + code + "})()",
  );
async function until(fn, label, ms = 4500) {
  const end = performance.now() + ms;
  do {
    if (await fn()) return;
    await wait(40);
  } while (performance.now() < end);
  throw Error("Timeout " + label);
}
function key(keyCode) {
  for (const type of keyCode === "Enter"
    ? ["keyDown", "char", "keyUp"]
    : ["keyDown", "keyUp"])
    bar.webContents.sendInputEvent({ type, keyCode });
}
async function refocus() {
  bar.show();
  await until(
    () =>
      ctl("clients").some(
        (w) => w.pid === process.pid && w.title === "Opensky" && w.mapped,
      ),
    "mapped bar",
  );
  const w = ctl("clients").find(
    (w) => w.pid === process.pid && w.title === "Opensky",
  );
  assert.match(w.address, /^0x[0-9a-f]+$/i);
  execFileSync("/usr/bin/hyprctl", [
    "dispatch",
    'hl.dsp.focus({ window = "address:' + w.address + '" })',
  ]);
  await until(() => bar.isFocused(), "bar focus");
}
async function submit(text) {
  await refocus();
  await until(
    () => bar.isFocused() && js('return !$("#prompt").hidden'),
    "prompt",
  );
  await js('$("#prompt").focus()');
  await bar.webContents.insertText(text);
  assert.equal(await js('return $("#prompt").value'), text);
  console.log("TYPE", text);
  key("Enter");
}

const off = () =>
  js(
    "return !voice && !audioReady && !stream && !context && !$('.strip-status').classList.contains('live-mic')",
  );
app
  .whenReady()
  .then(async () => {
    await wait(1100);
    const windows = BrowserWindow.getAllWindows();
    console.log(
      "WINDOWS",
      windows.map((w) => [
        w.getTitle(),
        w.isVisible(),
        w.webContents.getURL().split("/").pop(),
      ]),
    );
    assert.ok(
      !windows.some((w) => w.getTitle() === "Opensky Live" && w.isVisible()),
    );
    bar = windows.find((w) => w.webContents.getURL().endsWith("/bar.html"));
    assert.ok(bar && task.active());
    assert.ok(!fs.existsSync("/sandbox/.hermes"));
    assert.ok(!fs.existsSync("/sandbox/.local/bin/workstation-ai"));
    fs.mkdirSync("/sandbox/Work", { recursive: true, mode: 0o700 });

    target = spawn(
      "/usr/bin/foot",
      ["--app-id=lab-background", "--", "/usr/bin/sleep", "48"],
      { stdio: "ignore" },
    );
    await until(
      () => ctl("activewindow").pid === target.pid,
      "fixture foreground",
    );
    await refocus();
    await wait(550);
    assert.equal(await off(), true);
    assert.equal(await js("return prefs.localTask"), true);
    assert.equal(await js("return mode"), "idle");
    console.log("PASS", modeName, "mic off on launch");
    const [x, y] = await js(
      'const g=$("#go");if(g.hidden||!g.classList.contains("mic"))throw Error("No microphone");const b=g.getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)];',
    );
    const start = performance.now();
    for (const type of ["mouseMove", "mouseDown", "mouseUp"])
      bar.webContents.sendInputEvent({
        type,
        x,
        y,
        button: "left",
        clickCount: 1,
      });

    await until(
      () =>
        js(
          "return voice&&audioReady&&stream?.active&&context?.state==='running'",
        ),
      "active fake audio",
    );
    await js(
      "window.testTrack=stream.getAudioTracks()[0];window.testContext=context",
    );
    assert.equal(await js("return window.testTrack.readyState"), "live");
    const connected = performance.now();
    await until(
      () =>
        js(
          "return window.testTrack.readyState==='ended' && window.testContext.state==='closed'",
        ),
      "real media track and context ended",
      modeName === "silent" ? 14300 : 5600,
    );
    const elapsed = Math.round(performance.now() - start);
    assert.equal(await off(), true);
    console.log(
      "PASS",
      modeName,
      "real track ended",
      elapsed,
      "ms from press,",
      Math.round(performance.now() - connected),
      "ms from first PCM",
    );
    if (modeName === "silent") {
      assert.ok(elapsed >= 11600 && elapsed <= 14000);
      assert.equal(task.active().turns.length, 0);
    } else {
      assert.ok(elapsed < 5900);
      await until(
        () => /local skills and guides/i.test(task.active().last?.text || ""),
        "first speech resolved",
        5500,
      );
      const answer = task.active().last.text;
      const count = task.active().turns.length;
      await wait(Math.max(0, 10400 - (performance.now() - start)));
      assert.equal(await off(), true);
      assert.equal(task.active().last.text, answer);
      assert.equal(task.active().turns.length, count);
      console.log("PASS first response retained after second request");
    }
    await submit("display");
    await until(
      () => js('return $(".tasktext")?.innerText.includes("3456×2234")'),
      "keyboard display result",
    );
    assert.ok(await off());
    console.log("PASS", modeName, "keyboard usable without restarting capture");
    target.kill();
    app.exit(0);
  })
  .catch(async (e) => {
    console.error(modeName, e);
    try {
      console.error(
        "BAR",
        await js("return document.body.innerText.slice(0,400)"),
        "ACTIVE",
        ctl("activewindow").class,
        "TASK",
        task.active()?.last?.text?.slice(0, 175),
      );
    } catch {}
    target?.kill();
    app.exit(1);
  });
