"use strict";
const assert = require("node:assert/strict");
if (process.versions.electron) {
  process.on("uncaughtException", (e) => {
    console.error("LAB", e);
    process.exit(1);
  });
  console.log("Starting private cloud test");
  const fs = require("node:fs");
  const { app, BrowserWindow } = require("electron");
  const { setTimeout: wait } = require("node:timers/promises");
  assert.equal(process.env.OPENSKY_PRIVATE_LAB, "yes");
  assert.equal(fs.realpathSync(process.cwd()), "/opt/opensky/local");
  assert.equal(process.env.HOME, "/sandbox");
  assert.ok(!fs.existsSync("/home") && !fs.existsSync("/dev/input"));
  assert.ok(app.getPath("userData").startsWith("/tmp/"));
  assert.ok(process.argv.includes("--bar-only"));
  const calls = [];
  let aborted = 0;
  require("../live/cloud").ask = async (text, { signal, beforeSend }) => {
    calls.push(text);
    if (calls.length === 1)
      throw Object.assign(Error("private"), { code: "SIGN_IN_REQUIRED" });
    beforeSend();
    if (calls.length === 2) return "<b>Click Save</b>\n" + "X".repeat(3600);
    return new Promise((resolve, reject) =>
      signal.addEventListener("abort", () => {
        aborted++;
        reject(Error("Cancelled"));
      }),
    );
  };
  const provider = require("../live/providers").router();
  assert.equal(provider.query, require("../live/cloud").ask);
  assert.equal(provider.reachable(), false);
  require("../main");
  const live = require("../live/app");
  const panel = () =>
    BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Opensky Live");
  const js = (expr) =>
    panel().webContents.executeJavaScript(
      "(()=>{const $=s=>document.querySelector(s);" + expr + "})()",
    );
  const until = async (fn) => {
    for (let k = 0; k < 80; k++) {
      if (await fn()) return;
      await wait(50);
    }
    throw Error("Expected panel state did not appear");
  };
  async function press(id) {
    const view = panel().webContents;
    const [x, y] = await js(
      'const r=$("#' +
        id +
        '").getBoundingClientRect(); if(!r.width||r.bottom>innerHeight||r.right>innerWidth)throw Error("Button clipped");return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]',
    );
    for (const type of ["mouseMove", "mouseDown", "mouseUp"])
      view.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
  }
  app
    .whenReady()
    .then(async () => {
      await wait(750);
      assert.ok(!panel());
      app.emit("second-instance", {}, ["--bar-only"], "", {});
      await wait(90);
      assert.ok(!panel());
      assert.ok(live.consult("Draft text"));
      console.log("Panel requested");
      await until(
        () =>
          panel()?.isVisible() &&
          panel().isFocused() &&
          js('return !!$("#consult")?.open'),
      );
      assert.equal(
        await js("return document.activeElement.id"),
        "cloud-cancel",
      );
      assert.match(
        await js('return $("#cloud-notice").textContent'),
        /offline/i,
      );
      await js('$("#cloud-send").click()');
      await wait(120);
      assert.deepEqual(calls, []);
      await js('$("#cloud-question").value="Edited text"');
      await press("cloud-send");
      await until(() =>
        js('return /offline/i.test($("#cloud-status").textContent)'),
      );
      assert.equal(provider.list().used, 0);
      assert.deepEqual(calls, []);
      assert.equal(
        await js('return $("#cloud-question").value'),
        "Edited text",
      );
      console.log("PASS offline check before mocked sign-in");
      provider.reachable = () => true;
      await press("cloud-send");
      await until(() => js('return !$("#cloud-setup").hidden'));
      assert.equal(provider.list().used, 0);
      assert.equal(
        await js('return $("#cloud-question").value'),
        "Edited text",
      );
      assert.equal(
        await js("return document.activeElement.id"),
        "cloud-cancel",
      );
      await press("cloud-send");
      await until(() => js('return !$("#cloud-answer").hidden'));
      assert.doesNotMatch(
        await js('return $("#cloud-notice").textContent'),
        /offline|no provider request sent/i,
      );
      assert.equal(await js('return $("#cloud-answer").children.length'), 0);
      assert.ok(
        await js(
          'return $("#cloud-answer").textContent.startsWith("<b>Click Save</b>")',
        ),
      );
      assert.ok(
        await js('return $("#consult").scrollWidth<=$("#consult").clientWidth'),
      );
      await press("cloud-cancel");
      await until(() => js('return !$("#consult").open'));
      assert.ok(
        await js(
          "return document.body.scrollWidth<=innerWidth&&document.body.scrollHeight<=innerHeight",
        ),
      );
      await js('$("#goal").value="Another question"');
      await press("cloud");
      await until(() => js('return $("#consult").open'));
      assert.equal(
        await js('return $("#cloud-question").value'),
        "Another question",
      );
      await press("cloud-send");
      await until(() => calls.length === 3);
      await press("cloud-cancel");
      await until(() => js('return !$("#consult").open'));
      assert.deepEqual(calls, [
        "Edited text",
        "Edited text",
        "Another question",
      ]);
      assert.equal(await js('return $("#answer").textContent'), "");
      assert.equal(aborted, 1);
      await js('$("#goal").value="ask cloud test question"');
      await press("ask");
      await until(() => js('return $("#consult").open'));
      assert.equal(
        await js('return $("#cloud-question").value'),
        "test question",
      );
      for (const type of ["keyDown", "keyUp"])
        panel().webContents.sendInputEvent({ type, keyCode: "Escape" });
      await until(() => js('return !$("#consult").open'));
      assert.equal(calls.length, 3);
      assert.ok(live.consult("Stop me"));
      await until(() => js('return $("#consult").open'));
      await press("cloud-send");
      await until(() => calls.length === 4);
      await js('$("#consult .stop-all").click()');
      await until(() => js('return !$("#consult").open'));
      assert.equal(aborted, 2);
      assert.equal(provider.list().used, 3);
      console.log("PASS PRIVATE CONSULT");
      app.quit();
    })
    .catch((e) => {
      console.error(e);
      app.emit("before-quit");
      app.exit(1);
    });
} else {
  const { test } = require("node:test");
  const { Consult } = require("../live/consult");
  const fixture = (request, focused = () => true) =>
    new Consult({ request, publish: () => {}, focused });
  test("preview, wrong nonce, blank, focus loss and cancel do not request", async () => {
    const calls = [];
    const c = fixture(
      async (text) => calls.push(text),
      () => false,
    );
    assert.equal(c.open("x".repeat(2049)), false);
    assert.equal(c.open({}), false);
    assert.ok(c.open("draft"));
    const { id } = c.state;
    await c.send("wrong", "edited");
    assert.equal(c.state.id, id);
    await c.send(id, "edited");
    assert.notEqual(c.state.id, id);
    assert.equal(c.state.text, "edited");
    await c.send(c.state.id, " ");
    c.cancel();
    await c.send(id, "old");
    assert.deepEqual(calls, []);
  });
  test("only the edited question leaves the controller once per nonce", async () => {
    const calls = [];
    const c = fixture(async (text, options) => {
      calls.push([text, Object.keys(options)]);
      return "Please press Tab";
    });
    c.open("draft");
    const { id } = c.state;
    await Promise.all([c.send(id, "  edit  "), c.send(id, "replay")]);
    await c.send(id, "replay");
    assert.deepEqual(calls, [["  edit  ", ["signal"]]]);
    assert.equal(c.state.answer, "Please press Tab");
    c.cancel();
    assert.equal(c.state, null);
  });
  test("reconnecting clears the offline preview and retains the reviewed provider", async () => {
    let offline = true;
    const notice = "Only the text you review is sent.";
    const provider = {
      describe: () => ({
        model: "Demo",
        fingerprint: "original",
        notice,
        offline,
      }),
      async ask(text, { expected }) {
        if (offline) throw Object.assign(Error(), { code: "OFFLINE" });
        assert.equal(expected, "original");
        return "Answer to " + text;
      },
    };
    const c = new Consult({ provider, publish() {}, focused: () => true });
    c.open("draft");
    assert.match(c.state.notice, /offline/i);
    await c.send(c.state.id, "edited");
    assert.match(c.state.error, /offline/i);
    offline = false;
    const pending = c.send(c.state.id, c.state.text);
    assert.equal(c.state.pending, true);
    assert.equal(c.state.notice, notice);
    await pending;
    assert.equal(c.state.answer, "Answer to edited");
    assert.equal(c.state.notice, notice);
    assert.equal(c.state.error, undefined);
  });
  test("setup errors preserve edited text and require a fresh confirmation", async () => {
    let n = 0;
    const c = fixture(async () => {
      n++;
      if (n === 1)
        throw Object.assign(Error("private"), { code: "SIGN_IN_REQUIRED" });
      return "answer";
    });
    c.open("old");
    const { id } = c.state;
    await c.send(id, "new");
    assert.equal(c.state.text, "new");
    assert.equal(c.state.setup, true);
    assert.doesNotMatch(c.state.error, /private/);
    await c.send(id, "old");
    assert.equal(n, 1);
    await c.send(c.state.id, "new");
    assert.equal(c.state.answer, "answer");
  });
  test("stop and replacement abort in-flight calls and suppress late results", async () => {
    for (const replace of [true, false]) {
      let signal, release;
      const c = fixture((text, options) => {
        signal = options.signal;
        return new Promise((resolve) => {
          release = resolve;
        });
      });
      c.open("draft");
      const task = c.send(c.state.id, "confirmed");
      assert.ok(c.state.pending);
      if (replace) c.open("replacement");
      else c.cancel();
      assert.ok(signal.aborted);
      release("stale");
      await task;
      assert.equal(c.state?.text, replace ? "replacement" : undefined);
      assert.ok(!c.state?.answer);
    }
  });
}
