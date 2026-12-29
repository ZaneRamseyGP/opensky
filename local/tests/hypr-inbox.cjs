"use strict";
// A real local Chrome document and its native accessibility tree. Only the
// launch URL and this disposable window's app class stand in for Gmail.
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: sleep } = require("node:timers/promises");
const { mock } = require("node:test");
const { Task } = require("../live/task");
const { createLauncher } = require("../live/launch");
const { snapshot } = require("../live/accessible");
const { browserWindow } = require("../live/browser");
const { url } = require("../live/mail");
const env = process.env;
const withReader =
  env.OPENSKY_INBOX_LAB_QWEN === "1" && env.OPENSKY_LAB_REASON === "1";
const signal = AbortSignal.timeout(withReader ? 80000 : 33000);
let phase = "isolation";
function check(ok, label) {
  if (!ok) throw Error(label);
}
check(
  env.OPENSKY_PRIVATE_LAB === "yes" &&
    env.HOME === "/sandbox" &&
    env.XDG_RUNTIME_DIR === "/run/w" &&
    env.HYPRLAND_INSTANCE_SIGNATURE &&
    env.WAYLAND_DISPLAY !== "wayland-8" &&
    env.DBUS_SESSION_BUS_ADDRESS?.startsWith("unix:path=/tmp/") &&
    __dirname === "/opt/opensky/local/tests" &&
    fs.existsSync("/check/inner.sh") &&
    !fs.existsSync("/home") &&
    !fs.existsSync("/dev/input") &&
    !fs.existsSync("/run/user"),
  "isolation",
);
check(
  fs
    .readFileSync("/proc/net/dev", "utf8")
    .split("\n")
    .slice(2)
    .filter(Boolean)
    .every((line) => /^\s*lo:/.test(line)) &&
    !fs.readFileSync("/proc/net/route", "utf8").trim().split("\n").slice(1)
      .length,
  "network namespace",
);
const task = new Task();
const desk = task.operator.desktop;
const rawQuery = desk.query;
const appClass = "chrome-mail.google.com__mail_-Default";
const chrome = "/opt/google/chrome/chrome";
const file = "file:///tmp/fixture.html";
const template = (
  heading,
  body,
  title = "Search results - FixtureAccount - Gmail",
) => `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${title}</title>
<style>body{margin:65px;font:22px sans-serif}input,button{font:inherit}a{display:block;padding:10px;margin:10px}h1{font-size:24px}</style>
<input aria-label="Search mail" value="INPUT-CANARY"><input type=password aria-label="Protected" value="FIELD-CANARY">
<button>Compose</button><span>Inbox 18</span><h1>${heading}</h1>${body}`;
const rowA =
  '<a href="#local-a" aria-label="Unread, VioletTeam, Ferry schedule, 10:15 AM, PREVIEW-CANARY">VioletTeam — Ferry schedule</a>';
const rowB =
  '<a href="#local-b" aria-label="VioletTeam, Route map, Dec 11, PREVIEW-CANARY">VioletTeam — Route map</a>';
const cases = [
  [
    "from:VioletTeam",
    template(
      "Search results for from:VioletTeam",
      "<p>1–2 of 2</p>" + rowA + rowB,
    ),
  ],
  [
    "from:VioletTeam is:unread",
    template(
      "Search results for from:VioletTeam is:unread",
      "<p>1–1 of 1</p>" + rowA,
    ),
  ],
  [
    "TangerineCloud",
    template(
      "Search results for TangerineCloud",
      "<p>No conversations matched your search.</p>",
    ),
  ],
  [
    "LilacLab",
    template(
      "Sign in",
      "<p>to continue to Gmail</p><p>Email or phone</p>",
      "Welcome - Gmail",
    ),
  ],
  [
    "from:VioletTeam",
    template(
      "Search results for from:VioletTeam",
      "<p>1–1 of 1</p><style>table{width:1050px}td{height:55px}h3{font:21px sans-serif}</style>" +
        '<table role="grid" aria-label="Conversations"><tr tabindex=0 onclick="location.href=\'message.html\'">' +
        "<td><input type=checkbox aria-label=Select></td><td><button>Star</button></td><td>VioletTeam</td>" +
        '<td style="width:530px"><h3>Ferry schedule</h3></td><td>Today</td></tr></table>',
    ).replace(
      "style-src 'unsafe-inline'",
      "style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    ),
  ],
];
let child,
  launches = 0;
async function close(proc = child) {
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = once(proc, "exit");
    proc.kill("SIGTERM");
    await exited;
  }
}
async function openFixture(html) {
  // Match normal browser launches. Closing the old window before creating
  // its successor lets the compositor recycle its address and fail verification.
  const previous = child;
  fs.writeFileSync("/tmp/fixture.html", html);
  const profile = fs.mkdtempSync("/tmp/mail-");
  child = spawn(
    chrome,
    [
      "--ozone-platform=wayland",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--password-store=basic",
      "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--force-renderer-accessibility",
      "--user-data-dir=" + profile,
      "--app=" + file,
    ],
    { stdio: "ignore", shell: false },
  );
  await once(child, "spawn");
  let settled = false;
  const until = performance.now() + 4200;
  while (performance.now() < until) {
    const win = await desk.query("activewindow", signal);
    if (win.pid === child.pid && win.title.includes("Gmail")) {
      const target = browserWindow(win);
      if (target && (await desk.verify(target))) {
        if (!settled) {
          settled = true;
          if (previous) await close(previous);
          await sleep(320, undefined, { signal });
          continue;
        }
        const tree = await snapshot(target, signal);
        if (tree?.controls.some((c) => c.name === "Search mail")) {
          check(
            !/INPUT-CANARY|FIELD-CANARY/.test(tree.content) &&
              !tree.controls.some((c) =>
                /INPUT-CANARY|FIELD-CANARY/.test(c.name),
              ),
            "field privacy",
          );
          return;
        }
      }
    }
    await sleep(55, undefined, { signal });
  }
  throw Error("fixture tree");
}
desk.query = async (key, abort) => {
  const data = await rawQuery(key, abort);
  const identify = (w) =>
    child && w?.pid === child.pid
      ? { ...w, class: appClass, initialClass: appClass }
      : w;
  return key === "clients"
    ? data.map(identify)
    : key === "activewindow"
      ? identify(data)
      : data;
};
desk.launcher = createLauncher({
  userManager: () => false,
  readFile: () => "",
  executable: (file) => file === "/opt/google/chrome/google-chrome",
  run: async (program, args) => {
    const test = cases[launches++];
    check(
      test &&
        program === "/opt/google/chrome/google-chrome" &&
        args.length === 2 &&
        args[0] === "--force-renderer-accessibility" &&
        args[1] === "--app=" + url(test[0]),
      "launch arguments",
    );
    await openFixture(test[1]);
  },
});

// Observe, without substituting responses. No external call is expected.
const calls = [
  mock.method(task.brain.online, "ask"),
  mock.method(task.operator.research, "search"),
  ...(!withReader ? [mock.method(task.brain.models.reason, "ask")] : []),
];
const captures = mock.method(desk, "snapshot");
const logs = [];
const canary = /FIELD-CANARY|INPUT-CANARY|PREVIEW-CANARY|FixtureAccount/i;
const privateText =
  /VioletTeam|Ferry schedule|Route map|TangerineCloud|LilacLab|from:|is:unread|CANARY|FixtureAccount/i;
const status = (message) => logs.push(String(message));
const finish = console.log;
for (const method of ["log", "warn", "error", "debug", "info"]) {
  mock.method(console, method, (...args) => {
    logs.push(require("node:util").format(...args));
  });
}
async function handle(route, input = "", voice = false) {
  check(route?.type === "operator", "native routing");
  const result = await task.handle(route, { input, signal, status, voice });
  check(!canary.test(JSON.stringify(result)), "private field");
  check(
    task.turns.length === 0 && !task.recent && !privateText.test(task.goal),
    "task history",
  );
  check(!privateText.test(logs.join("\n")), "status privacy");
  check(
    calls.every((fn) => fn.mock.callCount() === 0),
    "model or network",
  );
  return result;
}
function send(input, voice = false) {
  return handle(task.route(input, { voice }), input, voice);
}
function button(result, pattern) {
  const b = result.buttons.find((item) => pattern.test(item.label));
  check(b, "expected choice");
  const route = task.consume(b.id);
  check(route && !task.consume(b.id), "single-use choice");
  return handle(route);
}
async function main() {
  phase = "speech review";
  const asked = await send(
    "search my email for messages from VioletTeam",
    true,
  );
  check(asked.paused && launches === 0, "speech approval");
  phase = "two results";
  const result = await button(asked, /Search Gmail/);
  check(
    launches === 1 &&
      !result.paused &&
      result.text.includes("Ferry schedule") &&
      result.text.includes("Route map"),
    "visible rows",
  );
  const first = task.operator.state.mail;
  check(
    first.rows.length === 2 && first.rows[0].box && first.query === cases[0][0],
    "row structure",
  );
  phase = "first result review";
  const review = await button(result, /First result/);
  check(
    review.paused &&
      review.text.includes("Ferry schedule") &&
      review.buttons.some((item) => item.label === "Click once"),
    "read-only review",
  );
  const pending = review.buttons.find((item) => item.label === "Click once").id;
  phase = "refined search";
  const refined = await send("only unread");
  check(!task.consume(pending) && launches === 2, "stale choice");
  check(
    !refined.paused &&
      refined.text.includes("Ferry schedule") &&
      !refined.text.includes("Route map") &&
      task.operator.state.mail.query === cases[1][0],
    "narrowing",
  );
  phase = "wrong foreground";
  await openFixture(template("Inbox", rowB, "Inbox (18) - Gmail"));
  const changed = await button(refined, /Check results/);
  check(
    changed.paused && !privateText.test(changed.text) && launches === 2,
    "wrong foreground",
  );
  phase = "empty";
  const empty = await send("search Gmail for TangerineCloud");
  check(
    /no conversations/i.test(empty.text) &&
      !empty.paused &&
      !task.operator.state.mail.rows.length,
    "no matches",
  );
  phase = "sign in";
  const login = await send("search Gmail for LilacLab");
  check(
    launches === 4 &&
      login.paused &&
      /sign in/i.test(login.text) &&
      !task.operator.state.mail.rows.length,
    "login",
  );
  phase = "combined mail lookup";
  fs.writeFileSync(
    "/tmp/message.html",
    template(
      "Ferry schedule",
      "<button>Back to search results</button><p>VioletTeam</p><p>The ferry to Harbor Island departs on Tuesday at noon. Arrive early.</p><button>Reply</button>",
      "Ferry schedule - FixtureAccount - Gmail",
    ),
  );
  const started = performance.now();
  const choice = await send(
    "Find the latest email from VioletTeam and summarize it",
  );
  const previewMs = Math.round(performance.now() - started);
  check(
    choice.paused &&
      launches === 5 &&
      choice.text.includes("Ferry schedule") &&
      choice.text.includes("mark it as read") &&
      choice.text.includes("locally"),
    "message review",
  );
  phase = "reviewed subject opens message";
  let reads = 0;
  const previous = task.operator.planner.explain;
  const reader = mock.method(
    task.operator.planner,
    "explain",
    async (models, request, abort) => {
      reads++;
      check(
        request.snapshot.content.includes("Harbor Island") &&
          !privateText.test(request.snapshot.title) &&
          !canary.test(JSON.stringify(request)) &&
          !/FixtureAccount|Search mail|Compose|Reply/.test(
            request.snapshot.content,
          ) &&
          request.snapshot.controls.length === 0,
        "filtered message",
      );
      if (withReader) {
        const text = await previous(models, request, abort);
        check(
          /Tuesday/i.test(text) &&
            models.reason.lastUsage?.completion_tokens > 1,
          "local summary",
        );
        return text;
      }
      return "The ferry departs Tuesday at noon.";
    },
  );
  const reviewWait =
    withReader && env.OPENSKY_INBOX_REVIEW === "--review" ? 4500 : 0;
  if (withReader)
    check(
      task.brain.models.reason.running?.jobs.size === 0 &&
        task.brain.models.reason.running.serial === 0,
      "reader idle until approved",
    );
  if (reviewWait) await sleep(reviewWait);
  const startRead = performance.now();
  const summary = await button(choice, /Click once/);
  const readMs = Math.round(performance.now() - startRead);
  check(
    reads === 1 &&
      /Tuesday/i.test(summary.text) &&
      !summary.paused &&
      summary.source === "Gmail · Local",
    "local summary",
  );
  const warm = performance.now();
  const refreshed = await button(summary, /Check message/);
  check(
    reads === 2 && /Tuesday/i.test(refreshed.text) && !refreshed.paused,
    "local summary",
  );
  const warmMs = Math.round(performance.now() - warm);
  reader.mock.restore();
  finish(
    "Verified search → review → native table row → visible thread → local summary",
    JSON.stringify({ withReader, previewMs, reviewWait, readMs, warmMs }),
  );
  phase = "accessibility";
  const attempts = await Promise.allSettled(
    captures.mock.calls.map((c) => c.result),
  );
  // Chrome may finish a layout transition while the accessibility tree is
  // read. Only accept that retry if the operator subsequently verified it.
  check(
    attempts.every(
      (a) =>
        a.status === "fulfilled" ||
        ["READ", "CHANGED"].includes(a.reason?.code),
    ),
    "AT-SPI only",
  );
  const observed = attempts
    .filter((a) => a.status === "fulfilled")
    .map((a) => a.value);
  check(
    observed.length >= 5 && observed.every((view) => view.source === "atspi"),
    "AT-SPI only",
  );
  phase = "history";
  const request = "show task history";
  const route = task.route(request);
  check(route?.type === "history", "history routing");
  const history = await task.handle(route, { input: request, signal, status });
  check(
    !privateText.test(JSON.stringify(history)) &&
      !task.turns.length &&
      calls.every((s) => s.mock.callCount() === 0),
    "history leak",
  );
  task.clear(false);
  check(!task.operator.state.mail && !task.pending.size, "session cleanup");
  check(!privateText.test(logs.join("\n")), "status privacy");
  finish(
    "Isolated Chrome passed Gmail review, visible results, refinement, stale-window rejection, empty results, sign-in and privacy checks.",
    observed.length,
    "AT-SPI reads.",
  );
}
main()
  .catch((error) => {
    const labels = [
      "native routing",
      "private field",
      "task history",
      "status privacy",
      "model or network",
      "single-use choice",
      "expected choice",
      "speech approval",
      "visible rows",
      "row structure",
      "read-only review",
      "stale choice",
      "narrowing",
      "wrong foreground",
      "no matches",
      "login",
      "filtered message",
      "message review",
      "reader idle until approved",
      "local summary",
      "AT-SPI only",
      "history routing",
      "history leak",
      "session cleanup",
    ];
    finish(
      "Inbox fixture failed:",
      phase,
      labels.includes(error.message) ? error.message : "unexpected failure",
      "launch count",
      launches,
      "capture count",
      captures.mock.callCount(),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    mock.restoreAll();
    task.brain.models.stop();
    await close();
  });
