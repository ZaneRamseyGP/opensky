"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn, execFileSync } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const env = process.env;
assert.ok(
  env.OPENSKY_PRIVATE_LAB === "yes" &&
    env.HOME === "/sandbox" &&
    env.XDG_RUNTIME_DIR === "/run/w" &&
    env.WAYLAND_DISPLAY &&
    env.WAYLAND_DISPLAY !== "wayland-8" &&
    env.GDK_SCALE === "2" &&
    env.DBUS_SESSION_BUS_ADDRESS?.startsWith("unix:path=/tmp/") &&
    fs.existsSync("/check/inner.sh") &&
    !fs.existsSync("/home") &&
    !fs.existsSync("/run/user") &&
    !fs.existsSync("/dev/input"),
);
const ctl = (arg) => JSON.parse(execFileSync("/usr/bin/hyprctl", ["-j", arg]));
assert.deepEqual(
  ctl("monitors").map((m) => [m.name, m.scale]),
  [["WAYLAND-1", 2]],
);
assert.deepEqual(
  JSON.parse(execFileSync("/usr/bin/ip", ["-j", "addr"])).map((i) => i.ifname),
  ["lo"],
);
const { snapshot } = require("../live/accessible");
const { move } = require("../live/pointer");
const signal = AbortSignal.timeout(24500);
async function until(label, fn) {
  const end = performance.now() + 4300;
  do {
    const value = await fn();
    if (value) return value;
    await wait(65);
  } while (performance.now() < end);
  throw Error("Missing " + label);
}
async function main() {
  const child = spawn(
    "/usr/bin/python3",
    ["-I", "-B", "tests/hypr/native.py"],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let log = "";
  child.stdout.on("data", (chunk) => {
    log += chunk.toString();
  });
  try {
    const win = await until("inert form", () => {
      const w = ctl("activewindow");
      return (
        w.pid === child.pid &&
        w.title === "Private target" &&
        log.includes("Ready") &&
        w
      );
    });
    const target = {
      ...win,
      rect: [...win.at, ...win.size],
      workspace: win.workspace.id,
      browser: false,
    };
    console.log(
      "GTK",
      target.class,
      fs.realpathSync("/proc/" + child.pid + "/exe"),
      target.rect,
    );
    assert.deepEqual(win.size, [640, 400]);
    assert.equal(win.xwayland, false);
    function focused() {
      const w = ctl("activewindow");
      assert.equal(w.pid, child.pid);
      assert.equal(w.address, target.address);
      assert.deepEqual([...w.at, ...w.size], target.rect);
    }
    async function read() {
      focused();
      const view = await snapshot(target, signal);
      focused();
      return view?.controls;
    }
    const controls = await until("native controls", read);
    console.log("Initial", controls);
    function item(name, role, index) {
      const list = controls.filter((c) => c.name === name && c.role === role);
      assert.equal(list.length, 1);
      const c = list[0];
      const [x, y, w, h] = c.box;
      assert.ok(
        Math.abs(x - (win.at[0] + 90)) <= 2 &&
          Math.abs(y - (win.at[1] + 60 + 90 * index)) <= 2,
      );
      assert.ok(Math.abs(w - 260) <= 2 && Math.abs(h - 48) <= 2);
      return c;
    }
    item("Title", "textbox", 2);
    const button = item("Preferences", "button", 0),
      check = item("Spelling", "checkbox", 1);
    assert.equal(check.checked, false);
    async function click(c) {
      focused();
      const [a, b, w, h] = c.box;
      await move({ x: a + Math.floor(w / 2), y: b + Math.floor(h / 2) });
      focused();
      execFileSync("/tools/wlrctl", ["pointer", "click", "left"]);
    }
    const checked = async (value) =>
      (await read())?.some((c) => c.name === "Spelling" && c.checked === value);
    await click(button);
    await until("clicked signal", () => log.endsWith("Preferences\n"));
    for (const state of [true, false]) {
      await click(check);
      await until("toggle state " + state, () => checked(state));
    }
    assert.equal(log, "Ready\nPreferences\nSpelling 1\nSpelling 0\n");
    console.log("PASS real GTK button and checkbox on 2x Wayland", log.trim());
    if (env.OPENSKY_NATIVE_TASK === "yes") {
      const { Task } = require("../live/task");
      const { Operator } = require("../live/operator");
      const blocked = () => {
        throw Error("No services or planning in this test");
      };
      const task = new Task({
        operator: new Operator({
          planner: { propose: blocked, explain: blocked },
          research: { provider: () => false, search: blocked },
        }),
      });
      task.auto = false;
      task.brain.online = { ask: blocked };
      const submit = (route, input = "") =>
        task.handle(route, {
          input,
          signal,
          status: (s) => console.log("STATUS", s),
        });
      async function review(input, label, event) {
        focused();
        const before = log;
        const route = task.route(input);
        assert.ok(route?.type, input);
        const r = await submit(route, input);
        console.log(
          "REVIEW",
          r.text,
          r.buttons.map((b) => b.label),
        );
        const id = r.buttons.find((b) => b.label === label)?.id;
        assert.ok(id, label);
        assert.equal(log, before);
        const step = task.consume(id);
        assert.ok(step);
        assert.equal(task.consume(id), undefined);
        focused();
        const reply = await submit(step);
        console.log("RESULT", reply.text);
        await until(event, () => log === before + event + "\n");
        focused();
      }
      await review(
        "Could you click the Preferences button?",
        "Click once",
        "Preferences",
      );
      await review("Check Spelling checkbox", "Change once", "Spelling 1");
      assert.ok(await checked(true));
      await review('Type "Fixture" into the Title field', "Type once", "Typed");
      await wait(120);
      assert.equal(log.endsWith("Typed\n"), true);
      assert.equal(task.turns.length, 0);
      console.log("PASS native Task review and single-use controls");
    }
  } finally {
    child.kill();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
