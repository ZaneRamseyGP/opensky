"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const env = process.env;
assert.ok(
  env.OPENSKY_PRIVATE_LAB === "yes" &&
    env.HOME === "/sandbox" &&
    env.XDG_RUNTIME_DIR === "/run/w" &&
    env.WAYLAND_DISPLAY &&
    env.WAYLAND_DISPLAY !== "wayland-8" &&
    env.DBUS_SESSION_BUS_ADDRESS?.startsWith("unix:path=/tmp/") &&
    fs.existsSync("/check/inner.sh") &&
    !fs.existsSync("/home") &&
    !fs.existsSync("/run/user"),
);
const { Desktop } = require("../live/browser");
const { findBar, snapshot } = require("../live/accessible");
const desktop = new Desktop();
const signal = AbortSignal.timeout(32000);
const timings = {};
async function timed(label, fn) {
  const start = performance.now();
  const result = await fn();
  (timings[label] ??= []).push(Math.round(performance.now() - start));
  return result;
}
async function until(label, check) {
  const deadline = performance.now() + 2900;
  do {
    const value = await check();
    if (value) return value;
    await wait(50);
  } while (performance.now() < deadline);
  throw Error("No fixture confirmation for " + label);
}
const fixture = `<!DOCTYPE html>
<meta charset="utf-8">
<title>Local browser test</title>
<style>body{margin:75px;font:24px sans-serif}button,input{font:inherit;padding:15px;margin:18px}</style>
<h1>Private test page</h1>
<button id="reset">Start round</button>
<input id="field" aria-label="Test phrase">
<p id="report">Waiting</p>
<script>
const button=document.querySelector("#reset");
const input=document.querySelector("#field");
const report=document.querySelector("#report");
let round=0;
button.addEventListener("click",e=>{
 if(!e.isTrusted)return;
 ++round;
 input.value="";
 report.textContent="Clicked "+round;
 const marker=document.createElement("div");
 marker.setAttribute("hidden","until-found");
 marker.textContent=["Zircon","Quokka","Xylophone"][round-1];
 marker.addEventListener("beforematch",()=>report.textContent="Found "+round);
 document.body.append(marker);
});
input.addEventListener("input",e=>{
 if(!e.isTrusted)return;
 report.textContent=input.value==="Blue sky "+round?"Typed "+round:"Pending";
});
</script>`;
async function main() {
  fs.writeFileSync("/tmp/browser-test.html", fixture, { flag: "wx" });
  const child = spawn(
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
      "file:///tmp/browser-test.html",
    ],
    { stdio: "ignore" },
  );
  try {
    const target = await until("foreground fixture", async () => {
      const win = await desktop.query("activewindow", signal);
      if (win.pid === child.pid && win.title.startsWith("Local browser test"))
        return desktop.focus(signal);
    });
    assert.equal(target.pid, child.pid);
    await until("fixture AT-SPI registration", async () =>
      (await snapshot(target, signal))?.content.includes("Waiting"),
    );
    const read = async () => {
      const view = await desktop.snapshot(target, signal);
      assert.equal(view.source, "atspi");
      return view;
    };
    const status = (label) =>
      until(label, async () =>
        (await read()).content.split("\n").includes(label),
      );
    await status("Waiting");
    await assert.rejects(
      desktop.type(target, "blocked", signal, () => false),
      { code: "FIELD" },
    );
    await assert.rejects(
      desktop.key({ ...target, title: "Stale" }, "history", signal),
      { code: "CHANGED" },
    );
    await status("Waiting");
    for (const [index, query] of ["Zircon", "Quokka", "Xylophone"].entries()) {
      const n = index + 1;
      await timed("focus", () => desktop.focus(signal, target));
      const view = await timed("snapshot", read);
      const button = view.controls.find(
        (c) => c.name === "Start round" && c.role === "button",
      );
      const field = view.controls.find(
        (c) => c.name === "Test phrase" && c.editable,
      );
      assert.ok(button && field);
      await timed("button", async () => {
        await desktop.point(target, button, signal, true);
        await status("Clicked " + n);
      });
      await timed("field", async () => {
        try {
          await desktop.point(target, field, signal, true);
        } catch (e) {
          console.error(
            "Field",
            field,
            "actual",
            await desktop.query("cursorpos", signal),
          );
          throw e;
        }
      });
      await timed("type", async () => {
        await desktop.type(target, "Blue sky " + n, signal, async () =>
          (await read()).controls.some(
            (c) => c.name === field.name && c.focused && c.editable,
          ),
        );
        await status("Typed " + n);
      });
      await timed("find", async () => {
        await desktop.find(target, query, signal);
      });
      // Chrome replaces the page tree while its native Find popup is focused.
      await wait(180);
      assert.ok(await findBar(target, signal));
      await desktop.key(target, "escape", signal);
      await until("Find closed", async () => !(await findBar(target, signal)));
      await status("Found " + n);
    }
    await timed("history", async () => {
      await desktop.key(target, "history", signal);
      const history = await until("History tab", async () => {
        const win = await desktop.query("activewindow", signal);
        return win.pid === child.pid && /^History\b/i.test(win.title) && win;
      });
      assert.equal(history.address, target.address);
      assert.match((await desktop.focus(signal)).title, /^History\b/i);
    });
    console.log(
      "Private Chrome interaction passed, milliseconds including fixture checks",
      timings,
    );
  } finally {
    child.kill();
  }
}
main().catch((e) => {
  console.error("Completed measurements", timings, e);
  process.exitCode = 1;
});
