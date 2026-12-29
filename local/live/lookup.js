"use strict";

// Only the caller's explicitly reviewed public question belongs here. No
// context, browser session, retries, following search results or execution.
const gmailWords = new Set(
  (
    "a an the how do does i can to with in on for by and or is what are " +
    "gmail google search searches searching refine advanced operators operator syntax filters filter rules " +
    "attachments attachment has contains find results labels label create manage keyboard shortcuts shortcut " +
    "help documentation official guide examples date before after unread starred larger smaller size pdf"
  ).split(" "),
);

function isPublic(q) {
  if (
    typeof q !== "string" ||
    q.length < 4 ||
    q.length > 140 ||
    q.trim() !== q ||
    !/^[a-z0-9][a-z0-9 -]*[a-z0-9]\??$/i.test(q)
  )
    return false;
  const text = q.toLowerCase().replace(/\?$/, "").replace(/[- ]+/g, " ");
  if (
    !/[a-z]{3}/.test(text) ||
    /\d{5}|\d.*\d.*\d.*\d.*\d.*\d|\b[a-f0-9]{8,}\b|\w{21}|\b(?=\w*\d)\w{10}/.test(
      text,
    )
  )
    return false;
  if (
    /\b(?:at [a-z0-9]+ dot|names?|employee|person|company|patient|payment|street|avenue|zip code|postal|telephone|ssn|codes? sent|verification|local network|local machine|contract|meeting|calendar|drafts?|sent|unsubscribe|forwarded|photo|resume|cv|friend|colleague|team|coworker|bcc|cc|outlook|data from|copied|from [a-z]+ to [a-z]+)\b/.test(
      text,
    )
  )
    return false;
  if (/\bgmail\b/.test(text))
    return text.split(" ").every((w) => gmailWords.has(w));
  if (
    /\bdownloads\b/.test(text) &&
    !/^(?:google )?chrome (?:keyboard )?shortcuts? (?:linux )?downloads(?: linux)?$/.test(
      text,
    )
  )
    return false;
  return !/\b(?:my|me|mine|our|ours|your|private|personal|confidential|this|these|here|localhost|intranet|offline|stay local|local only|no internet|no web|do not search|do not share|do not send|do not upload|clipboard|screenshots?|transcripts?|chats?|conversations?|inbox|outbox|emails?|e mail|mail\w*|messages?|threads?|attachments?|recipients?|sender|subjects?|contacts?|invoice\w*|passport|address\w*|phone number|social security|medical|health|salary|payroll|bank\w*|credit|debit|payments?|receipts?|clients?|customers?|files?|folders?|documents?|paths?|directories|directory|home|desktop folder|repos?|logs?|hostname|ssid|ip|ids?|identifiers?|serial|uuid|order|ticket|tracking|user\w*|accounts?|login|password\w*|passcode\w*|secrets?|tokens?|credentials?|auth\w*|keys?|api key|pin|otp|session\w*|bearer|ssh|cookies?|https?|www)\b/.test(
    text,
  );
}

// Match the platform and topic in either order. Share fixed automatic query
// names with Research so direct lookups and follow-ups use the same chapter.
const omarchy = "https://omarchy.org/manual/";
const arch = "https://wiki.archlinux.org/title/";
const gestures =
  "https://wayland.freedesktop.org/libinput/doc/latest/gestures.html";
function guide(platform, topic, query, url, anchor) {
  return [
    new RegExp(
      "^(?=.*\\b(?:" + platform + ")\\b).*\\b(?:" + topic + ")\\b",
      "i",
    ),
    query,
    url,
    anchor,
  ];
}
const desktopGuides = [
  guide(
    "omarchy",
    "app(?:lication)? (?:launcher|grid)|launch apps|open apps",
    "Omarchy app launcher",
    omarchy + "hotkeys/",
    "Navigating # Hotkey",
  ),
  guide(
    "omarchy",
    "default (?:web )?browser|browser defaults?",
    "Omarchy default browser",
    omarchy + "browsers/",
    "Making one the default",
  ),
  guide(
    "omarchy",
    "natural scrolling|touchpad scrolling|trackpad scrolling|scroll speed",
    "Omarchy natural scrolling",
    omarchy + "keyboard-mouse-trackpad/",
    "touchpad = {",
  ),
  guide(
    "omarchy",
    "touchpad|trackpad|gestures?|swipes?",
    "Omarchy touchpad gestures",
    omarchy + "keyboard-mouse-trackpad/",
    "Trackpad gestures",
  ),
  guide(
    "omarchy",
    "keyboard shortcuts?|hotkeys?|keybinds?|bindings?|shortcuts?",
    "Omarchy keyboard shortcuts",
    omarchy + "hotkeys/",
    "You can see all the main keyboard",
  ),
  guide(
    "omarchy",
    "keyboard|mouse",
    "Omarchy keyboard layout",
    omarchy + "keyboard-mouse-trackpad/",
    "You change all of it",
  ),
  guide(
    "omarchy",
    "wi[ -]?fi|wireless|network(?:ing)?",
    "Omarchy network",
    omarchy + "networking/",
    "Networking in Omarchy",
  ),
  guide(
    "omarchy",
    "monitors?|screen resolution|resolution|displays?|scaling",
    "Omarchy monitors",
    omarchy + "monitors/",
    "Omarchy lets Hyprland pick",
  ),
  guide(
    "omarchy",
    "audio|sound|volume",
    "Omarchy audio",
    omarchy + "the-top-bar/",
    "Audio has a master volume slider",
  ),
  guide(
    "linux|libinput",
    "touchpad|trackpad|gestures?|swipes?",
    "Linux touchpad gestures",
    gestures,
    "libinput supports Pinch",
  ),
  guide(
    "linux",
    "monitors?|screen resolution|display resolution|displays?|scaling",
    "Linux display resolution",
    arch + "Hyprland",
    "Setting screen resolution Hyprland",
  ),
  guide(
    "linux",
    "wi[ -]?fi|wireless",
    "Linux Wi-Fi",
    arch + "NetworkManager",
    "List nearby Wi-Fi networks",
  ),
  guide(
    "linux",
    "audio|sound|volume",
    "Linux audio volume",
    arch + "WirePlumber",
    "To raise the volume",
  ),
];

// Every route is a literal public page. These queries never need to go to
// a search engine, including when the page cannot be read.
function documentation(q) {
  const choose = (routes) => routes.find(([re]) => re.test(q))?.[1];
  if (/\b(gmail|chrome)\b/.test(q)) {
    const mail = /\bgmail\b/.test(q);
    const id = choose(
      mail
        ? [
            [/shortcuts?|keyboard/, 6594],
            [/labels?/, 118708],
            [/filter|rule/, 6579],
            [/search|operator|attachment|unread|starred|larger|smaller/, 7190],
          ]
        : [
            [/shortcuts?|keyboard|reopen|closed tab/, 157179],
            [/reset/, 3296214],
            [
              /default browser|default web browser|browser default|chrome default/,
              95417,
            ],
            [/cache|history|browsing data/, 2392709],
            [/bookmark/, 188842],
            [/install|download/, 95346],
            [/update/, 95414],
            [/search the web/, 95440],
          ],
    );
    if (id)
      return (
        "https://support.google.com/" +
        (mail ? "mail" : "chrome") +
        "/answer/" +
        id +
        "?hl=en&co=GENIE.Platform%3DDesktop"
      );
    if (mail) return null;
  }
  const guide = desktopGuides.find(([re]) => re.test(q));
  if (guide) return guide[2];
  if (/\bomarchy\b/.test(q)) {
    const slug = choose([
      [/wallpaper|background/, "backgrounds"],
      [/theme/, "themes"],
      [/hotkey|shortcut|keybind/, "hotkeys"],
      [/monitor|display|resolution/, "monitors"],
      [/browser|chromium/, "browsers"],
      [/wi[ -]?fi|network/, "networking"],
      [/update/, "updates"],
      [/workspace|navigation/, "navigation"],
      [/keyboard|mouse|trackpad/, "keyboard-mouse-trackpad"],
      [/snapshot|restore/, "system-snapshots"],
      [/troubleshoot/, "troubleshooting"],
    ]);
    if (slug) return "https://omarchy.org/manual/" + slug + "/";
  }
  if (/\b(arch|archwiki|omarchy)\b/.test(q)) {
    const title = choose([
      [/bluetooth/, "Bluetooth"],
      [/pipewire|audio|sound/, "PipeWire"],
      [/pacman/, "Pacman"],
      [/networkmanager/, "NetworkManager"],
      [/hyprland/, "Hyprland"],
      [/wayland/, "Wayland"],
      [/wifi|wi-fi|wireless/, "Network_configuration/Wireless"],
      [/systemd/, "Systemd"],
    ]);
    if (title) return "https://wiki.archlinux.org/title/" + title;
  }
}

function provider(query) {
  if (!isPublic(query)) return null;
  const url = documentation(query.toLowerCase());
  return url === null ? null : url ? "docs" : "bing";
}

function plain(s) {
  const names = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
  return s
    .replace(/<[^<>]*>/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (_, n) => {
      if (n[0] !== "#") return Object.hasOwn(names, n) ? names[n] : " ";
      const cp = n[1] === "x" ? parseInt(n.slice(2), 16) : Number(n.slice(1));
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
    })
    .replace(/[\p{Cc}\p{Cf}<>]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function terms(q) {
  return [
    ...new Set(
      q
        .split(/[^a-z0-9]+/)
        .filter(
          (w) =>
            w.length >= 3 &&
            !/^(?:how|the|what|where|why|can|for|with|does|are|and|help|official|documentation|guide|use|from|into|make|set)$/.test(
              w,
            ),
        )
        .map((w) => w.replace(/s$/, "")),
    ),
  ];
}
const score = (s, words) =>
  words.filter((w) => s.toLowerCase().includes(w)).length;

// Preserve row boundaries and platform. No keys are inferred or supplied
// locally. Missing cells or changed headings cannot create shortcut evidence.
function chromeRows(body) {
  const section = body
    .split("<h2>Windows &amp; Linux</h2>")[1]
    ?.split("<h2>", 1)[0];
  if (!section) return "";
  const rows = [];
  for (const [row] of section.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      plain(m[1]),
    );
    if (cells.length !== 2 || !cells[1] || cells[1].length > 36) continue;
    if (
      /^Open (?:the (?:History page in a new tab|Downloads page in a new tab|Bookmarks Manager|Find Bar to search the current page)|options to print the current page)$/.test(
        cells[0],
      )
    )
      rows.push(cells.join(" "));
  }
  return rows.length ? "Windows & Linux\n" + rows.join("\n") : "";
}

function article(src, url, words, q) {
  const title = plain(src.match(/<title[^>]*>([^<]+)/i)?.[1] || "").slice(
    0,
    150,
  );
  const body =
    (url === gestures &&
      src.split('<section id="gestures">')[1]?.split("</section>")[0]) ||
    src.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
    src.split('id="mw-content-text"')[1]?.split('id="catlinks"')[0];
  if (!body || !title) return [];
  if (
    url.includes("/chrome/answer/157179?") &&
    words.every((w) =>
      [
        "google",
        "chrome",
        "shortcut",
        "keyboard",
        "linux",
        "history",
        "download",
        "bookmark",
        "manager",
        "print",
        "find",
        "page",
        "on",
        "tab",
        "bar",
      ].includes(w),
    )
  ) {
    const rows = chromeRows(body);
    if (rows && rows.length <= 400) return [{ title, url, excerpt: rows }];
  }
  const text = plain(
    body.replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " "),
  );
  if (!text) return [];
  const topic = words.filter(
    (w) =>
      ![
        "chrome",
        "google",
        "arch",
        "archwiki",
        "linux",
        "omarchy",
        "gmail",
      ].includes(w),
  );
  // Prefer the actual operator or Linux instructions over article intros.
  const target = words.includes("attachment")
    ? "has:attachment"
    : url.includes("/chrome/answer/95417?")
      ? "Linux On your computer"
      : words.includes("unread")
        ? "is:unread"
        : words.includes("starred")
          ? "is:starred"
          : null;
  const heading = desktopGuides.find(
    ([re, , page]) => page === url && re.test(q),
  )?.[3];
  const anchor = heading || target ? text.indexOf(heading || target) : -1;
  let best = 0,
    start = 0;
  for (let i = 0; i < text.length && anchor < 0; i += 100) {
    const value = score(text.slice(i, i + 300), topic);
    if (value > best) {
      start = i;
      best = value;
    }
  }
  if (heading && anchor >= 0) start = anchor;
  else if (anchor >= 0)
    start = Math.max(0, anchor - (target === "has:attachment" ? 180 : 60));
  if (start) start = text.lastIndexOf(" ", start) + 1;
  return [
    {
      title,
      url,
      excerpt:
        (start ? "… " : "") +
        text.slice(start, start + 400) +
        (start + 400 < text.length ? " …" : ""),
    },
  ];
}

// URLs from RSS are citations only. Drop ambiguous, private or tracking links.
function citation(link) {
  try {
    const u = new URL(link);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      link.length > 500 ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) ||
      /(?:^|\.)(?:localhost|local|test|example|invalid|internal|lan|home|arpa|onion|bing\.com|accounts\.google\.com|mail\.google\.com)$/.test(
        u.hostname,
      ) ||
      /(?:token|session|signature|password|auth|redirect|[?&]url=)/i.test(
        u.search,
      )
    )
      return;
    u.hash = "";
    return u.href;
  } catch {
    return;
  }
}
function rss(src, words) {
  const found = new Map();
  for (const [item] of src.matchAll(/<item>[\s\S]*?<\/item>/gi)) {
    const field = (name) =>
      plain(
        item.match(
          new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">", "i"),
        )?.[1] || "",
      );
    const url = citation(field("link")),
      title = field("title").slice(0, 150),
      excerpt = field("description").slice(0, 400);
    if (!url || !title || !excerpt || found.has(url)) continue;
    const rank = score(title + " " + excerpt, words);
    if (rank < Math.max(1, Math.ceil(words.length * 0.5))) continue;
    found.set(url, { title, url, excerpt, rank });
  }
  return [...found.values()]
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 4)
    .map(({ title, url, excerpt }) => ({ title, url, excerpt }));
}

async function lookup(query, signal) {
  signal?.throwIfAborted();
  if (!isPublic(query)) throw new Error("Public search terms required");
  const q = query.toLowerCase();
  const doc = documentation(q);
  if (doc === null) return [];
  const url =
    doc ||
    "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(query);
  const limit = doc ? 2600000 : 128000;
  const timeout = AbortSignal.timeout(6000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const res = await fetch(url, {
      signal: stop,
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    if (
      res.status !== 200 ||
      !res.body ||
      Number(res.headers.get("content-length")) > limit ||
      !(
        doc
          ? /^text\/html\b/i
          : /^(?:application\/(?:rss\+xml|xml)|text\/xml)\b/i
      ).test(res.headers.get("content-type") || "")
    ) {
      await res.body?.cancel();
      return [];
    }
    let length = 0;
    const chunks = [];
    for await (const bytes of res.body) {
      stop.throwIfAborted();
      length += bytes.length;
      if (length > limit) return [];
      chunks.push(bytes);
    }
    stop.throwIfAborted();
    const src = Buffer.concat(chunks, length).toString("utf8");
    return doc ? article(src, url, terms(q), q) : rss(src, terms(q));
  } catch {
    signal?.throwIfAborted();
    return [];
  }
}
module.exports = { lookup, isPublic, provider, desktopGuides };
