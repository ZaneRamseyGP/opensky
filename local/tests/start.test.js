"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");
test("opened from the menu only the bar comes, and the larger panel when it is asked for", async (t) => {
  const made = [], app = Object.assign(new EventEmitter(), { isReady: () => true, whenReady: async () => {}, getPath: () => "/tmp", quit() {} });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      Object.assign(this, { options, webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, isDestroyed: () => false, isCrashed: () => false, send() {} }) });
      made.push(this);
    }
    setMenu() {}
    loadFile() {}
    isDestroyed() { return false; }
    isMinimized() { return false; }
    show() { this.shown = (this.shown ?? 0) + 1; }
  }
  const quiet = () => new EventEmitter();
  const electron = { app, BrowserWindow, ipcMain: quiet(), powerMonitor: quiet(), screen: Object.assign(quiet(), { getPrimaryDisplay: () => ({ workArea: { width: 1600, height: 900 } }) }) };
  const load = Module._load, argv = process.argv;
  const parts = { electron, "./task": { active: () => null }, "./actions": { stopAll() {}, muteBar() {} }, "./session": { Session: class { update() {} stop() {} dispose() {} } } };
  Module._load = function (name, from, ...rest) { return name === "electron" || /live\/app\.js$/.test(from?.id ?? "") ? (parts[name] ?? load.call(this, name, from, ...rest)) : load.call(this, name, from, ...rest); };
  t.after(() => { Module._load = load; process.argv = argv; });
  const start = async (...flags) => {
    process.argv = ["electron", "app", ...flags];
    for (const e of [app, electron.powerMonitor, electron.screen, electron.ipcMain]) e.removeAllListeners();
    delete require.cache[require.resolve("../live/app")];
    made.length = 0;
    require("../live/app").install();
    await new Promise(setImmediate);
    return made.length;
  };
  assert.equal(await start(), 0);
  // Chosen in the menu again while it runs.
  app.emit("second-instance", {}, ["electron", "app"]);
  assert.equal(made.length, 0);
  // "Open Live" on the bar.
  require("../live/app").show();
  assert.equal(made.length, 1);
  app.emit("second-instance", {}, ["electron", "app"]);
  assert.equal(made[0].shown, undefined);
  assert.equal(await start("--live"), 1);
});
