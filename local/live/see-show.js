"use strict";
// What a person sees and can stop while a task works in their windows.
//   start({ goal, cancel })  the bar turns into a small strip: the
//       request, the step, Stop. cancel("stop") ends the task. The mouse and the
//       keyboard stay the person's: using them ends and pauses nothing
//   step({ text, box, at })  the step in plain words, and a ring around its place
//   end({ text, state })
//   listening()  the bar's microphone gives sound: Escape ends that as well, with any
//       window in front. Free again as soon as no more sound comes
//   install(Task)  the same strip and the same Escape for every other kind of
//       work the bar does, from the first moment to the last
// Each returns at once, and nothing in here can fail or delay a step.
//
// The strip is the bar itself, so nothing new lies over a window or takes the
// keyboard. The ring is no window at all: the compositor draws it last, on the
// way to the screen. So it takes no clicks, covers nothing, and no picture has
// it. Escape is asked of the compositor too, and only while a task runs. If
// Opensky dies in the middle, the compositor gives everything back by itself.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { endpoint } = require("./hypr-info");

const LEASE = 5000; // After this long without a word from us, Escape is free again.
const RENEW = 1500;
const TICK = 500; // How often the compositor looks whether we are still there.
const RING = 1100;
const LATE = 250; // Work that is done sooner than this shows no strip.
const stopping = /^(?:(?:hey |ok(?:ay)? )?open ?sky[\s,.:;!?-]+)?(?:please )?(?:stop|cancel|never ?mind|abort|halt)\b/i;

// ---- The compositor's side ----
// The tool that types for the task is a keyboard of its own, with this name. Any
// other keyboard is the person's. A second one can get a number while the first
// is still going away.
const typist = '{ "hl-virtual-keyboard-wtype", "hl-virtual-keyboard-wtype-1", "hl-virtual-keyboard-wtype-2", "hl-virtual-keyboard-wtype-3" }';
const lua = (id) => `
opensky_show = opensky_show or {}
local o = opensky_show
o.say = function(what) hl.dispatch(hl.dsp.event("opensky-show " .. o.id .. " " .. what)) end
o.ring = function(file)
  local now = hl.get_config("decoration.screen_shader") or ""
  if now ~= "" and now ~= o.file then return end
  if file == now then return end
  o.file = file
  hl.config({ decoration = { screen_shader = file } })
end
o.off = function()
  o.ring("")
  if o.esc then o.esc:remove() o.esc = nil end
  if o.timer then o.timer:set_enabled(false) end
end
o.on = function(id)
  o.id = id
  o.left = ${Math.round(LEASE / TICK)}
  if o.esc then return end
  local theirs = { inclusive = false, list = ${typist} }
  o.esc = hl.bind("Escape", function() o.say("stop") end, { description = "Opensky: stop the task", dont_inhibit = true, ignore_mods = true, device = theirs })
  if o.timer then o.timer:set_enabled(true) return end
  o.timer = hl.timer(function()
    o.left = o.left - 1
    if o.left <= 0 then o.off() end
  end, { timeout = ${TICK}, type = "repeat" })
end
o.on("${id}")`;
// While the bar listens only Escape is asked for. Typing and the mouse stay the person's.
const micLua = (id) => `
opensky_mic = opensky_mic or {}
local o = opensky_mic
o.off = function()
  if o.esc then o.esc:remove() o.esc = nil end
  if o.timer then o.timer:set_enabled(false) end
end
o.on = function(id)
  o.id = id
  o.left = ${Math.round(LEASE / 500)}
  if o.esc then return end
  o.esc = hl.bind("Escape", function() hl.dispatch(hl.dsp.event("opensky-show " .. o.id .. " stop")) end, { description = "Opensky: stop listening", dont_inhibit = true, ignore_mods = true, device = { inclusive = false, list = ${typist} } })
  if o.timer then o.timer:set_enabled(true) return end
  o.timer = hl.timer(function()
    o.left = o.left - 1
    if o.left <= 0 then o.off() end
  end, { timeout = 500, type = "repeat" })
end
o.on("${id}")`;

class Desk {
  constructor(tell, { where = endpoint, env = process.env, name = "opensky_show", code = lua } = {}) {
    Object.assign(this, { tell, where, env, name, code });
    this.id = process.pid + "." + ++Desk.count;
    this.queue = Promise.resolve();
    this.#listen();
    this.#install();
    this.timer = setInterval(() => this.send(`if ${name} and ${name}.on then ${name}.on("${this.id}") else error("gone") end`).then((r) => r !== "ok" && !this.closed && this.#install()), RENEW);
    this.timer.unref?.();
  }
  #install() {
    return this.send(this.code(this.id));
  }
  #listen() {
    let file;
    try {
      file = this.where(this.env);
    } catch {}
    if (!file) return;
    const socket = (this.socket = net.createConnection({ path: path.join(path.dirname(file), ".socket2.sock") }));
    let rest = "";
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("data", (d) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop().slice(-512);
      for (const l of lines) {
        const m = /^custom>>opensky-show (\S+) (\w+)$/.exec(l);
        if (m?.[1] === this.id && !this.closed) this.tell(m[2]);
      }
    });
    socket.unref();
  }
  // One after the other, and nobody waits for it.
  send(code) {
    return (this.queue = this.queue.then(() => this.#one(code)));
  }
  #one(code) {
    return new Promise((resolve) => {
      let file, said = "";
      try {
        file = this.where(this.env);
      } catch {}
      if (!file) return resolve(null);
      const socket = net.createConnection({ path: file });
      const done = () => {
        clearTimeout(timer);
        socket.destroy();
        resolve(said.trim());
      };
      const timer = setTimeout(done, 700);
      socket.setEncoding("utf8");
      socket.on("connect", () => socket.write("eval " + code.replace(/\s*\n\s*/g, " ")));
      socket.on("data", (d) => (said += d));
      socket.on("error", done).on("end", done).on("close", done);
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    this.socket?.destroy();
    return this.send(`if ${this.name} and ${this.name}.off then ${this.name}.off() end`);
  }
}
Desk.count = 0;

// ---- The ring ----
// A soft line around the place, in the color of Opensky's own marks.
function shader([x, y, w, h], [left, top, width, height]) {
  const f = (n) => Number(n).toFixed(2);
  const half = [Math.max(w / 2 + 5, 17), Math.max(h / 2 + 5, 17)];
  return `#version 300 es
precision highp float;
in vec2 v_texcoord;
uniform sampler2D tex;
layout(location = 0) out vec4 fragColor;
void main() {
  vec4 c = texture(tex, v_texcoord);
  vec2 p = abs(v_texcoord * vec2(${f(width)}, ${f(height)}) - vec2(${f(x + w / 2 - left)}, ${f(y + h / 2 - top)}));
  float r = ${f(Math.min(...half, 17))};
  vec2 q = p - vec2(${f(half[0])}, ${f(half[1])}) + r;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  float glow = d > 0.0 ? exp(-d * d / 50.0) * 0.5 : exp(-d * d / 6.0) * 0.4;
  c.rgb = mix(c.rgb, vec3(0.486, 0.769, 1.0), glow);
  c.rgb = mix(c.rgb, vec3(0.149, 0.545, 1.0), smoothstep(2.0, 0.9, abs(d)));
  fragColor = c;
}
`;
}

// ---- The strip ----
// Runs once in the bar's own page. The bar goes on as always underneath: its
// Stop button is the strip's, and with the keyboard in it, it is the bar again.
function page() {
  const bar = document.getElementById("bar"),
    command = document.getElementById("command");
  const strip = document.createElement("div"),
    goal = document.createElement("span"),
    step = document.createElement("span");
  strip.id = "see-strip";
  goal.className = "see-goal";
  step.className = "see-step";
  goal.dir = step.dir = "auto";
  const word = document.createElement("span");
  word.className = "see-hint";
  word.textContent = "or say “stop”";
  word.hidden = true;
  strip.append(goal, step);
  command.querySelector("img").after(strip, word);
  let on = false,
    typing = false;
  const small = () => on && !typing;
  const usual = wantedWidth;
  wantedWidth = () => (small() ? Math.min(340, screen.availWidth - 24) : usual());
  const draw = () => {
    bar.classList.toggle("seeing", small());
    fit();
  };
  let latest = "";
  const tell = (text) => {
    if (text) latest = step.textContent = step.title = text;
  };
  // Who goes for Stop with the mouse as the task ends finds the microphone where Stop
  // was. That press still means Stop.
  let last = null;
  const button = document.getElementById("stop");
  for (const kind of ["pointerdown", "mousedown", "click"])
    addEventListener(
      kind,
      (e) => {
        if (!last || performance.now() > last.until || !e.isTrusted) return;
        if (Math.hypot(e.screenX - last.x, e.screenY - last.y) > 20) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (kind !== "click") return;
        last = null;
        sky.send("stop");
        setTimeout(() => mode === "idle" && !busy && finish({ kind: "note", text: "Stopped" }), 60);
      },
      true,
    );
  const end = () => {
    if (!on) return false;
    const r = button.getBoundingClientRect();
    if (small() && r.width) last = { x: screenX + r.x + r.width / 2, y: screenY + r.y + r.height / 2, until: performance.now() + 2500 };
    on = typing = false;
    word.hidden = true;
    draw();
    return true;
  };
  // The keyboard also comes along when the pointer only passes, on its way to Stop. The strip
  // stays as it is then, or Stop would move away from under the pointer.
  const write = () => on && !typing && ((typing = true), draw(), input.focus());
  let over = false;
  addEventListener("mousemove", () => (over = true), true);
  document.documentElement.addEventListener("mouseleave", () => (over = false));
  addEventListener("focus", () => setTimeout(() => document.hasFocus() && !over && write(), 80));
  strip.addEventListener("click", write);
  addEventListener("blur", () => on && ((typing = false), draw()));
  addEventListener(
    "keydown",
    (e) => {
      if (on && !typing) return (typing = true), draw(), input.focus();
      // The task ended under the first letters: the word still gets written.
      const paused = !on && document.getElementById("sheet").dataset.kind === "thread";
      if (paused && document.activeElement === document.body && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) input.focus();
    },
    true,
  );
  sky.on("ui", (name, data) => {
    if (name === "busy" && data) latest = "";
    if (name === "steering" || name === "status") tell(data);
    else if (name === "end") end();
    // Stopped, by whatever way: the button, Escape, or the word.
    else if (name === "reset" && end()) setTimeout(() => mode === "idle" && !busy && !voice && !input.value && document.getElementById("sheet").hidden && !hint && finish({ kind: "note", text: "Stopped" }), 50);
    else if (name === "busy" && !data) end();
  });
  globalThis.openskySee = {
    ears: () => (word.hidden = !on),
    start(text) {
      goal.textContent = goal.title = text;
      step.textContent = latest || "Starting…";
      on = true;
      typing = false;
      draw();
    },
    tell,
    end,
  };
}
function strip(does, text = "") {
  try {
    const bar = theBar();
    if (!bar) return;
    const view = bar.webContents;
    if (does === "start") {
      if (!strip.done?.has(view)) {
        (strip.done ??= new WeakSet()).add(view);
        view.insertCSS(fs.readFileSync(path.join(__dirname, "see-show.css"), "utf8")).catch(() => {});
        view.executeJavaScript(`(${page})()`).catch(() => strip.done.delete(view));
      }
      if (!bar.isVisible() && !bar.isMinimized()) bar.showInactive();
    }
    view.executeJavaScript(`globalThis.openskySee?.${does}(${JSON.stringify(String(text))});0`).catch(() => {});
  } catch {}
}

// ---- One task ----
const plain = (s, most) => String(s ?? "").replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, most);
class Show {
  constructor(
    { goal, cancel, whole = false, voice = false, quiet = false } = {},
    {
      desk = Desk, tell = strip, stopAll = () => require("./actions").stopAll(), monitors = () => require("./hypr-info").read("monitors"),
      ear = Ear,
    } = {},
  ) {
    this.goal = plain(goal, 400);
    Object.assign(this, { tell, stopAll, whole });
    // Opening an app or a volume change is over before anybody could read it.
    if (whole)
      this.waiting = setTimeout(() => {
        if (quiet !== true) this.#open();
        if (voice) this.ear = new ear(() => this.heard("stop"), () => this.open && tell("ears"));
      }, LATE);
    else this.#open();
    this.desk = new desk((what) => this.heard(what));
    this.join({ cancel });
    monitors()
      .then((all) => {
        const [m] = all;
        if (all.length === 1 && !m.transform) this.screen = [m.x, m.y, m.width / m.scale, m.height / m.scale];
      })
      .catch(() => {});
  }
  #open() {
    if (this.open || this.over) return;
    this.open = true;
    this.tell("start", this.goal);
    if (this.text) this.tell("tell", this.text);
    this.ear?.shown?.();
  }
  // The same task, with its own way to end it: choosing the window came first.
  join({ cancel }) {
    this.cancel = cancel ?? this.cancel;
    if (cancel) this.#open();
  }
  // This part of the work is over.
  leave() {
    this.#ring(null);
    this.cancel = null;
  }
  heard(what) {
    if (this.over || what !== "stop" || this.halted) return;
    this.halted = true;
    // First the work, then what shows it.
    try {
      this.cancel?.("stop");
    } catch {}
    this.#ring(null);
    // The same as the Stop button, so that the bar and the microphone know too.
    try {
      this.stopAll();
    } catch {}
  }
  // "at" is the very point. It gets the ring where the box is too large to tell.
  step({ text, box, at } = {}) {
    this.text = plain(text, 160);
    if (this.text && this.open) this.tell("tell", this.text);
    if (at && !(box?.[2] <= 420 && box[3] <= 110)) box = [at.x, at.y, 1, 1];
    this.#ring(Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) ? box : null);
  }
  #ring(box) {
    clearTimeout(this.fading);
    const s = this.screen;
    if (box && s && box[2] * box[3] < 0.3 * s[2] * s[3] && box[0] < s[0] + s[2] && box[1] < s[1] + s[3] && box[0] + box[2] > s[0] && box[1] + box[3] > s[1]) {
      try {
        const file = path.join(process.env.XDG_RUNTIME_DIR, `opensky-ring-${process.pid}-${(this.n = (this.n ?? 0) ^ 1)}.frag`);
        fs.writeFileSync(file, shader(box, s), { mode: 0o600 });
        (this.files ??= new Set()).add(file);
        this.shown = true;
        this.desk.send(`opensky_show.ring(${JSON.stringify(file)})`);
        this.fading = setTimeout(() => this.#ring(null), RING);
        this.fading.unref?.();
        return;
      } catch {}
    }
    if (!this.shown) return;
    this.shown = false;
    this.desk.send('opensky_show.ring("")');
  }
  end() {
    if (this.over) return;
    this.leave();
    this.over = true;
    clearTimeout(this.waiting);
    clearTimeout(this.fading);
    this.ear?.close();
    const files = this.files ?? [];
    Promise.resolve(this.desk.close()).then(() => files.forEach((f) => fs.rm(f, () => {})));
    if (this.open) this.tell("end");
  }
}

// ---- Escape while the bar listens ----
// Another window mostly has the keyboard then, so the bar itself never sees the key. Sound
// comes every few hundredths of a second for as long as the microphone is on.
const QUIET = 600;
const endTalk = () => theBar()?.webContents.executeJavaScript("endTalk();0").catch(() => {});
let mic = null;
const listening = ({ desk = Desk, stop = endTalk } = {}) =>
  safely(() => {
    if (mic) return (mic.heard = performance.now());
    const it = (mic = { heard: performance.now() });
    const close = () => {
      clearInterval(it.timer);
      if (mic === it) mic = null;
      return it.desk?.close();
    };
    it.timer = setInterval(() => performance.now() - it.heard > QUIET && close(), 200);
    it.timer.unref?.();
    it.desk = new desk((what) => what === "stop" && (stop(), close()), { name: "opensky_mic", code: micLua });
  });

// ---- The word "stop" ----
// Who asked by voice can stop by voice. The bar closes its microphone when the
// request is understood, so another one listens while the work goes on. It only
// knows the words that end it. What else it hears goes nowhere. In a hands-free
// talk the bar listens on by itself.
class Ear {
  constructor(stop, shown, { voice = (tell) => new (require("./voice").Voice)(tell), talking = handsFree } = {}) {
    this.shown = () => this.on && shown();
    const open = async () => {
      if (this.closed || (await talking().catch(() => false)) || this.closed) return;
      const v = (this.voice = voice((said) => {
        if (this.closed) return;
        if (said.type === "transcript" && stopping.test(said.text)) return stop();
        if (said.type === "error") return this.close(); // No microphone or no speech server.
        // It stops by itself after a while of silence.
        if (said.type === "idle") setTimeout(() => !this.closed && v.start({ continuous: true }), 0);
      }));
      v.start({ continuous: true });
      this.on = !this.closed && v.active !== false;
      this.shown();
    };
    open().catch(() => {});
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.voice?.stop();
  }
}
const theBar = () => require("electron").BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith("/bar.html"));
const handsFree = async () => (await theBar()?.webContents.executeJavaScript("typeof handsFree !== 'undefined' && !!handsFree")) === true;

// Answers and settings of Opensky itself: nothing is done in a window, so the bar
// stays as it is. Escape and "stop" end them all the same.
const talk = new Set(["reason", "help", "pace", "policy", "history", "memory", "remember", "forget", "skills", "apps", "clarify", "commandhelp", "check", "appcheck", "appinfo", "gpu", "compose", "cloud", "pause", "cancel", "message", "asknext"]);
let now = null;
const safely = (does) => {
  try {
    return does();
  } catch {}
};
const start = (task) =>
  safely(() => {
    if (now && !now.halted && (now.whole || now.goal === plain(task.goal, 400))) return now.join(task);
    now?.end();
    now = null;
    now = new Show(task);
  });
const step = (what) => safely(() => now?.step(what));
const end = () =>
  safely(() => {
    if (now?.whole) return now.leave();
    now?.end();
    now = null;
  });
// Around everything the bar is asked to do. Work inside it, such as see-loop.js,
// joins with its own cancel.
function install(Task, { make = (task) => new Show(task), sight = (...a) => require("./see-loop").route(...a) } = {}) {
  const { route, handle } = Task.prototype;
  // The panel only hands on the kinds of work it knows. See session.js.
  Task.prototype.route = function (input, options) {
    const found = route.call(this, input, options);
    if (!options?.live || options.point || options.visual || options.saved || options.part || found?.force) return found;
    const see = ["see", "fileJob", "scheme", "moveWindow"].includes(found?.type) ? found : sight(this, input, found);
    return see ? { type: "operator", intent: { kind: "see" }, see } : found;
  };
  Task.prototype.handle = async function (found, options) {
    const real = found?.see ?? found;
    if (now?.whole && !now.halted) return handle.call(this, real, options);
    const mine = safely(() => (now?.end(), (now = null), (now = make({ goal: options?.input || real?.goal || this.goal, whole: true, voice: options?.voice === true, quiet: talk.has(real?.type) }))));
    try {
      return await handle.call(this, real, options);
    } finally {
      safely(() => mine?.end());
      if (now === mine) now = null;
    }
  };
}
module.exports = { start, step, end, listening, install, Show, Desk, Ear, shader, stopping, page };
