"use strict";
// One typed goal that needs a web page and desktop windows together, or an app
// that is not open yet. Each side keeps its own reader, rules, cards and
// checks: a page goes through task-loop.js, a window through
// native-surface.js. This file puts what both show into one numbered list,
// sends each reply to the side its number belongs to, and moves between them.
// Windows can be read from behind. A page is read only while it is in front,
// so its last look is kept, and it is compared again before any input.
const { setTimeout: delay } = require("node:timers/promises");
const { fail, same, browserWindow, protectedTitle } = require("./browser");
const { nativeWindow } = require("./native");
const pagePlan = require("./page-plan");
const { goesTo } = require("./cloud-text");
const front_ = require("./in-front");
const native = require("./native-surface");
const whence = require("./whence");

const loopFile = () => require("./task-loop");
const us = () => loopFile().shared;
const web = () => us().page;
const key = (w) => w.pid + "/" + w.address;
const said = (loop) => [loop.goal, ...loop.notes].join("\n");
const bare = (title) => String(title ?? "").replace(/ [-–] (?:Google Chrome|Chromium)$/, "");
const name = (w) => (pagePlan.clean(bare(w?.title), 60) || "the web page").slice(0, 60);
const stopped = (why) => fail("CHANGED", why ?? "The web page’s window changed, so I stopped before doing anything there.");

const rules =
  native.rules.replace(native.jsonOnly, "").replace("of a task in desktop windows", "of a task that uses a web page and desktop windows together") +
  '\nOne of the windows can be a "web page" in the browser. Its controls are listed with the others and are used by their numbers in the same way. Its list shows it as it was when last seen; it is checked again before anything is done there. "hover" and "drag" do not work on it.\n' +
  '{"do":"scroll","to":"down","w":N} scrolls window N. A web page lists only what is in view, so scroll it before you say something is missing there.\n' +
  '{"do":"tab","n":N} opens a listed browser tab, {"do":"tabs"} lists more of them.\n' +
  '{"do":"launch","n":N} opens an app from "apps", when the goal needs it and none of the windows is that app.\n' +
  '"earlier" holds text from pages and windows seen before in this task. A value may come from any listed window, from text or from "earlier". ' +
  "Take each value from the place the goal names. A change in one window is not made in another, and each one is saved with its own button." +
  native.jsonOnly;

// ---- Which requests need both ----
const webWords =
  /\b(?:web ?(?:page|site)s?|(?:the|this|that|my|a) (?:page|site)|(?:browser|chrome|other|open) tab|browser|online|(?:in|on|from) (?:google )?chrome|(?:from|off) (?:the|this|that|my) (?:[\p{L}\p{N}'’-]+ ){1,3}(?:page|site|tab))\b/iu;
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phrase = (w) => front_.names(w).map((n) => front_.words(n).map(escaped).join("[^\\p{L}\\p{N}]+")).filter(Boolean);
// The page in front is meant when the request says so, or when something is
// carried over to the named window without saying from where.
const pointsHere = (goal, named) =>
  webWords.test(goal) ||
  /\b(?:this|here|these|those|on (?:the |my )?screen|looking at)\b/i.test(goal) ||
  named.some((w) => phrase(w).some((n) => new RegExp("\\b(?:copy|transfer|carry|bring|move)\\b.* (?:in)?to (?:the |my )?" + n + "(?![\\p{L}\\p{N}])", "iu").test(goal)));
// Apps from the fixed launcher list that work as ordinary windows. No
// terminal, browser, mail or settings.
const fixed = [
  ["calculator", /\bcalculator\b/i, /calc/i],
  ["editor", /\b(?:text editor|notepad|textedit)\b/i, /edit|omawrite|mousepad|kate|^plain$/i],
  ["files", /\b(?:file manager|files app|(?:open|launch|start) (?:the )?files)\b/i, /nautilus|files|thunar|dolphin|nemo/i],
  ["notes", /\bobsidian\b/i, /obsidian/i],
];
const opening = "(?:open|launch|start|bring up|use|with|in|into|using)(?: up)?(?: the| my)?";
// What the request asks for by name and is not open. The person's own words
// have to say it. Nothing is opened from here.
function wanted(goal, windows, { catalog = require("./catalog") } = {}) {
  const open = (test) => windows.some((w) => test.test(w.class ?? "") || test.test(w.title ?? ""));
  const list = fixed
    .filter(([, words, own]) => words.test(goal) && new RegExp("\\b" + opening + " (?:" + words.source.replace(/\\b/g, "") + ")", "i").test(goal) && !open(own))
    .map(([id, words]) => ({ id, name: words.exec(goal)[0].replace(/^(?:open|launch|start) (?:the )?/i, "").replace(/^\w/, (c) => c.toUpperCase()) }));
  let names = [];
  try {
    names = catalog.names();
  } catch {}
  for (const n of names) {
    if (list.length >= 6 || n.length < 4) continue;
    if (!new RegExp("\\b" + opening + " " + escaped(n) + "(?![\\p{L}\\p{N}])", "iu").test(goal)) continue;
    if (open(new RegExp(escaped(n), "i"))) continue;
    const entry = catalog.lookup(n);
    if (entry && !list.some((a) => a.name.toLowerCase() === n.toLowerCase())) list.push({ entry, name: n });
  }
  return list;
}
const routes = new Set([undefined, "reason", "app", "lookup", "appinfo", "compose", "proposal"]);
const kinds = new Set(["interact", "native", "plan", "chain", "index", "goal"]);
// Guesses from the first words alone, such as "look up". Only a request that
// points at the open page is taken from them.
const guesses = new Set(["publicClarify", "webSearch", "readPage", "sensitive"]);
const thisPage = /\b(?:this|that|the) (?:open )?(?:web ?)?(?:page|site|form)\b/i;
// "Look it up in X, then fill in Y" starts with a question and still is work.
const job = (input) =>
  [input, ...input.split(/(?:[,;.]|\band\b|\bthen\b)\s+(?:(?:and|then) )*/i)].some((part) => {
    const found = front_.task(part);
    return !!found && !found.opening;
  });
// Returns a route when a typed request needs a page and a window, or an app
// that has to be opened first. Everything else goes where it always went.
function route(operator, input, usual, options) {
  if (!operator.acrossTask || !operator.sharesText?.()) return;
  const intent = usual?.type === "operator" && !usual.intent?.loop ? usual.intent?.kind : undefined;
  if (!(routes.has(usual?.type) || kinds.has(intent) || (guesses.has(intent) && thisPage.test(input)))) return;
  // Files in the Work folder have their own checked way.
  if (/\bwork\//i.test(input) || !job(input)) return;
  const seen = operator.look?.(input);
  if (!seen) return;
  const { front, named = [], browsers = [], hinted = [], all = [] } = seen;
  const apps = wanted(input, all, options);
  const page = front?.browser && front.chrome && !front.app ? front : null;
  const reads = operator.shares?.() === true;
  let to = null;
  if (page && reads) {
    const one = hinted.filter((w) => native.refers(input, w));
    if (named.length ? pointsHere(input, named) || front_.mentioned(input, page) === 2 || native.refers(input, page) : one.length === 1 && !native.talks.test(one[0].class + " " + one[0].title)) to = page;
    else if (apps.length && (webWords.test(input) || /\b(?:this|here|these|those|copy)\b/i.test(input) || front_.mentioned(input, page) === 2)) to = page;
  } else if (reads && (front || named.length)) {
    const hits = browsers.filter((w) => front_.mentioned(input, w) === 2);
    const only = hits.length === 1 ? hits[0] : !hits.length && browsers.length === 1 && webWords.test(input) ? browsers[0] : null;
    if (only && (!only.app && only.chrome)) to = only;
  }
  if (!to && !apps.length) return;
  return operator.acrossTask(input, { page: to, apps }) ?? undefined;
}
// "page" is the browser window as it was seen, or null.
const begun = ({ page = null, apps = [] } = {}) => ({ page, apps, seen: null, trust: page && native.titled(page) });
// The page changed through a step of this task, so its new title is no
// surprise. Titles can follow a moment after the page.
const ours = (loop) => {
  if (loop?.across) loop.across.ours = performance.now() + 1500;
};

// ---- One look at everything ----
const top = (clients) =>
  clients.filter((c) => c.mapped === true && !c.hidden && c.pid !== process.pid).sort((a, b) => a.focusHistoryID - b.focusHistoryID)[0];
async function begin(h, loop) {
  if (!loop.desk) {
    loop.desk = h.desk?.();
    if (!loop.desk) return { halt: "I can’t work in desktop windows here." };
    loop.desk.kit.reader.start?.();
    loop.desk.kit.reader.numbers = us().byAmount(loop);
    if (!loop.session && scope(h, loop)) h.cloud.prepare(rules);
  }
  // Opening an app is no reason to read whatever window is in front.
  loop.desk.aside = !loop.across.page && loop.across.apps.length > 0 && !/\b(?:this|here|these|those)\b/i.test(loop.goal);
  loop.desk.guests = new Set(loop.across.page ? [key(loop.across.page)] : []);
  if (loop.across.page) h.fields.warm();
  return {};
}
// Brings the page's own window forward. Only from Opensky's bar or from a
// window of this task, and only the very one that belongs to it.
async function front(h, loop, target) {
  const { desk } = loop;
  const { signal } = h;
  if (!loop.across.page || key(loop.across.page) !== key(target)) stopped();
  const clients = await desk.desktop.query("clients", signal);
  const now = browserWindow(clients.find((c) => key(c) === key(target)) ?? {});
  if (!now || now.app || !now.chrome || protectedTitle(now.title) || !same(target, now, false) || !(await h.desktop.verify(now))) stopped();
  const active = clients.find((c) => c.focusHistoryID === 0);
  if (active && key(active) !== key(now)) {
    const mine = active.pid === process.pid;
    if (!mine && !desk.places.some((p) => key(p) === key(active))) stopped("Another window came to the front, so I stopped.");
    if (!mine) await desk.kit.hands.still(signal);
    const sent = await desk.desktop.exec("/usr/bin/hyprctl", ["dispatch", 'hl.dsp.focus({ window = "address:' + now.address + '" })'], signal);
    if (sent !== "ok") stopped();
    if (!mine) {
      desk.kit.hands.at = null;
      await desk.kit.hands.own(signal);
    }
  }
  for (let i = 0; ; i++)
    try {
      return await h.desktop.check(now, signal, false);
    } catch (e) {
      if (e.code !== "CHANGED" || i >= 8) throw e;
      await delay(25, undefined, { signal });
    }
}
// The operator's own focus() for an approved page step of such a task.
async function focus(loop, h, expected) {
  if (!loop?.across?.page || !loop.desk || !expected?.browser || key(expected) !== key(loop.across.page)) return;
  return front(h, loop, expected);
}
const none = (target) => ({ native: true, windows: [], controls: [], lists: [], lines: [], notices: [], tabs: [], target, raw: null, shape: "", state: "" });
// What a page shows on its links and headings can be a value as well.
function remember(loop, page) {
  for (const f of loop.fields) if (f.pid === undefined) f.web = true;
  for (const c of page.controls)
    if (["link", "row", "table-row"].includes(c.role)) {
      keep(loop, c.name, page.kind);
      whence.note(loop, c.name, name(page.target));
      loop.sight?.page?.[0]?.lines.push(c.name);
    }
}
function keep(loop, l, kind) {
  if (loop.lines.has(l) || loop.lines.size >= 400) return;
  loop.lines.add(l);
  loop.kinds.set(l, kind);
}
async function observe(h, loop) {
  const { desk, across: a } = loop;
  const { signal } = h;
  // A long task reads many lines. The oldest ones that are gone make room.
  if (loop.lines.size > 180) {
    const now = new Set(loop.across.view?.lines ?? []);
    for (const l of [...loop.lines].filter((l) => !now.has(l)).slice(0, loop.lines.size - 120)) loop.lines.delete(l);
  }
  const clients = await desk.desktop.query("clients", signal);
  h.alive();
  let open = a.page && browserWindow(clients.find((c) => key(c) === key(a.page)) ?? {});
  if (a.page && !open) {
    a.page = a.seen = null;
    desk.guests = new Set();
    loop.note = (loop.note + " The browser window of this task was closed.").trim();
  }
  const over = top(clients);
  const live = !!open && !!over && key(over) === key(open);
  let target;
  // Another page than the one the person meant or agreed to, such as another
  // tab. Nothing of it is read before the person says so.
  if (live && native.titled(open) !== a.trust && !(performance.now() < a.ours)) return { card: anotherPage(h, loop, open) };
  if (live) {
    a.trust = native.titled(open);
    target = await front(h, loop, open);
    a.closed = !h.regular(target);
    if (a.closed) {
      a.page = target;
      a.seen = null;
      open = null;
    }
  }
  const [win, page] = await Promise.all([native.observe(h, loop), live && open ? web().observe(h, loop, target) : null]);
  // A page of a kind that is never sent has no name for the model either.
  if (!live && open && protectedTitle(open.title)) a.closed = true;
  if (page) {
    a.page = page.target ?? target;
    a.closed = !!page.halt;
    a.seen = page.halt ? null : page;
    if (!page.halt) remember(loop, page);
  }
  if (a.closed) a.seen = null;
  // Without a page there has to be a window, unless an app is to be opened.
  if (win.halt && !a.page && !a.apps.length) return win;
  if (win.halt && page?.halt) return page;
  const view = compose(win.halt ? null : win, a.seen && { ...a.seen, live: live && !!page }, loop, h);
  a.view = view;
  return view;
}
function compose(win, page, loop, h) {
  const a = loop.across;
  const w = win ?? none(a.page ?? page?.target);
  const shut = !!page && (page.shut ?? !loopFile().pageScope(h.cloud, page.page, said(loop)));
  const theirs = page && !shut ? page.controls : [];
  return {
    native: true,
    across: true,
    win: { ...w, ...(a.page && { alsoRead: page && !shut ? [name(page.target)] : [] }) },
    page: page && { ...page, shut },
    apps: a.apps,
    known: a.page,
    closed: !!a.page && (!!a.closed || shut),
    target: page?.live ? page.target : w.target,
    windows: w.windows,
    lists: w.lists,
    controls: [...w.controls, ...theirs],
    lines: [...w.lines, ...(shut ? [] : page?.lines ?? [])],
    notices: [...w.notices, ...(shut ? [] : page?.notices ?? [])],
    tabs: page?.tabs ?? [],
    kind: w.kind,
    state: w.state + "|" + (page?.state ?? "") + "|" + !!page?.live,
    shape: JSON.stringify([w.shape, page?.shape ?? "", !!page?.live]),
  };
}

// ---- What the model sees ----
function payload(loop, view, picture) {
  const at = view.windows.length + 1;
  const own = native.payload(loop, view.win, "");
  const { page } = view;
  const live = !!page?.live;
  if (live) for (const w of own.windows) delete w.front;
  const windows = own.windows;
  const controls = own.controls;
  let tabs;
  if (view.known && (!page || page.shut)) windows.push({ n: at, "web page": true, ...(view.closed ? { private: true } : { title: name(view.known), note: "not read yet, open it to see it" }) });
  else if (page) {
    const theirs = web().payload(loop, page, "");
    windows.push({
      n: at,
      title: theirs.page,
      "web page": true,
      ...(live ? { front: true } : { note: "as it was when last seen" }),
      ...(page.snap?.popup && { "pop-up": pagePlan.clean(page.snap.popup.name ?? "", 100) || true }),
      text: page.lines,
      ...(page.notices.length && { notices: page.notices }),
    });
    for (const { n, now, ...c } of theirs.controls) {
      const control = page.controls[n - 1];
      const f = loop.fields.findLast((x) => x.web && !x.stale && (!x.left || x.kept) && x.page === page.target.title && us().sameSpot(x, control));
      controls.push({ n: n + view.win.controls.length, w: at, ...c, ...(now && { shows: now }), ...(f && !f.here && !f.clear && { [f.kept ? "already saved with" : "filled with"]: (f.add ? "what it held, then " : "") + f.value }) });
    }
    if (live) tabs = theirs.tabs;
  }
  const out = {
    ...own,
    finished: loop.finished.map((f) => (loop.hidden.has(f) ? "a step on a private page" : f)),
    windows,
    controls,
    ...(tabs?.length && { tabs }),
    ...(view.apps.length && { apps: view.apps.map((a, i) => ({ n: i + 1, name: a.name })) }),
    ...(picture && { picture }),
  };
  // One question has a fixed size. Text goes before controls do.
  for (const most of [40, 20, 8]) {
    if (JSON.stringify(out).length < 21000) break;
    for (const w of out.windows) if (w.text?.length > most) w.text = [...w.text.slice(0, most), "(more text left out)"];
    for (const l of out.lists ?? []) if (l.rows.length > most) l.rows = l.rows.slice(0, most);
  }
  return out;
}

// ---- Replies ----
const flat = (o, keys) => !!o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).sort().join() === keys;
const bad = (text) => ({ bad: text });
const whole = Number.isSafeInteger;
function decide(r, loop, view) {
  const at = view.windows.length + 1;
  const count = view.win.controls.length;
  const { page } = view;
  const there = !!view.known; // The page has a number of its own.
  if (there && view.closed && (["tab", "tabs"].includes(r?.do) || (r?.do === "open" && r.n === at) || (r?.do === "scroll" && r.w === at)))
    return bad("That web page is private. Its text is never shown to you. Use another window, or ask.");
  if (flat(r, "do,n") && r.do === "launch") {
    const app = whole(r.n) && view.apps[r.n - 1];
    return app ? { do: "launch", app, on: "own" } : bad("Use the number of a listed app.");
  }
  if (flat(r, "do,n") && r.do === "open" && there && r.n === at)
    return page?.live ? bad("The web page is already in front.") : { do: "front", on: "own" };
  if (flat(r, "do") && r.do === "tabs")
    return !there ? bad("No web page belongs to this task.") : page?.live ? { do: "tabs" } : { do: "front", on: "own", tabs: true };
  if (flat(r, "do,n") && r.do === "tab") {
    if (!there) return bad("No web page belongs to this task.");
    if (!page?.live) return { do: "front", on: "own", tabs: true };
    const step = loopFile().decide(JSON.stringify(r), loop, page);
    return step.bad ? step : { ...step, on: "page" };
  }
  if (r?.do === "scroll" && ["up", "down"].includes(r.to) && (flat(r, "do,to") || flat(r, "do,to,w"))) {
    const n = r.w ?? (page?.live || !view.windows.length ? at : view.win.target?.address && view.windows.find((w) => w.address === view.win.target.address)?.n);
    if (there && n === at) return !page || page.shut ? { do: "front", on: "own" } : { do: "scroll", to: r.to, on: "page" };
    const w = view.windows[n - 1];
    if (!w || w.shut) return bad("Use the number of a listed window.");
    if (!w.scrolls.includes(r.to)) return bad("“" + w.title.slice(0, 60) + "” does not scroll " + r.to + ". " + (there ? 'Name the window with "w".' : "Use a listed control, or ask."));
    return { do: "scroll", to: r.to, on: "win", window: w };
  }
  const onPage = (n) => whole(n) && n > count;
  // Fields of the page and of windows never share a card. The rest waits.
  if (r?.do === "fill" && Array.isArray(r.fields) && r.fields.length && page) {
    const first = onPage(r.fields[0]?.n);
    const now = r.fields.filter((f) => onPage(f?.n) === first);
    const rest = r.fields.filter((f) => !now.includes(f));
    const step = one({ ...r, fields: now }, loop, view, first);
    if (step.do === "fill" && rest.length && rest.length <= 12) {
      const later = one({ ...r, fields: structuredClone(rest) }, loop, view, !first);
      if (later.do === "fill") step.later = later.fields.map((f, i) => ({ on: first ? "win" : "page", control: f.control, raw: rest[i] }));
    }
    return step;
  }
  return one(r, loop, view, onPage(r?.n));
}
function one(r, loop, view, onPage) {
  const { page, win } = view;
  if (!onPage) {
    const { decide } = loopFile();
    // Behind the web page every window can be brought forward.
    const step = decide(JSON.stringify(r), loop, r?.do === "open" && page?.live ? { ...win, target: page.target } : win);
    return step.bad || !["fill", "click", "drag", "hover", "open", "scroll"].includes(step.do) ? step : { ...step, on: "win" };
  }
  if (!page || page.shut) return bad("Use a listed number.");
  if (["hover", "drag"].includes(r.do)) return bad("That does not work on a web page. Press or fill a listed control.");
  const count = win.controls.length;
  const mine = structuredClone(r);
  if (whole(mine.n)) mine.n -= count;
  for (const f of mine.fields ?? [])
    if (f && whole(f.n)) f.n -= count;
  const step = loopFile().decide(JSON.stringify(mine), loop, page);
  return step.bad || !["fill", "click"].includes(step.do) ? step : { ...step, on: "page" };
}
// What is left of a reply that filled in both sides. It is judged again as
// things are now, and gets its own card.
function next(loop, view) {
  loop.wanted = undefined;
  loop.loose = true;
  const { later } = loop;
  loop.later = null;
  if (!later) return;
  const fields = later.map(({ on, control, raw }) => {
    const all = on === "page" ? (view.page?.shut ? [] : view.page?.controls ?? []) : view.win.controls;
    const hits = all.filter((c) => c.role === control.role && c.name === control.name && (c.row ?? "") === (control.row ?? "") && c.address === control.address);
    const c = hits.find((x) => x.id !== undefined && x.id === control.id) ?? (hits.length === 1 ? hits[0] : null);
    return c && { ...raw, n: all.indexOf(c) + 1 + (on === "page" ? view.win.controls.length : 0) };
  });
  if (fields.some((f) => !f)) return;
  const step = decide({ do: "fill", fields }, loop, view);
  return step.bad || step.do !== "fill" ? undefined : step;
}

// The same step again is mostly a slip of the model. It hears that once. The
// person still sees a card if it insists.
function twice(loop, view, step) {
  const onPage = step.on === "page";
  const side = view.across ? (onPage ? view.page : view.win) : view;
  const list = step.fields;
  const there = (f) => (onPage ? side.target.title : f.control.address);
  if (list.every((f) => !f.add && us().filled(loop, there(f), f.control, f.value)))
    return "Those fields already hold exactly these values. Take the next step of the goal, or reply done.";
  const at = loop.finished.length;
  if (loop.twice?.at === at && loop.twice.times > 1) return;
  const words = (f) => (onPage ? "" : native.entry({ page: there(f), role: f.control.role, name: f.control.name, value: f.value, title: native.title(f.control.target) }, native.recordOf(side, there(f))));
  const hits = list.map((f) =>
    loop.fields.filter((x) => x.kept && x.page === there(f) && x.role === f.control.role && x.name === f.control.name && x.value === f.value && native.sameRow(x.row, f.control.row) && (onPage || !x.entry || x.entry === words(f))).map((x) => x.saved),
  );
  if (!hits[0].some((n) => n !== undefined && hits.every((h) => h.includes(n)))) return;
  loop.twice = { at, times: loop.twice?.at === at ? 2 : 1 };
  return "You entered exactly these values here before and they were saved, even if a field looks empty now. Do not enter them again unless the goal wants the same entry twice. Take the next step that is not in \"finished\", or reply done.";
}

// ---- Doing one step ----
const outline = { kind: "window", across: true };
function card(h, loop, target, more, text, label) {
  return h.review({ ...outline, target, step: { loop }, ...more }, text, label, { kind: "goal", loop });
}
const toFront = (h, loop, reading) =>
  card(
    h, loop, loop.across.page, { do: "front" },
    name(loop.across.page) + "\nBring this web page forward" + (reading ? " and read it?\n\nYour request needs it. What it shows then goes to " + goesTo(h.cloud) + " for this request." : "?"),
    "Bring forward",
  );
function anotherPage(h, loop, now) {
  loop.across.page = now;
  loop.across.seen = null;
  return card(
    h, loop, now, { do: "front" },
    name(now) + "\nRead this page?\n\nThe browser shows another page than before. If you agree, what it shows goes to " + goesTo(h.cloud) + " for this request.",
    "Read this page",
  );
}
async function take(h, loop, view, step) {
  if (step.do === "launch")
    return card(h, loop, view.target ?? null, { do: "launch", app: step.app }, "Open “" + step.app.name + "”?\n\nYour request asks for this app. " + "What it shows then goes to " + goesTo(h.cloud) + " for this request.", "Open once");
  if (step.do === "front") {
    if (step.tabs) loop.allTabs = true;
    const other = await native.renamed(h, loop, loop.across.page);
    if (other) return anotherPage(h, loop, other);
    return toFront(h, loop, !view.page);
  }
  loop.later = step.later ?? null;
  if (step.on === "win") {
    const target = step.window ? view.win.windows.find((w) => w.address === step.window.address) : view.win.target;
    const own = { ...view.win, target: target ?? view.win.target };
    if (step.do === "fill") return native.review(h, loop, own, step.fields);
    if (step.do === "click") return native.press(h, loop, own, step);
    return native.moves[step.do](h, loop, own, step);
  }
  const { page } = view;
  const own = loop.told ? h : telling(h, loop, view);
  if (step.do === "fill") return web().review(own, loop, page, step.fields);
  if (step.do === "click") return web().press(own, loop, page, step);
  if (step.do === "tab")
    return h.run({ kind: "tabSwitch", label: step.tab.name, rest: [{ kind: "goal", loop, did: "opened the tab “" + pagePlan.clean(step.tab.name, 80) + "”" }] }, page.target);
  const way = page.state + step.to;
  if (loop.scrolled === way) {
    if (loop.finished.at(-1) === "scrolled " + step.to) loop.finished.pop();
    loop.note = "The web page does not scroll further " + step.to + ". Use a listed control, another window, or ask.";
    return;
  }
  loop.scrolled = way;
  if (++loop.scrolls > 12) return h.needsYou((us().summary(loop) + " I looked through several screens and didn’t find it. Which part of the page is it in?").trim(), loop);
  return h.scroll(step.to === "down" ? "pageDown" : "pageUp", loop, page.target, page.snap);
}
// The first card says everything that is read for the request.
function telling(h, loop, view) {
  const list = [...view.windows.filter((w) => !w.shut).map((w) => w.title), ...(view.page ? [name(view.page.target)] : [])];
  if (list.length < 2) return h;
  const text = "For this request I read " + us().list(list.map((t) => "“" + us().shown(String(t).slice(0, 60)) + "”")) + ".";
  loop.told = true;
  return Object.create(h, {
    review: { value: (a, words, ...rest) => h.review(a, words + "\n\n" + text, ...rest) },
    prepare: { value: (step, ...rest) => h.prepare({ ...step, why: [step.why, text].filter(Boolean).join("\n\n") }, ...rest) },
  });
}
async function uncover(h, loop, view, step) {
  if (step.on === "win") {
    const now = await native.uncover(h, loop, view.win, step);
    return now && now !== step && !now.halt ? { ...now, on: "win" } : now;
  }
  // Behind other windows nothing can be asked about it. The checks right
  // before the input still stop at anything that lies over the control.
  if (step.on !== "page" || !view.page.live) return step;
  const now = await web().uncover(h, loop, view.page, step);
  return now && now !== step && !now.halt ? { ...now, on: "page" } : now;
}
// Runs one approved step that belongs to neither side.
async function act(h, a) {
  const { loop } = a.step;
  loop.steps = 0;
  if (a.do === "page") {
    // Its title is looked up below, before anything of it is read.
    // The person said that the page in front belongs to the request as well.
    loop.across = begun({ page: a.target });
    loop.session?.close();
    loop.session = null;
    loop.wanted = undefined;
    loop.loose = true;
  }
  const start = await begin(h, loop);
  if (start.halt) return h.needsYou(start.halt, loop);
  await loop.desk.kit.hands.begin(h.signal);
  if (["front", "page", "admit"].includes(a.do)) {
    const now = await native.renamed(h, loop, a.do === "admit" ? a.window : a.target);
    if (now) return a.do === "admit" ? admits(h, loop, now) : anotherPage(h, loop, now);
  }
  if (a.do === "front" || a.do === "page") {
    loop.across.trust = native.titled(a.target);
    await front(h, loop, a.target);
  } else if (a.do === "admit") {
    loop.desk.admit(a.window);
    loop.note = "The person added the window “" + native.title(a.window) + "” to this task.";
  } else if (a.do === "launch") {
    const failed = await launch(h, loop, a.app);
    if (failed) return h.needsYou((us().summary(loop) + " " + failed).trim(), loop);
  }
  return loopFile().work(h, loop);
}
async function launch(h, loop, app) {
  const { desk, across } = loop;
  across.apps = across.apps.filter((x) => x !== app);
  h.report("Opening “" + app.name + "”…");
  h.acted();
  try {
    if (app.entry) await require("./catalog").open(app.entry, h.signal);
    else await h.desktop.launcher.launch(app.id, h.signal);
  } catch {
    h.signal.throwIfAborted();
    return "I couldn’t open “" + app.name + "”, or couldn’t see its window. Open it yourself, then choose Continue.";
  }
  h.alive();
  const w = nativeWindow(await desk.desktop.query("activewindow", h.signal));
  // The very app that was asked for, not whatever else came up meanwhile.
  const own = app.entry ? app.entry.classes?.includes(w?.class.toLowerCase()) : fixed.find(([id]) => id === app.id)?.[2].test(w?.class ?? "");
  if (w && !own) {
    across.apps = [...across.apps, app];
    return "I opened “" + app.name + "”, but another window is in front, so I stopped. Choose Continue to try again.";
  }
  if (!w || !(await desk.desktop.verify(w))) return "I opened “" + app.name + "”, but I leave that kind of window to you.";
  desk.admit(w);
  desk.acted = true;
  loop.record("opened the app “" + app.name + "”", "text");
  loop.note = "“" + app.name + "” is open now.";
}
// Something the request seems to need and that is not read yet. Each one is
// offered on a card of its own, before the model is asked anything.
function also(h, loop, view, asked = false) {
  const { desk, across: a } = loop;
  if (a.page && !view.page && !view.closed && !a.offered) {
    a.offered = true;
    return toFront(h, loop, true);
  }
  const w = asked ? (desk.maybe.length === 1 ? desk.maybe[0] : null) : desk.meant(said(loop));
  if (!w || loop.offered?.has(key(w))) return;
  (loop.offered ??= new Set()).add(key(w));
  return admits(h, loop, w);
}
function admits(h, loop, w) {
  return card(
    h, loop, w, { do: "admit", window: w },
    "Read “" + us().shown(String(w.title).slice(0, 80)) + "” as well?\n\nYour request may mean this window. What it shows then goes to " + goesTo(h.cloud) + " for this request. If you mean another one, cancel and name it.",
    "Read it too",
  );
}
// For a task in desktop windows that got stuck while a web page was in front.
function offer(h, loop) {
  const { near } = loop;
  loop.near = null;
  if (!near || loop.across || h.cloud?.ready("pages") !== true) return;
  return card(
    h, loop, near, { do: "page" },
    "Read the web page “" + name(near) + "” as well?\n\nWhat you asked for may be there. What it shows then goes to " + goesTo(h.cloud) + " for this request.",
    "Read it too",
  );
}

// ---- The rest of the surface ----
const scope = (h, loop) =>
  h.cloud?.ready("text") === true && (!loop.across.page || h.cloud.ready("pages") === true) && pagePlan.mayTell(said(loop))
    ? "text"
    : undefined;
// Only the window that is in front is ever in a picture, and never a page of
// a kind that is not sent as text.
function seeing(h, loop, view) {
  if (!h.picture || h.cloud?.ready("screen") !== true) return false;
  if (!view) return true;
  const { page, win } = view.across ? view : { win: view.native && view, page: !view.native && view };
  // A picture of a page was only allowed for requests to press something.
  if (page?.live) return !page.shut && us().pressing(loop);
  return !!win?.windows.length && native.seeing(h, loop, win);
}
async function picture(h, loop, view) {
  if (view.page?.live) return us().pictured(h, loop, view.page);
  return native.picture(h, loop, view.win);
}
const places = async (h, loop, view) => (view.page?.live && !view.page.shut ? (view.page.tabs = loop.across.seen.tabs = await us().namedTabs(h, loop, view.page)) : []);
function after(loop, view, fields) {
  const a = loop.across;
  const now = a.view;
  if (!now) return;
  const h = { cloud: { ready: () => true } };
  if (view.native) {
    const r = native.after(loop, view, fields);
    return { loop: r.loop, view: compose(r.view, now.page && { ...now.page, live: false }, r.loop, h) };
  }
  const r = web().after(loop, view, fields);
  if (!r) return;
  r.loop.fields = [...loop.fields, ...fields.map((f) => ({ web: true, ...us().asField(view.target.title, f) }))];
  return { loop: r.loop, view: compose(now.win, { ...r.view, live: true, tabs: now.page?.live ? now.page.tabs : [] }, r.loop, h) };
}
// What was entered on the page and no button there has kept yet.
const loose = (loop) => loop.fields.filter((f) => f.web && !f.kept && !f.left);
function saved(loop, pressed, fine) {
  for (const f of loop.fields) if (f.pid === undefined) f.web = true;
  if (!fine || !us().confirms.test(pressed.trim())) return;
  // The same form may be filled in again for another entry.
  for (const f of loose(loop)) Object.assign(f, { kept: true, left: true, saved: loop.finished.length });
}
function compare(loop, view) {
  const open = loose(loop);
  return (
    native.compare(loop, view.win) +
    (open.length ? " On the web page " + open.map((f) => "“" + f.name + "”").slice(0, 8).join(", ") + " " + (open.length === 1 ? "is" : "are") + " filled in, and no button there was pressed since." : "") +
    " Check every window the goal names, one by one."
  );
}
// What was done, in order and each step with its place, for the person. A
// stop also says what was entered and not kept by a button yet.
function told(loop) {
  const { shown, list, names } = us();
  const done = loop.finished.filter((l) => !us().looked.test(l));
  if (!done.length) return "";
  const lines = done.map((l) => shown(l[0].toUpperCase() + l.slice(1)) + ".");
  const open = loop.over ? [] : loop.fields.filter((f) => !f.kept && !f.left && !f.stale);
  return (
    (lines.length > 3 ? "\n" + lines.map((l, i) => i + 1 + ". " + l).join("\n") + "\n\n" : lines.join(" ")) +
    (open.length ? (lines.length > 3 ? "" : " ") + list(names(open)) + (open.length === 1 ? " is" : " are") + " entered, and no button was pressed after that." : "")
  );
}
// "Done" has to hold on both sides, whatever the model says.
async function finish(h, loop, view) {
  const { summary, list, names, saves, toPress, tidy, page: site } = us();
  const tell = (text) => h.needsYou((summary(loop) + " " + text).trim(), loop);
  const open = loose(loop);
  const { page } = view;
  if (page?.live && open.length) {
    const here = open.filter((f) => f.page === page.target.title && us().fieldAt(page.controls, f));
    const wrong = await site.mismatched(h, page.target, page.snap, page.controls, here);
    if (wrong.length) {
      loop.fields = loop.fields.filter((f) => !wrong.includes(f));
      loop.finished = loop.finished.filter((l) => !wrong.some((f) => l === site.entry(f)));
      return tell(list(names(wrong)) + " no longer " + (wrong.length === 1 ? "holds" : "hold") + " what I entered on the web page. Check " + (wrong.length === 1 ? "it" : "them") + " before going on.");
    }
  }
  const asked = saves.test(toPress(tidy(loop.goal)));
  if (open.length && asked && !loop.fields.some((f) => f.kept) && !loop.pressed.length)
    return tell("I haven’t saved it, because I couldn’t identify the button. Which one should I press?");
  // The page part is told as it is: checked now, or when it was filled in.
  const doubt = loop.unclear && !loop.snag
    ? loop.unclear.text ? " After I pressed “" + us().shown(loop.unclear.name) + "” there, it says “" + us().shown(loop.unclear.text.slice(0, 200)) + "”." : " The web page does not say whether “" + us().shown(loop.unclear.name) + "” worked."
    : "";
  loop.extra = (open.length
    ? page?.live ? "I checked " + list(names(open)) + " on the web page." : "I checked " + list(names(open)) + " on the web page when I filled " + (open.length === 1 ? "it" : "them") + " in."
    : "") + doubt;
  loop.over = true;
  const result = await native.finish(h, loop, { ...view.win, lines: view.lines, notices: view.notices });
  loop.over = false;
  return result;
}
function withheld(h, loop) {
  if (scope(h, loop)) return;
  const text = said(loop);
  if (!pagePlan.mayTell(text) || h.cloud?.ready("text") !== true) return native.withheld(h, loop);
  return h.needsYou((us().summary(loop) + " This request needs a web page and a desktop window. “Cloud pages” is off, so I didn’t send anything to Claude.").trim(), loop);
}
// The page is not as it was when its card was made. Nothing was done, so it
// is looked at again and the step gets a new card. Not for ever.
function again(loop) {
  if (!loop?.across || (loop.shifted = (loop.shifted ?? 0) + 1) > 2) return false;
  loop.later = null;
  loop.note = "The web page changed before the last step, so nothing was done there. Look at it again.";
  return true;
}

module.exports = {
  // The surface, named as in task-loop.js.
  text: "text",
  // Every kind of text the questions of a task can carry.
  kinds: (surface, loop) => [surface.text, ...(loop.across?.page ? ["pages"] : [])],
  rules,
  begin,
  observe,
  payload,
  scope,
  seeing,
  picture,
  also,
  withheld,
  places,
  after,
  uncover,
  compare,
  finish,
  // Hooks of the shared files.
  route,
  begun,
  decide,
  next,
  take,
  act,
  focus,
  ours,
  saved,
  again,
  offer,
  twice,
  told,
  // Parts with tests of their own.
  wanted,
  compose,
};
