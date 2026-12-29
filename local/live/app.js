"use strict";
const {
  app,
  BrowserWindow,
  ipcMain,
  powerMonitor,
  screen,
} = require("electron");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const actions = require("./actions");
const taskController = require("./task");
const { Session } = require("./session");
const root = path.resolve(__dirname, "..");
const html = path.join(root, "live.html");
const { Consult, validDraft } = require("./consult");
const { randomUUID } = require("node:crypto");
const { router } = require("./providers");
let modelDialog;
let panel,
  session,
  folded = false;
const cloud = new Consult({
  provider: router(),
  publish: () => session?.update(),
  focused: () =>
    panel &&
    !panel.isDestroyed() &&
    panel.isVisible() &&
    !panel.isMinimized() &&
    panel.isFocused(),
});
function closeModels() {
  modelDialog = null;
  session?.update();
}
function models() {
  if (!app.isReady() || cloud.state) return false;
  actions.muteBar?.();
  show();
  session.pause();
  panel.show();
  panel.focus();
  modelDialog = { ...router().list(), id: randomUUID() };
  session.update();
  return true;
}
function saveModels(value) {
  if (
    !modelDialog ||
    !panel.isVisible() ||
    panel.isMinimized() ||
    !panel.isFocused()
  )
    return;
  try {
    const choice = JSON.parse(value);
    if (!choice || Object.keys(choice).sort().join(",") !== "cap,id")
      throw Error();
    const original = modelDialog.choices.find((c) => c.id === choice.id);
    if (!original) throw Error();
    router().select(choice.id, choice.cap, original.fingerprint);
    modelDialog = null;
    session.update({
      status: "Saved model settings",
      detail:
        router().name +
        " · " +
        (choice.cap === "unlimited"
          ? "No daily limit in Opensky"
          : choice.cap + " requests per UTC day"),
    });
  } catch (e) {
    modelDialog = {
      ...router().list(),
      id: randomUUID(),
      error:
        e.code === "BUSY"
          ? "Wait for the active request to finish."
          : "Settings changed or unavailable. Review your selection.",
    };
    session.update();
  }
}
function consult(text = "") {
  if (modelDialog) return false;
  if (!validDraft(text) || !app.isReady()) return false;
  actions.muteBar?.();
  show();
  session.pause();
  panel.show();
  panel.focus();
  const open = cloud.open(text);
  // The question is there already, so it goes. The panel takes the keyboard in
  // its own time.
  if (open && text.trim() && !router().asksEveryStep()) {
    const { id } = cloud.state;
    const until = Date.now() + 600;
    const send = () => {
      if (cloud.state?.id !== id) return;
      if (!panel?.isFocused() && Date.now() < until) return setTimeout(send, 20);
      void cloud.send(id, text);
    };
    send();
  }
  return open;
}
function publish(state) {
  if (
    panel &&
    !panel.isDestroyed() &&
    !panel.webContents.isDestroyed() &&
    !panel.webContents.isCrashed()
  )
    panel.webContents.send("live:update", {
      ...state,
      cloud: cloud.state,
      models: modelDialog || null,
      provider: router().name,
      task: !!taskController.active(),
      auto: taskController.active()?.auto === true,
      asks: router().asksEveryStep(),
    });
}
function stop(includeBar = false) {
  modelDialog = null;
  cloud.cancel();
  if (session) session.stop(includeBar);
  else if (includeBar) actions.stopAll();
}
const placement = require("./placement");
const { rectangle } = require("./source");
async function verifyMove(win, owner) {
  const camera = owner.camera;
  if (!camera) return;
  try {
    const observed = await placement.bounds(win);
    if (camera !== owner.camera) return;
    if (camera.display) {
      if (
        Object.entries(camera.display.panel).every(
          ([key, value]) => observed[key] === value,
        )
      )
        return;
    } else if (placement.disjoint(rectangle(camera.region), observed)) return;
  } catch {
    if (camera !== owner.camera) return;
  }
  owner.stop(true);
  owner.update({
    status: camera.display
      ? "Panel moved. Start display view again."
      : "Stopped to keep the panel outside the view.",
  });
}
function show() {
  folded = false;
  if (panel && !panel.isDestroyed()) {
    if (panel.isMinimized()) panel.restore();
    panel.show();
    return;
  }
  const display = screen.getPrimaryDisplay().workArea;
  const width = Math.min(436, display.width - 24),
    height = Math.min(515, display.height - 56);
  const win = (panel = new BrowserWindow({
    width,
    height,
    show: false,
    alwaysOnTop: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "Opensky Live",
    autoHideMenuBar: true,
    backgroundColor: "#10171e",
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(root, "bridge.js"),
      spellcheck: false,
      backgroundThrottling: false,
    },
  }));
  const owner = (session = new Session({
    emit: publish,
    panel,
    models: taskController.active()?.brain.models,
    actions,
    place: (area, signal) => placement.place(win, screen, area, signal),
  }));
  owner.consult = consult;
  owner.holdVoice = (options) => taskController.active()?.holdVoice(options);
  let moveCheck;
  const moved = () => {
    if (!owner.camera || moveCheck) return;
    // A display stream uses a fixed mask. Discard the camera and any
    // pending clip synchronously, before debounce or another inference.
    if (owner.camera.display) {
      owner.stop(true);
      owner.update({ status: "Panel moved. Start display view again." });
      return;
    }
    moveCheck = setTimeout(() => {
      moveCheck = null;
      void verifyMove(win, owner);
    }, 55);
  };
  win.on("move", moved);
  win.on("resize", moved);
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("render-process-gone", () => {
    // Stop capture before discarding a dead renderer. Relaunching the app
    // will then create a fresh idle panel instead of raising a blank window.
    if (panel !== win) return;
    stop(true);
    if (!win.isDestroyed()) win.destroy();
  });
  // Do not discard a cloud draft requested before the first page load.
  let loaded = false;
  win.webContents.on("did-start-loading", () => {
    if (loaded) stop();
  });
  win.webContents.on("did-finish-load", () => {
    if (win !== panel) return;
    loaded = true;
    owner.update();
  });
  win.webContents.on("before-input-event", (e, key) => {
    if (key.type === "keyDown" && key.key === "Escape") {
      e.preventDefault();
      if (modelDialog) closeModels();
      else if (cloud.state) cloud.cancel();
      else stop(true);
    }
  });
  win.on("unresponsive", () => {
    if (panel === win) stop(true);
  });
  win.on("minimize", () => stop());
  win.on("hide", () => {
    if (!folded) stop();
  });
  win.on("close", () => stop());
  win.on("closed", () => {
    clearTimeout(moveCheck);
    if (panel === win) {
      cloud.cancel();
      session?.dispose();
      panel = null;
      session = null;
    }
  });
  win.once("ready-to-show", () => {
    if (!folded) win.showInactive();
  });
  win.loadFile(html);
}
function install() {
  require("./keyboard").install(app);
  const task = taskController.active();
  if (task) {
    task.openModels = models;
    task.onPause = () => {
      modelDialog = null;
      cloud.cancel();
      session?.pause();
    };
    task.onCollapse = () => {
      folded = true;
      task.onPause();
      if (panel && !panel.isDestroyed()) panel.hide();
    };
    task.onEnd = () => stop(false);
    task.canUseBarMic = () => !modelDialog && !cloud.state;
    task.onBarMic = () => {
      if (session?.barTakeover()) task.interruptReview();
    };
    task.onPolicy = () => session?.update();
  }
  ipcMain.on("live:control", (event, action, value) => {
    if (
      !panel ||
      folded ||
      !session ||
      event.sender !== panel.webContents ||
      event.senderFrame !== panel.webContents.mainFrame ||
      event.senderFrame.url !== pathToFileURL(html).href
    )
      return;
    if (
      typeof value !== "string" ||
      value.length > 2048 ||
      value.includes("\0")
    )
      return;
    const s = session;
    if (action === "collapse" && panel.isFocused())
      return actions.collapseChat?.();
    if (action === "quit") {
      stop(true);
      app.quit();
      return;
    }
    if (action === "stop") return stop(true);
    if (action === "mic-off") return s.mute();
    if (modelDialog) {
      if (action === "models-close" && value === modelDialog.id) closeModels();
      else if (action === "models-save:" + modelDialog.id) saveModels(value);
      return;
    }
    if (
      action === "models" &&
      panel.isFocused() &&
      panel.isVisible() &&
      !panel.isMinimized()
    )
      return void models();
    if (cloud.state) {
      if (action === "cloud-cancel" && value === cloud.state.id) cloud.cancel();
      else if (action === "cloud-send:" + cloud.state.id)
        void cloud.send(cloud.state.id, value);
      return;
    }
    if (action === "cloud" && panel.isFocused()) return void consult(value);
    if (
      [
        "think",
        "select",
        "mode",
        "desktop",
        "preview",
        "label",
        "resume",
        "choice",
        "confirm",
      ].includes(action)
    )
      s.replaceHearing();
    if (action === "select") return void s.select(s.state.mode, false, value);
    if (action === "desktop" && panel.isFocused())
      return void s.select("guide", false, value, true);
    if (action === "mode") return void s.switchMode(value);
    if (action === "mic" || action === "mic-continuous") {
      if (
        s.state.mic === "off" &&
        !s.voice.active &&
        panel.isVisible() &&
        panel.isFocused() &&
        !panel.isMinimized()
      )
        return s.listen(action === "mic-continuous");
      return;
    }
    if (action === "ask") return void s.redirect(value);
    if (
      action === "choice" &&
      panel.isFocused() &&
      panel.isVisible() &&
      !panel.isMinimized()
    )
      return void s.choose(value);
    if (action === "think") return void s.think(value);
    if (action === "resume") return s.resume();
    if (action === "preview") return s.preview(value);
    if (action === "label") return s.preview(value, true);
    if (action === "cancel") return s.dismiss();
    if (action === "confirm") return void s.confirm(value);
  });
  ipcMain.on("stop", (_event, reason) => {
    if (reason !== "type-instead") stop();
  });
  app.on("before-quit", () => stop());
  app.on("second-instance", (_, argv) => {
    if (argv.includes("--quit")) {
      stop(true);
      app.quit();
    } else if (argv.includes("--stop")) {
      stop();
      panel?.hide();
    } else if (argv.includes("--live")) show();
  });
  app.whenReady().then(() => {
    powerMonitor.on("suspend", () => stop(true));
    powerMonitor.on("lock-screen", () => stop(true));
    for (const kind of [
      "display-removed",
      "display-added",
      "display-metrics-changed",
    ]) {
      screen.on(kind, () => {
        if (session?.watching || session?.picker) stop(true);
      });
    }
    // Opened from the menu, the bar has the keyboard and nothing covers the work. The larger
    // panel comes with "Open Live" on the bar, or when something needs it.
    if (process.argv.includes("--live")) show();
  });
}
module.exports = { install, consult, show };
