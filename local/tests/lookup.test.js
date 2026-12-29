"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { lookup, isPublic, provider } = require("../live/lookup");
function response(body, type = "application/rss+xml", options = {}) {
  return new Response(body, { headers: { "content-type": type }, ...options });
}
function item(
  url,
  title = "How to pair bluetooth headphones",
  description = "Hold the headphones pairing button.",
) {
  return (
    "<item><title>" +
    title +
    "</title><link>" +
    url +
    "</link><description>" +
    description +
    "</description></item>"
  );
}

test("public terms only, no fetch on blocked input", async (t) => {
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => {
    count++;
    return response("");
  });
  for (const q of [
    "Gmail search operators attachments",
    "Chrome keyboard shortcuts",
    "Omarchy wallpaper",
    "Arch Linux Bluetooth",
    "How do I pair Bluetooth headphones?",
    "Sony WH-1000XM5 pairing instructions",
  ]) {
    assert.equal(isPublic(q), true, q);
  }
  for (const q of [
    undefined,
    null,
    {},
    0,
    "",
    "  search ",
    "a".repeat(141),
    "Open my mail",
    "attachments",
    "send email",
    "My messages",
    "Gmail Jane Doe",
    "Gmail subject invoice",
    "Gmail search from person",
    "Account 9812",
    ["Jane", "example.org"].join("@"),
    "file:///tmp/test/file",
    "report.pdf",
    "~/notes",
    "/etc/hosts",
    "C:\\test",
    "http://example.com",
    "https://localhost",
    "localhost",
    "token 123",
    "serial number",
    "unique id",
    "user ID",
    "customer details",
    "credit card",
    "project\nsecond query",
    "Chrome search\u202ehidden",
    "12345",
    "123 456 789",
    "192.168.0.1",
    "sk-example-123456789",
    "private documents",
    "credentials",
    "stop and stay local",
  ]) {
    assert.equal(isPublic(q), false, String(q));
    assert.equal(provider(q), null);
    await assert.rejects(lookup(q), /Public search/);
  }
  assert.equal(count, 0);
});

test("desktop help templates have fixed public documentation providers", async (t) => {
  const topics = [
    ["Chrome keyboard shortcuts Linux", "chrome/answer/157179"],
    ["Chrome keyboard shortcuts find page", "chrome/answer/157179"],
    ["Gmail search operators attachments", "mail/answer/7190"],
    ["Gmail keyboard shortcuts", "mail/answer/6594"],
    ["Omarchy keyboard shortcuts", "hotkeys"],
    ["Omarchy themes", "themes"],
  ];
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    seen.push(url);
    return response(
      "<title>Documentation</title><article>Public documentation</article>",
      "text/html",
    );
  });
  for (const [query, path] of topics) {
    assert.equal(provider(query), "docs");
    const url = path.includes("/")
      ? "https://support.google.com/" +
        path +
        "?hl=en&co=GENIE.Platform%3DDesktop"
      : "https://omarchy.org/manual/" + path + "/";
    const hits = await lookup(query);
    assert.equal(hits[0]?.url, url);
    assert.equal(seen.at(-1), url);
  }
  assert.equal(seen.length, topics.length);
  assert.equal(provider("How to pair Bluetooth headphones?"), "bing");
});

test("Chrome shortcuts preserve the official Linux table rows without adding missing shortcuts", async (t) => {
  const rows = [
    ["Open the Bookmarks Manager", "Ctrl + Shift + o"],
    ["Open the History page in a new tab", "Ctrl + h"],
    ["Open the Downloads page in a new tab", "Ctrl + j"],
    ["Open the Find Bar to search the current page", "Ctrl + f or F3"],
    ["Open options to print the current page", "Ctrl + p"],
  ];
  const table = (rows) =>
    rows
      .map(
        ([topic, keys]) =>
          "<tr><td>" +
          topic +
          "</td><td><strong>" +
          keys +
          "</strong></td></tr>",
      )
      .join("");
  t.mock.method(globalThis, "fetch", async () =>
    response(
      "<title>Chrome</title><article><h2>Windows &amp; Linux</h2><table>" +
        table(rows) +
        "</table><h2>Mac</h2>" +
        table([[rows[0][0], "Other platform"]]) +
        "</article>",
      "text/html",
    ),
  );
  for (const q of [
    "Chrome keyboard shortcuts Linux",
    "Chrome keyboard shortcuts find page",
    "Chrome keyboard shortcuts Downloads",
  ]) {
    const [entry] = await lookup(q);
    assert.equal(
      entry.excerpt,
      ["Windows & Linux", ...rows.map((r) => r.join(" "))].join("\n"),
    );
  }
  rows.splice(1, 1);
  const [missing] = await lookup("Chrome keyboard shortcuts Linux");
  assert.doesNotMatch(missing.excerpt, /History|Ctrl \+ h/);
});

test("known help topics use only a fixed official page and prefer relevant plain text", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    seen.push([url, opts]);
    return response(
      "<title>Official &amp; helpful</title><article><script>hidden()</script><p>" +
        "Introduction ".repeat(50) +
        "</p><p>Use <code>has:attachment</code> to search</p><a href='https://localhost'>details</a></article>",
      "text/html; charset=UTF-8",
    );
  });
  const [hit] = await lookup("Gmail search operators attachments");
  assert.equal(hit.title, "Official & helpful");
  assert.match(hit.excerpt, /has:attachment/);
  assert.doesNotMatch(hit.excerpt, /hidden|localhost|[<>]/);
  assert.equal(
    hit.url,
    "https://support.google.com/mail/answer/7190?hl=en&co=GENIE.Platform%3DDesktop",
  );
  for (const [q, path] of [
    [
      "Make Chrome the default browser",
      "support.google.com/chrome/answer/95417",
    ],
    ["Omarchy wallpapers", "omarchy.org/manual/backgrounds/"],
    ["Arch Linux Bluetooth", "wiki.archlinux.org/title/Bluetooth"],
  ]) {
    const [entry] = await lookup(q);
    assert.ok(entry.url.startsWith("https://" + path));
  }
  assert.equal(seen.length, 4);
  for (const [url, opts] of seen) {
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.referrerPolicy, "no-referrer");
    assert.equal(opts.cache, "no-store");
    assert.equal(opts.headers, undefined);
    assert.equal(opts.body, undefined);
    assert.ok(!url.includes("q="));
  }
});

test("general search sends only the exact approved query and never retrieves result links", async (t) => {
  const q = "How to pair bluetooth headphones?";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push({ url, opts });
    return response(
      "<rss><channel>" +
        [
          "http://www.example.org",
          "https://localhost",
          "https://127.0.0.1",
          "https://[::1]/",
          "https://printer.local",
          "https://foo:" + "pass@" + "example.org",
          "https://www.example.org/?token=abc",
          "javascript:example",
        ]
          .map((url) => item(url))
          .join("") +
        item(
          "https://www.example.org/no",
          "Unrelated topic",
          "Nothing relevant",
        ) +
        item(
          "https://www.example.org/help",
          "Pair Bluetooth headphones &amp; earbuds",
          "Plain &#65; text \u202e" + "x".repeat(700),
        ) +
        item("https://www.example.org/help") +
        Array.from({ length: 6 }, (_, i) =>
          item("https://docs.example.org/" + i),
        ).join("") +
        "</channel></rss>",
    );
  });
  const hits = await lookup(q);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(q),
  );
  assert.equal(calls[0].opts.credentials, "omit");
  assert.equal(calls[0].opts.redirect, "error");
  assert.equal(hits.length, 4);
  assert.equal(new Set(hits.map((h) => h.url)).size, 4);
  assert.equal(hits[0].title, "Pair Bluetooth headphones & earbuds");
  assert.match(hits[0].excerpt, /Plain A text/);
  assert.ok(
    hits.every(
      (h) =>
        /^https:\/\/(www|docs)\.example\.org\/(help|\d+)$/.test(h.url) &&
        h.excerpt.length <= 400 &&
        !/\u202e/.test(h.excerpt),
    ),
  );
  assert.deepEqual(Object.keys(hits[0]), ["title", "url", "excerpt"]);
});

test("no retries, third-party fallback or fabricated results after failures", async (t) => {
  const cases = [
    () => {
      throw Error("offline");
    },
    () =>
      response(item("https://example.org"), "application/rss+xml", {
        status: 302,
      }),
    () => response(item("https://example.org"), "text/html"),
    () => response(item("https://example.org") + " ".repeat(129000)),
    () => response("No results"),
    () => response("Please verify your browser", "text/html"),
  ];
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => cases[calls++]());
  for (let i = 0; i < cases.length; i++) {
    assert.deepEqual(
      await lookup(i === 5 ? "Gmail search operators" : "bluetooth headphones"),
      [],
    );
    assert.equal(calls, i + 1);
  }
});

test("abort before and during lookup propagates to the caller", async (t) => {
  let calls = 0;
  const abort = new AbortController();
  t.mock.method(
    globalThis,
    "fetch",
    (_, opts) =>
      new Promise((_, reject) => {
        calls++;
        opts.signal.addEventListener(
          "abort",
          () => reject(opts.signal.reason),
          { once: true },
        );
      }),
  );
  const job = lookup("Chrome keyboard shortcuts", abort.signal);
  abort.abort();
  await assert.rejects(job, { name: "AbortError" });
  await assert.rejects(lookup("Chrome keyboard shortcuts", abort.signal), {
    name: "AbortError",
  });
  assert.equal(calls, 1);
});

test("Linux and Omarchy help route by topic, without transmitting the question", async (t) => {
  const { manual, Research } = require("../live/research");
  const manualUrl = "https://omarchy.org/manual/";
  const arch = "https://wiki.archlinux.org/title/";
  const cases = [
    [
      "How do I open apps in Omarchy?",
      "Omarchy app launcher",
      manualUrl + "hotkeys/",
      "Navigating # Hotkey",
    ],
    [
      "Change default browser on Omarchy",
      "Omarchy default browser",
      manualUrl + "browsers/",
      "Making one the default",
    ],
    [
      "Trackpad gestures on Omarchy",
      "Omarchy touchpad gestures",
      manualUrl + "keyboard-mouse-trackpad/",
      "Trackpad gestures",
    ],
    [
      "Omarchy natural scrolling",
      "Omarchy natural scrolling",
      manualUrl + "keyboard-mouse-trackpad/",
      "touchpad = {",
    ],
    [
      "Keyboard layouts on Omarchy",
      "Omarchy keyboard layout",
      manualUrl + "keyboard-mouse-trackpad/",
      "You change all of it",
    ],
    [
      "Keyboard shortcuts for Omarchy",
      "Omarchy keyboard shortcuts",
      manualUrl + "hotkeys/",
      "You can see all the main keyboard",
    ],
    [
      "Omarchy network",
      "Omarchy network",
      manualUrl + "networking/",
      "Networking in Omarchy",
    ],
    [
      "Display scaling on Omarchy",
      "Omarchy monitors",
      manualUrl + "monitors/",
      "Omarchy lets Hyprland pick",
    ],
    [
      "Omarchy audio output",
      "Omarchy audio",
      manualUrl + "the-top-bar/",
      "Audio has a master volume slider",
    ],
    [
      "Linux touchpad gestures",
      "Linux touchpad gestures",
      "https://wayland.freedesktop.org/libinput/doc/latest/gestures.html",
      "libinput supports Pinch",
    ],
    [
      "Linux display scaling",
      "Linux display resolution",
      arch + "Hyprland",
      "Setting screen resolution Hyprland",
    ],
    [
      "Wi-Fi on Linux",
      "Linux Wi-Fi",
      arch + "NetworkManager",
      "List nearby Wi-Fi networks",
    ],
    [
      "Linux audio volume",
      "Linux audio volume",
      arch + "WirePlumber",
      "To raise the volume",
    ],
  ];
  const calls = [];
  let heading;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push(url);
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.redirect, "error");
    const content = "Overview ".repeat(75) + heading + " example";
    const html = url.includes("freedesktop.org")
      ? '<section id="gestures">' + content + "</section>"
      : url.startsWith(arch)
        ? '<div id="mw-content-text">' + content + '</div><div id="catlinks">'
        : "<article>" + content + "</article>";
    return response("<title>Manual</title>" + html, "text/html");
  });
  const r = new Research();
  const signal = new AbortController().signal;
  for (const [ask, q, page, anchor] of cases) {
    heading = anchor;
    assert.equal(manual(ask), q);
    assert.equal(provider(ask), "docs", ask);
    const before = calls.length;
    const [direct] = await lookup(ask, signal);
    const [automatic] = await r.search(q, signal);
    assert.deepEqual(direct, automatic);
    assert.ok(automatic.excerpt.includes(anchor + " example"), ask);
    assert.deepEqual(await r.search(q, signal), [automatic]);
    assert.deepEqual(calls.slice(before), [page, page]);
  }
  const count = calls.length;
  assert.equal(provider("Linux Wi-Fi SSID"), null);
  assert.deepEqual(await r.search("Linux touchpad gestures extra", signal), []);
  assert.equal(calls.length, count);
});
