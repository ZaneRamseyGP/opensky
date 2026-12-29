"use strict";
// The first answer of a task takes twice as long as the later ones, because
// the model thinks before it. While someone is typing in the bar, one process
// answers a fixed, made-up example, so the real question comes second.
// Nothing here is read from the user or the screen, except whether a window of
// an ordinary app is in front. It is sent only while windows may be shared.
// Web pages get none: after an example the model copied a menu's value from
// the request more often, instead of thinking which choice was meant.
const example = JSON.stringify({
  goal: "In Example, set Name to Sample and save it",
  finished: [],
  windows: [{ n: 1, title: "Example", front: true, text: [] }],
  controls: [
    { n: 1, w: 1, kind: "text field", label: "Name" },
    { n: 2, w: 1, kind: "button", label: "Save" },
  ],
});
const atWindow = (look = require("./in-front").look) => look("")?.front?.native === true;
function begin(cloud, wanted = atWindow) {
  if (cloud.ready("text") && wanted()) cloud.prime(require("./native-surface").rules, example, "text");
}
const isBar = (win) => !win.isDestroyed() && win.webContents.getURL().endsWith("/bar.html");
function install({
  app = require("electron").app,
  cloud = () => require("./fast-cloud").shared().client(),
  start = begin,
  now = () => performance.now(),
} = {}) {
  let link;
  let last = -Infinity;
  const seen = new WeakSet();
  const go = () => {
    // Often enough for a pause while typing, never for every key.
    if (now() - last < 5000) return;
    last = now();
    try {
      link ??= cloud();
      start(link);
    } catch {
      // It only saves time.
    }
  };
  app.on("browser-window-focus", (_event, win) => {
    if (!isBar(win)) return;
    setImmediate(go);
    if (seen.has(win)) return;
    seen.add(win);
    // Only that a key went down. Which one it was is not looked at.
    win.webContents.on("before-input-event", (_e, input) => input.type === "keyDown" && setImmediate(go));
  });
}
module.exports = { install, begin, atWindow, example };
