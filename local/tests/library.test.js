"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Library } = require("../live/library");

const browser =
  "How can I set Google Chrome as the default browser in Omarchy?";
const missing =
  "Why would a desktop agent report Chromium is missing when Google Chrome is already open?";
const wallpaper =
  "How should I switch the wallpaper in Omarchy while keeping my theme?";

// Synthetic catalog. No subprocess, installed inventory or personal directories.
function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "library-test-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "skills");
  const write = (name, text) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write("omarchy/SKILL.md", "# Omarchy\nSee the guides for common topics.");
  write(
    "omarchy/apps.md",
    "# Applications\n## Default Applications\nSet Google Chrome or Chromium with omarchy default browser.\n## Installing\nomarchy install app",
  );
  write(
    "omarchy/system.md",
    "# Device setup\n## Power and Sleep\nSelect a battery profile\n## Audio\nomarchy audio output switch",
  );
  write(
    "omarchy/hyprland.md",
    "# Hyprland\n## Keyboard\nChoose a layout.\n## Keybindings\nList shortcuts.",
  );
  write(
    "omarchy/theming.md",
    "# Themes\n## Theme Commands\nomarchy theme bg next changes the background.\n## Fonts\nFont help",
  );
  write(
    "omarchy/shell.md",
    "# Shell\n## Bar Layout\nManage widgets with omarchy bar.",
  );
  write("omarchy-make-theme/SKILL.md", "## Theme design\nDesign a theme");
  write(
    "desktop-agent/SKILL.md",
    "## Desktop agent\nReport the current desktop",
  );
  const lib = new Library(base, [root]);
  const rows = [
    ["agent look app", "Screenshot a desktop app an agent built"],
    ["agent look page", "Screenshot an agent page and report its errors"],
    ["agent look plugin", "Screenshot a widget on the bar"],
    ["audio input set default", "Set the default audio input"],
    ["audio output set default", "Set the default audio output"],
    ["audio output switch", "Switch audio outputs"],
    ["audio output volume", "Adjust output volume"],
    ["audio output sink", "Print the output sink"],
    ["audio input mute", "Toggle the microphone"],
    ["launch browser", "Launch the default browser"],
    ["install chromium ytdlp", "Install an extension for Chromium"],
    ["install browser", "Install a supported browser"],
    ["default browser", "Set default browser", "[chromium|chrome]"],
    ["notification battery", "Show battery status"],
    ["powerprofiles list", "List available profiles"],
    ["theme switcher", "Open the theme switcher"],
    ["theme set", "Apply an Omarchy theme"],
    ["theme current", "Show current theme"],
    ["theme list", "List available themes"],
    ["theme bg cache", "Cache background thumbnails"],
    ["theme bg next", "Next background"],
    ["theme bg set", "Change the image"],
    ["theme bg current", "Show the current background"],
    ["theme bg-switcher", "Open the background switcher"],
    ["bar", "Manage widgets on the bar"],
    ["menu herdr keybindings", "Show Herdr keybindings"],
    ["menu keybindings", "Show Hyprland keybindings"],
    ["plugin clone", "Clone a plugin"],
  ].map(([route, summary, args = ""]) => ({
    route: "omarchy " + route,
    summary,
    args,
    admin: false,
    examples: [],
  }));
  lib.commands = async () => rows;
  const routes = async (query, limit) =>
    (await lib.references(query, limit)).map((doc) => doc.route.slice(8));
  return { lib, base, root, rows, routes };
}
test("browser defaults exclude audio, launcher diagnosis excludes agent screenshots", async (t) => {
  const { lib, routes, rows } = fixture(t);
  assert.deepEqual(await routes(browser), ["default browser"]);
  assert.equal(
    (await lib.references(browser))[0],
    rows.find((d) => d.route === "omarchy default browser"),
  );
  assert.deepEqual(await routes(missing), []);
  assert.equal(lib.search(missing, 1)[0].id, "omarchy/apps");
  assert.equal(lib.search(browser, 1)[0].id, "omarchy/apps");
  assert.match(lib.search(browser, 1)[0].excerpt, /^## Default Applications/);
});
test("wallpaper changes stay scoped to the background", async (t) => {
  const { routes, lib } = fixture(t);
  assert.deepEqual(await routes(wallpaper), [
    "theme bg-switcher",
    "theme bg next",
    "theme bg set",
  ]);
  assert.equal((await routes("set a wallpaper"))[0], "theme bg set");
  assert.deepEqual(await routes("show current wallpaper"), [
    "theme bg current",
  ]);
  assert.equal(lib.search(wallpaper, 1)[0].id, "omarchy/theming");
});
test("short topics retrieve useful installed commands and relevant guide sections", async (t) => {
  const { routes, lib } = fixture(t);
  for (const [topic, route, id, heading] of [
    ["volume", "audio output volume", "system", "Audio"],
    ["battery", "notification battery", "system", "Power and Sleep"],
    ["audio", "audio output switch", "system", "Audio"],
    ["theme", "theme current", "theming", "Theme Commands"],
    ["browser", "default browser", "apps", "Default Applications"],
    ["widgets", "bar", "shell", "Bar Layout"],
    ["keybindings", "menu keybindings", "hyprland", "Keybindings"],
  ]) {
    assert.deepEqual(await routes(topic, 1), [route], topic);
    const [best] = lib.search(topic, 1, 26);
    assert.equal(best.id, "omarchy/" + id, topic);
    assert.ok(best.excerpt.startsWith("## " + heading), topic);
    assert.ok(best.excerpt.length <= 26);
  }
  assert.deepEqual(await routes("microphone volume"), []);
  assert.equal((await routes("change the theme"))[0], "theme switcher");
  assert.equal((await routes("set volume"))[0], "audio output volume");
});
test("explicit catalog entries outrank hints and absent entries are never fabricated", async (t) => {
  const { lib, routes, rows } = fixture(t);
  assert.deepEqual(await routes("omarchy theme bg set image"), [
    "theme bg set",
  ]);
  assert.deepEqual(await routes("omarchy menu herdr keybindings"), [
    "menu herdr keybindings",
  ]);
  assert.deepEqual(await routes("theme", 0), []);
  assert.deepEqual(await routes("how do I?"), []);
  assert.deepEqual(await routes("unrelatedwords"), []);
  rows.splice(0, rows.length);
  for (const q of [
    browser,
    wallpaper,
    "omarchy theme bg set",
    "volume",
    "widgets",
  ])
    assert.deepEqual(await lib.references(q), []);
});
test("skill search never reads linked files or directories outside a skill root", (t) => {
  const { lib, root, base } = fixture(t);
  const outside = path.join(base, "elsewhere");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "SKILL.md"), "outside marker");
  fs.symlinkSync(outside, path.join(root, "external"));
  fs.symlinkSync(
    path.join(outside, "SKILL.md"),
    path.join(root, "omarchy", "hooks.md"),
  );
  assert.ok(!lib.names().includes("external"));
  assert.ok(!lib.names().includes("omarchy/hooks"));
  assert.deepEqual(lib.search("outside marker"), []);
});

function skill(root, name) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "# " + name + " guide");
  return dir;
}
test("only standalone skill sources are indexed, even with profile aliases", (t) => {
  const { lib, base, root } = fixture(t);
  const agentRoot = path.join(base, ".agents/skills");
  const codexRoot = path.join(base, ".codex/skills");
  const forbidden = path.join(base, ".hermes/skills");
  const workstation = path.join(base, ".hermes/profiles/workstation/skills");
  skill(agentRoot, "shared-public");
  skill(codexRoot, "codex-public");
  skill(path.join(base, ".cua-driver/skills"), "driver-public");
  const hidden = skill(forbidden, "agent-only");
  const profile = skill(workstation, "profile-only");
  fs.symlinkSync(hidden, path.join(agentRoot, "alias"));
  fs.symlinkSync(profile, path.join(root, "other"));
  fs.symlinkSync(
    path.join(hidden, "SKILL.md"),
    path.join(root, "omarchy", "hooks.md"),
  );
  const names = lib.names();
  for (const name of [
    "shared-public",
    "codex-public",
    "driver-public",
    "omarchy/apps",
  ])
    assert.ok(names.includes(name), name);
  assert.ok(!names.includes("omarchy/hooks"));
  assert.ok(!names.includes("agent-only"));
  assert.ok(!names.includes("profile-only"));
  assert.deepEqual(new Library(base, [workstation, forbidden]).names(), [
    "codex-public",
    "driver-public",
    "shared-public",
  ]);
});

test("a profile link in a root or an intermediate hop never becomes a trusted source", (t) => {
  const { base, root } = fixture(t);
  const storage = path.join(base, "storage");
  const hidden = skill(path.join(storage, "skills"), "indirect");
  fs.symlinkSync(storage, path.join(base, ".hermes"));
  fs.symlinkSync(".hermes", path.join(base, ".agents"));
  fs.mkdirSync(path.join(base, ".codex"));
  fs.symlinkSync("../.agents/skills", path.join(base, ".codex/skills"));
  fs.symlinkSync(
    path.join(base, ".hermes", "skills"),
    path.join(base, "redirect"),
  );
  fs.symlinkSync("loop", path.join(root, "loop"));
  // Even when the final target lies under a shared root, an alias through
  // the profile must not cause it to be read.
  const nested = path.join(root, ".unlisted");
  fs.renameSync(hidden, nested);
  fs.symlinkSync(nested, hidden);
  fs.symlinkSync("../redirect/indirect", path.join(root, "shortcut"));
  const publicGuide = skill(path.join(root, ".shared"), "public-guide");
  fs.symlinkSync(publicGuide, path.join(root, "public"));
  const names = new Library(base, [root, path.join(base, "redirect")]).names();
  assert.ok(names.includes("public-guide"));
  assert.ok(!names.includes("indirect"));
});

test("ordinary desktop entries still list Hermes Desktop independently", (t) => {
  const { lib, base } = fixture(t);
  const apps = path.join(base, ".local/share/applications");
  fs.mkdirSync(apps, { recursive: true });
  fs.writeFileSync(
    path.join(apps, "desktop.desktop"),
    "[Desktop Entry]\nType=Application\nName=Hermes Desktop\n",
  );
  const read = fs.readdirSync;
  t.mock.method(fs, "readdirSync", (folder) =>
    folder === apps ? read(folder) : [],
  );
  assert.deepEqual(lib.apps(), ["Hermes Desktop"]);
});
