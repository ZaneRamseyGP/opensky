"use strict";
// Types into an X11 window. wtype gives the letters new key codes, and an X11
// app learns those some time later. Until then "250" arrives as Escape, 1 and 2
// (the Escape stops the task, since the bar listens for it), and a longer text
// as Return, Tab or function keys. So here the usual keys are pressed, one for
// each letter, by the desktop and only in the one checked window. The caller
// reads the field back afterwards, so another keyboard layout only means that
// the value was not taken. The text is not put on a command line.
const net = require("node:net");
const { endpoint } = require("./hypr-info");
const plain = {
  " ": "space", "-": "minus", "=": "equal", "[": "bracketleft", "]": "bracketright", ";": "semicolon", "'": "apostrophe",
  "`": "grave", "\\": "backslash", ",": "comma", ".": "period", "/": "slash",
};
const shifted = {
  "!": "1", "@": "2", "#": "3", $: "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
  _: "minus", "+": "equal", "{": "bracketleft", "}": "bracketright", ":": "semicolon", '"': "apostrophe",
  "~": "grave", "|": "backslash", "<": "comma", ">": "period", "?": "slash",
};
const most = 4000;
const chunk = 48;
// The keys for a text, or null when a letter has no key here. Nothing but
// letters, digits, spaces and signs can come out: no Return, Tab or shortcut.
function keysFor(text) {
  if (typeof text !== "string" || !text || text.length > most) return null;
  const out = [];
  for (const ch of text) {
    if (/^[a-z\d]$/.test(ch)) out.push(["", ch]);
    else if (/^[A-Z]$/.test(ch)) out.push(["SHIFT", ch.toLowerCase()]);
    else if (Object.hasOwn(plain, ch)) out.push(["", plain[ch]]);
    else if (Object.hasOwn(shifted, ch)) out.push(["SHIFT", shifted[ch]]);
    else return null;
  }
  return out;
}
// The same with the three keys that a row of a sheet or a line needs.
const others = { "\n": "Return", "\t": "Tab", "\x7f": "Delete" };
function keysWith(text) {
  const out = [];
  for (const part of String(text).split(/([\n\t\x7f])/)) {
    if (!part) continue;
    const keys = Object.hasOwn(others, part) ? [["", others[part]]] : keysFor(part);
    if (!keys) return null;
    out.push(...keys);
  }
  return out.length ? out : null;
}
const batch = (address, keys) =>
  "[[BATCH]]" + keys.map(([mods, key]) => `dispatch hl.dsp.send_shortcut({ mods = "${mods}", key = "${key}", window = "address:${address}" })`).join(";");
function ask(path, text, signal) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ path });
    let said = "";
    const end = (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      socket.destroy();
      if (error) reject(error);
      else resolve(said);
    };
    const stop = () => end(signal.reason);
    const timer = setTimeout(() => end(Error("Paused · The desktop didn't answer.")), 1500);
    signal?.addEventListener("abort", stop, { once: true });
    socket.once("error", end);
    socket.once("connect", () => socket.write(text));
    socket.on("data", (d) => (said += d));
    socket.once("end", () => end());
  });
}
// Returns false when nothing was typed because of the text itself.
// "whole": for a window that need not be in front, also with Return, Tab and Delete in the text.
async function type(target, text, signal, { send = ask, where = () => endpoint(process.env), whole = false } = {}) {
  if (!/^0x[0-9a-f]{1,16}$/i.test(target?.address)) throw Error("Choose a different window.");
  const keys = whole ? keysWith(text) : keysFor(text);
  const path = keys && where();
  if (!path) return false;
  for (let i = 0; i < keys.length; i += chunk) {
    signal?.throwIfAborted();
    await press(path, target.address, keys.slice(i, i + chunk), signal, send);
  }
  return true;
}
async function press(path, address, keys, signal, send) {
  const said = (await send(path, batch(address, keys), signal)).split(/\s+/).filter(Boolean);
  if (said.length !== keys.length || said.some((s) => s !== "ok")) throw Object.assign(Error("The window or control changed. I stopped before going on."), { code: "CHANGED" });
}
// Letters that are on no key here, such as é: "keyboard" has them, see stream() in native-watch.js.
// False for a sign that a browser can't take from a key, such as a smiley.
async function typeWith(keyboard, target, text, signal, { send = ask, where = () => endpoint(process.env) } = {}) {
  if (!/^0x[0-9a-f]{1,16}$/i.test(target?.address)) throw Error("Choose a different window.");
  const path = !/[\u{10000}-\u{10ffff}]/u.test(text) && where(), signs = [...text];
  if (!path) return false;
  for (let i = 0; i < signs.length; i += chunk) {
    signal?.throwIfAborted();
    const part = signs.slice(i, i + chunk), codes = await keyboard.apart(part.join(""));
    if (codes?.length !== part.length) return false;
    await press(path, target.address, codes.map((c) => ["", "code:" + c]), signal, send);
  }
  return true;
}
module.exports = { type, typeWith, keysFor, keysWith, ask };
