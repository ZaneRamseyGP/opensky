"use strict";
// The browser remains offline. An isolated process can request *one* fixed
// public help page from the test runner. No user-supplied terms are accepted.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const { chromeHelp, corroborated } = require("../live/research");

async function host() {
  const { lookup } = require("../live/lookup");
  const root = fs.mkdtempSync(path.join(__dirname, ".help-"));
  const answer = path.join(root, "rows.json");
  const manual = path.join(root, "public.json");
  const lab = spawn(
    "timeout",
    [
      "40",
      "tests/hypr/run.sh",
      "/check/with-a11y.sh",
      "/usr/bin/env",
      "OPENSKY_HELP_LAB=yes",
      "node",
      "tests/hypr-recovery.cjs",
      path.basename(root),
    ],
    {
      env: {
        ...process.env,
        OPENSKY_LAB_CHROME: "1",
        OPENSKY_LAB_REASON: "0",
        OPENSKY_LAB_MODELS: "0",
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const closed = new Promise((resolve, reject) => {
    lab.once("close", resolve);
    lab.once("error", reject);
  });
  let count = 0,
    guide = 0;
  try {
    const rl = require("node:readline").createInterface({ input: lab.stdout });
    for await (const line of rl) {
      if (line === "PUBLIC_CHROME_HELP" && !count++) {
        const start = performance.now();
        const results = await lookup(chromeHelp, AbortSignal.timeout(9000));
        console.log(
          "Google Help fetched in",
          Math.round(performance.now() - start),
          "ms",
        );
        for (const a of ["history", "downloads", "bookmarks", "printPreview"])
          assert(corroborated(a, results), a);
        fs.writeFileSync(answer, JSON.stringify(results), {
          mode: 0o600,
          flag: "wx",
        });
      } else if (line === "PUBLIC_OMARCHY_HELP" && !guide++) {
        const start = performance.now();
        const results = await lookup(
          "Omarchy themes",
          AbortSignal.timeout(9000),
        );
        console.log(
          "Official Omarchy guide fetched in",
          Math.round(performance.now() - start),
          "ms",
        );
        assert.equal(results[0]?.url, "https://omarchy.org/manual/themes/");
        fs.writeFileSync(manual, JSON.stringify(results), {
          mode: 0o600,
          flag: "wx",
        });
      } else console.log(line);
    }
    assert.equal(await closed, 0);
    assert.equal(count, 1);
    assert.equal(guide, 1);
  } finally {
    if (lab.exitCode === null) lab.kill();
    if (fs.existsSync(answer)) fs.unlinkSync(answer);
    if (fs.existsSync(manual)) fs.unlinkSync(manual);
    fs.rmdirSync(root);
  }
}

async function lab() {
  assert.equal(process.env.HOME, "/sandbox");
  assert.equal(process.env.XDG_RUNTIME_DIR, "/run/w");
  assert.ok(
    !fs.existsSync("/home") &&
      !fs.existsSync("/run/user") &&
      fs.existsSync("/check/inner.sh"),
  );
  assert.match(process.argv[2], /^\.help-[\w-]{6}$/);
  const { Task } = require("../live/task");
  const signal = AbortSignal.timeout(27000);
  const task = new Task();
  const desktop = task.operator.desktop;
  let count = 0;
  task.operator.research.lookup = async (query, stop) => {
    assert.ok([chromeHelp, "Omarchy themes"].includes(query));
    assert.ok(++count <= 2);
    const file = path.join(
      __dirname,
      process.argv[2],
      query === chromeHelp ? "rows.json" : "public.json",
    );
    console.log(
      query === chromeHelp ? "PUBLIC_CHROME_HELP" : "PUBLIC_OMARCHY_HELP",
    );
    for (let i = 0; i < 1000; i++) {
      if (fs.existsSync(file)) {
        try {
          return JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {}
      }
      await wait(10, undefined, { signal: stop });
    }
    throw Error("No public response");
  };
  fs.writeFileSync(
    "/tmp/start.html",
    "<title>Research fixture</title><p>Only the browser's own shortcut can open History.</p>" +
      '<div style="margin:100px"><input aria-label="Reference" style="font-size:20px;width:460px"><p id="status">Waiting</p></div>' +
      '<script>const input=document.querySelector("input"),s=document.getElementById("status");' +
      'input.oninput=e=>{s.textContent=e.isTrusted&&input.value==="https://omarchy.org/manual/themes/"?"Reference verified":"Incomplete"};' +
      'input.onkeydown=e=>{if(e.key==="Enter")document.title="Unexpected submission"}</script>',
    { flag: "wx" },
  );
  const child = spawn(
    "/opt/google/chrome/chrome",
    [
      "--ozone-platform=wayland",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--force-renderer-accessibility",
      "--password-store=basic",
      "--user-data-dir=/tmp/profile",
      "file:///tmp/start.html",
    ],
    { stdio: "ignore" },
  );
  try {
    for (let i = 0; i < 50; i++) {
      const w = await desktop.query("activewindow", signal);
      if (w.pid === child.pid && w.title.startsWith("Research fixture")) break;
      await wait(80);
    }
    const initial = await desktop.focus(signal);
    assert.equal(initial.pid, child.pid);
    await wait(350);
    const form =
      "Search the web for Omarchy themes then put the source URL into the Reference field";
    const start = performance.now();
    const review = await task.handle(task.route(form), { input: form, signal });
    const previewMs = Math.round(performance.now() - start);
    assert.match(review.text, /https:\/\/omarchy\.org\/manual\/themes\//);
    const approval = review.buttons.find((b) => b.label === "Type once");
    assert(approval);
    const prior = await desktop.snapshot(initial, signal);
    assert.match(prior.content, /Waiting/);
    const approved = task.consume(approval.id);
    assert(!task.consume(approval.id));
    const then = performance.now();
    const filled = await task.handle(approved, { input: "", signal });
    assert.match(filled.text, /Typed in the verified/);
    const current = await desktop.snapshot(initial, signal);
    assert.match(current.content, /Reference verified/);
    console.log(
      "PASS live public guide, return to same tab, review, verified URL, no submission",
      { previewMs, actionMs: Math.round(performance.now() - then) },
    );
    const cases = [
      ["look up how to open history in Chrome and do it", /^History/],
      ["open Chrome downloads", /^(?:Downloads|Download history)/],
      ["show the Chrome bookmark manager", /^Bookmarks/],
    ];
    for (const [input, title] of cases) {
      const stages = [];
      const start = performance.now();
      const route = task.route(input);
      assert.equal(route?.type, "operator");
      const result = await task.handle(route, {
        input,
        signal,
        status: (x) => stages.push(x),
      });
      const actual = await desktop.query("activewindow", signal);
      const time = Math.round(performance.now() - start);
      console.log(
        "HELP FLOW",
        JSON.stringify({
          input,
          stages,
          time,
          text: result.text,
          title: actual.title,
        }),
      );
      assert.equal(actual.pid, child.pid);
      assert.equal(actual.address, initial.address);
      assert.match(actual.title, title);
      assert.match(result.text, /verified the active tab/);
      assert.match(result.checks[0], /support\.google\.com\/chrome/);
    }
    assert.equal(count, 2);
    assert.equal(task.turns.length, 0);
    console.log(
      "PASS research, return to same Chrome window, verify title, reuse evidence.",
    );
  } finally {
    child.kill();
    task.clear();
  }
}
(process.env.OPENSKY_HELP_LAB === "yes" ? lab() : host()).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
