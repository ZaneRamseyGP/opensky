"use strict";
// "Rename letter.odt to landlord letter", "delete the boiler file", "move holiday.png to Pictures",
// "make a folder called taxes in Documents": one file by its name in the usual folders, done at once and without any model. Nothing is ever
// overwritten, and what is deleted goes to the trash. Whatever else is meant is left to the usual way.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { wants, search, folders } = require("./plain-open");
const run = require("node:util").promisify(require("node:child_process").execFile);

const please = "^\\W*(?:(?:hey|ok(?:ay)?|now|then|please|pls|just|(?:can|could|would|will) you)\\b\\W*)*", end = "(?:,? (?:please|pls|thanks|thank you))?[\\s.!?]*$";
const rx = (body) => new RegExp(please + body + end, "iu");
const forms = [
  ["name", rx("(?:rename|change the name of) (.+?) (?:to|as|into) (.+?)")],
  ["bin", rx("(?:move|put|throw) (.+?) (?:in|into|to) (?:the )?(?:trash|bin|rubbish)()")],
  ["bin", rx("(?:delete|remove|trash|bin|get rid of|throw (?:away|out)) (.+?)()")],
  ["move", rx("(?:move|put) (.+?) (?:in|into|to) (?:the |my )?([\\p{L}\\p{N} _-]+?)(?: (?:folder|directory))?")],
];
// More than one file, a part of one, or one that is told by something else than its name.
const other = /[,;:?!\n]|\b(?:and|then|but|if|when|all|every|each|these|those|them|it|everything|last|latest|newest|oldest|old|recent|other|duplicates?|line|row|word|page|from|of|in|on|with|about|attached)\b/i;
const kind = /\b(?:files?|documents?|docs?|pdfs?|spreadsheets?|presentations?|photos?|pictures?|images?|screenshots?|videos?|songs?|recordings?)\b/i;
const browser = /chrom|firefox|browser|brave|webapp/i;

// "Make a folder called taxes in Documents."
const made = "(?:make|create|add|set up|start) (?:me )?(?:a |an )?(?:new )?", within = " (?:in|inside|within|under) (?:the |my )?([\\p{L}\\p{N} _-]+?)(?: (?:folder|directory))?";
const news = [rx(made + "(?:sub)?(?:folder|directory) (?:called |named |for )?(.+?)" + within), rx(made + "(.+?) (?:sub)?(?:folder|directory)" + within)];
// The folder that was made or used last, for "put holiday.png in there".
let latest = null;
const there = /^(?:there|it|that|that one|this)$/i;

function parse(goal) {
  if (typeof goal !== "string" || goal.length > 200) return null;
  for (const form of news) {
    const m = form.exec(goal.trim()), name = m?.[1].replace(/^["“'‘]|["”'’]$/g, "").trim();
    if (name && !/[\\/\p{C},;:]|^\.|\b(?:and|then|with|each)\b/iu.test(name) && name.length <= 80) return { how: "make", name, to: m[2], want: { name, words: [m[2].toLowerCase()] } };
  }
  for (const [how, form] of forms) {
    const m = form.exec(goal.trim());
    if (!m) continue;
    const want = wants("open " + m[1]);
    if (want?.kind !== "file" || (!want.exact && (other.test(m[1]) || !kind.test(m[1])))) return null;
    const to = m[2].replace(/^["“'‘]|["”'’]$/g, "").trim();
    if (how === "name" && (!to || /[\\/\p{C}]|^\./u.test(to) || to.length > 120 || /[,;:]|\b(?:and|then)\b/i.test(to))) return null;
    // "The third line in trip.md": perhaps no file's name. It counts only when there is such a file.
    return { how, want, ...(to && { to }), ...(other.test(m[1]) && { unsure: true }) };
  }
  return null;
}
// The folder that is meant: a usual one, or one in it, by its whole name.
function folder(name, home) {
  const flat = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").replace(/s$/, "");
  const said = { photo: "picture", image: "picture", song: "music" }[flat(name)] ?? flat(name), usual = folders(home);
  const top = usual.filter((d) => flat(path.basename(d)) === said);
  if (top.length) return top.find((d) => fs.existsSync(d)) ?? top[0];
  const inner = usual.flatMap((d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && flat(e.name) === said).map((e) => path.join(d, e.name));
    } catch {
      return [];
    }
  });
  return inner.length === 1 ? inner[0] : null;
}

// Whether the page in front shows something of that name: then that is meant. A page that can't be
// read counts as one that does.
async function shown(want, page, signal, texts) {
  try {
    const got = (await texts.ask("texts", [{ address: page.address, pid: page.pid, class: page.class, title: page.title, rect: [...page.at, ...page.size], front: true }], {}, signal))?.windows?.[0];
    const all = JSON.stringify([page.title, got?.lines, got?.things]).toLowerCase();
    return !got?.lines?.length || (want.exact ? all.includes(want.name.toLowerCase()) : want.words.every((w) => all.includes(w.replace(/s$/, ""))));
  } catch {
    signal?.throwIfAborted();
    return true;
  } finally {
    texts.close?.();
  }
}

// Does it and gives what to say, or null when it isn't such a job.
async function act(task, job, { signal, status = () => {}, clients = [] }, { home = os.homedir(), exec = run, texts } = {}) {
  const { how, want } = job, front = clients.filter((w) => w.mapped && !w.hidden && w.pid !== process.pid).sort((a, b) => a.focusHistoryID - b.focusHistoryID)[0];
  const say = (text, more) => task.say(text, { source: "Opensky", goal: { name: "Rename ", bin: "Delete ", move: "Move ", make: "New folder " }[how] + want.name, ...more });
  const dir = !job.to || how === "name" ? null : there.test(job.to) ? (latest?.until > Date.now() && fs.existsSync(latest.dir) ? latest.dir : null) : folder(job.to, home);
  if (["move", "make"].includes(how) && !dir) return null;
  const used = (dir) => (latest = { dir, until: Date.now() + 5 * 60000 });
  if (how === "make") {
    if (front && browser.test(front.class) && (await shown(want, front, signal, texts ?? new (require("./all-text").Texts)()))) return null;
    const made = path.join(dir, job.name), is = fs.existsSync(made);
    try {
      fs.mkdirSync(made, { recursive: true });
    } catch {
      return say(`I couldn’t make the folder “${job.name}” in ${path.relative(home, dir)}.`, { paused: true });
    }
    used(made);
    return say(is ? `There is a folder “${job.name}” in ${path.relative(home, dir)} already.` : `Made the folder “${job.name}” in ${path.relative(home, dir)}.`);
  }
  status("Looking for the file…");
  const files = job.path ? [job.path] : await search(want, { home, signal });
  if (files.part) return null;
  if (!job.path && front && browser.test(front.class) && (await shown(want, front, signal, texts ?? new (require("./all-text").Texts)()))) return null;
  const at = (file) => (path.dirname(file) === home ? "your home folder" : path.relative(home, path.dirname(file)));
  if (!files.length) return job.unsure || (front && !want.exact) ? null : say(`I don’t find a file called “${want.exact ? want.name : want.words.join(" ")}” in your folders. Nothing was changed.`, { paused: true });
  if (files.length > 1)
    return say(files.length > 3 ? "Several files fit. Which one? These are the newest." : "Which file?", {
      paused: true,
      steps: [...files.slice(0, 3).map((file) => ({ type: "plain", want: { ...want, job: { ...job, path: file } }, label: `${path.basename(file)} in ${at(file)}`.slice(0, 60) })), { type: "cancel", label: "Cancel" }],
    });
  const [file] = files, name = path.basename(file), open = clients.some((w) => w.mapped && w.title?.toLowerCase().includes(name.toLowerCase()));
  const still = open ? " It is still open in a window, which knows it by its old place: close that one without saving." : "";
  signal?.throwIfAborted();
  try {
    if (how === "bin") {
      await exec("/usr/bin/gio", ["trash", file], { timeout: 10000 });
      if (fs.existsSync(file)) throw Error("still there");
      return say(`Moved “${name}” from ${at(file)} to the trash.${open ? " It is still open in a window: saving it there would bring it back." : ""}`);
    }
    const to = how === "move" ? path.join(dir, name) : path.join(path.dirname(file), path.extname(job.to).toLowerCase() === path.extname(name).toLowerCase() ? job.to : job.to + path.extname(name));
    if (to === file) return say(`“${name}” is ${how === "move" ? "in " + at(file) : "called that"} already.`);
    const none = () => say(`There is a file called “${path.basename(to)}” in ${at(to)} already. Nothing was changed.`, { paused: true });
    if (fs.existsSync(to)) return none();
    if (how === "move") fs.mkdirSync(dir, { recursive: true });
    // Without overwriting, also when one of that name comes up meanwhile.
    try {
      fs.linkSync(file, to);
    } catch (e) {
      if (e.code === "EEXIST") return none();
      throw e;
    }
    fs.unlinkSync(file);
    if (how === "move") used(dir);
    return say((how === "move" ? `Moved “${name}” from ${at(file)} to ${at(to)}.` : `Renamed “${name}” in ${at(file)} to “${path.basename(to)}”.`) + still);
  } catch {
    signal?.throwIfAborted();
    return say(`I couldn’t ${{ name: "rename", bin: "delete", move: "move" }[how]} “${name}”. It is still in ${at(file)}.`, { paused: true });
  }
}
module.exports = { parse, act };
