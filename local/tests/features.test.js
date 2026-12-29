"use strict";
// FEATURES.md says what a person can say. Each "Say" table names the modules that understand its
// sentences, in a comment below or above it. Here every sentence is given to them, so that the
// page can't promise what the code doesn't take. Nothing is carried out.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const window = (id, cls, title, workspace = 1) => ({
  address: "0x" + (id + 1), pid: 100 + id, class: cls, title, mapped: true, hidden: false,
  workspace: { id: workspace, name: String(workspace) }, at: [0, 0], size: [900, 700], focusHistoryID: id,
});
const open = [
  window(0, "google-chrome", "lofi beats - YouTube - Google Chrome"),
  window(1, "org.gnome.Calculator", "Calculator"),
  window(2, "foot", "~", 2),
  window(3, "google-chrome", "Inbox - Gmail - Google Chrome", 3),
];
const get = (name) => require("../live/" + name);
const understands = {
  pace: (s) => get("pace").wants(s),
  workspaces: (s) => get("workspaces").parse(s),
  desk: (s) => get("desk").quick(s, open) ?? get("desk").wants(s, open),
  "plain-open": (s) => get("plain-open").wants(s),
  themes: (s) => get("themes").parse(s),
  "dark-mode": (s) => get("dark-mode").parse(s),
  goto: (s) => get("goto").wants(s, open[0], open),
  player: (s) => get("player").wants(s, open),
  mail: (s) => get("mail").parse(s),
  draw: (s) => get("draw").wants(s, { shown: true }),
  again: (s) => get("again").wants(s),
  "file-work": (s) => get("file-work").parse(s),
  "file-jobs": (s) => get("file-jobs").parse(s),
  farewell: (s) => get("farewell").farewell(s),
  habits: (s) => get("habits").wants(s),
  // The rest goes through the table of commands. Advice and unclear requests don't count.
  task: (s) => {
    const route = task().usualRoute(s, {});
    return !!route && !["reason", "clarify", "message"].includes(route.type) && route.intent?.kind !== "goal";
  },
};
function task() {
  const { Task } = get("task"), { Operator } = get("operator");
  return new Task({
    now: () => 500,
    operator: new Operator({ now: () => 500, desktop: { candidate: () => true } }),
    work: { clear() {}, parse: (s) => new (get("work").Work)({}).parse(s) },
    programs: { lookup: () => null },
    brain: { machine: get("machine"), launcher: { inventory: () => [] }, models: {}, stop() {} },
  });
}

const page = path.join(__dirname, "../FEATURES.md");
// The page isn't there when only the program is installed.
test("every sentence that the feature page shows is understood", { skip: !fs.existsSync(page) && "no FEATURES.md" }, () => {
  let count = 0;
  for (const part of fs.readFileSync(page, "utf8").split(/^## /m).slice(1)) {
    const heading = part.split("\n", 1)[0];
    const by = [...part.matchAll(/<!-- understood by: ([^>]+) -->/g)].flatMap((m) => m[1].trim().split(/\s+/));
    for (const table of part.matchAll(/^\| Say \|.*\n\| ---.*\n((?:\|.*\n)+)/gm))
      for (const row of table[1].trim().split("\n")) {
        const said = /^\| `([^`]+)` \|/.exec(row)?.[1];
        assert.ok(said, `${heading}: ${row}`);
        assert.ok(by.length, `${heading}: nobody is named for “${said}”`);
        assert.ok(by.some((name) => understands[name](said)), `${heading}: “${said}” is not understood by ${by.join(", ")}`);
        count++;
      }
  }
  assert.ok(count > 70, String(count));
});
test("every file that the feature page names is there", { skip: !fs.existsSync(page) && "no FEATURES.md" }, () => {
  for (const [, name] of fs.readFileSync(page, "utf8").matchAll(/`((?:live|speech|tools|tests)\/[\w./-]*|[\w-]+\.(?:html|css|js))`/g))
    assert.ok(fs.existsSync(path.join(__dirname, "..", name)), name);
});
