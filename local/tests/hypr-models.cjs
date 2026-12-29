"use strict";
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { setTimeout: wait } = require("node:timers/promises");
assert.equal(process.env.OPENSKY_PRIVATE_LAB, "yes");
assert.equal(process.env.HOME, "/sandbox");
assert.equal(app.getPath("userData"), "/sandbox/models-ui");
assert.equal(fs.realpathSync(process.cwd()), "/opt/opensky/local");
assert.ok(
  !fs.existsSync("/home") &&
    !fs.existsSync("/dev/input") &&
    process.env.HYPRLAND_INSTANCE_SIGNATURE,
);
function fail(e) {
  console.error(e);
  app.exit(1);
}
process.on("uncaughtException", fail);
const calls = [];
const fake = {
  kind: "loopback",
  baseURL: "http://127.0.0.1:9091/v1",
  model: "demo-small",
};
require("../live/cloud").ask = async () =>
  assert.fail("Unexpected default model");
require("../live/model-transport").ask = async (p, text, opts) => {
  calls.push({ p, text, purpose: opts.purpose });
  opts.onUsage({ input: 83, cached: 7, output: 14 });
  return "<b>Synthetic advice</b>";
};
const { Router, router, writeProfiles } = require("../live/providers");
writeProfiles({ lab: fake });
require("../main");
const task = require("../live/task");
const panel = () =>
  BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Opensky Live");
const js = (expr) =>
  panel().webContents.executeJavaScript(
    "(()=>{const $=s=>document.querySelector(s);" + expr + "})()",
  );
const get = (expr) => js("return " + expr);
async function until(fn, description) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await wait(35);
  }
  throw Error("Timed out: " + description);
}
const expectView = (expr) => until(() => get(expr), expr);
async function press(selector) {
  const [x, y] = await js(
    "const el=$(" +
      JSON.stringify(selector) +
      ');const r=el.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);if(el.disabled||!r.width||r.top<0||r.bottom>innerHeight||r.right>innerWidth||!el.contains(document.elementFromPoint(x,y)))throw Error("Clipped button "+el.id+" "+JSON.stringify(r));return [x,y]',
  );
  for (const type of ["mouseMove", "mouseDown", "mouseUp"])
    panel().webContents.sendInputEvent({
      type,
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  await wait(65);
}
async function key(keyCode, modifiers = []) {
  for (const type of ["keyDown", "keyUp"])
    panel().webContents.sendInputEvent({ type, keyCode, modifiers });
  await wait(45);
}
const opened = '$("#model-settings").open';
const model = '$("#model-provider").value';
const cap = '$("#model-cap").valueAsNumber';
const unbounded = '$("#model-unlimited").checked';
async function toggle() {
  await js('$("#model-unlimited").scrollIntoView({block:"center"})');
  await press("#model-unlimited");
}
const nonce = '$("#model-settings").dataset.id';
async function open(help = false) {
  if (help) await press("#help");
  await press(help ? "#help-models" : "#models");
  await expectView(opened);
  assert.equal(await get("document.activeElement.id"), "models-cancel");
  return get(nonce);
}
async function limit(n) {
  await js(
    'const el=$("#model-cap"); el.value=' +
      JSON.stringify(String(n)) +
      '; el.dispatchEvent(new Event("input"));',
  );
}
async function replay(id) {
  await js(
    'window.live.control("models-save:"+ ' +
      JSON.stringify(id) +
      ', JSON.stringify({id:"chatgpt",cap:50}));window.live.control("models-close",' +
      JSON.stringify(id) +
      ")",
  );
  await wait(90);
}
async function save() {
  await press("#models-save");
  await expectView("!" + opened);
}
async function question() {
  await js('$("#goal").value="Synthetic question"');
  await press("#cloud");
  await expectView('$("#consult").open');
  assert.match(
    await get('$("#cloud-heading").textContent'),
    /lab · demo-small/,
  );
  assert.match(
    await get('$("#cloud-notice").textContent'),
    /127\.0\.0\.1:9091/,
  );
  assert.match(
    await get('$("#cloud-notice").textContent'),
    /Only the text you review/,
  );
  await press("#cloud-send");
}
app
  .whenReady()
  .then(async () => {
    await until(() => panel()?.isVisible(), "visible panel");
    await wait(650);
    const ctl = (...args) =>
      require("node:child_process")
        .execFileSync("/usr/bin/hyprctl", args, { encoding: "utf8" })
        .trim();
    const win = JSON.parse(ctl("-j", "clients")).find(
      (c) => c.pid === process.pid && c.title === "Opensky Live",
    );
    assert.match(win.address, /^0x[0-9a-f]+$/);
    assert.equal(
      ctl(
        "dispatch",
        'hl.dsp.focus({ window = "address:' + win.address + '" })',
      ),
      "ok",
    );
    await until(() => panel().isFocused(), "focus");
    await expectView('!$("#quick").hidden');
    const first = await open();
    const sizes = await js(
      'return ["body","#model-settings",".model-body"].map(s=>{const e=$(s);return [s,e.clientWidth,e.clientHeight,e.scrollWidth,e.scrollHeight]})',
    );
    console.log("layout", sizes);
    for (const [s, w, h, sw, sh] of sizes) {
      assert.ok(sw <= w, s);
      if (s !== ".model-body") assert.ok(sh <= h, s);
    }
    assert.equal(await get(model), "chatgpt");
    assert.equal(await get(unbounded), true);
    assert.match(await get('$("#model-usage").textContent'), /No daily limit/);
    assert.equal(await get('$("#model-cap").disabled'), true);
    await key("Tab");
    assert.equal(await get("document.activeElement.id"), "models-save");
    await key("Tab");
    await expectView('document.activeElement.id==="model-provider"');
    await key("Down");
    await expectView(model + '==="lab"');
    await key("Tab");
    assert.equal(await get("document.activeElement.id"), "model-unlimited");
    await toggle();
    assert.equal(await get(unbounded), false);
    assert.equal(await get('$("#models-save").disabled'), true);
    await key("Tab");
    assert.equal(await get("document.activeElement.id"), "model-cap");
    for (const n of [-1, 51, 0.5, ""]) {
      await limit(n);
      assert.equal(await get('$("#models-save").disabled'), true);
    }
    await limit(50);
    assert.equal(await get('$("#models-save").disabled'), false);
    await key("Escape");
    await expectView("!" + opened);
    assert.equal(router().list().selected, "chatgpt");
    assert.equal(router().list().cap, "unlimited");
    console.log("keyboard, bounds, cancellation passed");
    const second = await open(true);
    assert.notEqual(first, second);
    await replay(first);
    assert.equal(await get(nonce), second);
    assert.equal(await get(opened), true);
    assert.equal(router().list().cap, "unlimited");
    await js('$("#model-provider").focus()');
    await key("Down");
    await expectView(model + '==="lab"');
    await toggle();
    await limit(1);
    await js('$("#models-save").click()');
    await wait(70);
    assert.equal(router().list().selected, "chatgpt");
    assert.equal(await get(opened), true);
    task.active().auto = false;
    await save();
    assert.equal(task.active().auto, false);
    assert.equal(new Router().list().selected, "lab");
    assert.equal(new Router().list().cap, 1);
    assert.deepEqual(calls, []);
    console.log("review, persistence, policy passed");
    await question();
    await expectView('!$("#cloud-answer").hidden');
    assert.equal(
      await get('$("#cloud-answer").textContent'),
      "<b>Synthetic advice</b>",
    );
    assert.equal(await get('$("#cloud-answer").children.length'), 0);
    assert.deepEqual(calls, [
      { p: fake, text: "Synthetic question", purpose: "advice" },
    ]);
    await press("#cloud-cancel");
    await question();
    await expectView(
      '/Daily request limit/.test($("#cloud-status").textContent)',
    );
    assert.equal(await get('$("#cloud-question").value'), "Synthetic question");
    await press("#cloud-cancel");
    await open(true);
    await replay(second);
    assert.equal(await get(opened), true);
    assert.equal(await get(model), "lab");
    assert.equal(await get(cap), 1);
    assert.match(await get('$("#model-usage").textContent'), /1 of 1/);
    assert.match(
      await get('$("#model-tokens").textContent'),
      /83 input.*7 cached.*14 output/,
    );
    assert.match(
      await get('$("#model-session-other").textContent'),
      /1 without a known rate/,
    );
    assert.equal(await get(unbounded), false);
    await limit(0);
    assert.match(
      await get('$("#model-detail").textContent'),
      /Zero blocks all provider requests/,
    );
    await save();
    const persisted = new Router().list();
    assert.equal(persisted.cap, 0);
    assert.equal(persisted.used, 1);
    assert.equal(persisted.selected, "lab");
    await assert.rejects(router().ask("Synthetic", { purpose: "navigation" }), {
      code: "LIMIT",
    });
    assert.equal(calls.length, 1);
    await open(true);
    await limit(10);
    await press("#model-settings .stop-all");
    await expectView("!" + opened);
    assert.equal(router().list().cap, 0);
    await open(true);
    await toggle();
    assert.equal(await get(unbounded), true);
    await save();
    const uncapped = new Router().list();
    assert.equal(uncapped.cap, "unlimited");
    assert.equal(uncapped.used, 1);
    assert.equal(uncapped.input, 83);
    assert.equal(calls.length, 1);
    console.log(
      "PASS unlimited default, numeric limits, trusted unlimited save, unchanged usage",
    );
    console.log(
      "PASS fake profile, notice, usage, cap, stale IPC and Stop all",
    );
    app.exit(0);
  })
  .catch(fail);
