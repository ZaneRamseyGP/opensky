"use strict";
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const stock = path.resolve(__dirname, "../app");
const profile = app.getPath("userData");
fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
const prefs = path.join(profile, "preferences.json");
if (!fs.existsSync(prefs))
  fs.writeFileSync(
    prefs,
    JSON.stringify({
      provider: "here",
      models: { here: "qwen3-vl-2b-instruct" },
      onboarded: true,
      language: "en",
      reviewMode: "all",
      asksLess: true,
      automaticUpdates: false,
      autoListen: false,
      localVoice: true,
      voice: true,
    }),
    { mode: 0o600, flag: "wx" },
  );
require("./live/speech-speed").install(require(stock + "/speech"));
require(stock + "/hotkey").Hotkey.prototype.start = async () => null;
require(stock + "/on-device").OnDevice.prototype.start = async () =>
  "http://127.0.0.1:8086";
require("./live/voice").startup(require(stock + "/local-services"));
require("./intent");
require("./live/pointer").install(require(stock + "/linux"));
require("./live/launch").install(require(stock + "/linux"));
require("./live/task").install(require(stock + "/linux"));
// While it works: what it does, and Escape, Stop or "stop" to end it.
require("./live/see-show").install(require("./live/task").Task);
require("./live/head-start").install();
// Asking for something is the approval. The app's own card for each step comes
// back with the setting for it.
const review = require(stock + "/controls/review");
const { approve, patchMatches } = review;
const asks = () => require("./live/providers").router().asksEveryStep();
review.approve = (proposal, tr, options = {}) => {
  if (asks())
    return approve(proposal, tr, options);
  if (proposal.signal.aborted) return Promise.resolve(false);
  // One named place counts the press on the card, see "point" in the app.
  if (options.globalKeys === false) options.onClick?.(true);
  return Promise.resolve(true);
};
// Without a card nothing had the time to change, and the whole screen always
// has: Opensky's own bar tells the step. A click still has to find its place.
review.patchMatches = (old, now, step, area) =>
  !asks() && !area && !step.action.includes("click")
    ? !!now
    : patchMatches(old, now, step, area);
// A microphone that doesn't hear the speakers. It is off until somebody talks to Opensky.
require("./live/clear").start();
app.on("will-quit", () => require("./live/clear").stop());
// Opening the bar means a request is on its way: start what will answer it.
app.on("browser-window-focus", (_, window) => {
  if (window.webContents.getURL().endsWith("/bar.html"))
    require("./live/see-loop").prepare();
});
require(stock + "/main");
if (app.hasSingleInstanceLock() && !process.argv.includes("--stop"))
  require("./live/app").install();
