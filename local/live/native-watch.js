"use strict";
// Tells at once when another window gets the keyboard while text is typed. The
// letters go to whatever window has it, so the rest must not be sent. Only the
// desktop's own list of events is read, and nothing is asked of it. Where that
// list is missing, the check before and after the typing still stands.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { endpoint } = require("./hypr-info");
const event = /^activewindowv2>>(?:0x)?([0-9a-f]*)/i;
// A new window has its title before it is shown, and some apps give it the keys
// from then on. "moved" is told true for that.
const made = /^windowtitle>>(?:0x)?([0-9a-f]+)$/i;
// Resolves to { close } once it listens, or to null.
function watch(address, moved, { known = null, where = () => endpoint(process.env, ".socket2.sock"), ms = 250 } = {}) {
  const own = /^0x([0-9a-f]{1,16})$/i.exec(address)?.[1].toLowerCase();
  const bare = (a) => String(a).toLowerCase().replace(/^0x/, "");
  const old = known && new Set([own, ...known.map(bare)]);
  let path;
  try {
    path = own && where();
  } catch {}
  if (!path) return Promise.resolve(null);
  return new Promise((resolve) => {
    const socket = net.createConnection({ path });
    let rest = "";
    const close = () => socket.destroy();
    const none = () => {
      close();
      resolve(null);
    };
    const timer = setTimeout(none, ms);
    socket.once("error", none);
    socket.once("close", () => clearTimeout(timer));
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve({ close });
    });
    socket.setEncoding("utf8");
    socket.on("data", (d) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop().slice(-512);
      const last = lines.map((l) => event.exec(l)?.[1].toLowerCase());
      if (last.some((a) => a !== undefined && a !== own)) moved();
      else if (old && lines.some((l) => made.test(l) && !old.has(made.exec(l)[1].toLowerCase()))) moved(true);
    });
  });
}

// Types a text a few letters at a time. The helper takes in all it is given
// before the first key, and killed in the middle it can leave a key down that
// then repeats. So it is never stopped: it gets the next piece only while
// nothing has changed. A space presses what has the keyboard in a new window,
// so one always begins a piece. Resolves to whether all of it was sent.
// Our own helper gives each sign the key it has on a real keyboard, see keys/wtype.c. The one of
// the system numbers its keys from the one that is Escape there. LibreOffice and GTK 3 look a key
// up again when they get round to it, and take the first one for Escape by then: what was typed
// into a cell so far is thrown away. It is only used where ours isn't there. Then AltGr, tapped
// alone, takes that place, since Chrome drops a space or sign that comes in under that number.
const own = path.join(__dirname, "keys/wtype");
const typing = Object.freeze(fs.existsSync(own) ? { file: own, args: Object.freeze([]) } : { file: "/usr/bin/wtype", args: Object.freeze(["-k", "ISO_Level3_Shift", "-"]) });
const pieces = (text) => text.match(/\s?(?:[^\s]{1,8}|$)|\s/gu)?.filter(Boolean) ?? [];
async function letters(text, stops, { file = typing.file, run = send } = {}) {
  for (const piece of pieces(text)) {
    if (stops.some((s) => s?.aborted)) return false;
    await run(file, piece);
  }
  return true;
}
const send = (file, piece) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, typing.args, { stdio: ["pipe", "ignore", "ignore"], shell: false, timeout: 1600, killSignal: "SIGKILL" });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve() : reject(Error("The text could not be typed."))));
    child.stdin.on("error", () => {});
    child.stdin.end(piece);
  });
// The cells of a sheet, one after the other with one keyboard: the keys keep their meaning until
// it is closed. "signs" is all that will be typed, DEL stands for the key Delete. Resolves to null
// when that needs more keys than there are, or only the helper of the system is there.
function stream(signs, { file = typing.file } = {}) {
  if (file === "/usr/bin/wtype") return Promise.resolve(null);
  const child = spawn(file, ["-s"], { stdio: ["pipe", "pipe", "ignore"], shell: false });
  let wait = null, over = false;
  const end = () => ((over = true), wait?.(false));
  child.once("error", end);
  child.once("close", end);
  child.stdin.on("error", () => {});
  // A dot ends every answer. Before it may stand the numbers of keys, see apart().
  let said = "";
  child.stdout.on("data", (d) => {
    said += d;
    if (!said.endsWith(".")) return;
    const numbers = said.slice(0, -1).split(" ").filter(Boolean);
    said = "";
    wait?.(numbers);
  });
  const give = (piece) =>
    new Promise((resolve) => {
      if (over) return resolve(false);
      const timer = setTimeout(() => child.kill("SIGKILL"), 1600);
      wait = (ok) => (clearTimeout(timer), (wait = null), resolve(ok));
      child.stdin.write(piece + "\0");
    });
  const close = () =>
    new Promise((resolve) => {
      if (over) return resolve();
      const timer = setTimeout(() => child.kill("SIGKILL"), 1600);
      child.once("close", () => (clearTimeout(timer), resolve()));
      child.stdin.end();
    });
  const type = async (text, stops) => {
    for (const piece of pieces(text)) {
      if (stops.some((s) => s?.aborted)) return false;
      if (!(await give(piece))) throw Error("The text could not be typed.");
    }
    return true;
  };
  // The numbers of the keys for this text. Until the next key of somebody else this keyboard is the
  // one they count for, so the desktop can press them in a window that isn't in front.
  const apart = (text) => give("\x01" + text);
  return give([...new Set(signs.replaceAll("\x7f", ""))].join("")).then((ok) => (ok ? { letters: type, apart, close } : null));
}
module.exports = { watch, letters, stream, pieces, typing };
