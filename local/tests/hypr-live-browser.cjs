"use strict";
// Only tests/hypr-live-browser.sh may start this fixture. No real user bus, devices,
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
async function focusPanel(panel) {
  const wc = panel.webContents;
  await until(() => !wc.isLoading() && panel.isVisible(), "panel ready");
  const app = ctl("clients").find(
    (w) => w.pid === process.pid && w.title === "Opensky Live" && w.mapped,
  );
  assert.match(app.address, /^0x[0-9a-f]+$/i);
  execFileSync("/usr/bin/hyprctl", [
    "dispatch",
    'hl.dsp.focus({ window = "address:' + app.address + '" })',
  ]);
  await until(() => panel.isFocused(), "panel focus");
  return wc;
}

let panel;
const run = (code) =>
  panel.webContents.executeJavaScript(
    "(()=>{const $=q=>document.querySelector(q);" + code + "})()",
  );
const panelState = () =>
  run(
    `return {status:$("#status").textContent,answer:$("#answer").textContent,buttons:[...$("#choices").children].map(b=>b.textContent),focused:document.hasFocus(),review:$("#review").open}`,
  );
const title = () =>
  ctl("clients").find((w) => w.pid === target?.pid)?.title || "";
const checkTitle = async (str) =>
  until(() => title().startsWith(str), str, 2300);
async function choice(label, match) {
  await until(async () => {
    const s = await panelState();
    return s.buttons.includes(label) && (!match || match.test(s.answer));
  }, label);
  const state = await panelState();
  assert.equal(state.review, false);
  console.log("PANEL", state);
}
async function press(label, where = "#choices") {
  const wc = await focusPanel(panel);
  const [x, y, scrolled] = await run(`
 const container=$(${JSON.stringify(where)}),v=$("#view");
 const b=[...container.querySelectorAll("button")].find(b=>b.textContent===${JSON.stringify(label)});
 if(!b||b.disabled||container.hidden||v.scrollWidth>v.clientWidth+1)throw Error("Disabled or overflow");
 const before=b.getBoundingClientRect(),bounds=v.getBoundingClientRect();
 const clipped=before.top<bounds.top||before.bottom>bounds.bottom;
 if(clipped)b.scrollIntoView({block:"center",behavior:"instant"});
 const r=b.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
 if(!r.width||!b.contains(document.elementFromPoint(x,y)))throw Error("Button clipped");
 return [x,y,clipped];`);
  console.log("PRESS", label, x, y, "scrolled", scrolled);
  for (const type of ["mouseMove", "mouseDown", "mouseUp"])
    wc.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
}
async function request(text) {
  const wc = await focusPanel(panel);
  await run('$("#goal").focus()');
  await wc.insertText(text);
  for (const type of ["keyDown", "char", "keyUp"])
    wc.sendInputEvent({ type, keyCode: "Enter" });
}
async function nativeUI() {
  const gtk = spawn("/usr/bin/python3", ["-I", "-B", "tests/hypr/native.py"], {
    env: {
      ...process.env,
      GDK_BACKEND: "wayland",
      GDK_SCALE: "2",
      OPENSKY_NATIVE_GTK: "3",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let log = "";
  gtk.stdout.setEncoding("utf8").on("data", (chunk) => {
    log += chunk;
  });
  try {
    await until(
      () => log === "Ready\n" && ctl("activewindow").pid === gtk.pid,
      "GTK fixture ready",
    );
    await wait(220);
    await submit("Could you click the Preferences button?");
    await until(
      () =>
        js(
          `return !$('#sheet').hidden && /Preferences/.test($('.tasktext')?.innerText||'') && [...$('#sheet').querySelectorAll('button')].some(b=>b.innerText==='Click once'&&!b.disabled)`,
        ),
      "native bar review",
    );
    await wait(380);
    await refocus();
    assert.equal(log, "Ready\n");
    await click("Click once");
    await until(() => log === "Ready\nPreferences\n", "GTK preferences signal");
    await until(
      () =>
        js('return /Clicked .Preferences/.test($(".tasktext")?.innerText||"")'),
      "bar confirmed",
    );
    assert.equal(ctl("activewindow").pid, gtk.pid);
    console.log("PASS bar approved GTK Preferences");
    await request("Check Spelling checkbox");
    await choice("Change once", /Spelling/);
    assert.equal(log, "Ready\nPreferences\n");
    await press("Change once");
    await until(
      () => log === "Ready\nPreferences\nSpelling 1\n",
      "GTK checked",
    );
    await until(
      async () =>
        /Verified .Spelling. is checked/.test((await panelState()).answer),
      "Live confirmed checkbox",
    );
    assert.equal(ctl("activewindow").pid, gtk.pid);
    assert.match(title(), /^Fixture home/);
    assert.equal(log, "Ready\nPreferences\nSpelling 1\n");
    console.log(
      "PASS Live approved GTK Spelling with Chrome in background",
      await panelState(),
    );
  } catch (e) {
    console.error(
      "GTK",
      log,
      "BAR",
      await js("return document.body.innerText.slice(0,520)"),
    );
    throw e;
  } finally {
    gtk.kill();
  }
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

    await submit("Open Live");
    await until(
      () =>
        !!(panel = BrowserWindow.getAllWindows().find(
          (w) => w.getTitle() === "Opensky Live" && w.isVisible(),
        )),
      "Panel",
    );
    await focusPanel(panel);
    await until(() => run('return !$("#quick").hidden'), "quick actions");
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
    if (process.env.OPENSKY_UI_NATIVE === "yes") {
      await nativeUI();
      target.kill();
      return app.exit(0);
    }

    await press("Browser", "#quick");
    await choice("Show controls");
    assert.ok(
      await panel.webContents.executeJavaScript(
        '(()=>{const view=document.querySelector("#view").getBoundingClientRect(), btn=document.querySelector("#choices button").getBoundingClientRect(); return btn.top>=view.top && btn.bottom<=view.bottom})()',
      ),
      "The menu must show the first choice without scrolling",
    );
    await press("Show controls");
    await choice("Refresh", /Settings[\s\S]*Filter/);
    await request("Click the Settings button");
    await choice("Click once", /Settings/);
    await focusPanel(panel);
    await run('window.prior=$("#choices .primary");window.prior.click()');
    await wait(550);
    assert.match(title(), /^Fixture home/);
    assert.ok((await panelState()).buttons.includes("Click once"));
    console.log("PASS synthetic click ignored");
    await press("Cancel");
    await until(
      async () => /cancel/i.test((await panelState()).answer),
      "cancel",
    );
    await request("Click the Settings button");
    await choice("Click once", /Settings/);
    await focusPanel(panel);
    // Recreate a delayed click on an old button across a re-render. Only the
    // stale DOM listener references the expired ID. Approval still uses input.
    await run(
      'if(window.prior.isConnected) throw Error("Stale button retained"); window.prior.disabled=false;window.prior.textContent="Expired";$("#choices").append(window.prior)',
    );
    await press("Expired");
    await wait(550);
    assert.match(title(), /^Fixture home/);
    console.log("PASS expired action ignored", await panelState());
    await run("window.prior.remove()");
    await request("Click the Settings button");
    await until(
      () =>
        run('return $("#choices .primary")&&!$("#choices .primary").disabled'),
      "renewed choice",
    );
    await choice("Click once", /Settings/);
    const start = performance.now();
    await press("Click once");
    await checkTitle("Settings ready");
    await until(
      async () => /Clicked .Settings/.test((await panelState()).answer),
      "click confirmed",
    );
    console.log(
      "PASS approved",
      Math.round(performance.now() - start),
      "ms",
      await panelState(),
      ctl("activewindow").class,
    );
    assert.equal(ctl("activewindow").pid, target.pid);
    await request("Show controls on this page");
    await choice("Refresh", /Privacy/);
    assert.match(title(), /^Settings ready/);
    target.kill();
    app.exit(0);
  })
  .catch(async (e) => {
    console.error(e, title(), ctl("activewindow").class);
    try {
      console.error(
        await panelState(),
        await run(
          'return [$("#view").getBoundingClientRect().toJSON(),$("#choices").getBoundingClientRect().toJSON(),$("#view").scrollWidth,$("#view").clientWidth]',
        ),
      );
    } catch {}
    target?.kill();
    app.exit(1);
  });
