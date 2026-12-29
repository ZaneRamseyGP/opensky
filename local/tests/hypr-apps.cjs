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
for (let n = 0; n < 46; n++) {
  const dir = "/sandbox/.agents/skills/sample-guide-" + n;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dir + "/SKILL.md", "Example guide for the private test.");
}
let target,
  bar,
  changes = 0;
const machine = require("../live/machine");
machine.change = async () => {
  changes++;
  throw Error("No setting changes allowed in the lab");
};
const task = require("../live/task");
require("../main");
const js = (code) =>
  bar.webContents
    .executeJavaScript(
      "(()=>{const $=s=>document.querySelector(s);" + code + "})()",
    )
    .catch((error) => {
      throw Error(code.slice(0, 180) + " · " + error.message);
    });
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
async function submit(text, beforeSubmit) {
  await refocus();
  await until(
    () => bar.isFocused() && js('return !$("#prompt").hidden'),
    "prompt",
  );
  await js('$("#prompt").focus()');
  if (beforeSubmit) {
    await bar.webContents.insertText(text.slice(0, 7));
    await beforeSubmit();
    await bar.webContents.insertText(text.slice(7));
  } else await bar.webContents.insertText(text);
  assert.equal(await js('return $("#prompt").value'), text);
  console.log("TYPE", text);
  // The prior reply can contain the same word as the follow-up. A
  // response replaces the node, so mark the old one before dispatch.
  await js('const prior=$(".tasktext"); if(prior) prior.dataset.labOld="1";');
  key("Enter");
}
async function reply(re, timeout) {
  await until(
    async () =>
      re.test(
        await js(
          'const t=$(".tasktext");return $("#sheet").hidden||!t||t.dataset.labOld?"":t.innerText',
        ),
      ),
    re,
    timeout,
  );
  // Timestamp the matching reply before the extra layout/overflow check.
  const seenAt = performance.now();
  await wait(680);
  const view = await js(`const t=$(".tasktext"),s=$("#sheet");return {
    size:[innerWidth,innerHeight], scroll:[t.scrollHeight,t.clientHeight], text:t.innerText.slice(0,120),
    controls:[...s.querySelectorAll("button")].map(b=>b.innerText),
    overflow:[s,t,document.body].some(e=>e.scrollWidth>e.clientWidth+1),
    clipped:[...s.querySelectorAll("button")].filter(b=>{const r=b.getBoundingClientRect();return r.bottom>innerHeight+1||r.left<0||r.right>innerWidth+1}).map(b=>b.innerText)
  }`);
  console.log("REPLY", JSON.stringify(view));
  assert.ok(!view.overflow);
  assert.deepEqual(view.clipped, []);
  return { ...view, seenAt };
}
async function tabThrough() {
  await js('$("#prompt").focus()');
  const order = [];
  for (let n = 0; n < 16; n++) {
    key("Tab");
    await wait(50);
    const id = await js(
      'const el=document.activeElement;return el.id||el.classList.contains("tasktext")&&"reply"||el.innerText.slice(0,24)',
    );
    order.push(id);
    if (id === "prompt") break;
    if (id === "reply") {
      key("End");
      await wait(210);
      assert.ok(
        await js('return $(".tasktext").scrollTop>0'),
        "scroll with End",
      );
    }
  }
  console.log("TAB", order.join(" > "));
  for (const id of ["reply", "History", "Open Live", "End task"])
    assert.ok(order.includes(id), id);
}
async function click(label) {
  await js('const prior=$(".tasktext"); if(prior) prior.dataset.labOld="1";');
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
async function testCorner() {
  bar.webContents.on("console-message", (_, info) => {
    if (info.level === "error") console.error("Renderer", info.message);
  });
  const client = () =>
    ctl("clients").find(
      (w) => w.pid === process.pid && w.title === "Opensky" && w.mapped,
    );
  const micOff = async () =>
    assert.ok(
      await js(
        "return !voice && !audioReady && !stream && !context && !$('.strip-status').classList.contains('live-mic')",
      ),
      "microphone must stay off",
    );
  const physical = process.argv.includes("--corner");
  let anchor = [846, 40];
  function geometry(label) {
    const w = client();
    console.log(
      "GEOMETRY",
      label,
      JSON.stringify({
        at: w?.at,
        size: w?.size,
        electron: bar.getBounds(),
        cursor: ctl("cursorpos"),
        active: ctl("activewindow").title,
        focused: bar.isFocused(),
      }),
    );
    return w;
  }
  function collapsed() {
    const w = geometry("collapsed");
    assert.deepEqual(w.size, [36, 36]);
    assert.deepEqual(w.at, anchor);
  }
  function expanded() {
    const w = geometry("expanded");
    assert.ok(
      w.at[1] >= 40 && Math.abs(w.at[0] + w.size[0] / 2 - anchor[0] - 18) <= 1,
      "bar centered on launcher below camera",
    );
  }
  async function pointerClick(window, id, state) {
    await wait(window === bar ? 200 : 950);
    const w = ctl("clients").find(
      (c) => c.pid === process.pid && c.mapped && c.title === window.getTitle(),
    );
    const pos = { x: w.at[0] + state.x, y: w.at[1] + state.y };
    await window.webContents.executeJavaScript(`if (!window.eventsForLab) {
    window.eventsForLab=[];
    for(const name of ["pointermove","pointerdown","pointerup","click"])document.addEventListener(name,e=>window.eventsForLab.push([name,e.target.closest("button")?.id,e.screenX,e.screenY,e.clientX,e.clientY]),true)
    } window.eventsForLab.length=0`);
    geometry("before " + id);
    await require("../live/pointer").move(pos);
    await wait(80);
    console.log(
      "CLICK",
      id,
      w.at,
      w.size,
      pos,
      ctl("cursorpos"),
      ctl("activewindow").title,
    );
    assert.deepEqual(ctl("cursorpos"), pos);
    execFileSync("/tools/wlrctl", ["pointer", "click", "left"]);
    await wait(140);
    console.log(
      "HITS",
      JSON.stringify(
        await window.webContents.executeJavaScript(
          `[screenX,screenY,innerWidth,innerHeight,devicePixelRatio,window.eventsForLab.slice(-5)]`,
        ),
      ),
      window.getBounds(),
    );
    geometry("after " + id);
  }
  async function drag() {
    collapsed();
    const child = spawn(
      "/usr/bin/python3",
      ["-I", "-B", "/check/corner-drag.py"],
      { stdio: "inherit" },
    );
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    assert.equal(code, 0);
    await wait(360);
    anchor = [654, 136];
    assert.deepEqual(ctl("cursorpos"), { x: 672, y: 154 });
    collapsed();
    await micOff();
    assert.equal(await js('return $("#prompt").value'), draft);
    console.log("PASS dragged without opening or losing the draft");
  }
  async function button(id) {
    const state = await js(`
      const b=$( ${JSON.stringify("#" + id)} );
      if(!(b instanceof HTMLButtonElement)||b.disabled||b.closest('[aria-hidden="true"]'))throw Error("Missing or inaccessible button");
      const r=b.getBoundingClientRect(),x=Math.floor(r.x+r.width/2),y=Math.floor(r.y+r.height/2);
      if(!r.width||!r.height||!b.contains(document.elementFromPoint(x,y)))throw Error("Blocked button");
      const style=getComputedStyle(b);
      return {x,y,size:[r.width,r.height],name:(b.ariaLabel||b.title||"").trim(),bg:style.backgroundColor,image:style.backgroundImage,icon:b.innerText.trim()};
    `);
    assert.match(state.name, /[a-z]/i, id + " needs a descriptive name");
    if (id === "collapse-chat") {
      assert.ok(
        state.size.every((n) => n <= 32),
        JSON.stringify(state),
      );
      assert.equal(state.bg, "rgba(0, 0, 0, 0)");
      assert.equal(state.image, "none");
    } else assert.deepEqual(state.size, [36, 36]);
    console.log("BUTTON", id, state);
    if (physical) return pointerClick(bar, id, state);
    for (const type of ["mouseMove", "mouseDown", "mouseUp"])
      bar.webContents.sendInputEvent({
        type,
        x: state.x,
        y: state.y,
        button: "left",
        clickCount: 1,
      });
  }
  async function image(prefix) {
    const frame = await bar.webContents.capturePage();
    assert.ok(!frame.isEmpty());
    console.log(prefix, frame.toPNG().toString("base64"));
    if (prefix === "CORNER_IMAGE") {
      const pixels = frame.toBitmap();
      assert.equal(pixels[3], 0, "the corner is transparent");
      assert.equal(pixels.at(-1), 0, "no rectangular background");
      let blue = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (
          pixels[i + 3] > 128 &&
          pixels[i] > pixels[i + 2] + 30 &&
          pixels[i] > pixels[i + 1]
        )
          blue++;
      assert.ok(blue > pixels.length / 40, "expected a blue launcher");
    }
  }
  if (physical) {
    collapsed();
    await micOff();
    await button("corner-chat");
    await until(
      () =>
        bar.isFocused() &&
        client()?.size[0] >= 240 &&
        js('return document.activeElement===$("#prompt")'),
      "startup click to reopen",
    );
    await wait(220);
    expanded();
    console.log("PASS launched as a single blue button");
  }
  await refocus();
  await js('$("#prompt").focus()');
  await micOff();
  await image("BAR_IMAGE");
  let draft = "Ask about my draft";
  await bar.webContents.insertText(draft);
  await js('$("#prompt").setSelectionRange(4,4)');
  for (let round = 0; round < 2; round++) {
    const caret = round === 0 ? 4 : 9;
    await button("collapse-chat");
    await until(
      () => client()?.size.join("x") === "36x36",
      "collapsed 36×36 native window",
    );
    await wait(300);
    collapsed();
    if (physical && !round) await drag();
    await micOff();
    if (!round) await image("CORNER_IMAGE");
    assert.deepEqual(
      await js(`
      return [...document.body.querySelectorAll("*")].filter(el=>
        !el.closest("#corner-chat") && !el.contains($("#corner-chat")) &&
        el.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
        !el.classList.contains("sr") && el.offsetWidth>1 && el.offsetHeight>1
      ).map(el=>el.id||el.tagName)
    `),
      [],
      "other visible corner content",
    );
    await button("corner-chat");
    await until(
      () =>
        bar.isFocused() &&
        client()?.size[0] > 36 &&
        js(
          'return document.hasFocus() && document.activeElement===$("#prompt") && $("#prompt").offsetWidth>0',
        ),
      "expanded focused prompt",
    );
    await wait(220);
    expanded();
    assert.deepEqual(
      await js(
        'const p=$("#prompt"); return [document.activeElement===p,p.value,p.selectionStart,p.selectionEnd]',
      ),
      [true, draft, caret, caret],
    );
    await micOff();
    if (!round) {
      await bar.webContents.insertText("more ");
      draft = "Ask more about my draft";
      assert.equal(await js('return $("#prompt").value'), draft);
    }
  }
  console.log("PASS corner launcher restored draft and caret twice, mic off");
  require("../live/app").show();
  const live = BrowserWindow.getAllWindows().find(
    (w) =>
      w.webContents.getURL().endsWith("/live.html") ||
      w.getTitle() === "Opensky Live",
  );
  const wc = await focusPanel(live);
  const info = await wc.executeJavaScript(`(()=>{
    const b=document.querySelector("#collapse");
    const r=b.getBoundingClientRect();
    const header=b.closest("header");
    const q=document.querySelector("textarea") || document.querySelector('input');
    q.value="Unsaved Live draft";
    return {x:Math.floor(r.x+r.width/2),y:Math.floor(r.y+r.height/2),width:r.width, height:r.height, right:innerWidth-r.right,overflow:header.scrollWidth>header.clientWidth,
      bg:getComputedStyle(b).backgroundColor};
  })()`);
  assert.ok(
    info.width > 0 &&
      info.width <= 32 &&
      info.height <= 32 &&
      info.right < 23 &&
      !info.overflow,
    JSON.stringify(info),
  );
  assert.equal(info.bg, "rgba(0, 0, 0, 0)");
  console.log(
    "OPENED_IMAGE",
    (await wc.capturePage({ x: 0, y: 0, width: 436, height: 62 }))
      .toPNG()
      .toString("base64"),
  );
  if (physical) await pointerClick(live, "Live collapse", info);
  else
    for (const type of ["mouseMove", "mouseDown", "mouseUp"])
      wc.sendInputEvent({
        type,
        x: info.x,
        y: info.y,
        button: "left",
        clickCount: 1,
      });
  await until(
    () => !live.isVisible() && client()?.size.join("x") === "36x36",
    "hide Live when collapsing",
  );
  await wait(900);
  collapsed();
  await micOff();
  await button("corner-chat");
  await until(
    () =>
      bar.isFocused() &&
      client()?.size[0] > 36 &&
      js('return document.activeElement===$("#prompt")'),
    "chat after Live collapse",
  );
  await wait(240);
  expanded();
  assert.equal(await js('return $("#prompt").value'), draft);
  require("../live/app").show();
  await until(
    () =>
      ctl("clients").some(
        (w) => w.pid === process.pid && w.title === "Opensky Live" && w.mapped,
      ),
    "Live remapped",
  );
  await focusPanel(live);
  await wait(950);
  assert.equal(
    await wc.executeJavaScript(
      '(document.querySelector("textarea") || document.querySelector("input")).value',
    ),
    "Unsaved Live draft",
  );
  assert.match(
    await wc.executeJavaScript('document.querySelector("#status").textContent'),
    /Paused/,
  );
  await button("collapse-chat");
  await until(
    () => !live.isVisible() && client()?.size.join("x") === "36x36",
    "collapse from bar while Live is open",
  );
  await wait(280);
  collapsed();
  await micOff();
  console.log(
    "PASS both × controls fold to one corner button, Live paused and drafts kept",
  );
}
async function focusPanel(panel) {
  const wc = panel.webContents;
  let app;
  // Electron can report 'visible' a frame before the compositor maps
  // the new surface, particularly while a model is starting.
  await until(() => {
    if (wc.isLoading() || !panel.isVisible()) return false;
    app = ctl("clients").find(
      (w) =>
        w.pid === process.pid &&
        w.title === "Opensky Live" &&
        w.mapped &&
        !w.hidden,
    );
    return !!app;
  }, "mapped Live panel");
  assert.match(app.address, /^0x[0-9a-f]+$/i);
  execFileSync("/usr/bin/hyprctl", [
    "dispatch",
    'hl.dsp.focus({ window = "address:' + app.address + '" })',
  ]);
  await until(() => panel.isFocused(), "panel focus");
  return wc;
}
async function liveQuestion(panel, question, expected, useHistory = false) {
  const wc = await focusPanel(panel);
  if (useHistory) {
    await until(
      () => wc.executeJavaScript('!document.querySelector("#quick").hidden'),
      "visible quick actions",
    );
    const [x, y] = await wc.executeJavaScript(
      '(()=>{const v=document.querySelector("#view"); const r=document.querySelector("#recent").getBoundingClientRect(); if(!r.width || v.scrollWidth>v.clientWidth || v.scrollHeight>v.clientHeight)throw Error("quick actions overflow");return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()',
    );
    for (const type of ["mouseMove", "mouseDown", "mouseUp"])
      wc.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
  } else {
    await wc.executeJavaScript('document.querySelector("#goal").focus()');
    await wc.insertText(question);
    for (const type of ["keyDown", "char", "keyUp"])
      wc.sendInputEvent({ type, keyCode: "Enter" });
  }
  await until(
    async () =>
      expected.test(
        await wc.executeJavaScript(
          'document.querySelector("#answer").textContent',
        ),
      ),
    "panel sees " + expected,
  );
  console.log("SHARED", question);
}
async function chrome(text) {
  assert.notEqual(ctl("activewindow").pid, target.pid);
  await submit(text);
  await until(() => ctl("activewindow").pid === target.pid, "Chrome focus");
  await wait(460);
  assert.equal(ctl("activewindow").pid, target.pid);
  console.log("FOCUS", ctl("activewindow").class);
}
async function panelChrome(isChrome) {
  await submit("Open Live");
  const view = () =>
    BrowserWindow.getAllWindows().find(
      (w) => w.getTitle() === "Opensky Live" && w.isVisible(),
    );
  await until(view, "Panel");
  const wc = await focusPanel(view());
  assert.ok(
    ctl("clients").every((w) => w.pid === process.pid),
    "Start with only Opensky",
  );
  const press = async (id) => {
    const [x, y] = await wc.executeJavaScript(
      "(()=>{const b=document.getElementById(" +
        JSON.stringify(id) +
        ');const r=b.getBoundingClientRect();if(b.disabled||!r.width)throw Error("inactive button");return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()',
    );
    for (const type of ["mouseMove", "mouseDown", "mouseUp"])
      wc.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
  };
  await wc.executeJavaScript('document.querySelector("#goal").focus()');
  await wc.insertText("Open Google Chrome");
  await press("ask");
  await until(
    () => wc.executeJavaScript('document.querySelector("#review").open'),
    "confirmation",
  );
  assert.equal(
    await wc.executeJavaScript(
      'document.querySelector("#command").textContent',
    ),
    "Open Google Chrome",
  );
  assert.ok(!ctl("clients").some(isChrome));
  const start = performance.now();
  await press("confirm");
  await until(
    async () =>
      isChrome(ctl("activewindow")) ||
      (await wc.executeJavaScript(
        '/paused|unavailable/i.test(document.querySelector("#status").textContent)',
      )),
    "open with no prior app",
    9500,
  );
  const elapsed = Math.round(performance.now() - start);
  const win = ctl("activewindow");
  assert.ok(
    isChrome(win),
    await wc.executeJavaScript('document.querySelector("#answer").textContent'),
  );
  assert.equal(
    fs.realpathSync("/proc/" + win.pid + "/exe"),
    "/opt/google/chrome/chrome",
  );
  await until(
    () => task.active().last?.text.includes("Google Chrome opened"),
    "verified Chrome",
  );
  assert.equal(ctl("clients").filter(isChrome).length, 1);
  console.log(
    "PASS private Live panel confirmed launch without a prior target",
    elapsed,
    "ms",
  );
  app.exit(0);
}
async function speakChrome(isChrome) {
  assert.ok(app.commandLine.hasSwitch("use-fake-device-for-media-stream"));
  assert.ok(
    app.commandLine
      .getSwitchValue("use-file-for-fake-audio-capture")
      .startsWith("/tmp/chrome.wav"),
  );
  assert.equal(process.env.OPENSKY_WHISPER_PORT, "18178");
  const background = spawn(
    "/usr/bin/foot",
    ["--app-id=lab-background", "--", "/usr/bin/sleep", "45"],
    { stdio: "ignore" },
  );
  await until(
    () => ctl("activewindow").pid === background.pid,
    "background window",
  );
  await refocus();
  await wait(580);
  const [x, y] = await js(
    'const g=$("#go");if(g.hidden||!g.classList.contains("mic"))throw Error("No microphone");const b=g.getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)];',
  );
  const start = performance.now();
  for (const type of ["mouseMove", "mouseDown", "mouseUp"])
    bar.webContents.sendInputEvent({
      type,
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  await until(
    () => isChrome(ctl("activewindow")),
    "Chrome via the bar microphone",
    16000,
  );
  const first = ctl("activewindow");
  assert.equal(
    fs.realpathSync("/proc/" + first.pid + "/exe"),
    "/opt/google/chrome/chrome",
  );
  await until(
    () => task.active().last?.kind === "done",
    "voice verified opening",
  );
  const heard = task.active().turns.at(-1)?.user;
  assert.match(heard, /^open [a-z]+ chrome[.!?]?$/i);
  assert.match(task.active().last.text, /Google Chrome opened/);
  console.log(
    "PASS private bar speech",
    JSON.stringify({
      heard,
      answer: task.active().last.text,
      totalMs: Math.round(performance.now() - start),
    }),
  );
  assert.equal(ctl("clients").filter(isChrome).length, 1);
  background.kill();
  app.exit(0);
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
    if (process.argv.includes("--test-corner")) {
      await testCorner();
      return app.exit(0);
    }
    assert.ok(!fs.existsSync("/sandbox/.hermes"));
    assert.ok(!fs.existsSync("/sandbox/.local/bin/workstation-ai"));
    fs.mkdirSync("/sandbox/Work", { recursive: true, mode: 0o700 });
    if (process.env.OPENSKY_LAB_INTENT === "1") {
      const desk = task.active();
      let cloud = 0,
        launches = 0,
        calls = 0;
      desk.brain.online = {
        ask: async () => {
          cloud++;
          throw Error("No cloud traffic");
        },
      };
      desk.brain.launcher.launch = async () => {
        launches++;
        throw Error("No launches");
      };
      const semantic = process.env.OPENSKY_LAB_SEMANTIC === "1";
      assert.equal(!!desk.brain.models.semantic, semantic);
      const model = semantic
        ? desk.brain.models.semantic
        : desk.brain.models.decision;
      const op = semantic ? "embed" : "ask";
      const ask = model[op].bind(model);
      model[op] = async (...args) => {
        calls++;
        return ask(...args);
      };
      // The worker may prepare, never infer or act on a keyboard prefix.
      let prepared;
      const warmAt = performance.now();
      await submit("i need a calculator to do some math", async () => {
        await until(() => model.state?.ready, "prepare local decision", 26000);
        prepared = model.state;
        assert.equal(calls, 0);
        assert.equal(launches, 0);
        assert.equal(cloud, 0);
        assert.equal(prepared.job, null);
        assert.equal(model.serial, 0);
        assert.ok(prepared.preparing);
      });
      const sentAt = performance.now();
      const first = await reply(/Did you mean .Open calculator/, 30000);
      assert.equal(
        desk.last.source,
        semantic ? "Suggested by MiniLM · Local" : "Suggested by d1 · Local",
      );
      if (semantic) assert.equal(desk.brain.models.decision.serial, 0);
      assert.equal(model.state, prepared);
      assert.equal(model.state.preparing, null);
      console.log(
        "DECISION",
        JSON.stringify({
          semantic,
          beforeEnterMs: Math.round(sentAt - warmAt),
          enterToReplyMs: Math.round(first.seenAt - sentAt),
        }),
      );
      assert.ok(first.controls.includes("Open calculator"));
      assert.ok(first.controls.includes("Answer locally"));
      const ticket = desk.last.suggestion;
      assert.equal(typeof ticket, "string");
      key("Escape");
      await until(
        () => !desk.suggestedTask && !desk.paused,
        "dismiss local choice",
      );
      assert.equal(desk.consume(ticket), undefined);
      // A precise request names an existing diagnostic. No model is needed.
      await submit("how much room is left on my drive?");
      const diskStart = performance.now();
      const disk = await reply(
        /Root filesystem has .* available out of /,
        7000,
      );
      const diskMs = Math.round(disk.seenAt - diskStart);
      assert.equal(calls, 1);
      await submit("i need the calculator open");
      const quickAt = performance.now();
      const quick = await reply(/Did you mean .Open calculator/, 7000);
      assert.ok(quick.controls.includes("Open calculator"));
      assert.equal(desk.last.source, "Desktop shortcut · Local");
      assert.equal(calls, 1);
      console.log(
        "SHORTCUT",
        JSON.stringify({
          diskMs,
          enterToChoiceMs: Math.round(quick.seenAt - quickAt),
        }),
      );
      key("Escape");
      await until(
        () => !desk.suggestedTask && !desk.paused,
        "dismiss fast choice",
      );
      // Check the same disk command via a looser question that needs a suggestion.
      await submit("how's the free space on the hard drive looking?");
      const secondAt = performance.now();
      const second = await reply(/Did you mean .Check free disk space/, 20000);
      assert.equal(
        desk.last.source,
        semantic ? "Suggested by MiniLM · Local" : "Suggested by d1 · Local",
      );
      if (semantic) assert.equal(desk.brain.models.decision.serial, 0);
      console.log(
        "SUGGESTION",
        JSON.stringify({
          semantic,
          enterToReplyMs: Math.round(second.seenAt - secondAt),
        }),
      );
      assert.ok(second.controls.includes("Check free disk space"));
      await click("Check free disk space");
      await reply(/Root filesystem has .* available out of /, 7000);
      assert.equal(cloud, 0);
      assert.equal(launches, 0);
      assert.equal(calls, 2);
      assert.equal(desk.suggestedTask, null);
      console.log(
        `PASS private top bar, two real ${semantic ? "MiniLM" : "d1"} suggestions, direct disk read, fast choice, dismissal and one approved read`,
      );
      desk.clear();
      return app.exit(0);
    }
    if (process.env.OPENSKY_LAB_REASON === "1") {
      assert.ok(!fs.existsSync("/sandbox/.codex"));
      const desk = task.active();
      const seen = [];
      desk.brain.online = {
        ask: async (text) => {
          seen.push(text);
          if (seen.length > 1) throw Error("offline");
          return "The display compositor assembles windows into a single frame.";
        },
      };
      const ask = "Describe the architecture of a compositor in one sentence.";
      await submit(ask);
      await reply(/assembles windows/);
      const start = performance.now();
      await submit(
        "In that answer, what does it assemble? Reply with one word.",
      );
      await reply(/windows/i, 39000);
      assert.match(desk.last.source, /Qwen/);
      assert.deepEqual(seen, [ask]);
      const followMs = Math.round(performance.now() - start);
      const worker = desk.brain.models.reason.running.proc;
      const offline = "Explain CPU architecture in one short sentence.";
      await submit(offline);
      await reply(/CPU|processor|instructions/i, 35000);
      assert.match(
        desk.last.text,
        /design|organiz|instructions|operations|execution|structure|execut|instruction set|component/i,
      );
      assert.doesNotMatch(desk.last.text, /M1 Max|arm64/i);
      assert.deepEqual(seen, [ask, offline]);
      assert.match(desk.last.source, /unavailable/i);
      assert.equal(desk.brain.models.reason.running.proc, worker);
      fs.writeFileSync(
        "/sandbox/Work/palette.md",
        "This is a paragraph from the background section.\n".repeat(120) +
          "\n## Palette\nThe chosen accent for the desktop theme is marigold. The background is navy.",
        { mode: 0o600 },
      );
      const before = desk.turns.length;
      const fileStart = performance.now();
      await submit(
        "ask palette.md: What is the chosen accent? Reply with one word.",
      );
      await reply(/marigold/i, 35000);
      assert.match(desk.last.source, /Qwen · Local file/);
      assert.equal(desk.turns.length, before);
      assert.equal(desk.brain.models.reason.running.proc, worker);
      assert.deepEqual(seen, [ask, offline]);
      console.log(
        "PASS private file, real Qwen, no cloud or agent",
        Math.round(performance.now() - fileStart),
        "ms including 680 ms layout wait",
      );
      await click("Show passage");
      await reply(/The background is navy/);
      assert.match(desk.last.text, /Line 123/);
      assert.equal(desk.turns.length, before);
      assert.deepEqual(seen, [ask, offline]);
      console.log(
        "PASS showed the screened source from beyond the first 3,600 characters",
      );
      await submit("local only");
      await reply(/automatic Codex reasoning is off/i);
      await submit(ask);
      await reply(/window|frame|render|surface|composit/i, 35000);
      assert.deepEqual(seen, [ask, offline]);
      assert.match(desk.last.source, /Qwen/);
      await click("End task");
      await until(
        () => !desk.brain.models.reason.running && desk.turns.length === 0,
        "model cleared",
      );
      assert.equal(changes, 0);
      console.log(
        "PASS simulated cloud to real MLX",
        followMs,
        "ms including 680 ms layout wait, offline fallback, local-only mode and release",
      );
      return app.exit(0);
    }
    if (process.env.OPENSKY_LAB_CHROME === "1") {
      assert.ok(fs.existsSync("/opt/google/chrome/chrome"));
      assert.ok(!fs.existsSync("/sandbox/.config/google-chrome"));
      fs.mkdirSync("/sandbox/.config", { recursive: true });
      fs.writeFileSync(
        "/sandbox/.config/chrome-flags.conf",
        "--no-first-run --disable-background-networking --disable-sync --no-default-browser-check --disable-gpu --ozone-platform=wayland\n",
      );
      const chromeClass = (w) =>
        w?.mapped && !w.hidden && /^google-chrome(-stable)?$/i.test(w.class);
      if (process.env.OPENSKY_SPEAK_CHROME === "1")
        return speakChrome(chromeClass);
      if (process.env.OPENSKY_PANEL_CHROME === "1")
        return panelChrome(chromeClass);
      const start = performance.now();
      await submit("Open Google Chrome");
      await until(
        () => chromeClass(ctl("activewindow")),
        "cold Google Chrome",
        11000,
      );
      const first = ctl("activewindow");
      const pid = first.pid;
      assert.equal(
        fs.realpathSync("/proc/" + pid + "/exe"),
        "/opt/google/chrome/chrome",
      );
      let cold = performance.now() - start;
      await until(
        () => task.active().last?.kind === "done",
        "verified opening",
      );
      await wait(2100);
      await refocus();
      const again = performance.now();
      await submit("Open Google Chrome");
      await until(
        () => ctl("activewindow").address === first.address,
        "warm focus",
      );
      const warm = performance.now() - again;
      await until(
        () => task.active().last?.text.includes("is active"),
        "verified existing",
      );
      await wait(2100);
      const count = ctl("clients").filter(chromeClass).length;
      await submit("Open Firefox and then check battery level");
      await reply(/Firefox/);
      await submit("Use Google Chrome instead");
      await until(
        () => ctl("activewindow").address === first.address,
        "alternative",
      );
      await reply(/battery/i);
      assert.equal(ctl("clients").filter(chromeClass).length, count);
      console.log(
        "PASS real Chrome in private Hyprland · cold",
        Math.round(cold),
        "ms · refocus",
        Math.round(warm),
        "ms · verified missing app recovery · no duplicate",
        count,
      );
      return app.exit(0);
    }
    target = spawn(
      "/usr/bin/foot",
      ["--app-id=google-chrome", "--", "/usr/bin/sleep", "60"],
      { stdio: "ignore" },
    );
    await until(
      () =>
        ctl("clients").some(
          (w) => w.pid === target.pid && w.class === "google-chrome",
        ),
      "target",
    );
    await refocus();
    await chrome("Open Google Chrome");
    await submit("Open Firefox");
    await reply(/no launcher.*Firefox/i);
    await chrome("Google Chrome");
    await submit("show skills");
    const skills = await reply(/local skills and guides/);
    assert.ok(skills.scroll[0] > skills.scroll[1]);
    await tabThrough();
    await click("End task");
    await until(
      () => task.active().turns.length === 0 && !task.active().goal,
      "end task",
    );
    await submit("show task history");
    await reply(/no earlier turns/i);
    await submit("display");
    await reply(/3456×2234/);
    await submit("set volume to 43%");
    const proposal = await reply(/43%/);
    assert.ok(proposal.controls.includes("Apply once"));
    assert.equal(changes, 0);
    await click("Cancel");
    await reply(/cancelled/i);
    assert.equal(changes, 0);
    // Delay only a read so that the next real renderer submit lands mid-turn.
    let started;
    const inspect = machine.inspect;
    machine.inspect = async (topic, signal) => {
      if (topic === "display") {
        started = signal;
        await wait(1100);
      }
      return inspect(topic, signal);
    };
    await submit("display");
    await until(() => started, "delayed diagnostic");
    await submit("show skills");
    await until(() => started.aborted, "interruption");
    await reply(/local skills and guides/);
    await wait(700);
    assert.match(
      await js('return $(".tasktext").innerText'),
      /local skills and guides/,
    );
    assert.equal(changes, 0);
    await submit("Open Firefox");
    await reply(/no launcher.*Firefox/i);
    await click("Open Live");
    await until(
      () =>
        BrowserWindow.getAllWindows().some(
          (w) => w.getTitle() === "Opensky Live" && w.isVisible(),
        ),
      "open Live",
    );
    const panel = BrowserWindow.getAllWindows().find(
      (w) => w.getTitle() === "Opensky Live",
    );
    await liveQuestion(panel, "show task history", /Firefox/, true);
    await liveQuestion(
      panel,
      "Is Google Chrome installed?",
      /Google Chrome has a launcher/,
    );
    await reply(/Google Chrome has a launcher/);
    await chrome("Yes");
    await submit("show task history");
    await reply(/Chrome is active/);
    await submit("Pause");
    await reply(/Task paused/);
    assert.match(
      await panel.webContents.executeJavaScript(
        'document.querySelector("#status").textContent',
      ),
      /Paused/,
    );
    await click("End task");
    await until(
      () => task.active().turns.length === 0,
      "bar end clears shared history",
    );
    assert.equal(
      await panel.webContents.executeJavaScript(
        'document.querySelector("#answer").textContent',
      ),
      "",
    );
    let calls = [];
    const request = "Describe the architecture of an open source compositor.";
    task.active().brain.online = {
      ask: async (text, { signal }) => {
        calls.push(text);
        if (calls.length === 1) return "A compositor presents frames.";
        await new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(Error("stopped")), {
            once: true,
          }),
        );
      },
    };
    await submit(request);
    await reply(/presents frames/);
    assert.match(await js('return $(".tasktop").textContent'), /Codex/);
    assert.deepEqual(calls, [request]);
    await submit(request);
    await until(() => calls.length === 2, "cloud interrupt");
    await click("Pause");
    await reply(/Task paused/);
    assert.deepEqual(calls, [request, request]);
    await submit(request);
    await until(() => calls.length === 3, "shared cloud interruption");
    await liveQuestion(panel, "show task history", /presents frames/);
    await reply(/presents frames/);
    await submit(request);
    await until(() => calls.length === 4, "shared pause");
    await liveQuestion(panel, "pause", /presents frames/);
    await reply(/Task paused/);
    await submit("local only");
    await reply(/automatic Codex reasoning is off/i);
    assert.equal(task.active().auto, false);
    assert.match(await js('return $("#prompt").title'), /Local only/);
    assert.match(
      await panel.webContents.executeJavaScript(
        'document.querySelector("#detail").textContent',
      ),
      /local|off/i,
    );
    const isolated = require("../live/providers").router();
    assert.equal(isolated.reachable(), false);
    await liveQuestion(panel, "Hybrid mode", /Auto · .*offline/i);
    const actual = isolated.reachable;
    isolated.reachable = () => true;
    try {
      await liveQuestion(
        panel,
        "What mode?",
        /complex typed questions may use Codex/i,
      );
    } finally {
      isolated.reachable = actual;
    }
    await until(
      () =>
        task.active().auto &&
        js('return $("#prompt").title.includes("Local first")'),
      "shared automatic policy",
    );
    await liveQuestion(
      panel,
      "Local only",
      /automatic Codex reasoning is off/i,
    );
    await until(
      () =>
        !task.active().auto &&
        js('return $("#prompt").title.includes("Local only")'),
      "shared local policy",
    );
    assert.equal(calls.length, 4);
    machine.change = async (proposal) => {
      changes++;
      assert.equal(proposal.value, 37);
      return "Mock completed once";
    };
    await submit("set volume to 37%");
    await reply(/37%/);
    await js('$("#prompt").focus()');
    await bar.webContents.insertText("wait");
    await click("Apply once");
    await wait(200);
    assert.equal(changes, 0);
    await js('$("#prompt").select()');
    key("Backspace");
    await until(
      async () => !(await js('return $("#prompt").value')),
      "draft cleared",
    );
    await click("Apply once");
    await reply(/Mock completed once/);
    assert.equal(changes, 1);
    await click("End task");
    await until(() => task.active().turns.length === 0, "end reviewed task");
    console.log(
      "PASS shared history, pause, hybrid interruption, mode, mock approval",
    );
    const file = "/sandbox/Work/sample.md";
    await submit("Local tools");
    const tools = await reply(/Use these tools right here/);
    assert.ok(tools.controls.includes("Work files"));
    await click("Performance");
    await until(
      () => task.active().last?.source === "Performance · Local",
      "performance response",
    );
    await reply(/GPU|memory|CPU/i);
    assert.equal(task.active().last.source, "Performance · Local");
    await click("End task");
    await until(() => !task.active().turns.length, "end performance check");
    await submit("Create sample.md with Indigo");
    await reply(/Indigo/);
    assert.ok(!fs.existsSync(file));
    await click("Create file");
    await reply(/Created Work/);
    assert.equal(fs.readFileSync(file, "utf8"), "Indigo");
    await liveQuestion(panel, "read sample.md", /Indigo/);
    await submit('replace "Indigo" with "Jade" in it');
    await reply(/Replace exactly/);
    assert.equal(fs.readFileSync(file, "utf8"), "Indigo");
    await click("Save edit");
    await reply(/Updated Work/);
    assert.equal(fs.readFileSync(file, "utf8"), "Jade");
    await click("Undo…");
    await reply(/Restore the document/);
    await click("Restore file");
    await reply(/Restored Work/);
    assert.equal(fs.readFileSync(file, "utf8"), "Indigo");
    assert.equal(task.active().turns.length, 0);
    assert.equal(calls.length, 4);
    await click("End task");
    await until(() => !task.active().work.last, "clear Work context");
    console.log(
      "PASS standalone desktop without Hermes, create, Live read, bar edit and undo",
    );
    console.log(
      "PASS private bar apps, reply layout, keyboard, cancellation, interruption",
    );
    target.kill();
    app.exit(0);
  })
  .catch(async (e) => {
    console.error(e);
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
