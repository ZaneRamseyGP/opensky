"use strict";
const assert = require("node:assert/strict"),
  fs = require("node:fs");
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
    !fs.existsSync("/run/user") &&
    !fs.existsSync("/dev/input"),
);
const { Task } = require("../../live/task");
const task = new Task(),
  desktop = task.operator.desktop;
const signal = AbortSignal.timeout(42000);
const page = "/tmp/steering.html",
  title = "Beacon Hill Museum",
  question = "Use this website to find the telescope size";
const fact = "The telescope is six metres wide.";
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Beacon Hill Museum</title>
<style>body{font:24px/1.6 system-ui;margin:80px}a{display:inline-block;padding:25px;margin:20px;}</style>
<h1>Beacon Hill Museum</h1><main></main>
<script>
const main=document.querySelector("main");
function render(){
 if(location.hash==="#tours")main.innerHTML="<p>Only guided visits are available.</p>";
 else if(location.hash==="#gear")main.innerHTML="<p>The telescope is six metres wide.</p>";
 else main.innerHTML='<h2>Explore</h2><a href="#tours">Tours</a><a href="#gear">Equipment</a><a href="#archive">Archives</a>';
}
addEventListener("click",e=>{if(!e.isTrusted){e.preventDefault();document.title="Bad synthetic event";}});
addEventListener("hashchange",render);render();
</script></html>`;
async function check() {
  fs.writeFileSync(page, html, { flag: "wx" });
  // Simulated model decisions make the first link deliberately wrong.
  // All focus, observations, key and pointer paths use real Chrome.
  task.auto = false;
  let contacts = 0,
    actions = 0;
  task.brain.online = {
    ask() {
      contacts++;
      throw Error("Unexpected provider");
    },
  };
  task.brain.models.decision.ask = async () => null;
  task.brain.models.reason.ask = async (messages, s, limit) => {
    s.throwIfAborted();
    const request = JSON.parse(messages.at(-1).content);
    if (limit === 1) {
      if (request.lines)
        return (
          Object.keys(request.lines).find((k) => request.lines[k] === fact) ||
          "X"
        );
      return "A";
    }
    assert.match(request.goal, /telescope size/);
    const index = request.lines.findIndex((l) => l.text === fact);
    return JSON.stringify(
      index < 0 ? { kind: "stuck" } : { kind: "answer", line: index },
    );
  };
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
      "file://" + page,
    ],
    { stdio: "ignore" },
  );
  const key = desktop.key.bind(desktop),
    point = desktop.point.bind(desktop);
  desktop.key = async () => {
    throw Error("The application must never navigate through history here");
  };
  desktop.point = async (t, ...args) => {
    assert.equal(t.pid, chrome.pid);
    actions++;
    return point(t, ...args);
  };
  async function visible(word) {
    for (let i = 0; i < 60; i++) {
      await wait(95);
      const current = await desktop.query("activewindow", signal);
      if (current.pid !== chrome.pid || !current.title.startsWith(title))
        continue;
      const t = await desktop.focus(signal);
      const snap = await desktop.snapshot(t, signal, { semanticOnly: true });
      if (snap.content.includes(word)) return t;
    }
    throw Error("No fixture text " + word);
  }
  const ask = (input) => task.handle(task.route(input), { signal, input });
  const take = (r, label) => {
    const button = r.buttons.find((b) => b.label === label);
    assert.ok(button, r.text + " " + label);
    const route = task.consume(button.id);
    assert.ok(route);
    assert.equal(task.consume(button.id), undefined);
    return task.handle(route, { signal, input: label });
  };
  async function manualBack(word) {
    const target = await visible(word);
    assert.equal(target.pid, chrome.pid);
    // Stand in for a human going back, outside the task under test.
    await key(target, "back", signal);
    await visible("Equipment");
    await wait(160);
  }
  try {
    await visible("Equipment");
    const first = await ask(question);
    assert.match(first.text, /Click “Tours”/);
    const firstTicket = first.buttons.find((b) => b.label === "Click once");
    const alt = await ask("No, try Equipment instead.");
    assert.match(alt.text, /Click “Equipment”/);
    assert.equal(task.consume(firstTicket.id), undefined);
    assert.equal(actions, 0);
    const ok = await take(alt, "Click once");
    assert.equal(ok.text, fact);
    assert.equal(actions, 1);
    console.log(
      "PASS Chrome redirect revoked the first choice, one authorized click, exact answer",
    );
    await manualBack(fact);
    task.clear(false);
    task.auto = false;
    const original = await ask(question);
    assert.match(original.text, /Click “Tours”/);
    const paused = await take(original, "Click once");
    assert.ok(paused.paused, paused.text);
    assert.ok(
      paused.buttons.some((b) => b.label === "Check previous links"),
      paused.text,
    );
    assert.equal(actions, 2);
    await manualBack("guided visits");
    const options = await take(paused, "Check previous links");
    const old = options.buttons.find((b) => b.label === "Review Equipment");
    assert.ok(old, options.text);
    assert.ok(options.buttons.some((b) => b.label === "Review Archives"));
    assert.equal(actions, 2);
    // Speech onset revokes choices. The next utterance can still restore a
    // fresh list if the original browser and its content match.
    task.interruptReview();
    assert.equal(task.consume(old.id), undefined);
    const resumed = await task.handle(task.route("continue", { voice: true }), {
      signal,
      input: "continue",
      voice: true,
    });
    assert.equal(actions, 2);
    assert.equal(task.consume(old.id), undefined);
    assert.ok(
      resumed.buttons.some(
        (b) => b.label === "Review Equipment" && b.id !== old.id,
      ),
      resumed.text,
    );
    assert.ok(!resumed.buttons.some((b) => b.label === "Review Tours"));
    const review = await take(resumed, "Review Equipment");
    assert.match(review.text, /Click “Equipment”/);
    assert.equal(actions, 2);
    const result = await take(review, "Click once");
    assert.equal(result.text, fact);
    assert.equal(actions, 3);
    assert.equal(contacts, 0);
    console.log(
      "PASS Chrome dead end, manual Back, speech interruption, verified return, alternate review and same question",
    );
  } finally {
    task.clear();
    chrome.kill();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
