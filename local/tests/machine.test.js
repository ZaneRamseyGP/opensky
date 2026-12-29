"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { topics, createMachine } = require("../live/machine");
function fake(options = {}) {
  const state = {
    calls: [],
    workspace: 1,
    theme: "nord",
    volume: [32768, 16384],
    mute: false,
    light: "100",
  };
  const api = createMachine({
    home: "/mock",
    folders: () => [
      "nord",
      "tokyo-night",
      "unsafe;theme",
      "custom",
      "hardware",
    ],
    exists: (path) =>
      path.endsWith("/custom") || path.endsWith("hardware/hardware"),
    ram: () => 64 * 2 ** 30,
    arch: () => "arm64",
    disk: () => ({ blocks: 512, bavail: 123, bsize: 2 ** 30 }),
    readFile: (path) =>
      ({
        model: "Apple MacBook Pro",
        "theme.name": state.theme,
        capacity: "80",
        status: "Charging",
        max_brightness: state.max || "500",
        uevent: state.panel || "",
        brightness: state.light,
      })[path.split("/").pop()] || "",
    pause: async () => {},
    command: async (name, args) => {
      state.calls.push([name, ...args]);
      if (state.fail) throw new Error("secret");
      switch (name) {
        case "xdg-mime":
          return args.at(-1).endsWith("https")
            ? "google-chrome.desktop"
            : "Gmail.desktop";
        case "omarchy-audio-output-sink":
          return state.sink || "alsa_output.test";
        case "pactl":
          assert.equal(args[1], state.sink || "alsa_output.test");
          switch (args[0]) {
            case "get-sink-volume":
              return (
                "Volume: front-left: " +
                state.volume[0] +
                " / 50%, front-right: " +
                state.volume[1] +
                " / 25%"
              );
            case "get-sink-mute":
              return "Mute: " + (state.mute ? "yes" : "no");
            case "set-sink-mute":
              if (!state.ignore) state.mute = args[2] === "1";
              return "";
            case "set-sink-volume":
              if (!state.ignore) state.volume = args.slice(2).map(Number);
              return "";
          }
          break;
        case "hyprctl":
          if (args[0] === "dispatch") {
            if (!state.ignore)
              state.workspace = Number(args[1].match(/workspace = "(\d+)"/)[1]);
            return "ok";
          }
          return JSON.stringify(
            {
              clients: [
                { mapped: true, class: "google-chrome", title: "top secret" },
                { mapped: true, class: "Google-Chrome", title: "private" },
                { mapped: true, class: "chrome-secret.com__private-Default" },
                { mapped: true, class: "SecretApp" },
                { mapped: true, hidden: true, class: "Firefox" },
              ],
              monitors: [
                {
                  width: 3456,
                  height: 2234,
                  scale: 2,
                  refreshRate: 119.9,
                  serial: "secret",
                },
              ],
              activeworkspace: {
                id: state.workspace,
                monitor: state.monitor,
                name: "secret",
              },
              workspaces: [{ id: 3 }, { id: -2, name: "secret" }, { id: 1 }],
            }[args[1]],
          );
        case "brightnessctl":
          if (!state.ignore)
            state.light = args.at(-1).endsWith("%")
              ? String(parseInt(args.at(-1)) * 5)
              : args.at(-1);
          return "";
        case "omarchy-theme-set":
          if (!state.ignore) state.theme = args[0];
          return "";
      }
      throw new Error("unmocked");
    },
    ...options,
  });
  return Object.assign(state, api);
}
test("a verified setting reversal restores exact pre-change values once", async () => {
  for (const [request, field] of [
    ["volume 0%", "volume"],
    ["mute", "mute"],
    ["brightness 60%", "light"],
    ["workspace 3", "workspace"],
  ]) {
    const m = fake();
    m.volume = [32554, 16982];
    m.light = "103";
    const initial = m[field];
    let reverse;
    await m.change(m.parse(request), undefined, (p) => {
      reverse = p;
    });
    assert.notDeepEqual(m[field], initial);
    assert.ok(Object.isFrozen(reverse));
    assert.match(reverse.label, /Undo last change/);
    assert.ok(!JSON.stringify(reverse).includes("alsa_output"));
    await assert.rejects(m.change({ ...reverse }), /Review/);
    await m.change(reverse, undefined, () => assert.fail("No hidden redo"));
    assert.deepEqual(m[field], initial);
    await assert.rejects(m.change(reverse), /Review/);
  }
});
test("reversals reject a manual change or replacement device and skip unsupported baselines", async () => {
  for (const [request, mutate] of [
    ["volume 70%", (m) => m.volume[0]--],
    ["mute", (m) => (m.sink = "usb_output")],
    ["brightness 50%", (m) => (m.panel = "different")],
    ["workspace 3", (m) => (m.workspace = 4)],
  ]) {
    const m = fake();
    let inverse;
    await m.change(m.parse(request), undefined, (p) => {
      inverse = p;
    });
    const before = m.calls.length;
    mutate(m);
    await assert.rejects(m.change(inverse), /changed/);
    assert.ok(
      m.calls
        .slice(before)
        .every(
          ([, cmd]) =>
            !["set-sink-volume", "set-sink-mute", "dispatch", "-d"].includes(
              cmd,
            ),
        ),
    );
  }
  const m = fake();
  const skip = () => assert.fail("should not offer this reversal");
  await m.change(m.parse("volume 50%"), undefined, skip);
  m.volume = [65537, 16000];
  await m.change(m.parse("volume 20%"), undefined, skip);
  m.light = "21";
  await m.change(m.parse("brightness 90%"), undefined, skip);
  await m.change(m.parse("set theme to tokyo night"), undefined, skip);
});
test("All diagnostics return bounded local information with no writes or private window metadata", async () => {
  const m = fake();
  const expected = {
    defaults: /Google Chrome.*Gmail/,
    windows: /Google-chrome × 2, Other × 2/,
    system: /Apple MacBook Pro.*arm64.*64.0.*123.0.*512.0/,
    display: /3456×2234.*120 Hz.*2×.*20%/,
    battery: /80%, charging/,
    audio: /50% \(unmuted\)/,
    theme: /Nord.*Tokyo Night/,
    workspaces: /Active workspace 1.*1, 3/,
  };
  for (const topic of topics) {
    const result = await m.inspect(topic);
    assert.match(result, expected[topic]);
    assert.doesNotMatch(
      result,
      /secret|private|firefox|alsa_output|unsafe|custom|hardware/i,
    );
  }
  assert.ok(
    m.calls.every(
      ([name, verb]) =>
        name === "omarchy-audio-output-sink" ||
        ["get-sink-volume", "get-sink-mute", "query", "-j"].includes(verb),
    ),
  );
  await assert.rejects(m.inspect("wifi"), /Unsupported/);
});
test("Only single bounded proposals are accepted", async () => {
  const m = fake();
  for (const s of [
    "brightness 0",
    "brightness 9%",
    "volume 101",
    "volume -1",
    "brightness 101",
    "mute mic",
    "workspace 11",
    "workspace 0",
    "mute speakers and switch to workspace 1",
    "mute\nunmute",
    "set theme to ../nord",
    "theme hardware",
    "theme custom",
    "theme unsafe;theme",
    "set volume to $(id)",
    "mute; echo foo",
    "set volume to 10.5%",
    "volume 1e2",
    null,
    {},
  ])
    assert.equal(m.parse(s), null, String(s));
  for (const s of [
    "brightness 10%",
    "brightness 100%",
    "volume 0",
    "volume 100 percent",
    "workspace 1",
    "workspace 10",
    "please mute speakers.",
    "unmute the output",
    "set theme to Tokyo Night",
  ])
    assert.ok(m.parse(s), s);
  const valid = m.parse("workspace 3");
  for (const p of [
    { ...valid, value: 4 },
    { ...valid, label: "mute" },
    { ...valid, kind: "constructor" },
    { ...valid, value: '1");exit()' },
    null,
  ])
    await assert.rejects(m.change(p), /Review/);
  assert.deepEqual(m.calls, []);
});
test("Output level preserves balance and mute only changes the resolved output", async () => {
  const m = fake();
  assert.match(await m.change(m.parse("set volume to 75%")), /75%/);
  assert.deepEqual(m.volume, [49152, 24576]);
  assert.match(await m.change(m.parse("mute speakers")), /75% \(muted\)/);
  assert.match(await m.change(m.parse("unmute")), /unmuted/);
  m.sink = "--malformed";
  await assert.rejects(m.change(m.parse("mute")), /Could not verify/);
  assert.deepEqual(m.calls.at(-1), ["omarchy-audio-output-sink"]);
});
test("Only fixed backlight and workspace dispatcher arguments are used", async () => {
  const m = fake();
  assert.match(await m.change(m.parse("set brightness to 50%")), /50%/);
  assert.deepEqual(m.calls[0], [
    "brightnessctl",
    "-d",
    "apple-panel-bl",
    "set",
    "50%",
  ]);
  assert.match(await m.change(m.parse("switch to workspace 3")), /workspace 3/);
  assert.deepEqual(m.calls[2], [
    "hyprctl",
    "dispatch",
    'hl.dsp.focus({ workspace = "3" })',
  ]);
});
test("Theme must be packaged and reversible on this host at approval time", async () => {
  const m = fake();
  const p = m.parse("switch theme to Tokyo Night");
  assert.match(await m.change(p), /Tokyo Night/);
  assert.deepEqual(m.calls, [["omarchy-theme-set", "tokyo-night"]]);
  m.theme = "outside";
  assert.equal(m.parse("theme nord"), null);
  await assert.rejects(m.change(p), /Review/);
  for (const path of [
    "/mock/.config/omarchy/hooks/theme-set.d",
    "/usr/bin/code",
    "/mock/.config/omarchy/themes/tokyo-night",
  ]) {
    const guarded = fake({ exists: (q) => q === path });
    assert.equal(guarded.parse("theme tokyo-night"), null);
  }
});
test("Settings never report success if a command fails to take effect", async () => {
  for (const s of [
    "brightness 60%",
    "workspace 3",
    "mute",
    "volume 70%",
    "theme tokyo-night",
  ]) {
    const m = fake();
    m.ignore = true;
    await assert.rejects(m.change(m.parse(s)), /Could not verify/);
  }
});
test("Abort and failure paths hide technical details and prevent extra work", async () => {
  const m = fake(),
    controller = new AbortController();
  controller.abort();
  await assert.rejects(m.change(m.parse("mute"), controller.signal), {
    name: "AbortError",
  });
  await assert.rejects(m.inspect("windows", controller.signal), {
    name: "AbortError",
  });
  assert.deepEqual(m.calls, []);
  m.fail = true;
  await assert.rejects(m.inspect("audio"), /^Error: Could not read audio\./);
  await assert.rejects(
    m.change(m.parse("mute")),
    /^Error: Could not verify the mute setting\./,
  );
});

test("System reports aggregate AGX metrics with distinct shared and per-client limits", async () => {
  const fixture = {
    model: "Apple MacBook Pro (M1 Max)",
    meminfo: "MemAvailable:    20971520 kB",
    uevent:
      "DRIVER=aurora\nOF_COMPATIBLE_0=apple,agx-t6001\nOF_COMPATIBLE_1=apple,agx-g13c\nOF_COMPATIBLE_2=apple,agx-g13s",
    gpu_memory:
      "user_committed 8589934592\nuser_resident 7516192768\nkernel_resident 34078720\nlimit 45069264814\nclient_limit 33633779712\nrefused 8",
    agx_stats:
      "requested_frequency_hz 388800000\npower_mw 510\nutil1 81\ntemperature_raw 2924\nprivate do-not-show",
  };
  const m = fake({ readFile: (file) => fixture[file.split("/").pop()] || "" });
  const text = await m.inspect("system");
  for (const expected of [
    "20.0 GiB available",
    "AGX G13C GPU (aurora)",
    "7.0 GiB user-resident",
    "8.0 GiB committed",
    "42.0 GiB total limit",
    "31.3 GiB per-client limit",
    "8 refusals (cumulative)",
    "389 MHz requested",
    "0.51 W reported",
  ])
    assert.ok(text.includes(expected), expected);
  assert.doesNotMatch(
    text,
    /private|do-not-show|2924|81%|temperature|MLX|llama/,
  );
  assert.deepEqual(m.calls, []);
});
test("Missing or malformed AGX fields do not become made-up metrics", async () => {
  const fixture = {
    uevent: "DRIVER=asahi\nOF_COMPATIBLE_0=apple,agx-g13c",
    gpu_memory: "user_resident -1\nlimit 0\nclient_limit secret",
    agx_stats: "power_mw private\nrequested_frequency_hz 0",
  };
  const m = fake({ readFile: (file) => fixture[file.split("/").pop()] || "" });
  const text = await m.inspect("system");
  assert.match(text, /Apple AGX G13C GPU \(asahi\)\./);
  assert.doesNotMatch(text, /limit|resident|NaN|MHz|reported|private|secret/);
  fixture.uevent = "DRIVER=unknown\nOF_COMPATIBLE_0=apple,agx-g13c";
  assert.doesNotMatch(await m.inspect("system"), /GPU|AGX/);
});
test("Reports only provided worker handles with no process scans, prompts, arguments or startup", async () => {
  const m = fake();
  const proc = {
    pid: 999123,
    exitCode: null,
    signalCode: null,
    get spawnargs() {
      throw Error("do not read private arguments");
    },
  };
  const models = {
    reason: {
      kind: "reason",
      running: { proc },
      start() {
        throw Error("no starts");
      },
    },
    video: { kind: "video" },
  };
  const report = () => m.inspect("system", null, models);
  const text = await report();
  assert.match(text, /Qwen3\.6-35B-A3B 4-bit \(MLX\) running/);
  assert.match(text, /LFM3-Omni-2B \(llama\.cpp\) idle/);
  assert.doesNotMatch(text, /999123|private|loaded|tokens|active inference/);
  proc.signalCode = "SIGTERM";
  models.video.running = {};
  assert.match(await report(), /MLX\) idle.*llama\.cpp\) starting/);
  assert.deepEqual(m.calls, []);
});
test("Relative intent recognition is pure. Unrelated or compound requests cannot inspect devices", async () => {
  const m = fake({
    readFile: () => {
      throw Error("unexpected read");
    },
  });
  for (const s of [
    undefined,
    null,
    {},
    "open chrome",
    "press volume up",
    "turn the volume down by 0%",
    "increase brightness by 101%",
    "set volume to 37%",
    "turn the volume down to 10%",
    "next workspace and mute",
    "move this window to the next desktop",
    "go right",
    "what is the volume?",
    "increase brightness by -5",
    "increase brightness by 5.0%",
    "please turn up the volume\nthen mute",
    "turn down the volume by 5% and open Chrome",
  ]) {
    assert.equal(m.isRelative(s), false, String(s));
    assert.equal(await m.relative(s), null);
  }
  assert.deepEqual(
    m.parse("Can you please set my volume to 37%?"),
    m.parse("set volume to 37%"),
  );
  assert.equal(m.parse("Can you please set my volume to 37% and mute?"), null);
  assert.deepEqual(m.calls, []);
});
test("Relative volume and brightness proposals show percentage points, await review and apply once", async () => {
  const m = fake();
  const volume = await m.relative("Turn the volume down by 10%");
  assert.ok(Object.isFrozen(volume));
  assert.deepEqual(volume, {
    kind: "volume",
    value: 40,
    label: "Set output volume from 50% to 40%",
  });
  assert.equal(m.calls.length, 3);
  assert.ok(!m.calls.some(([, verb]) => verb?.startsWith("set-")));
  await assert.rejects(m.change({ ...volume }), /Review/);
  await assert.rejects(m.change({ ...volume, value: 33 }), /Review/);
  assert.match(await m.change(volume), /40%/);
  await assert.rejects(m.change(volume), /Review/);
  const light = await m.relative("Can you please increase brightness by 5%?");
  assert.match(light.label, /20% to 25%/);
  assert.equal(m.light, "100");
  assert.match(await m.change(light), /25%/);
  for (const [phrase, value] of [
    ["turn up the volume a little", 45],
    ["raise my volume by 7 percentage points", 47],
    ["lower the output volume", 35],
    ["make the screen a little brighter", 30],
    ["brightness down slightly", 20],
    ["turn the brightness up a little bit", 30],
    ["make my audio quieter", 35],
  ]) {
    assert.ok(m.isRelative(phrase), phrase);
    assert.equal((await m.relative(phrase)).value, value);
  }
});
test("Audio changes reject stale sinks, balance, mute state and even sub-percent differences", async () => {
  for (const update of [
    (m) => (m.sink = "alsa_output.other"),
    (m) => m.volume[1]++,
    (m) => (m.mute = true),
    (m) => m.volume[0]++,
  ]) {
    const m = fake();
    const p = await m.relative("volume up");
    update(m);
    await assert.rejects(m.change(p), /changed/);
    assert.ok(!m.calls.some(([, verb]) => verb?.startsWith("set-")));
  }
});
test("Panel changes reject stale raw brightness, range or device without writing", async () => {
  for (const update of [
    (m) => (m.light = "101"),
    (m) => (m.max = "501"),
    (m) => (m.panel = "other"),
  ]) {
    const m = fake(),
      p = await m.relative("increase my brightness");
    update(m);
    await assert.rejects(m.change(p), /changed/);
    assert.deepEqual(m.calls, []);
  }
});
test("Adjacent numbered workspaces respect monitor identity and never wrap", async () => {
  const m = fake();
  m.workspace = 2;
  m.monitor = "monitor-1";
  const p = await m.relative("Take me to the desktop on the right.");
  assert.deepEqual(p, {
    kind: "workspace",
    value: 3,
    label: "Switch from workspace 2 to workspace 3",
  });
  assert.match(await m.change(p), /workspace 3/);
  assert.equal((await m.relative("go to the previous desktop")).value, 2);
  const previous = await m.relative("workspace left");
  m.monitor = "monitor-2";
  await assert.rejects(m.change(previous), /changed/);
  const next = await m.relative("next workspace");
  m.workspace = 10;
  await assert.rejects(m.change(next), /changed/);
  await assert.rejects(m.relative("next workspace"), /1 to 10/);
  m.workspace = 1;
  await assert.rejects(
    m.relative("switch to the previous workspace"),
    /1 to 10/,
  );
  assert.equal(m.calls.filter(([, verb]) => verb === "dispatch").length, 1);
});
test("Out of range settings, abort and access failures do not write or disclose details", async () => {
  const m = fake();
  await assert.rejects(m.relative("decrease brightness by 15%"), /10% to 100%/);
  await assert.rejects(m.relative("turn down the volume by 60%"), /0% to 100%/);
  await assert.rejects(m.relative("next workspace", AbortSignal.abort()), {
    name: "AbortError",
  });
  m.fail = true;
  await assert.rejects(
    m.relative("volume up"),
    /^Error: Could not check the current volume\./,
  );
  assert.ok(!m.calls.some(([, verb]) => verb?.startsWith("set-")));
});
