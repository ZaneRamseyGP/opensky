"use strict";
// Only tests/hypr-apps.sh may start this fixture. No real user bus, devices,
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
assert.ok(process.env.DBUS_SESSION_BUS_ADDRESS?.startsWith("unix:path=/tmp/"));
let target, bar;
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
async function click(label) {
  const [x, y] = await js(
    `const b=[...$("#sheet").querySelectorAll("button")].find(b=>b.innerText===${JSON.stringify(label)});const r=b.getBoundingClientRect();const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);if(!b.contains(document.elementFromPoint(x,y))||b.disabled)throw Error("Button blocked");return [x,y]`,
  );
  for (const type of ["mouseMove", "mouseDown", "mouseUp"])
    bar.webContents.sendInputEvent({
      type,
      x,
      y,
      button: "left",
      clickCount: 1,
    });
}

const fixture = `<!DOCTYPE html>
<meta charset="utf-8"><title>Fixture home</title>
<style>body{margin:230px 0 0 64px;font:22px sans-serif}
input,button{font:inherit;padding:18px;display:block;margin:14px 0}
[hidden=""]{display:none}</style>
<h1>Local dashboard</h1>
<button id="settings">Settings</button>
<button id="privacy" hidden>Privacy</button>
<input id="filter" aria-label="Filter">
<div hidden="until-found" id="match">X</div>
<script>
const el=id=>document.getElementById(id);
el("settings").onclick=e=>{
 if(e.isTrusted){
  if(!el("privacy").hidden){document.title="Duplicate click";return;}
  el("privacy").hidden=false;
  document.title="Settings ready";
 }
};
el("privacy").onclick=e=>{
 if(e.isTrusted) document.title="Privacy opened";
};
el("filter").oninput=e=>{
 if(e.isTrusted&&e.target.value==="test") document.title="Filter verified";
};
el("filter").onkeydown=e=>{
 if(e.key==="Enter")document.title="Unexpected Enter";
};
el("match").onbeforematch=()=>{document.title="Search matched"};
</script>`;
const view = () =>
  js(
    `return {text:$("#sheet").hidden?"":$(".tasktext")?.innerText||"", controls:[...$("#sheet").querySelectorAll("button")].map(b=>b.innerText)}`,
  );
async function reply(re, label) {
  let info;
  await until(
    async () => {
      info = await view();
      return re.test(info.text) && (!label || info.controls.includes(label));
    },
    re,
    5600,
  );
  console.log("BAR", info.text.slice(0, 210), info.controls);
}
const title = () =>
  ctl("clients").find((w) => w.pid === target?.pid)?.title || "";
const checkTitle = async (str) =>
  until(() => title().startsWith(str), str, 2300);
const durations = {};
let start;
function mark(name) {
  durations[name] = Math.round(performance.now() - start);
}
async function request(text) {
  start = performance.now();
  await submit(text);
}
async function approve(label) {
  await wait(380);
  await refocus();
  await click(label);
}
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

    fs.writeFileSync("/tmp/operator.html", fixture, { flag: "wx" });
    target = spawn(
      "/opt/google/chrome/chrome",
      [
        "--ozone-platform=wayland",
        "--no-first-run",
        "--disable-background-networking",
        "--disable-sync",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--force-renderer-accessibility",
        "--password-store=basic",
        "--user-data-dir=/tmp/profile",
        "file:///tmp/operator.html",
      ],
      { stdio: "ignore" },
    );
    await checkTitle("Fixture home");
    await until(() => ctl("activewindow").pid === target.pid, "Chrome focused");
    await wait(400);
    await request("Show controls on this page");
    await reply(/Settings[\s\S]*Filter/);
    mark("controls");
    await request("Click the Settings button then click Privacy");
    await reply(/Settings/, "Click once");
    assert.match(title(), /^Fixture home/);
    mark("firstReview");
    await approve("Click once");
    await checkTitle("Settings ready");
    await reply(/Privacy/, "Click once");
    assert.match(title(), /^Settings ready/);
    mark("secondReview");
    await approve("Click once");
    await checkTitle("Privacy opened");
    await reply(/Clicked .Privacy/);
    mark("twoClicks");
    await request('Type "test" into the Filter field');
    await reply(/Filter.*test/, "Type once");
    assert.match(title(), /^Privacy opened/);
    mark("typeReview");
    await approve("Type once");
    await checkTitle("Filter verified");
    await reply(/Typed in/);
    assert.match(title(), /^Filter verified/);
    mark("type");
    await request("Find X on this page");
    await reply(/Entered the search/);
    mark("findReply");
    await checkTitle("Search matched");
    mark("find");
    console.log(
      "Operator passed, request to reply in ms, including 380ms per review",
      durations,
    );
    target.kill();
    app.exit(0);
  })
  .catch(async (e) => {
    console.error(e, durations, title());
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
