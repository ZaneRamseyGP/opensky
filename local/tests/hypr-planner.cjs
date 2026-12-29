"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const env = process.env;
assert.ok(
  env.OPENSKY_PRIVATE_LAB === "yes" &&
    env.OPENSKY_LAB_REASON === "1" &&
    env.OPENSKY_LAB_CHROME === "1" &&
    env.HOME === "/sandbox" &&
    env.XDG_RUNTIME_DIR === "/run/w" &&
    env.WAYLAND_DISPLAY &&
    env.WAYLAND_DISPLAY !== "wayland-8" &&
    env.DBUS_SESSION_BUS_ADDRESS?.startsWith("unix:path=/tmp/") &&
    fs.existsSync("/check/inner.sh") &&
    !fs.existsSync("/home") &&
    !fs.existsSync("/run/user") &&
    !fs.existsSync("/dev/input"),
);
const { Task } = require("../live/task");
const signal = AbortSignal.timeout(108000);
const html = `<!doctype html>
<meta charset="utf-8"><title>Planner fixture</title>
<style>body{margin:100px;font:24px sans-serif}button{font:inherit;padding:15px;margin:20px}</style>
<h1>Dashboard</h1><main><button>Help</button><button>Settings</button></main>
<p id="progress">Waiting for review</p>
<script>
let count=0;
const panel=document.querySelector("main"),statusText=document.querySelector("#progress");
document.addEventListener("click",event=>{
 if(!event.isTrusted||event.target.textContent!==["Settings","Privacy"][count]){
   statusText.textContent="Unexpected input"; count=99;return;
 }
 count++;
 if(count===1){
    panel.innerHTML="<h2>Settings</h2><button>Appearance</button><button>Privacy</button>";
    statusText.textContent="Settings selected once";
 }else{
    panel.innerHTML="<h2>Privacy controls</h2><p>Profile visibility: Friends only</p><p>Activity tracking is off</p>";
    statusText.textContent="Two reviewed steps";
 }
});
</script>`;
const gallery = `<!doctype html>
<meta charset="utf-8"><title>Planner fixture</title>
<style>body{margin:100px;font:24px sans-serif}a{display:inline-block;padding:18px}</style>
<h1>City Gallery</h1>
<main><nav>
<a href="#collection">Collection</a>
<a href="#visit">Plan your visit</a>
<a href="#artists">Meet the artists</a>
<a href="#membership">Membership</a>
</nav></main>
<p id="progress">Waiting for review</p>
<script>
let count=0;
document.addEventListener("click",event=>{
 event.preventDefault();
 const statusText=document.querySelector("#progress");
 if(++count!==1 || !event.isTrusted || !event.target.matches('a[href="#visit"]')){
   statusText.textContent="Unexpected input";return;
 }
 document.querySelector("main").innerHTML="<h2>Opening hours</h2><p>Tuesday to Sunday from 10 am to 5 pm</p>";
 statusText.textContent="Visit selected once";
});
</script>`;
async function main() {
  const meaning = process.argv.includes("--meaning");
  const task = new Task();
  const deep = process.argv.includes("--deep");
  if (deep) task.operator.fast = () => null;
  const desktop = task.operator.desktop;
  const reason = task.brain.models.reason;
  const realAsk = reason.ask.bind(reason);
  const timings = [];
  reason.ask = async (...args) => {
    const start = performance.now();
    const response = await realAsk(...args);
    timings.push(Math.round(performance.now() - start));
    console.log("Local Qwen", timings.at(-1), "ms", reason.lastUsage);
    return response;
  };
  fs.writeFileSync("/tmp/planner.html", meaning ? gallery : html, {
    flag: "wx",
  });
  const chrome = spawn(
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
      "file:///tmp/planner.html",
    ],
    { stdio: "ignore" },
  );
  try {
    let target;
    for (let i = 0; i < 50; i++) {
      await wait(100);
      const active = await desktop.query("activewindow", signal);
      if (
        active.pid !== chrome.pid ||
        !active.title.startsWith("Planner fixture")
      )
        continue;
      target = await desktop.focus(signal);
      if (
        (await desktop.tree.snapshot(target, signal))?.content.includes(
          "Waiting for review",
        )
      )
        break;
    }
    assert.equal(target?.pid, chrome.pid);
    async function verify(marker) {
      const snap = await desktop.snapshot(target, signal);
      assert.equal(snap.source, "atspi");
      assert.doesNotMatch(snap.content, /Unexpected input/);
      assert.ok(snap.content.includes(marker), snap.content);
      return snap;
    }
    async function handle(route, input) {
      assert.equal(route.type, "operator");
      const start = performance.now();
      const result = await task.handle(route, {
        signal,
        input,
        status: () => {},
      });
      console.log(
        route.intent.kind,
        Math.round(performance.now() - start),
        "ms",
        result.source,
        result.text,
      );
      return result;
    }
    function consume(result, label) {
      const button = result.buttons.find((b) => b.label === label);
      assert.ok(button, JSON.stringify(result.buttons));
      const route = task.consume(button.id);
      assert.equal(task.consume(button.id), undefined);
      return route;
    }
    if (meaning) {
      const input = "Help me find opening hours on this site";
      const initial = await verify("Waiting for review");
      assert.match(initial.content, /City Gallery/);
      assert.doesNotMatch(initial.content, /hours/i);
      const links = initial.controls.filter((c) => c.role === "link");
      assert.ok(
        links.length >= 3 && links.some((c) => c.name === "Plan your visit"),
        JSON.stringify(links),
      );
      assert.ok(initial.controls.every((c) => !/hours/i.test(c.name)));
      const route = task.route(input);
      assert.equal(route?.intent?.kind, "plan", JSON.stringify(route));
      const review = await handle(route, input);
      await verify("Waiting for review");
      assert.equal(review.paused, true);
      assert.match(review.text, /Click “Plan your visit”/);
      assert.ok(review.buttons.some((b) => b.label === "Cancel"));
      assert.equal(
        review.buttons.filter((b) => b.label === "Click once").length,
        1,
      );
      const step = consume(review, "Click once");
      assert.equal(step.intent.kind, "apply");
      await verify("Waiting for review");
      const answer = await handle(step, "Click once");
      const page = await verify("Visit selected once");
      assert.match(page.content, /Opening hours/);
      assert.match(page.content, /Tuesday to Sunday from 10 am to 5 pm/);
      assert.equal(answer.paused, false);
      assert.ok(!answer.buttons?.some((b) => b.label === "Click once"));
      assert.match(answer.text, /Tuesday\s*(?:to|through|[-–—])\s*Sunday/i);
      assert.match(
        answer.text,
        /10(?::00)?\s*a\.?m\.?\s*(?:to|until|[-–—])\s*5(?::00)?\s*p\.?m/i,
      );
      assert.ok(timings.length > 0, "Expected real local Qwen inference");
      console.log(
        "PASS one reviewed visit link and verified opening hours",
        timings,
      );
      return;
    }
    const input = "Use the browser to find privacy controls";
    const route = task.route(input);
    assert.equal(route?.intent?.kind, "plan", JSON.stringify(route));
    await verify("Waiting for review");
    let result = await handle(route, input);
    for (const [name, marker] of [
      ["Settings", "Waiting for review"],
      ["Privacy", "Settings selected once"],
    ]) {
      assert.equal(result.paused, true);
      assert.match(result.text, new RegExp("Click “" + name + "”"));
      assert.ok(result.buttons.some((b) => b.label === "Cancel"));
      const step = consume(result, "Click once");
      assert.equal(step.intent.kind, "apply");
      await verify(marker);
      result = await handle(step, "Click once");
    }
    const final = await verify("Two reviewed steps");
    assert.match(final.content, /Friends only/);
    assert.equal(result.paused, false);
    assert.match(result.text, /privacy|profile visibility|tracking/i);
    const summary = await handle(consume(result, "Read page"), "Read page");
    assert.match(
      summary.text,
      /friends only|tracking is off|tracking is disabled/i,
    );
    await verify("Two reviewed steps");
    assert.equal(timings.length, deep ? 4 : 1);
    if (!deep) {
      const input = "Remember this path as Site settings";
      const request = await handle(task.route(input), input);
      assert.match(request.text, /Settings \(button\) → Privacy \(button\)/);
      assert.equal(task.operator.paths.list().length, 0);
      await handle(consume(request, "Save path"), "Save path");
      assert.equal(task.operator.paths.list().length, 1);
      task.clear();
      await desktop.key(target, "reload", signal);
      await wait(470);
      await verify("Waiting for review");
      const again = new Task();
      const command = "Use saved path Site settings";
      let step = await again.handle(again.route(command), {
        input: command,
        signal,
      });
      for (const label of ["Settings", "Privacy"]) {
        assert.match(step.text, new RegExp("Click “" + label + "”"));
        const b = step.buttons.find((b) => b.label === "Click once");
        const route = again.consume(b.id);
        assert.equal(again.consume(b.id), undefined);
        step = await again.handle(route, { input: "", signal });
      }
      await verify("Two reviewed steps");
      assert(!again.brain.models.reason.running);
      assert.equal(again.turns.length, 0);
      again.clear();
      console.log(
        "PASS a new task replayed a saved path on a fresh page with two reviews and no model.",
      );
    }
    console.log(
      "PASS two independently reviewed steps and visible final page",
      timings,
    );
  } finally {
    task.clear();
    chrome.kill();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
