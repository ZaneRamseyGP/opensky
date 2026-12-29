// Run only in headless-test.sh. No model, real input or affirmative approval.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rt = process.env.XDG_RUNTIME_DIR;
assert.match(rt, /^\/tmp\/opensky-test\.\w{8}$/);
assert.ok(process.env.SWAYSOCK?.startsWith(rt + "/sway-ipc."));
assert.equal(app.getPath("userData"), rt + "/profile");
assert.equal(process.env.HOME, rt + "/home");
assert.ok(!process.env.HYPRLAND_INSTANCE_SIGNATURE);
const sway = (...args) => execFileSync("/usr/bin/swaymsg", args).toString();
assert.deepEqual(
  JSON.parse(sway("-t", "get_outputs", "-r")).map((o) => o.name),
  ["HEADLESS-1"],
);
const root = "../../app/";
const linux = require(root + "linux");
let cursor = { x: 20, y: 20 },
  dispatches = 0,
  expected,
  ratio;
function mouse(view, x, y) {
  for (const type of ["mouseMove", "mouseDown", "mouseUp"])
    view.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
}
const fake = linux.linux(
  { HYPRLAND_INSTANCE_SIGNATURE: "test" },
  async (file, args, stdin) => {
    if (file === "hyprctl" && args[0] === "-j" && args[1] === "cursorpos")
      return Buffer.from(JSON.stringify(cursor));
    if (file === "hyprctl" && args[0] === "dispatch") {
      const hit = /^hl\.dsp\.cursor\.move\(\{ x = (\d+), y = (\d+) \}\)$/.exec(
        args[1],
      );
      assert.ok(hit);
      cursor = { x: +hit[1], y: +hit[2] };
      assert.deepEqual(cursor, expected);
      return Buffer.from("ok");
    }
    if (file === "wlrctl" && args.join(" ") === "pointer click left") {
      assert.deepEqual(cursor, expected);
      assert.equal(BrowserWindow.getFocusedWindow(), target);
      assert.equal(dispatches++, 0);
      const b = target.getContentBounds();
      mouse(
        target.webContents,
        Math.round(cursor.x / ratio - b.x),
        Math.round(cursor.y / ratio - b.y),
      );
      return Buffer.alloc(0);
    }
    if (file === "hyprctl" && args[0] === "-j" && args[1] === "monitors")
      return Buffer.from(
        '[{"x":0,"y":0,"width":1280,"height":800,"scale":1,"transform":0,"name":"HEADLESS-1"}]',
      );
    if (file === "grim" && args[1] === "HEADLESS-1")
      return execFileSync("/usr/bin/grim", ["-o", "HEADLESS-1", "-"]);
    if (file === "wtype" && args.join(" ") === "-k Tab") {
      assert.equal(BrowserWindow.getFocusedWindow(), target);
      keyCount++;
      const view = BrowserWindow.getFocusedWindow().webContents;
      view.sendInputEvent({ type: "keyDown", keyCode: "Tab" });
      view.sendInputEvent({ type: "keyUp", keyCode: "Tab" });
      return Buffer.alloc(0);
    }
    throw Error("Unexpected driver action " + file);
  },
);
linux.linux = () => fake;
require(root + "hotkey").Hotkey.prototype.start = async () => null;
require(root + "on-device").OnDevice.prototype.start = async () => {
  throw Error("No models allowed");
};
fs.mkdirSync(rt + "/profile", { recursive: true });
fs.writeFileSync(
  rt + "/profile/preferences.json",
  JSON.stringify({
    provider: "here",
    onboarded: true,
    language: "en",
    reviewMode: "all",
    asksLess: true,
    automaticUpdates: false,
    autoListen: false,
    voice: false,
  }),
);
const stock = require(root + "main").companion;
const actions = require("./actions");
let target,
  panel,
  keyCount = 0;
const events = [];
actions.onState((event) => {
  events.push(event);
  console.log(event);
});
async function until(check, why) {
  for (let i = 0; i < 30; i++) {
    if (await check()) return;
    await wait(75);
  }
  throw Error(why);
}
async function show(w) {
  w.show();
  w.focus();
  await wait(80);
  sway('[title="' + w.getTitle() + '"] focus');
  await wait(100);
  assert.ok(w.isFocused(), w.getTitle());
}
async function focusPair() {
  await show(target);
  await show(panel);
}
app
  .whenReady()
  .then(async () => {
    await until(() => stock.ready(), "bar not ready");
    await wait(1300);
    sway("focus_follows_mouse no");
    sway("mouse_warping none");
    const initial = BrowserWindow.getAllWindows();
    assert.ok(
      initial.some((w) => w.webContents.getURL().endsWith("/bar.html")),
    );
    console.log(
      "stock",
      initial.map((w) => w.webContents.getURL().split("/").pop()),
    );
    target = new BrowserWindow({ show: false, width: 650, height: 420 });
    await target.loadURL(
      'data:text/html,<title>Test Target</title><input id="a" autofocus><input id="b">',
    );
    panel = new BrowserWindow({
      show: false,
      width: 380,
      height: 240,
      alwaysOnTop: true,
      resizable: false,
    });
    await panel.loadURL(
      "data:text/html,<title>Test Control</title><button>Stop</button>",
    );
    await show(panel);
    sway('[title="Test Control"] floating enable, move position 800 0');
    await show(target);
    await show(
      initial.find((w) => w.webContents.getURL().endsWith("/bar.html")),
    );
    await show(panel);
    await target.webContents.executeJavaScript(
      'document.querySelector("#a").focus()',
    );
    assert.equal(await actions.run("press Tab", panel), true);
    await wait(150);
    assert.equal(keyCount, 1);
    assert.equal(
      await target.webContents.executeJavaScript("document.activeElement.id"),
      "b",
    );
    console.log("PASS target received Tab");
    await focusPair();
    const work = actions.run("type stop-this", panel);
    const review = () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("/review.html"),
      );
    await until(() => review()?.isVisible(), "approval not visible");
    assert.ok(events.some((e) => e.state === "approval"));
    const text = await review().webContents.executeJavaScript(
      "document.body.innerText",
    );
    console.log("preview", text);
    assert.match(text, /stop-this/);
    assert.ok(
      initial
        .find((w) => w.webContents.getURL().endsWith("/bar.html"))
        .isVisible(),
    );
    actions.stopAll();
    assert.equal(await work, false);
    await until(() => !review(), "review left open");
    assert.equal(keyCount, 1);
    assert.equal(
      await target.webContents.executeJavaScript(
        'document.querySelector("#b").value',
      ),
      "",
    );
    assert.equal(actions.busy(), false);
    console.log("PASS real approval, cancel and no typing");
    await target.webContents.executeJavaScript(
      `document.body.innerHTML='<button style="position:absolute;left:32px;top:16px;width:160px;height:65px;background:white;color:black;font:32px sans-serif;border:0">Save</button>'`,
    );
    await target.webContents.executeJavaScript(
      `window.hits=0;document.querySelector('button').onclick=function(){window.hits++;this.style.background="green"};void 0;`,
    );
    await show(target);
    sway(
      '[title="Test Target"] floating enable, resize set width 550 px height 435 px, move position 0 0',
    );
    await wait(400);
    const bounds = target.getContentBounds();
    ratio = await target.webContents.executeJavaScript(
      "window.devicePixelRatio",
    );
    const region =
      [(bounds.x + 40) * ratio, (bounds.y + 21) * ratio].join(",") +
      " " +
      144 * ratio +
      "x" +
      55 * ratio;
    const png = execFileSync("/usr/bin/grim", ["-g", region, "-"]);
    const { box } = JSON.parse(
      execFileSync(
        __dirname + "/../benchmarks/venv/bin/python",
        [
          "-B",
          __dirname + "/verify-label.py",
          "--region=" + region,
          "--label=Save",
        ],
        { input: png },
      ),
    );
    assert.ok(box, "label missing in isolated test window");
    await show(panel);
    const wrong = await actions.run("Click Save", panel, {
      region,
      box: [box[0] + 4, ...box.slice(1)],
      label: "Save",
    });
    assert.equal(wrong, false);
    assert.ok(!review());
    await focusPair();
    expected = {
      x: box[0] + Math.floor(box[2] / 2),
      y: box[1] + Math.floor(box[3] / 2),
    };
    const launch = performance.now();
    const attempt = actions.run("Click Save", panel, {
      region,
      box,
      label: "Save",
    });
    await until(() => review()?.isVisible(), "guided review missing");
    assert.ok(
      await review().webContents.executeJavaScript(
        'document.querySelector("#preview").naturalWidth>0 && !document.querySelector("#ring").hidden',
      ),
    );
    console.log("PASS guarded click preview, stale label rejected");
    const preview = performance.now();
    async function inertReview() {
      // Private fixture only. Never send an approval IPC message or call
      // a production driver; the only possible target is our test page.
      assert.equal(app.getPath("userData"), rt + "/profile");
      assert.equal(
        await target.webContents.executeJavaScript(
          'document.querySelector("button").innerText',
        ),
        "Save",
      );
      const win = review();
      assert.ok(
        win.isVisible() &&
          win.webContents.getURL().endsWith("/controls/review.html"),
      );
      await wait(550);
      const [x, y] = await win.webContents.executeJavaScript(
        `(()=>{const b=document.getElementById('allow');const r=b.getBoundingClientRect();if (b.disabled || !r.width)throw Error('disabled');return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()`,
      );
      mouse(win.webContents, x, y);
    }
    await inertReview();
    const allowed = performance.now();
    const ok = await attempt;
    console.log("RESULT", {
      ok,
      dispatches,
      toPreview: preview - launch,
      afterAllow: performance.now() - allowed,
    });
    assert.equal(ok, true);
    assert.equal(dispatches, 1);
    assert.equal(await target.webContents.executeJavaScript("window.hits"), 1);
    await until(() => !review(), "click review left open");
    await target.webContents.executeJavaScript(
      'document.querySelector("button").style.background="white"',
    );
    await focusPair();
    const changed = actions.run("Click Save", panel, {
      region,
      box,
      label: "Save",
    });
    await until(() => review()?.isVisible(), "second review missing");
    await target.webContents.executeJavaScript(
      'document.querySelector("button").style.left="110px"',
    );
    await inertReview();
    assert.equal(await changed, false);
    assert.equal(ok, true);
    assert.equal(dispatches, 1);
    assert.equal(await target.webContents.executeJavaScript("window.hits"), 1);
    console.log("PASS one inert click, no second dispatch after movement");
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
