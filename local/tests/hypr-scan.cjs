"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const { mock } = require("node:test");
const env = process.env;
assert.ok(
  env.OPENSKY_PRIVATE_LAB === "yes" &&
    env.HOME === "/sandbox" &&
    env.XDG_RUNTIME_DIR === "/run/w" &&
    env.WAYLAND_DISPLAY &&
    env.WAYLAND_DISPLAY !== "wayland-8" &&
    env.HYPRLAND_INSTANCE_SIGNATURE &&
    env.DBUS_SESSION_BUS_ADDRESS?.startsWith("unix:path=/tmp/") &&
    __dirname === "/opt/opensky/local/tests" &&
    fs.existsSync("/check/inner.sh") &&
    !fs.existsSync("/home") &&
    !fs.existsSync("/run/user") &&
    !fs.existsSync("/dev/input"),
);
assert.ok(
  fs
    .readFileSync("/proc/net/dev", "utf8")
    .trim()
    .split("\n")
    .slice(2)
    .every((line) => /^\s*lo:/.test(line)),
);
assert.equal(
  fs.readFileSync("/proc/net/route", "utf8").trim().split("\n").length,
  1,
);
const { Task } = require("../live/task");
const { Operator } = require("../live/operator");
const accessible = require("../live/accessible");
const forbidden = mock.fn(() => {
  throw Error("Unexpected network, model or text input");
});
global.fetch = forbidden;
const task = new Task({
  operator: new Operator({
    planner: { propose: forbidden, explain: forbidden },
    paths: { list: () => [] },
  }),
});
task.auto = false;
task.operator.research.search = forbidden;
task.brain.online.ask = forbidden;
task.brain.models.reason.ask = forbidden;
const desktop = task.operator.desktop;
desktop.open = desktop.type = forbidden;
// Observe both the legacy and gated click paths without changing either.
const points = mock.method(desktop, "point");
const observed = [],
  prepare = desktop.prepareClick.bind(desktop);
mock.method(desktop, "prepareClick", async (...args) => {
  const gate = await prepare(...args);
  if (gate) observed.push(mock.method(gate, "click"));
  return gate;
});
const clickAttempts = () => [
  ...points.mock.calls.filter((c) => c.arguments[3]).map((c) => c.arguments[1]),
  ...observed.flatMap((fn) => fn.mock.calls.map((c) => c.arguments[0])),
];
const signal = AbortSignal.timeout(32000);
const timings = {};
const paragraphs = Array.from(
  { length: 36 },
  (_, i) =>
    `<p>Section ${i + 1} covers ${["packing", "delivery", "storage", "returns"][i % 4]} for route number ${i + 1}.</p>`,
);
const fixture = `<!DOCTYPE html><meta charset="utf-8"><title>Long page fixture</title>
<style>body{margin:0 80px;font:23px sans-serif}p{margin:0;height:120px;line-height:100px}button,a{display:inline-block;padding:14px;font:inherit;line-height:32px}#result{margin-left:40px}</style>
<p><button type="button">Start here</button></p>
${paragraphs.slice(0, 18).join("")}
<p><a href="#shipping">Shipping details</a><span id="result">Awaiting review</span><input id="focus" aria-label="Query"></p>
${paragraphs.slice(18).join("")}
<script>
let clicks=0;
document.addEventListener("click",event=>{
 event.preventDefault();
 const valid=event.target.matches("a")&&event.isTrusted;
 document.getElementById("result").textContent=++clicks===1&&valid?"Shipping verified":"Unexpected click";
 document.getElementById("focus").focus({preventScroll:true});
});
</script>`;
const has = (view, role, name) =>
  view?.controls.some((c) => c.role === role && c.name === name);
const start = (view) => has(view, "button", "Start here");
const link = (view) => has(view, "link", "Shipping details");
async function until(check) {
  for (let i = 0; i < 50; i++) {
    const result = await check();
    if (result) return result;
    await wait(60, undefined, { signal });
  }
  throw Error("Timed out waiting for fixture");
}
async function main() {
  fs.writeFileSync("/tmp/scan.html", fixture, { flag: "wx" });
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
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--user-data-dir=/tmp/profile",
      "file:///tmp/scan.html",
    ],
    { stdio: "ignore" },
  );
  try {
    const target = await until(async () => {
      const win = await desktop.query("activewindow", signal);
      if (win.pid === child.pid && win.title.startsWith("Long page fixture"))
        return desktop.focus(signal);
    });
    assert.equal(target.pid, child.pid);
    assert.match(target.title, /^Long page fixture/);
    const identity = async () => {
      const current = await desktop.check(target, signal);
      assert.equal(current.title, target.title);
      assert.equal(current.pid, child.pid);
    };
    const read = async () => {
      await identity();
      const view = await accessible.snapshot(target, signal);
      await identity();
      return view;
    };
    const initial = await until(async () => {
      const view = await read();
      if (start(view)) return view;
    });
    if (process.argv[2] === "preflight") {
      console.log("Initial snapshot", JSON.stringify(initial));
      console.log(
        "canScroll",
        accessible.canScroll
          ? await accessible.canScroll(target, signal)
          : "unavailable",
      );
      await identity();
      return;
    }
    assert.equal(link(initial), false);
    async function run(name, input = "", route = task.route(input)) {
      assert.equal(route?.type, "operator", input);
      await identity();
      const t = performance.now();
      const reply = await task.handle(route, {
        input,
        signal,
        status: (s) => console.log("SCAN", s),
      });
      timings[name] = Math.round(performance.now() - t);
      await identity();
      assert.equal(forbidden.mock.callCount(), 0);
      console.log(name, timings[name], "ms", reply.text);
      return reply;
    }
    const down = "scroll down until you find the Shipping details link";
    const up = "scroll up until you find the Start here button";
    const clickButtons = (r) =>
      r.buttons.filter((b) => b.label === "Click once");
    for (const [name, input, visible, absent] of [
      ["down", down, link, start],
      ["up", up, start, link],
      ["review", down + " and click it", link, start],
    ]) {
      const reply = await run(name, input);
      const view = await read();
      assert.ok(visible(view) && !absent(view), JSON.stringify(view));
      assert.equal(clickAttempts().length, 0);
      assert.doesNotMatch(view.content, /Shipping verified|Unexpected click/);
      if (name !== "review") {
        assert.equal(clickButtons(reply).length, 0);
        continue;
      }
      assert.match(view.content, /Awaiting review/);
      assert.ok(reply.paused);
      assert.match(reply.text, /Shipping details/);
      const choices = clickButtons(reply);
      assert.equal(choices.length, 1);
      const approval = task.consume(choices[0].id);
      assert.ok(approval && !task.consume(choices[0].id));
      const result = await run("approved", "", approval);
      assert.equal(clickButtons(result).length, 0);
      const clicks = clickAttempts();
      assert.equal(clicks.length, 1);
      assert.equal(clicks[0].name, "Shipping details");
      const final = await read();
      assert.match(final.content, /Shipping verified/);
      assert.doesNotMatch(final.content, /Unexpected click|Awaiting review/);
      assert.ok(final.controls.some((c) => c.name === "Query" && c.focused));
      assert.equal(await accessible.canScroll(target, signal), false);
      const blocked = await run("field", up);
      assert.ok(blocked.paused);
      assert.match(blocked.text, /blank area/);
      assert.equal(link(await read()), true);
    }
    console.log(
      "PASS private Chrome scans and one reviewed link click, milliseconds",
      JSON.stringify(timings),
    );
  } finally {
    child.kill();
  }
}
main().catch((e) => {
  console.error("Scan timings", timings, e);
  process.exitCode = 1;
});
