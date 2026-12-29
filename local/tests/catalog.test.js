"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createCatalog } = require("../live/catalog");
const id = "com.github.PintaProject.Pinta.desktop";
const body =
  "[Desktop Entry]\nType=Application\nName=Pinta\nExec=pinta %F\nTryExec=pinta\nStartupWMClass=Pinta\nTerminal=false\nCategories=Graphics;2DGraphics;\n";
const win = {
  pid: 40,
  class: "Pinta",
  mapped: true,
  hidden: false,
  address: "0x1a",
  focusHistoryID: 0,
};
function fixture(options = {}) {
  const state = {
    entries: { [id]: body },
    clients: [],
    active: {},
    launches: [],
    queries: [],
    revision: 1,
  };
  const api = createCatalog({
    files: () => Object.keys(state.entries),
    read: (key) => state.entries[key],
    binary: (cmd) => ({
      exe: "/usr/bin/" + cmd,
      stats: [{ ino: state.revision }],
    }),
    processMatches: (pid, app) => pid === 40 && app.exe === "/usr/bin/pinta",
    launch: async (args) => {
      state.launches.push(args);
      state.onLaunch?.();
    },
    ctl: async (args) => {
      state.queries.push(args);
      if (args[0] === "dispatch") {
        state.active = state.focus || win;
        return "ok";
      }
      state.onQuery?.();
      return JSON.stringify(
        args[1] === "clients" ? state.clients : state.active,
      );
    },
    pause: async () => {},
    ...options,
  });
  return Object.assign(state, api);
}
test("Only exact, unique application names are offered and public entries omit commands", () => {
  const m = fixture();
  assert.deepEqual(m.names(), ["Pinta"]);
  const item = m.lookup("  pInTa ");
  assert.equal(item.id, id);
  assert.equal(item.name, "Pinta");
  assert.ok(Object.isFrozen(item));
  assert.deepEqual(Object.keys(item).sort(), ["id", "name", "version"]);
  for (const q of [
    "pint",
    id,
    "Open Pinta",
    "Pinta --help",
    "Pinta; sh",
    "Pinta\n",
    "../Pinta",
    null,
    5,
  ])
    assert.equal(m.lookup(q), null);
  m.entries["another.desktop"] = body;
  assert.equal(m.lookup("Pinta"), null);
  assert.deepEqual(m.queries, []);
});
test("Hidden, elevated, terminal, custom commands, actions and malformed entries are not launch routes", () => {
  const m = fixture();
  for (const suffix of [
    "NoDisplay=true",
    "Hidden=true",
    "OnlyShowIn=GNOME;",
    "NotShowIn=Hyprland;",
    "X-KDE-SubstituteUID=true",
    "X-KDE-Username=root",
    "Path=/home/" + "user",
    "DBusActivatable=true",
    "Exec=sh",
    "Exec[en]=pinta",
    "[Desktop Entry]",
    "Type=Link",
    "Name=Reset",
    " Terminal=true",
    "\x00",
  ]) {
    m.entries[id] = body + suffix + "\n";
    assert.deepEqual(m.names(), [], suffix);
  }
  for (const command of [
    "sh",
    "bash",
    "sudo",
    "pkexec",
    "env",
    "reset",
    "poweroff",
    "shutdown",
    "foot",
    "python",
    "xdg-open",
    "pinta --reset",
    "pinta %U %U",
    "pinta ; whoami",
    "/home/" + "user/pinta",
    "/usr/bin/../pinta",
    "/usr/local/bin/pinta",
    "pinta %i",
  ]) {
    m.entries[id] = body
      .replace("TryExec=pinta\n", "")
      .replace("pinta %F", command);
    assert.deepEqual(m.names(), [], command);
  }
  for (const changed of [
    body.replace("Terminal=false", "Terminal=true"),
    body.replace("Graphics;", "System;Utility;"),
    body.replace("TryExec=pinta", "TryExec=env"),
    body.replace("Name=Pinta", "Name=Reset profile"),
    body.replace("WMClass=Pinta", "WMClass=Pinta.*"),
  ]) {
    m.entries[id] = changed;
    assert.deepEqual(m.names(), []);
  }
  m.entries[id] = body + "[Desktop Action reset]\nName=Reset\nExec=reset\n";
  assert.deepEqual(m.names(), ["Pinta"]);
  assert.equal(m.lookup("Reset"), null);
  m.entries = { "../pinta.desktop": body };
  assert.deepEqual(m.names(), []);
});
test("Reject unowned files, executable scripts, unsafe paths, writable parents and symlinks", (t) => {
  let fault;
  const file = "/usr/share/applications/" + id;
  const regular = {
    uid: 0,
    mode: 0o100644,
    isFile: () => true,
    isDirectory: () => false,
    size: body.length,
  };
  t.mock.method(fs, "lstatSync", (path) => {
    if (path === file) return { ...regular, ...fault.file };
    return { uid: 0, mode: 0o40755, isDirectory: () => true, ...fault.parent };
  });
  t.mock.method(fs, "readFileSync", (p) => {
    assert.equal(p, file);
    return body;
  });
  const m = fixture({ read: undefined });
  fault = {};
  assert.equal(m.lookup("Pinta").id, id);
  for (fault of [
    { file: { uid: 1000 } },
    { file: { mode: 0o100664 } },
    { file: { mode: 0o100646 } },
    { file: { isFile: () => false } },
    { file: { size: 150000 } },
    { parent: { uid: 1000 } },
    { parent: { isDirectory: () => false } },
    { parent: { mode: 0o40777 } },
  ])
    assert.equal(m.lookup("Pinta"), null);
  fault = {};
  const x = fixture({ binary: undefined });
  assert.equal(x.lookup("Pinta"), null);
});
test("A matching existing window is focused once and verified via PID, class, address, executable", async () => {
  const m = fixture();
  m.clients = [{ ...win, pid: 99 }, win];
  assert.equal(await m.open(m.lookup("Pinta")), "Pinta is active.");
  assert.deepEqual(m.launches, []);
  assert.deepEqual(
    m.queries.filter((q) => q[0] === "dispatch"),
    [["dispatch", 'hl.dsp.focus({ window = "address:0x1a" })']],
  );
  m.focus = { ...win, pid: 99 };
  m.active = {};
  await assert.rejects(m.open(m.lookup("Pinta")), /Could not verify/);
});
test("Only fixed GIO launch arguments for the system entry are passed and unrelated windows are ignored", async () => {
  const m = fixture();
  m.clients = [
    { ...win, pid: 71 },
    { ...win, address: '0x1a" })' },
    { ...win, class: "foot" },
    { ...win, hidden: true },
  ];
  m.onLaunch = () => {
    m.clients = [win];
    m.active = win;
  };
  const entry = m.lookup("Pinta");
  await m.open({
    ...entry,
    args: ["evil"],
    path: "/home/" + "test",
    command: "sh",
  });
  assert.deepEqual(m.launches, [["launch", "/usr/share/applications/" + id]]);
  assert.ok(!m.queries.some((q) => q[0] === "dispatch"));
});
test("Review becomes invalid after package or identity changes, even during an asynchronous window query", async () => {
  const m = fixture(),
    valid = m.lookup("Pinta");
  for (const altered of [
    null,
    { ...valid, id: "other.desktop" },
    { ...valid, name: "other" },
    { ...valid, version: "stale" },
  ])
    await assert.rejects(m.open(altered), /changed/);
  m.revision++;
  await assert.rejects(m.open(valid), /changed/);
  const updated = m.lookup("Pinta");
  m.onQuery = () => {
    m.entries[id] += "# new version\n";
  };
  await assert.rejects(m.open(updated), /Could not verify/);
  assert.deepEqual(m.launches, []);
});
test("A successful helper spawn alone is insufficient and abort prevents launch", async () => {
  const m = fixture();
  await assert.rejects(m.open(m.lookup("Pinta")), /Could not verify/);
  assert.equal(m.launches.length, 1);
  const controller = new AbortController();
  m.onQuery = () => controller.abort();
  await assert.rejects(m.open(m.lookup("Pinta"), controller.signal), {
    name: "AbortError",
  });
  assert.equal(m.launches.length, 1);
  const broken = fixture({
    ctl: async () => {
      throw Error("private data");
    },
  });
  await assert.rejects(
    broken.open(broken.lookup("Pinta")),
    (e) => !e.message.includes("private data"),
  );
});
test("Managed Pinta requires the package assembly as well as the runtime executable", async (t) => {
  const exe = "/usr/share/dotnet/dotnet",
    managed = "/usr/lib/pinta/Pinta.dll";
  const m = fixture({
    binary: () => ({ exe, managed, stats: [] }),
    processMatches: undefined,
  });
  m.clients = [win];
  m.active = win;
  let assembly = managed;
  t.mock.method(fs, "readlinkSync", (file) =>
    file === "/proc/40/exe" ? exe : "",
  );
  t.mock.method(fs, "readFileSync", (file) =>
    file === "/proc/40/cmdline" ? "dotnet\0" + assembly + "\0" : "",
  );
  await m.open(m.lookup("Pinta"));
  assert.equal(m.launches.length, 0);
  assembly = "/tmp/Other.dll";
  await assert.rejects(m.open(m.lookup("Pinta")), /Could not verify/);
});
