"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, createDiagnostics } = require("../live/diagnostics");

function fixture(output = "", files = []) {
  const calls = [],
    checked = [];
  const tools = createDiagnostics({
    command: async (file, args, signal) => {
      calls.push([file, ...args]);
      if (output instanceof Error) throw output;
      return typeof output === "function" ? output(args, signal) : output;
    },
    exists: (file) => {
      checked.push(file);
      return files.includes(file);
    },
    uptime: () => 93784,
    pids: () => [],
  });
  return {
    ...tools,
    calls,
    checked,
    ask: (s, signal) => tools.inspect(parse(s), signal),
  };
}

test("specific questions select local checks and preserve case-sensitive executable names", () => {
  for (const [question, kind, value] of [
    ["is git installed?", "package", "git"],
    ["Please check if Git is installed", "package", "git"],
    ["What version of Git is installed?", "package", "git"],
    ["which package provides git?", "owner", "git"],
    ["what package owns git?", "owner", "git"],
    ["where's Hyprland installed?", "which", "Hyprland"],
    ["which git", "which", "git"],
    [
      "search installed packages for lib32-gcc-libs",
      "search",
      "lib32-gcc-libs",
    ],
    ["show failed services", "failed"],
    ["show failed system and user services", "failed"],
    ["which user services have failed?", "failed", "user"],
    ["list failed system units", "failed", "system"],
    ["status of bluetooth.service", "service", "bluetooth.service"],
    ["what is the status of sshd.service?", "service", "sshd.service"],
    ["is the bluetooth service running?", "service", "bluetooth.service"],
    [
      "check status of user pipewire.service",
      "userService",
      "pipewire.service",
    ],
    ["how long has this laptop been on?", "uptime"],
    ["system uptime", "uptime"],
    ["show root disk space", "disk"],
    ["how much disk space is left?", "disk"],
    ["what is using the most CPU?", "cpu"],
    ["which apps are using the most memory?", "ram"],
    ["what's taking up all my RAM?", "ram"],
  ])
    assert.deepEqual(
      parse(question),
      value ? { kind, value } : { kind },
      question,
    );
});
test("no arbitrary command, path, filter, service instance, or ambient conversation", async () => {
  const f = fixture();
  for (const text of [
    null,
    {},
    ["which git"],
    "restart bluetooth.service",
    "stop sshd.service",
    "what time is it?",
    "check my email",
    "show apps",
    "show memory",
    "where is it?",
    "which one?",
    "pacman -S git",
    "search installed packages for .*",
    "which --help",
    "is ../../etc installed?",
    "where is /bin/ls?",
    "which git | echo abc",
    "which \nwhoami",
    "which git\n",
    "which git && reboot",
    "which $(whoami)",
    "which git; rm",
    "which git --version",
    "which ..",
    "which ~",
    "status of agent@" + "user.service",
    "status of --all.service",
    "status of *.service",
    "status of foo.service; reboot",
    "is " + "a".repeat(100) + " installed?",
    "show failed services and restart them",
  ])
    assert.equal(parse(text), null, String(text));
  for (const kind of [
    "which",
    "package",
    "owner",
    "search",
    "service",
    "userService",
    "failed",
    "malicious",
  ]) {
    for (const value of [
      "-v",
      "..",
      "abc\nx",
      "*",
      "foo@" + "bob.service",
      ["git"],
      null,
    ]) {
      assert.match(await f.inspect({ kind, value }), /couldn't verify/);
    }
  }
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.checked, []);
});
test("package versions and safe literal name searches use only the local package list", async () => {
  const f = fixture((args) =>
    args[0] === "-Q"
      ? "git 1:2.50.0-1\ngit-gui 2-1\n"
      : "git\ngit-gui\npython3.14\npython3x14\nfoo++\n",
  );
  assert.match(
    await f.ask("is git installed?"),
    /git is installed.*1:2.50.0-1/,
  );
  assert.match(await f.ask("is gi installed?"), /No installed pacman package/);
  const reply = await f.ask("search installed packages for python3.14");
  assert.match(reply, /python3\.14/);
  assert.doesNotMatch(reply, /python3x14/);
  assert.match(
    await f.ask("list installed packages matching foo++"),
    /foo\+\+/,
  );
  assert.deepEqual(f.calls, [
    ["/usr/bin/pacman", "-Q"],
    ["/usr/bin/pacman", "-Q"],
    ["/usr/bin/pacman", "-Qq"],
    ["/usr/bin/pacman", "-Qq"],
  ]);
  const many = fixture(
    Array.from({ length: 1000 }, (_, i) => "foo" + i).join("\n"),
  );
  const bounded = await many.ask("search installed packages for foo");
  assert.match(bounded, /1000/);
  assert.ok(bounded.length < 1000);
  assert.doesNotMatch(bounded, /foo12/);
});
test("executable checks search fixed directories, never run the requested command", async () => {
  const f = fixture("omarchy\n", [
    "/usr/bin/git",
    "/usr/share/omarchy/bin/omarchy-bar",
  ]);
  assert.match(await f.ask("where is git?"), /\/usr\/bin\/git/);
  assert.match(
    await f.ask("which package owns omarchy-bar?"),
    /omarchy provides/,
  );
  assert.match(await f.ask("where is missing?"), /No executable/);
  assert.deepEqual(f.calls, [
    ["/usr/bin/pacman", "-Qoq", "--", "/usr/share/omarchy/bin/omarchy-bar"],
  ]);
  assert.deepEqual(f.checked, [
    "/usr/bin/git",
    "/usr/bin/omarchy-bar",
    "/usr/share/omarchy/bin/omarchy-bar",
    "/usr/bin/missing",
    "/usr/share/omarchy/bin/missing",
  ]);
});
test("uptime and root disk measurements are bounded and exclude other mounts", async () => {
  const f = fixture("Size Avail Use%\n 4294967296 1073741824 75%\n");
  assert.match(await f.ask("uptime"), /1 day, 2 hours, 3 minutes/);
  assert.match(
    await f.ask("disk space"),
    /1.0 GiB available out of 4.0 GiB total \(75% used\)/,
  );
  assert.deepEqual(f.calls, [
    ["/usr/bin/df", "-B1", "--output=size,avail,pcent", "/"],
  ]);
});
test("only recognizable short program names and aggregated resource summaries leave the check", async () => {
  const f = fixture((args) => {
    if (args[0] === "CLK_TCK") return "unsupported";
    if (args[2] === "pid=,pcpu=,comm=")
      return [
        process.pid + " 88.8 node",
        "8100001 75.0 chrome",
        "8100002 25.5 chrome",
        "8100003 2.0 firefox",
        "8100004 70.0 /private/file",
        "8100005 80.0 usersecret",
      ].join("\n");
    return " 75.0 1024 chrome\n25.5 2048 chrome\n 2.0 4096 firefox\n90.0 9000 /private/file\n100.0 2345 usersecret\n0.7 2209 token=secret\n";
  });
  const cpu = await f.ask("what is using the most CPU?");
  const ram = await f.ask("top memory users");
  assert.match(cpu, /lifetime.*\nchrome \(2\) — 100.5%/);
  assert.match(
    ram,
    /Shared pages.*\nfirefox \(1\) — 4.0 MiB\nchrome \(2\) — 3.0 MiB/,
  );
  assert.doesNotMatch(cpu + ram, /secret|private|token|9000|2345/);
  assert.doesNotMatch(cpu, /8100001|node/);
  assert.deepEqual(f.calls, [
    ["/usr/bin/getconf", "CLK_TCK"],
    ["/usr/bin/ps", "-e", "-o", "pid=,pcpu=,comm="],
    ["/usr/bin/ps", "-e", "-o", "pcpu=,rss=,comm="],
  ]);
});
test("failures are scoped, service instances and descriptions are withheld", async () => {
  const f = fixture((args) =>
    args.includes("--user")
      ? ""
      : "sound.service loaded failed failed PRIVATE NAME\nagent@" +
        "alice.service loaded failed failed TOKEN\n",
  );
  const msg = await f.ask("show failed services");
  assert.match(msg, /System services — 2 failed.*sound.service/);
  assert.match(msg, /User services — none failed/);
  assert.doesNotMatch(msg, /PRIVATE|NAME|TOKEN|alice/);
  assert.deepEqual(
    f.calls,
    ["--system", "--user"].map((scope) => [
      "/usr/bin/systemctl",
      scope,
      "--no-pager",
      "--no-ask-password",
      "list-units",
      "--type=service",
      "--state=failed",
      "--plain",
      "--no-legend",
      "--full",
    ]),
  );
  const partial = fixture((args) => {
    if (args.includes("--user")) throw Error("PRIVATE");
    return "";
  });
  assert.equal(
    await partial.ask("show failed services"),
    "System services — none failed.\nUser service check unavailable.",
  );
});
test("a named service requests selected states only, never logs or environment", async () => {
  const f = fixture(
    "LoadState=loaded\nActiveState=active\nSubState=running\nUnitFileState=enabled\nDescription=SECRET\nEnvironment=TOKEN\n",
  );
  const msg = await f.ask("status of user pipewire.service");
  assert.equal(
    msg,
    "User service pipewire.service — active, running, loaded, enabled.",
  );
  assert.deepEqual(f.calls, [
    [
      "/usr/bin/systemctl",
      "--user",
      "--no-pager",
      "--no-ask-password",
      "show",
      "--property=LoadState,ActiveState,SubState,UnitFileState",
      "--",
      "pipewire.service",
    ],
  ]);
  assert.match(
    await fixture("LoadState=not-found\n").ask("status of missing.service"),
    /not found/,
  );
});
test("failure output is suppressed, abort before and during execution propagates", async () => {
  const failed = fixture(Error("private stderr"));
  assert.match(await failed.ask("is git installed?"), /couldn't verify/);
  assert.doesNotMatch(await failed.ask("show failed services"), /private/);
  const ctl = new AbortController();
  const f = fixture(() => {
    ctl.abort();
    return "git 1-1";
  });
  await assert.rejects(f.ask("show failed services", AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.ask("is git installed?", ctl.signal), {
    name: "AbortError",
  });
  assert.equal(f.calls.length, 1);
});

function stat(pid, name, user, kernel = 0, start = 101) {
  return (
    [
      pid,
      "(" + name + ")",
      "S",
      ...Array(10).fill(0),
      user,
      kernel,
      999999,
      999999,
      0,
      0,
      1,
      0,
      start,
      0,
      0,
    ].join(" ") + "\n"
  );
}
function sampler(
  first,
  second,
  { hz = 100, elapsed = 500, onWait = () => {} } = {},
) {
  const calls = [],
    reads = [];
  let current = first,
    clock = 10;
  const api = createDiagnostics({
    command: async (file, args) => {
      calls.push([file, ...args]);
      return file === "/usr/bin/getconf" ? String(hz) : "8100000 50.0 chrome";
    },
    now: () => clock,
    pids: () => [
      ...Object.keys(current),
      "self",
      "net",
      "0",
      "../invalid",
      String(process.pid),
    ],
    readStat: (pid) => {
      reads.push(pid);
      const raw = current[pid];
      if (raw === undefined) throw Error("vanished");
      return raw;
    },
    pause: async (ms, _, opts) => {
      calls.push(["wait", ms]);
      current = second;
      clock += elapsed;
      onWait(opts.signal);
    },
  });
  return {
    read: (signal) =>
      api.inspect(parse("what is using the most CPU right now?"), signal),
    calls,
    reads,
  };
}
test("live CPU measures elapsed time and user plus kernel deltas, omitting stale, reused and unrecognized identities", async () => {
  const first = {
    8100001: stat(8100001, "chrome", 500, 20),
    8100002: stat(8100002, "chrome", 1),
    8100003: stat(8100003, "firefox", 1000),
    8100004: stat(8100004, "python", 1),
    8100005: stat(8100005, "git", 1),
    8100006: stat(8100006, "chrome)\n (private", 1),
    8100007: stat(8100007, "node", 80),
    8100008: stat(8100008, "bash", 1),
  };
  const second = {
    8100001: stat(8100001, "chrome", 600, 45),
    8100002: stat(8100002, "chrome", 26),
    8100003: stat(8100003, "firefox", 1050),
    8100004: stat(8100004, "python", 9999, 0, 102),
    8100005: stat(8100005, "bash", 9999),
    8100006: stat(8100006, "chrome)\n (private", 9999),
    8100007: stat(8100007, "node", 1),
    8100008: undefined,
    8100009: stat(8100009, "electron", 9999),
  };
  const f = sampler(first, second, { hz: 200, elapsed: 625 });
  const answer = await f.read();
  assert.match(
    answer,
    /625 ms.*\nchrome \(2\) — 120.0%\nfirefox \(1\) — 40.0%/,
  );
  assert.doesNotMatch(
    answer,
    /lifetime|node|python|bash|private|810000|electron/,
  );
  assert.deepEqual(f.calls, [
    ["/usr/bin/getconf", "CLK_TCK"],
    ["wait", 500],
  ]);
  assert.equal(f.reads.length, 17);
  assert.ok(f.reads.every((id) => /^810000[1-9]$/.test(id)));
});
test("a valid idle sample is reported without substituting lifetime CPU", async () => {
  const rows = { 8100001: stat(8100001, "python3.14", 22) };
  const f = sampler(rows, rows);
  const answer = await f.read();
  assert.match(answer, /500 ms.*\nNo measurable CPU/);
  assert.doesNotMatch(answer, /lifetime/);
  assert.equal(f.calls.length, 2);
});
test("unavailable, stale or malformed samples clearly label the fallback", async () => {
  const rows = { 8100001: stat(8100001, "git", 30) };
  for (const f of [
    sampler(rows, rows, { hz: 0 }),
    sampler(rows, rows, { hz: 1e12 }),
    sampler(rows, rows, { elapsed: 2300 }),
    sampler(rows, {}),
    sampler({ 8100001: "bad data" }, rows),
    sampler(rows, { 8100001: stat(8100009, "git", 40) }),
  ]) {
    assert.match(
      await f.read(),
      /Live sample unavailable.*lifetime.*\nchrome \(1\) — 50.0%/,
    );
    assert.equal(f.calls.at(-1)[0], "/usr/bin/ps");
  }
});
test("abort during the sample prevents a second scan and any fallback", async () => {
  const rows = { 8100001: stat(8100001, "chrome", 1) };
  const ctl = new AbortController();
  const f = sampler(rows, rows, {
    onWait: (signal) => {
      assert.equal(signal, ctl.signal);
      ctl.abort();
    },
  });
  await assert.rejects(f.read(ctl.signal), { name: "AbortError" });
  assert.deepEqual(f.reads, ["8100001"]);
  assert.deepEqual(f.calls, [
    ["/usr/bin/getconf", "CLK_TCK"],
    ["wait", 500],
  ]);
});

test("overall CPU utilization is a bounded sample, separate from a list of consuming processes", async () => {
  const q = "What's the overall CPU usage right now?";
  assert.equal(parse(q).kind, "cpuTotal");
  assert.equal(parse("What is using the most CPU?").kind, "cpu");
  const row = (user, idle) => ({
    times: { user, nice: 0, sys: 0, irq: 0, idle },
  });
  const start = [row(10, 20), row(20, 40)];
  for (const [end, ok] of [
    [[row(30, 40), row(20, 80)], true],
    [[row(30, 40)], false],
    [[row(30, 40), row(10, 90)], false],
    [[row(Infinity, 40), row(20, 90)], false],
    [start, false],
  ]) {
    const samples = [start, end];
    const d = createDiagnostics({
      cores: () => samples.shift(),
      command: () => assert.fail("external command"),
      pause: async (ms) => assert.equal(ms, 250),
    });
    const reply = await d.inspect(parse(q));
    if (ok) assert.match(reply, /25\.0% across 2 logical cores/);
    else assert.doesNotMatch(reply, /%/);
  }
});

test("short machine questions use exactly the relevant local fact", async () => {
  const tools = createDiagnostics({
    command: () => assert.fail("external command"),
    shell: () => "/usr/bin/zsh",
    editor: () => "nvim\n",
    cycles: () => "311\n",
    pids: () => [
      "1",
      "12",
      "irq",
      "2",
      "cpuinfo",
      "version",
      "thread-self",
      "00007",
      "429x",
    ],
  });
  for (const [q, kind, match] of [
    [
      "How many processes are running?",
      "processCount",
      /^3 processes .*sleeping/,
    ],
    ["What’s my default shell?", "shell", /login shell.*zsh/i],
    ["Which text editor is my default?", "editor", /Omarchy.*nvim/],
    ["What's my default text editor?", "editor", /Omarchy.*nvim/],
    [
      "How many charge cycles has this battery been through?",
      "cycles",
      /cycles.*311/i,
    ],
    [
      "How many charge cycles has this battery gone through?",
      "cycles",
      /cycles.*311/i,
    ],
    ["How many cycles has my battery gone through?", "cycles", /cycles.*311/i],
    ["Check the battery cycle count", "cycles", /cycles.*311/i],
  ]) {
    const req = parse(q);
    assert.deepEqual(req, { kind }, q);
    assert.match(await tools.inspect(req), match);
  }
  for (const q of [
    "Change my default shell",
    "Show battery health and restart",
    "How many processes are running on the server?",
    "Can you tell me why my default editor is broken?",
    "Is the mouse battery cycle count high?",
  ])
    assert.equal(parse(q), null, q);
});
test("unrecognized system values do not get echoed to chat", async () => {
  for (const value of [
    "",
    "x-private",
    "/bin/bash --private",
    "vim; id",
    "3\n5000",
    "-42",
    "123456789",
    "vi\nuntrusted",
  ]) {
    const d = createDiagnostics({
      editor: () => value,
      shell: () => value,
      cycles: () => value,
      pids: () => [],
    });
    for (const kind of ["cycles", "processCount", "shell", "editor"])
      assert.match(await d.inspect({ kind }), /couldn't verify/);
  }
});

test("an input level uses read-only source settings and no capture", async () => {
  const sound = fixture((args) =>
    args[0] === "get-source-volume"
      ? "Volume: front-left: 32768 / 50% / -18.06 dB,   front-right: 65536 / 100% / 0.00 dB\n balance 0.5"
      : "Mute: yes\n",
  );
  assert.match(
    await sound.ask("What’s my microphone input level set to?"),
    /input.*50.*100.*muted/i,
  );
  assert.deepEqual(
    sound.calls,
    ["get-source-volume", "get-source-mute"].map((s) => [
      "/usr/bin/pactl",
      s,
      "@DEFAULT_SOURCE@",
    ]),
  );
  assert.match(
    await fixture("not a setting").ask("Check my mic volume"),
    /couldn't verify/,
  );
  for (const q of [
    "Record the microphone input level",
    "Turn up the mic volume",
    "Check the microphone and mute it",
    "Is the audio input working?",
  ])
    assert.equal(parse(q), null, q);
});
test("specific hardware, package and workspace checks do not fall through to unrelated defaults", async () => {
  const chrome = fixture("git 1.0\ngoogle-chrome 149.0.1-1\n");
  assert.match(
    await chrome.ask("Which version of Google Chrome is installed?"),
    /google-chrome.*149\.0\.1/,
  );
  assert.deepEqual(chrome.calls, [["/usr/bin/pacman", "-Q"]]);
  const sys = createDiagnostics({
    hardware: () => [
      "Apple MacBook Pro (16-inch, M1 Max, 2021)\0",
      "DRIVER=asahi\nOF_COMPATIBLE_1=apple,agx-g13c\n",
    ],
    workspaces: async () => [
      { id: 8 },
      { id: 2 },
      { id: -99, type: "named" },
      { id: 8 },
      { type: "special", name: "special:quiet" },
    ],
  });
  assert.match(
    await sys.inspect(parse("What model is my graphics card?")),
    /M1 Max.*G13C/i,
  );
  assert.match(
    await sys.inspect(parse("How many workspaces are there in total?")),
    /2 numbered workspaces.*1 named.*1 special/,
  );
  assert.match(
    await sys.inspect(parse("What speed does my RAM run at?")),
    /verify.*(clock|speed)/i,
  );
  const invalid = createDiagnostics({
    hardware: () => ["untrusted", "forged"],
    workspaces: async () => [{ id: "not-valid" }],
  });
  for (const q of ["What GPU do I have?", "How many workspaces are there?"])
    assert.match(await invalid.inspect(parse(q)), /couldn't verify/);
});
test("resource lists use the matching process sample", async () => {
  for (const [q, kind] of [
    ["List the processes using the most CPU.", "cpu"],
    ["Show me the apps consuming the most memory", "ram"],
    ["Which processes are using the most RAM?", "ram"],
  ])
    assert.equal(parse(q)?.kind, kind, q);
  assert.equal(parse("Close the app using the most CPU"), null);
});

test("specific hardware and PDF checks require a complete read-only question", () => {
  for (const [q, kind] of [
    ["What refresh rate is my display using?", "refreshRate"],
    ["What’s my monitor’s current refresh rate?", "refreshRate"],
    ["What's my current screen refresh rate?", "refreshRate"],
    ["How many Hz is this screen running at right now?", "refreshRate"],
    ["Check the refresh rate on my display", "refreshRate"],
    ["How many charging cycles has the battery gone through?", "cycles"],
    ["How much physical RAM came installed in this laptop?", "memoryCapacity"],
    ["How much memory is installed on my computer?", "memoryCapacity"],
    ["How much RAM did this laptop come with?", "memoryCapacity"],
    ["Which app opens PDFs by default?", "pdfDefault"],
    ["What program opens PDF files by default?", "pdfDefault"],
    ["Which app is set to open PDFs by default?", "pdfDefault"],
    ["What’s my default PDF reader?", "pdfDefault"],
    ["Check the default application for opening PDFs", "pdfDefault"],
  ])
    assert.deepEqual(parse(q), { kind }, q);
  for (const q of [
    "Set my display refresh rate to 120 Hz",
    "What refresh rate should my display use?",
    "What refresh rate is my display using and can you change it?",
    "How many charge cycles has my mouse battery gone through?",
    "Reset my battery cycle count",
    "How much RAM is free?",
    "How much physical RAM came installed in this server?",
    "How much RAM should I have installed?",
    "Install more RAM in my laptop",
    "Which app opens images by default?",
    "Which app opens PDFs by default and then open it",
    "Which app opens secret.pdf by default?",
    "Set my default PDF reader",
    "Open my default PDF viewer",
  ])
    assert.equal(parse(q), null, q);
});

test("refresh rates include only active modes from a fresh monitor reading", async () => {
  const intent = parse("What refresh rate is my display using?");
  const { signal } = new AbortController();
  const panel = {
    width: 3024,
    height: 1964,
    refreshRate: 119.880005,
    disabled: false,
    dpmsStatus: true,
    name: "Private connector",
    serial: "Private serial",
    activeWorkspace: { name: "Private workspace" },
    availableModes: ["1920x1080@144Hz"],
  };
  let rows = [
    { ...panel, disabled: true, refreshRate: 60 },
    panel,
    { ...panel, dpmsStatus: false, refreshRate: 75 },
  ];
  const sys = createDiagnostics({
    monitors: async (s) => {
      assert.equal(s, signal);
      return rows;
    },
  });
  assert.equal(
    await sys.inspect(intent, signal),
    "Display mode · 3024×1964 at 119.88 Hz.",
  );
  rows = [panel, { width: 1920, height: 1080, refreshRate: 59.939999 }];
  assert.equal(
    await sys.inspect(intent, signal),
    "Active display modes · 3024×1964 at 119.88 Hz, 1920×1080 at 59.94 Hz.",
  );
  for (const invalid of [
    null,
    [],
    [null],
    [{ ...panel, disabled: true }],
    [{ ...panel, disabled: "false" }],
    [{ ...panel, dpmsStatus: 1 }],
    [{ ...panel, height: 0 }],
    [{ ...panel, width: "Private" }],
    Array(17).fill(panel),
    ...[0, -1, Infinity, NaN, 1e9, "60"].map((refreshRate) => [
      { ...panel, refreshRate },
    ]),
  ]) {
    rows = invalid;
    assert.match(await sys.inspect(intent, signal), /couldn't verify/);
  }
});

test("cancellation during the compositor read suppresses the mode report", async () => {
  const ctl = new AbortController();
  const sys = createDiagnostics({
    monitors: async () => {
      ctl.abort();
      return [{ width: 1920, height: 1080, refreshRate: 60 }];
    },
  });
  await assert.rejects(
    sys.inspect(parse("Check my screen refresh rate"), ctl.signal),
    { name: "AbortError" },
  );
});

test("usable RAM is distinct from the original factory capacity", async () => {
  const q = parse("How much physical RAM came installed in this laptop?");
  const sys = createDiagnostics({ ram: () => 31.625 * 2 ** 30 });
  assert.equal(
    await sys.inspect(q),
    "Linux reports 31.6 GiB of usable RAM in total. I couldn't verify how much RAM was installed at the factory.",
  );
  for (const value of [0, -1, 1, Infinity, NaN, 2 ** 54, "1234567890"]) {
    const invalid = createDiagnostics({ ram: () => value });
    assert.match(await invalid.inspect(q), /couldn't verify/);
  }
});

test("PDF defaults query a fixed MIME type and return one bounded desktop ID", async () => {
  const q = "Which app opens PDFs by default?";
  const f = fixture("org.pwmt.zathura.desktop\n");
  assert.equal(await f.ask(q), "Default PDF viewer · org.pwmt.zathura.desktop");
  assert.deepEqual(f.calls, [
    ["/usr/bin/xdg-mime", "query", "default", "application/pdf"],
  ]);
  assert.deepEqual(f.checked, []);
  for (const raw of [
    "",
    "Private",
    "../Private.desktop",
    "org..Private.desktop",
    "-Private.desktop",
    "Private.desktop --argument",
    "Private.desktop\nother.desktop\n",
    "Private.desktop\n\n",
    "x".repeat(121) + ".desktop",
    ["Private.desktop"],
    Error("Private error"),
  ]) {
    const answer = await fixture(raw).ask(q);
    assert.match(answer, /couldn't verify/);
    assert.doesNotMatch(answer, /Private|desktop/);
  }
});
