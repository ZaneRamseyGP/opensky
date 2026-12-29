"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLauncher, install } = require("../live/launch");

const chrome = "/usr/bin/google-chrome-stable";
const chromium = "/usr/bin/chromium";
const desktop = "/usr/share/applications/google-chrome.desktop";
const entry = "[Desktop Entry]\nExec=" + chrome + " %U\n";
const env = { HYPRLAND_INSTANCE_SIGNATURE: "fake" };
const home = "/mock";
function client(cls = "Google-chrome", opts = {}) {
  return {
    class: cls,
    address: "0xabc",
    pid: 120,
    hidden: false,
    mapped: true,
    focusHistoryID: 0,
    ...opts,
  };
}
function mock(files = [], contents = {}, options = {}) {
  const state = {
    clients: [],
    active: {},
    runs: [],
    dispatches: [],
    queries: [],
    pauses: 0,
  };
  const api = createLauncher({
    home,
    env,
    executable: (file) => files.includes(file),
    readFile: (file) => contents[file] || "",
    pause: async () => {
      state.pauses++;
      state.tick?.();
    },
    run: async (file, args, environment) => {
      state.environment = environment;
      state.runs.push([file, args]);
      state.onLaunch?.(file, args);
    },
    menu: async () => state.runs.push(["menu"]),
    ctl: async (args) => {
      state.queries.push(args);
      if (state.fail) throw state.fail;
      if (args[0] === "dispatch") {
        state.dispatches.push(args[1]);
        if (!state.ignore)
          state.active =
            state.clients.find((c) =>
              args[1].includes('"address:' + c.address + '"'),
            ) || {};
        return "ok";
      }
      return JSON.stringify(
        args[1] === "clients" ? state.clients : state.active,
      );
    },
    ...options,
  });
  return Object.assign(state, api);
}

test("Chrome focuses the most recent mapped Chrome client without spawning", async () => {
  const m = mock([chrome, chromium]);
  m.clients = [
    client("Chromium", { address: "0x1", title: "Google Chrome" }),
    client("chrome-mail.google.com__mail_-Default", { address: "0x2" }),
    client("google-chrome", { address: "0x3", hidden: true }),
    client("Google-chrome", { address: "0xf", focusHistoryID: 6 }),
    client("com.google.Chrome", { address: "0x4", focusHistoryID: 1 }),
  ];
  assert.deepEqual(await m.launch("chrome"), {
    id: "chrome",
    verified: true,
    method: "focus",
  });
  assert.deepEqual(m.dispatches, ['hl.dsp.focus({ window = "address:0x4" })']);
  assert.equal(m.runs.length, 0);
  await m.launch("chrome");
  assert.equal(m.dispatches.length, 1);
});
test("Chrome never launches Chromium even when it is default and advertises a Chrome title", async () => {
  const m = mock(
    [chromium, "/usr/bin/omarchy-launch-browser", "/usr/bin/gio"],
    {
      [desktop]: "[Desktop Entry]\nExec=/usr/bin/chromium %U\n",
      "/mock/.config/mimeapps.list":
        "[Default Applications]\nx-scheme-handler/http=chromium.desktop\n",
    },
  );
  m.clients = [client("Chromium", { title: "Google Chrome" })];
  await assert.rejects(m.launch("chrome"), { code: "NOT_INSTALLED" });
  assert.equal(m.runs.length, 0);
  assert.equal(m.dispatches.length, 0);
  assert.match(m.recovery("chrome"), /Install Chrome/);
  assert.equal((await m.launch("chromium")).method, "focus");
  assert.equal((await m.launch("browser")).method, "focus");
});
test("Chrome tries an installed same-app desktop handler if the primary route silently fails", async () => {
  const m = mock([chrome, chromium, "/usr/bin/gio"], { [desktop]: entry });
  m.onLaunch = (file) => {
    if (file === chrome) m.clients = [client("chromium")];
    else m.clients = [client()];
  };
  const r = await m.launch("chrome");
  assert.equal(r.verified, true);
  assert.deepEqual(m.runs, [
    [chrome, []],
    ["/usr/bin/gio", ["launch", desktop]],
  ]);
  assert.equal(m.active.class, "Google-chrome");
});
test("Browser MIME settings skip the Omarchy router and retain the installed Google Chrome route", async () => {
  const m = mock([chrome, chromium], {
    "/mock/.config/hyprland-mimeapps.list":
      "[Default Applications]\nx-scheme-handler/http=omarchy-browser.desktop\n",
    "/mock/.config/mimeapps.list":
      "[Default Applications]\nx-scheme-handler/http=google-chrome.desktop\n",
  });
  m.onLaunch = () => {
    m.clients = [(m.active = client())];
  };
  await m.launch("browser");
  assert.deepEqual(m.runs, [[chrome, []]]);
});
test("A spawn or failed focus never counts as a verified launch", async () => {
  const m = mock([chrome]);
  await assert.rejects(m.launch("chrome"), { code: "UNVERIFIED" });
  m.clients = [client()];
  m.ignore = true;
  await assert.rejects(m.launch("chrome"), { code: "UNVERIFIED" });
  assert.equal(m.runs.length, 1);
});
test("Local inventory reflects packaged routes and only uses matching Gmail app classes", async () => {
  const m = mock(
    [
      chrome,
      "/usr/bin/omarchy-launch-terminal",
      "/usr/bin/omacalc",
      "/usr/bin/plain",
      "/usr/bin/xdg-open",
      "/mock/.local/bin/omarchy-gmail",
      "/usr/bin/omarchy-menu",
    ],
    {
      "/mock/.config/mimeapps.list":
        "[Default Applications]\nx-scheme-handler/mailto=Gmail.desktop\n",
    },
  );
  const rows = m.inventory();
  for (const id of [
    "terminal",
    "editor",
    "notepad",
    "files",
    "gmail",
    "email",
    "mail",
    "calculator",
    "chrome",
    "settings",
  ])
    assert.ok(rows.find((row) => row.id === id).installed, id);
  for (const id of ["firefox", "chromium", "slack"])
    assert.equal(rows.find((row) => row.id === id).installed, false, id);
  assert.equal(m.queries.length, 0);
  m.clients = [client("Google-chrome", { title: "Gmail" })];
  m.onLaunch = () => {
    m.clients = [(m.active = client("chrome-mail.google.com__mail_-Default"))];
  };
  await m.launch("email");
  assert.deepEqual(m.runs, [["/mock/.local/bin/omarchy-gmail", []]]);
  await m.launch("gmail");
  assert.equal(m.runs.length, 1);
  await m.launch("settings");
  assert.equal(m.runs.at(-1)[0], "menu");
});
test("Reject untrusted parameters and window addresses without opening a shell", async () => {
  const m = mock([]);
  for (const id of [
    "__proto__",
    "constructor",
    "chrome; echo nope",
    "chrome\n",
    "Google Chrome",
    null,
    ["chrome"],
  ])
    await assert.rejects(m.launch(id), { code: "UNKNOWN_APP" });
  assert.equal(m.queries.length, 0);
  m.clients = [client("Google-Chrome", { address: '0x1" }); other()' })];
  await assert.rejects(m.launch("chrome"), { code: "NOT_INSTALLED" });
  assert.equal(m.dispatches.length, 0);
  assert.equal(m.runs.length, 0);
});
test("Stop and permission failures prevent fallback", async () => {
  const m = mock([chrome, "/usr/bin/google-chrome"]);
  const controller = new AbortController();
  m.tick = () => controller.abort();
  await assert.rejects(m.launch("chrome", controller.signal), {
    name: "AbortError",
  });
  assert.equal(m.runs.length, 1);
  m.fail = Object.assign(Error("private detail"), { code: "EACCES" });
  await assert.rejects(
    m.launch("chrome"),
    (e) => e.code === "PERMISSION" && !e.message.includes("private detail"),
  );
  assert.equal(m.runs.length, 1);
});
test("Wrapper composes with an existing driver and preserves non-Hyprland behavior", () => {
  const move = () => {},
    launch = () => {};
  const linux = { linux: (hypr) => ({ hypr, move, launch }) };
  install(linux);
  const once = linux.linux;
  install(linux);
  assert.equal(linux.linux, once);
  assert.equal(linux.linux(true).move, move);
  assert.notEqual(linux.linux(true).launch, launch);
  assert.equal(linux.linux(false).launch, launch);
});

test("Chrome package fallback is reachable, without launching a generic browser", async () => {
  const pkg = "/opt/google/chrome/google-chrome";
  const m = mock([chrome, chromium, "/usr/bin/gio", pkg], { [desktop]: entry });
  m.onLaunch = (file) => {
    if (file === pkg) m.clients = [(m.active = client())];
    else throw Object.assign(Error("gone"), { code: "ENOENT" });
  };
  const result = await m.launch("chrome");
  assert.equal(result.method, "Chrome package");
  assert.deepEqual(
    m.runs.map(([file]) => file),
    [chrome, "/usr/bin/gio", pkg],
  );
});
test("Web apps do not count as an existing browser, and activation needs the expected PID", async () => {
  const m = mock([chrome]);
  m.clients = [
    client("google-chrome", {
      initialClass: "chrome-mail.google.com__mail_-Default",
    }),
  ];
  m.onLaunch = () => {
    m.clients = [client()];
    m.active = client("google-chrome", { pid: 345 });
    m.ignore = true;
  };
  await assert.rejects(m.launch("chrome"), { code: "UNVERIFIED" });
  assert.deepEqual(m.runs, [[chrome, []]]);
});
test("Explicit Firefox and Chromium are distinct, with fixed commands only", async () => {
  const m = mock([chrome, chromium, "/usr/bin/firefox"]);
  m.onLaunch = (file) => {
    m.clients = [(m.active = client(file.split("/").at(-1)))];
  };
  await m.launch("firefox");
  await m.launch("chromium");
  assert.deepEqual(m.runs, [
    ["/usr/bin/firefox", []],
    [chromium, []],
  ]);
});

test("User manager starts a separate scope with literal arguments, preserving session variables", async () => {
  const runner = "/usr/bin/systemd-run",
    home = "/mock/\$USER;touch bad";
  const m = mock(
    [runner, "/usr/bin/xdg-open"],
    {},
    {
      home,
      userManager: () => true,
      env: { ...env, WAYLAND_DISPLAY: "fake-1" },
    },
  );
  m.onLaunch = () => {
    m.clients = [client("Folio")];
  };
  await m.launch("files");
  assert.deepEqual(m.runs, [
    [
      runner,
      [
        "--user",
        "--scope",
        "--quiet",
        "--collect",
        "--expand-environment=no",
        "--",
        "/usr/bin/xdg-open",
        home,
      ],
    ],
  ]);
  assert.equal(m.environment.WAYLAND_DISPLAY, "fake-1");
});
test("Without a user manager use direct Omarchy helpers including standalone bin path", async () => {
  const helper = "/usr/share/omarchy/bin/omarchy-launch-editor";
  const m = mock(["/usr/bin/systemd-run", helper]);
  m.onLaunch = () => {
    m.clients = [client("plain")];
  };
  await m.launch("editor");
  assert.deepEqual(m.runs, [[helper, []]]);
  assert.ok(m.environment.PATH.split(":").includes("/usr/share/omarchy/bin"));
});
test("Desktop app IDs ignore terminal agents and match actual installed GUI classes", async () => {
  for (const [id, cls] of [
    ["codex", "chatgpt"],
    ["hermes", "Hermes"],
    ["claude", "com.anthropic.Claude"],
  ]) {
    const file = "/usr/bin/" + id + "-desktop";
    const m = mock([file, "/usr/bin/" + id], {
      [file]: 'exec /usr/lib/chatgpt/ChatGPT "$@"',
    });
    m.clients = [client("org.omarchy." + id)];
    m.onLaunch = () => {
      m.clients = [client(cls)];
    };
    await m.launch(id);
    assert.deepEqual(m.runs, [[file, []]]);
    assert.equal((await m.launch(id)).method, "focus");
  }
});
test("ChatGPT alone cannot stand in for a missing Codex desktop installation", async () => {
  const m = mock(["/usr/bin/chatgpt", "/usr/bin/codex"]);
  m.clients = [client("chatgpt")];
  await assert.rejects(m.launch("codex"), { code: "NOT_INSTALLED" });
  assert.deepEqual(m.runs, []);
});

test("Inspection distinguishes Chrome from Chromium, web apps and hidden clients in one private snapshot", async () => {
  const m = mock([chrome], {
    "/mock/.config/mimeapps.list":
      "[Default Applications]\nx-scheme-handler/https=google-chrome.desktop\n",
  });
  m.clients = [
    client("Google-chrome", { address: "0x10", title: "private document" }),
    client("com.google.Chrome", { address: "0x11" }),
    client("Chromium", { address: "0x12", title: "Chrome" }),
    client("google-chrome", {
      initialClass: "chrome-private.example__-Default",
    }),
    client("chrome-mail.google.com__mail_-Default", { address: "0x13" }),
    client("google-chrome", { hidden: true }),
    client("google-chrome", { mapped: false }),
    client("google-chrome", { pid: 0 }),
    client("google-chrome", { address: "bad" }),
  ];
  const ids = ["chromium", "chrome", "browser", "gmail", "firefox", "settings"];
  const rows = await m.inspect(ids);
  const inventory = m.inventory();
  assert.deepEqual(
    rows,
    ids.map((id, i) => ({
      ...inventory.find((item) => item.id === id),
      windows: [1, 2, 2, 1, 0, null][i],
    })),
  );
  assert.deepEqual(m.queries, [["-j", "clients"]]);
  assert.deepEqual(m.dispatches, []);
  assert.deepEqual(m.runs, []);
  assert.doesNotMatch(
    JSON.stringify(rows),
    /private|Default"|document|0x10|120/,
  );
});
test("Inspection preserves installation facts when Hyprland is unavailable or unreadable", async () => {
  for (const options of [
    { env: {} },
    { ctl: async () => "{bad" },
    { ctl: async () => "{}" },
    {
      ctl: async () => {
        throw Error("private diagnostic");
      },
    },
  ]) {
    const m = mock([chrome], {}, options);
    const [row] = await m.inspect(["chrome"]);
    assert.deepEqual(row, {
      ...m.inventory().find((r) => r.id === "chrome"),
      windows: null,
    });
    assert.deepEqual(m.runs, []);
  }
  const m = mock([chrome]);
  assert.equal((await m.inspect(["chrome"]))[0].windows, 0);
});
test("Inspection validates every ID before calling Hyprland and propagates cancellation", async () => {
  const m = mock([chrome]);
  for (const ids of [
    "chrome",
    null,
    ["chrome", "__proto__"],
    ["chrome", "constructor"],
    ["chrome", null],
    ["chrome; run"],
  ]) {
    await assert.rejects(m.inspect(ids), { code: "UNKNOWN_APP" });
  }
  assert.deepEqual(await m.inspect([]), []);
  await assert.rejects(m.inspect(["chrome"], AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.deepEqual(m.queries, []);
  const controller = new AbortController();
  const pending = mock(
    [chrome],
    {},
    {
      ctl: async () => {
        controller.abort();
        throw Error("interrupted");
      },
    },
  );
  await assert.rejects(pending.inspect(["chrome"], controller.signal), {
    name: "AbortError",
  });
});

const gmailWrapper = "/mock/.local/bin/omarchy-gmail";
const mailDefaults = (handler = "Gmail.desktop") => ({
  "/mock/.config/mimeapps.list":
    "[Default Applications]\nx-scheme-handler/mailto=" + handler + "\n",
});
test("Compose requests only a blank draft and verifies a separate Gmail window", async () => {
  const runner = "/usr/bin/systemd-run";
  const m = mock([gmailWrapper, runner], mailDefaults(), {
    userManager: () => true,
  });
  m.clients = [client("Gmail")];
  m.tick = () => {
    if (m.pauses === 2)
      m.clients.push(
        client("chrome-mail.google.com__mail_-Default", { address: "0xff" }),
      );
  };
  assert.equal(m.canCompose(), true);
  assert.deepEqual(m.queries, []);
  const result = await m.compose();
  assert.match(
    result,
    /new Gmail window.*Check.*blank draft.*Nothing was sent/i,
  );
  assert.deepEqual(m.runs, [
    [
      runner,
      [
        "--user",
        "--scope",
        "--quiet",
        "--collect",
        "--expand-environment=no",
        "--",
        gmailWrapper,
        "mailto:",
      ],
    ],
  ]);
  assert.deepEqual(m.dispatches, []);
  assert.equal(m.queries.length, 3);
  assert.ok(m.queries.every((args) => args.join(" ") === "-j clients"));
});
test("Compose requires the exact default and executable wrapper, even after inspection", async () => {
  for (const m of [
    mock([gmailWrapper]),
    mock([chrome], mailDefaults()),
    mock([gmailWrapper], mailDefaults("gmail.desktop")),
    mock([gmailWrapper], mailDefaults("thunderbird.desktop;Gmail.desktop")),
    mock([gmailWrapper], mailDefaults("omarchy-browser.desktop;Gmail.desktop")),
    mock([gmailWrapper], {
      ...mailDefaults(),
      "/mock/.config/hyprland-mimeapps.list":
        "[Default Applications]\nx-scheme-handler/mailto=other.desktop\n",
    }),
  ]) {
    assert.equal(m.canCompose(), false);
    await assert.rejects(m.compose(), { code: "NOT_INSTALLED" });
    assert.deepEqual(m.queries, []);
    assert.deepEqual(m.runs, []);
  }
  const contents = mailDefaults();
  const m = mock([gmailWrapper], contents, {
    ctl: async () => {
      Object.assign(contents, mailDefaults("other.desktop"));
      return "[]";
    },
  });
  await assert.rejects(m.compose(), { code: "NOT_INSTALLED" });
  assert.deepEqual(m.runs, []);
});
test("Compose never reuses, focuses, retries, or accepts an unrelated new window", async () => {
  const m = mock([gmailWrapper, chrome], mailDefaults());
  m.clients = [
    client("Gmail", { hidden: true }),
    client("Google-chrome", { address: "0xae" }),
  ];
  m.onLaunch = () => {
    m.clients = [
      client("Gmail", { address: "0xABC" }),
      client("Gmail", { address: "0xae" }),
      client("Google-chrome", { title: "Gmail", address: "0x4" }),
      client("Gmail", { mapped: false, address: "0x5" }),
      client("Gmail", { hidden: true, address: "0x6" }),
    ];
  };
  await assert.rejects(m.compose(), { code: "UNVERIFIED" });
  assert.deepEqual(m.runs, [[gmailWrapper, ["mailto:"]]]);
  assert.deepEqual(m.dispatches, []);
});
test("Compose fails closed on missing window data and respects cancellation", async () => {
  const unavailable = mock([gmailWrapper], mailDefaults(), { env: {} });
  await assert.rejects(unavailable.compose(), { code: "PERMISSION" });
  assert.deepEqual(unavailable.runs, []);
  for (const data of ["null", "[{}]", "not-json"]) {
    const m = mock([gmailWrapper], mailDefaults(), { ctl: async () => data });
    await assert.rejects(m.compose(), { code: "UNVERIFIED" });
    assert.deepEqual(m.runs, []);
  }
  const m = mock([gmailWrapper], mailDefaults());
  await assert.rejects(m.compose(AbortSignal.abort()), { name: "AbortError" });
  assert.deepEqual(m.queries, []);
  const controller = new AbortController();
  m.tick = () => controller.abort();
  await assert.rejects(m.compose(controller.signal), { name: "AbortError" });
  assert.deepEqual(m.runs, [[gmailWrapper, ["mailto:"]]]);
  const failed = mock([gmailWrapper], mailDefaults());
  failed.onLaunch = () => {
    throw Error("private launch details");
  };
  await assert.rejects(
    failed.compose(),
    (e) => e.code === "UNVERIFIED" && !e.message.includes("private"),
  );
  assert.equal(failed.runs.length, 1);
});

test("focus can verify immediately, but only with a fresh check after dispatch", async () => {
  const m = mock([chrome]);
  m.clients = [client()];
  assert.equal((await m.launch("chrome")).verified, true);
  assert.equal(m.pauses, 0);
  assert.deepEqual(m.queries, [
    ["-j", "clients"],
    ["-j", "activewindow"],
    ["dispatch", 'hl.dsp.focus({ window = "address:0xabc" })'],
    ["-j", "activewindow"],
  ]);
  assert.deepEqual(m.runs, []);
});

test("focus rejects mismatches until the exact mapped PID and address agree", async () => {
  const waits = [];
  const m = mock(
    [chrome],
    {},
    {
      pause: async (ms) => {
        waits.push(ms);
        m.active = [
          client("Google-chrome", { address: "0xa" }),
          client("Google-chrome", { hidden: true }),
          client(),
        ][waits.length - 1];
      },
    },
  );
  m.clients = [client()];
  m.active = client("Google-chrome", { pid: 121 });
  m.ignore = true;
  assert.equal((await m.launch("chrome")).verified, true);
  assert.deepEqual(waits, [16, 32, 64]);
  assert.equal(m.dispatches.length, 1);
  assert.deepEqual(m.runs, []);
});

test("slow focus retains all seven attempts and its prior total delay", async () => {
  const waits = [];
  const m = mock([chrome], {}, { pause: async (ms) => waits.push(ms) });
  m.clients = [client()];
  m.ignore = true;
  await assert.rejects(m.launch("chrome"), { code: "UNVERIFIED" });
  assert.equal(m.queries.filter((q) => q[1] === "activewindow").length, 8);
  assert.equal(
    waits.reduce((a, b) => a + b, 0),
    560,
  );
  assert.deepEqual(m.runs, []);
});

test("a fast spawn still verifies the foreground without retrying any launcher", async () => {
  const waits = [];
  const m = mock(
    [chrome],
    {},
    {
      pause: async (ms) => {
        waits.push(ms);
        if (waits.length === 2) m.clients = [(m.active = client())];
      },
    },
  );
  assert.equal((await m.launch("chrome")).verified, true);
  assert.deepEqual(waits, [24, 36]);
  assert.deepEqual(m.runs, [[chrome, []]]);
  assert.deepEqual(m.queries.at(-1), ["-j", "activewindow"]);
});

test("slow launch retains the primary and fallback budgets without extra probes", async () => {
  const times = [];
  let elapsed = 0;
  const m = mock(
    [chrome, "/usr/bin/gio"],
    { [desktop]: entry },
    {
      pause: async (ms) => {
        elapsed += ms;
      },
    },
  );
  m.onLaunch = () => times.push(elapsed);
  await assert.rejects(m.launch("chrome"), { code: "UNVERIFIED" });
  assert.deepEqual(times, [0, 3900]);
  assert.equal(elapsed, 3900 + 1950);
  assert.equal(m.queries.length, 1 + 30 + 15);
  assert.deepEqual(m.dispatches, []);
});

test("canceling during the first focus request prevents any follow-up read or launch", async () => {
  const controller = new AbortController();
  const calls = [];
  const m = mock(
    [chrome],
    {},
    {
      ctl: async (args) => {
        calls.push(args[0] === "dispatch" ? "dispatch" : args[1]);
        if (args[0] !== "dispatch")
          return JSON.stringify(args[1] === "clients" ? [client()] : {});
        controller.abort();
        return "ok";
      },
    },
  );
  await assert.rejects(m.launch("chrome", controller.signal), {
    name: "AbortError",
  });
  assert.deepEqual(calls, ["clients", "activewindow", "dispatch"]);
  assert.deepEqual(m.runs, []);
});
