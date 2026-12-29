"use strict";
// "Go to YouTube", "open a browser and go to YouTube and play some lofi music", "look up the Eiffel
// Tower on Wikipedia". A site has an address, and so have the results of a search there. Nobody has
// to look for a tile, a bookmark or a search field: the address is opened at once, in a tab of the
// browser that is in front, else in a window of its own. No model is asked.
// visit() is also the step "go" of the two ways that work with a model.
const { setTimeout: sleep } = require("node:timers/promises");
const { browsers, tabbed, usable } = require("./desk-moves");

const note = (...a) => require("./see-switch").lab() && console.error("GOTO", Math.round(performance.now()), ...a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))));
const flat = (s) => String(s ?? "").normalize("NFKC").replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
// Where a search on each site ends up.
const SEARCH = {
  youtube: "https://www.youtube.com/results?search_query=", google: "https://www.google.com/search?q=", wikipedia: "https://en.wikipedia.org/wiki/Special:Search?search=",
  "google maps": "https://www.google.com/maps/search/", github: "https://github.com/search?q=", amazon: "https://www.amazon.com/s?k=", reddit: "https://www.reddit.com/search/?q=",
  netflix: "https://www.netflix.com/search?q=", twitch: "https://www.twitch.tv/search?term=", ebay: "https://www.ebay.com/sch/i.html?_nkw=", etsy: "https://www.etsy.com/search?q=",
  soundcloud: "https://soundcloud.com/search?q=", spotify: "https://open.spotify.com/search/", x: "https://x.com/search?q=", pinterest: "https://www.pinterest.com/search/pins/?q=",
};
const SAME = { "you tube": "youtube", yt: "youtube", maps: "google maps", twitter: "x", wiki: "wikipedia", "git hub": "github", "sound cloud": "soundcloud", "google search": "google", "google.com": "google", "youtube.com": "youtube" };
const SHOWN = { youtube: "YouTube", github: "GitHub", gitlab: "GitLab", linkedin: "LinkedIn", soundcloud: "SoundCloud", ebay: "eBay", x: "X", whatsapp: "WhatsApp", tiktok: "TikTok" };
const shown = (key) => SHOWN[key] ?? key.replace(/(?<!\S)\p{Ll}/gu, (c) => c.toUpperCase());
const key = (name) => { const k = flat(name).toLowerCase().replace(/[.!?,]+$/, ""); return SAME[k] ?? k; };
const kinds = new Set(["email", "calendar", "notes", "contacts", "photos", "messages", "music"]);
// The front page of a site by its name, or an address that was said. Null for anything else.
function site(name) {
  const k = key(name), { sites } = require("./see-open");
  if (k === "google") return { key: k, name: "Google", url: "https://www.google.com/" };
  if (sites.has(k) && !kinds.has(k)) return { key: k, name: shown(k), url: "https://" + sites.get(k) };
  const at = /^[\w-]+(?:\.[\w-]+)+(?:[/?#]\S*)?$|^https?:\/\/\S+$/i.test(flat(name)) && address(flat(name));
  return at ? { key: null, name: flat(name).replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, ""), url: at } : null;
}
// An address as it can be typed into a browser, or null. What a browser would run or read from
// this computer is no address.
function address(text) {
  let s = String(text ?? "").trim().replace(/^<(.*)>$/, "$1").replace(/ /g, "+");
  if (!s || s.length > 1500 || /[\p{C}\s"<>\\^`{|}]/u.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(s)) return null;
    s = (/^(?:localhost|127\.|10\.|192\.168\.|[\w-]+\.local\b)/i.test(s) ? "http://" : "https://") + s;
  }
  try {
    const u = new URL(s);
    return (/^[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(u.hostname) || u.hostname === "localhost") && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

// ---- What was asked ----
const lead = /^\W*(?:(?:hey|open ?sky|ok(?:ay)?|now|then|so|and|please|pls|just|alright|well|cool|great|(?:can|could|would|will) you|i(?:['’]?d like| want| need| wanna)(?: you)?(?: to)?|let['’]?s|let me|go ahead and)\b\W*)*/i;
const tail = /[\s.!?,]*(?:\b(?:please|for me|right now|now|thanks|thank you|real quick|quickly)\b[\s.!?,]*)*$/i;
const browser = "(?:(?:web |internet )?browser|(?:google )?chrome|chromium|firefox|brave)";
const first = new RegExp(`^(?:open(?: up)?|start|launch|bring up|pull up|use|go to|get)(?: me)?(?: up)? (?:(?:a|the|my|another) )?(new )?(?:${browser}(?: (?:window|tab))?|(?:browser )?tab|window)(?:,? and(?: then)?|,? then|,|,? to) (?=\\S)`, "i");
const last = new RegExp(` (?:in|on|with|using) (?:(?:a|the|my|this|another) )?(new )?(?:${browser}(?: (?:window|tab))?|tab)$`, "i");
const verb = /^(open(?: up)?|go (?:on )?to|go on|go back to|get (?:me )?(?:on|to)|pull up|bring up|load(?: up)?|launch|start(?: up)?|visit|head (?:over |back )?to|navigate to|browse to|take me (?:back )?to|bring me (?:back )?to|show me|switch(?: over| back)? to|jump to|look at|check out|watch) (?:up )?/i;
const seek = "search(?: up)?(?: for)?|look(?: up| for)|find(?: me)?|google|check(?: for)?|browse(?: for)?|show me|pull up|bring up";
const watch = "play(?: me)?|watch|put on|listen to|start(?: playing)?";
// What only makes sense with what is on the screen, or asks for more than one search.
const loose = /^(?:it|this|that|these|those|them|one|some|something|anything|stuff|the (?:first|second|third|last|next|same|other|previous)\b.*|(?:my|your|our)\b.*|(?:a|the) (?:video|song|movie|one)|this .*|that .*)$/i;
const more = /(?:,| and| then|;) (?:then |also |please )?(?:open|click|press|tap|add|buy|order|send|tell|write|reply|subscribe|like|comment|download|save|scroll|copy|put|make|set|turn|go|show|read|share|select|choose|pick|sort|filter|compare|give|let|log|sign|email|book|start|use|check|find|search|look|play|watch|skip|pause|close|move|remind|type|enter|note|list|summari[sz]e|explain|what|how|which|when|if)\b/i;
function wanted(text, play) {
  let q = flat(text).replace(/^["“](.+)["”]$/, "$1");
  let on = play;
  // "… and play the first one" is what playing means here.
  q = q.replace(/,?(?: and)?(?: then)? (?:play|watch|start|put on|open) (?:it|that|one|the (?:first|top)(?: (?:one|video|result|song))?|a video|one of them)$/i, () => ((on = true), ""));
  q = q.replace(/^the (?=\S+ (?:tower|bridge|museum|war|river|sea)\b)/i, "").replace(/^(?:(?:some|a|an|the|any|me) )?(?:good |nice |new |short |long )?(?:videos?|clips?) (?:about|on|of|for|with|from|by) /i, "").replace(/^(?:some|any|a few|me some|me) (?=\S)/i, "").replace(/^(?:the )?(?:song|track|album) (?=\S)/i, "").replace(/ (?:videos?|clips?)$/i, "");
  if (!q || q.length > 120 || loose.test(q) || more.test(q) || /[\p{C}]/u.test(q) || /https?:|www\./i.test(q)) return null;
  return { query: q, play: on };
}
const middle = new RegExp(` (?:in|on) (?:(?:a|the|my|another) )?(new )?(?:${browser}(?: (?:window|tab))?|tab)(?=,? and | then |, )`, "i");
// "Search for lofi beats", with YouTube in front, is a search there. "Front": the window in front.
const onward = new RegExp(`^(?:(${watch})|search(?: for| up)?|look up|look for|(?:find|show)(?: me)? (?=(?:(?:some|a|an) )?(?:videos?|clips?)\\b)) ?(.+)$`, "i");
function inside(s, front) {
  if (!front || !browsers.test(front.class)) return null;
  // "Go back to the results": those that were opened here a while ago.
  if (latest?.window === front.address && (latest.want || latest.left !== front.title) && /^(?:go |take me |bring me |get )?back to (?:the |my )?(?:search )?(?:results?|list|videos|search)(?: (?:page|list))?$/i.test(s)) return latest.want ? { ...latest.want, play: false, browser: true, tab: false, back: false, here: true } : { site: "the results", key: null, url: null, before: latest.left };
  const m = onward.exec(s), at = m && Object.keys(SEARCH).find((k) => shows(front, k === "google" ? "Google Search" : shown(k)));
  const got = at && (at === "youtube" || !m[1]) && !/^(?:the |this )?(?:page|site|web|history|settings)\b/i.test(m[2]) && !/\b(?:near me|nearby|near here)\b/i.test(m[2]) && !/ (?:on|in|from|at) (?:the |my )?[\p{L}\d .]+$/iu.test(m[2]) && wanted(m[2], !!m[1]);
  return got ? { site: site(at).name, key: at, url: SEARCH[at] + encodeURIComponent(got.query).replace(/%20/g, "+"), query: got.query, play: got.play, browser: true, tab: false, back: false, here: true } : null;
}
// "Play a video about volcanoes", "find me a tutorial on knots", "put on some jazz": nobody says
// YouTube, everybody means it. What is on this computer, or the person's own, is somewhere else.
const kind = "(?:videos?|clips?|tutorials?|trailers?|documentar(?:y|ies)|walkthroughs?|music videos?)";
const film = new RegExp(`^(?:(${watch}|show me (?=(?:an?|the|that|some) ))|${seek}) ?((?:(?:some|a|an|the|any|me) )?(?:[\\p{L}\\d'’-]+ ){0,3}?${kind}) (?:(?:about|on|of|for|with|from|by|showing|explaining|called) (.{2,})|(how to .{2,}))$`, "iu");
// "Show me a funny cat video"
const short = new RegExp(`^(?:${watch}|show me|${seek}) (?:(?:an?|some) (.{2,40}?) (?:videos?|clips?)|(?:(?:the|an?) )?(.{2,40}? (?:trailer|documentary|music video)))$`, "i");
const style = "lo-?fi|jazz|classical|rock|pop|hip ?hop|rap|house|techno|country|blues|reggae|metal|piano|guitar|ambient|chill|christmas|holiday|worship|gospel|white noise|rain sounds?|nature sounds?|study|workout|relaxing|focus|edm|r&b|soul|funk|disco|k-?pop|indie|folk|80s|90s";
const tune = new RegExp(`^(?:${watch}) (?:(?:some|a little|a bit of|any|a|an|the) )?(?=.*\\b(?:music|songs?|beats|tunes|soundtrack)\\b|(?:${style})$)(.+)$|^(?:${watch}) (?:some|a little|a bit of) (?=.*\\b(?:${style})\\b)(.+)$|^(?:play|put on|listen to) ([^.,]{2,60} by [^.,]{2,40})$`, "i");
const own = /\b(?:my|our|your|his|her|their|this|that|these|those|here|downloads?|folders?|files?|desktop|phone|camera|recordings?|recorded|screen|playlist|library|usb|drive|next|previous|last|again|louder|quieter|tab|window|email|message)\b/i;
function anywhere(s, front, open) {
  if (own.test(s)) return null;
  let m = film.exec(s), query, on;
  if (m) {
    const which = m[2].replace(/\byou ?tube /i, "").replace(new RegExp(`(?:^| )${kind}$`, "i"), "").replace(/^(?:some|an?|the|any|me)(?: |$)/i, "").replace(/^(?:good|nice|new|short|long|quick|cool|funny)(?: |$)/i, (x) => (/funny/i.test(x) ? x : ""));
    const word = /(tutorial|trailer|documentar|walkthrough|music video)/i.exec(m[2])?.[1];
    query = [which, m[3] ?? m[4], word && (/^doc/i.test(word) ? "documentary" : word.toLowerCase())].filter(Boolean).join(" ");
    on = !!m[1];
  } else if ((m = tune.exec(s))) {
    // A player for music that is open is the place for it.
    if ([front, ...(open ?? [])].some((w) => w && /\b(?:spotify|soundcloud|tidal|deezer|rhythmbox|lollypop|amberol|apple music|youtube music|pandora)\b/i.test(`${w.title} ${w.class}`))) return null;
    [query, on] = [m[1] ?? m[2] ?? m[3], true];
  } else if ((m = short.exec(s))) {
    [query, on] = [(m[1] ?? m[2]).replace(/^(?:good|nice|new|short|long|quick|cool|random)(?: |$)/i, ""), !new RegExp(`^(?:${seek}) `, "i").test(s) || /^show me an? /i.test(s)];
  }
  const got = query && wanted(query, on);
  return got ? { site: "YouTube", key: "youtube", url: SEARCH.youtube + encodeURIComponent(got.query).replace(/%20/g, "+"), query: got.query, play: got.play, browser: true, tab: false, back: false, ...(front && browsers.test(front.class) && shows(front, "YouTube") && { here: true }) } : null;
}
// The last results that were opened: { window, want }, or that a video was taken from: { window, left }.
let latest = null;
// { site, url, query?, play?, browser, tab, back } or null. Only what is plain in every word.
function wants(input, front = null, open = null) {
  if (typeof input !== "string" || input.length > 260 || /[\n"“”].*[\n"“”].*[\n"“”]/.test(input)) return null;
  let s = flat(input).replace(lead, "").replace(tail, ""), inBrowser = false, tab = false, m;
  if ((m = first.exec(s))) (s = s.slice(m[0].length).replace(lead, "")), (inBrowser = true), (tab ||= !!m[1] || /\btab\b/i.test(m[0]));
  if ((m = middle.exec(s))) (s = s.slice(0, m.index) + s.slice(m.index + m[0].length)), (inBrowser = true), (tab ||= !!m[1] || /\btab$/i.test(m[0]));
  if ((m = last.exec(s))) (s = s.slice(0, m.index)), (inBrowser = true), (tab ||= !!m[1] || /\btab$/i.test(m[0]));
  const out = (at, extra) => ({ site: at.name, key: at.key, url: at.url, browser: inBrowser, tab, back: false, ...extra });
  const search = (at, q, play) => {
    const got = SEARCH[at?.key] && wanted(q, play);
    return got && out(at, { url: SEARCH[at.key] + encodeURIComponent(got.query).replace(/%20/g, "+"), query: got.query, play: got.play });
  };
  // Another place for videos that is in front is meant by itself.
  const other = front && browsers.test(front.class) && ["netflix", "twitch"].some((k) => shows(front, shown(k)));
  const elsewhere = () => (!other && !inBrowser && anywhere(s, front, open)) || inside(s, front);
  // "Google the best pizza in Chicago"
  if ((m = /^google (?!maps\b|drive\b|docs\b|calendar\b|chrome\b|photos\b|sheets\b|slides\b|translate\b|keep\b|play\b|news\b|meet\b|earth\b)(?:for |search (?:for )?)?(.+)$/i.exec(s))) return search(site("google"), m[1], false);
  // "Search YouTube for lofi", "look on Amazon for a cable"
  if ((m = /^(?:search|look|check|browse)(?: on| in| through)? (?:the )?([\w .]{1,20}?)(?: for| and (?:find|look for|look up))(?: me)? (.+)$/i.exec(s)) && site(m[1])) return search(site(m[1]), m[2], false);
  if ((m = new RegExp(`^(?:(${watch})|${seek}) (.+) (?:on|in|from|using|with|at) (?:the )?([\\w .]{1,20}?)$`, "i").exec(s)) && site(m[3])?.key) return search(site(m[3]), m[2], !!m[1]);
  // "Go to YouTube and search for lofi beats"
  const v = verb.exec(s), rest = v ? s.slice(v[0].length) : inBrowser ? s : "";
  if (!rest) return elsewhere();
  if ((m = new RegExp(`^(?:the |my )?(\\S+(?: \\S+)?)(?: (?:site|website|page))?(?:,? and(?: then)?|,? then|,| to) (?:(${watch})|${seek}) (.+)$`, "i").exec(rest)) && site(m[1])) return search(site(m[1]), m[3], !!m[2]);
  const bare = rest.replace(/^(?:the |my )?/i, "").replace(/ (?:web ?site|site|home ?page|web ?page|front ?page|main page|page|dot com)$/i, "");
  // "The YouTube app" is the app, and "watch" or "look at" alone says what, not where.
  const at = site(bare);
  if (!at) return elsewhere();
  return out(at, { back: /back|switch|jump/i.test(v?.[1] ?? "") });
}

// ---- Doing it ----
const bareTitle = (t) => flat(t).replace(/ [-–—] (?:Google Chrome|Chromium|Mozilla Firefox|Brave)$/, "").replace(/^\(\d+\) /, "");
const empty = (t) => /^(?:|New Tab|Untitled|about:blank|Google Chrome|Chromium|Mozilla Firefox|New Incognito Tab)$/i.test(bareTitle(t));
// The title is the address for as long as the page is on its way. What can be read is the old one.
const coming = (t) => /^(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:[/?#]\S*)?$/.test(bareTitle(t));
// Whether this window shows the site: on its front page, or somewhere in it.
const shows = (w, name) => { const t = bareTitle(w.title).toLowerCase(), n = name.toLowerCase(); return t === n ? 2 : t.endsWith(` - ${n}`) || t.endsWith(` | ${n}`) || t.startsWith(`${n} `) || t.startsWith(`${n}:`) || t.replace(/^www\./, "").startsWith(`${n.replace(/ /g, "")}.com`) ? 1 : 0; };

async function asked(texts, what, w, more, signal) {
  try {
    return await texts.ask(what, [{ address: w.address, pid: w.pid, title: String(w.title || ""), rect: [...(w.at ?? w.rect.slice(0, 2)), ...(w.size ?? w.rect.slice(2))], class: w.class, front: w.focusHistoryID === 0 }], more, signal);
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
// The process that reads, for as long as this takes.
async function reading(texts, tools, use) {
  if (texts || !tools.bar) return use(texts);
  const own = new (require("./all-text").Texts)();
  try {
    own.start();
    return await use(own);
  } finally {
    own.close();
  }
}
function real(signal) {
  const x11 = require("./x11-text"), info = require("./hypr-info");
  return {
    clients: () => info.read("clients", signal),
    send: async (code) => (await x11.ask(info.endpoint(process.env), "dispatch " + code, signal)).trim() === "ok",
    type: (w, text) => x11.type(w, text, signal, { whole: true }),
    run: (file, args) => require("./see-open").start(file, args),
    // The address field, by its name and not by a key: a page that is busy gets to a key first, and
    // the letters after it would end up in there. See do_bar() in all-text.py.
    bar: (w, take, texts) => asked(texts, "bar", w, { take }, signal),
    links: (w, texts) => asked(texts, "links", w, { ms: 2500 }, signal),
    follow: (w, { at, to }, texts) => asked(texts, "follow", w, { at, to, ms: 1500 }, signal),
  };
}
const start = (url) => url.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/^([^/?#]+)\/$/, "$1");
const looking = (tools, w, signal) => async (is, ms) => {
  for (const end = performance.now() + ms; ; await sleep(30, undefined, { signal })) {
    const c = (await tools.clients()).find((c) => c.address === w.address);
    if (!c || is(c) || performance.now() > end) return c;
  }
};
// Opens the address in this window of a browser: in the tab in front when that is empty, "here" is
// set or, with "same", it shows this site already, else in a new one. Answers when the page has a title, or with "soon" when the browser is
// on its way there, and false when it isn't.
function visit(w, url, { signal, here = false, same = false, soon = false, ms = 7000, texts, tools = real(signal) } = {}) {
  return reading(texts, tools, async (texts) => {
    const until = looking(tools, w, signal);
    const key = (mods, key) => tools.send(`hl.dsp.send_shortcut({ mods = "${mods}", key = "${key}", window = "address:${w.address}" })`);
    const was = await until(() => true, 0);
    if (!was) return false;
    let tab = was;
    if (same && !here && tools.bar && !empty(was.title)) {
      const now = (await tools.bar(was, false, texts))?.now, host = (u) => start(u ?? "").split(/[/?#]/)[0].toLowerCase();
      here = !!now && host(now) === host(url);
    }
    if (!here && !empty(was.title)) {
      await key("CTRL", "t");
      tab = await until((c) => c.title !== was.title, 1200);
      if (!tab || tab.title === was.title) return false;
    }
    const typed = start(url), stands = (is) => start(is?.now ?? "").startsWith(typed);
    let bar = tools.bar ? await tools.bar(tab, true, texts) : null;
    // While a page is loading, the browser has another title than the desktop knows.
    for (let i = 0; i < 6 && tools.bar && !bar?.found; i++) {
      await sleep(100, undefined, { signal });
      bar = await tools.bar((await until(() => true, 0)) ?? tab, true, texts);
    }
    // A page that is busy takes its time to let go of the keyboard.
    for (let i = 0; i < 4 && bar?.found && !bar.focused; i++) {
      await key("CTRL", "l");
      bar = await tools.bar(tab, true, texts);
    }
    note("bar", bar);
    if (bar?.found && !bar.focused) return false;
    // It doesn't tell where its address field is. A new tab has the keyboard in there by itself, a
    // page that is open may keep it.
    if (!bar?.found) {
      if (tab === was && !empty(was.title)) {
        await key("CTRL", "t");
        tab = await until((c) => c.title !== was.title, 1200);
        if (!tab || tab.title === was.title) return false;
      }
      await key("CTRL", "l");
      await sleep(60, undefined, { signal });
    }
    await key("CTRL", "a");
    if (!(await tools.type(w, typed))) return false;
    // Nothing is sent off unless it stands where it belongs.
    if (bar?.found) {
      let is;
      for (let i = 0; i < 12; i++) {
        is = await tools.bar(tab, false, texts);
        if (!is?.found || stands(is)) break;
        await sleep(30, undefined, { signal });
      }
      note("typed", is);
      if (is?.found && !stands(is)) return false;
    }
    // What the browser would add behind it by itself goes away again.
    await key("", "Delete");
    await key("", "Return");
    const got = await until((c) => c.title !== tab.title && !empty(c.title) && (soon || !bareTitle(c.title).startsWith(typed.slice(0, 24))), ms);
    note("page", got?.title);
    return !!got && got.title !== tab.title && !empty(got.title);
  });
}
// A video of the list: by its link, which is quicker than a new page, else by its address. Only true
// once the window shows it.
function play(w, it, { signal, tools = real(signal), texts } = {}) {
  return reading(texts, tools, async (texts) => {
    // Another site has a title of its own.
    const until = looking(tools, w, signal), first = await until(() => true, 0), tube = VIDEO.test(it.to);
    const shown = (c) => (tube ? bareTitle(c.title).toLowerCase().startsWith(flat(it.name).toLowerCase().slice(0, 24)) : c.title !== first?.title && !empty(c.title) && !coming(c.title));
    const now = first;
    if (!now) return false;
    if (shown(now)) return true;
    if (latest?.window !== w.address || !latest.want) latest = { window: w.address, left: now.title };
    const got = tools.follow && it.at !== undefined ? await tools.follow(now, it, texts) : null;
    note("follow", got);
    if (got?.done) {
      const c = await until((c) => shown(c), 5000);
      if (c && shown(c)) return true;
    }
    return visit((await until(() => true, 0)) ?? w, it.to, { signal, here: true, tools, texts });
  });
}

// The browser that this is about: the one in front, else one on the workspace on the screen.
function near(all, here) {
  const on = here ? all.filter((w) => w.workspace?.id === here) : all;
  return on[0] && browsers.test(on[0].class) && tabbed(on[0]) ? on[0] : null;
}
// Null: this isn't the way, and the request goes on as it would have.
async function act(task, want, { signal, status = () => {}, input, voice }, tools = real(signal)) {
  const clients = await tools.clients(), place = require("./here"), here = place.now(clients) ?? place.at();
  const all = usable(place.seen(clients)), front = near(all, here);
  const say = (text, more = {}) => task.say(text, { source: "Opensky", goal: flat(input).slice(0, 280), done: true, ...more });
  const focus = async (w) => { await tools.send(`hl.dsp.focus({ window = "address:${w.address}" })`); };
  if (!want.query && !want.tab && want.key) {
    // It is there already. "Go back to YouTube" also means a video that is on elsewhere.
    const open = all.filter((w) => browsers.test(w.class) && shows(w, want.site) >= (want.back ? 1 : 2) && (want.back || w.workspace?.id === (here ?? w.workspace?.id)));
    if (open[0]) return await focus(open[0]), say(`Here is ${want.site}.`);
  }
  let w = front, came = false;
  if (want.before) {
    status("Going back…");
    await tools.send(`hl.dsp.send_shortcut({ mods = "ALT", key = "Left", window = "address:${w.address}" })`);
    const c = await looking(tools, w, signal)((c) => c.title === want.before, 4000);
    return c?.title === want.before ? say("Back at the results.") : task.perform({ type: "see", goal: flat(input), text: flat(input), windows: [w.address], began: null }, { input, signal, status, voice });
  }
  if (!w && !want.query && !want.browser) return null;
  status(want.query ? `Searching ${want.site}…` : `Opening ${want.site}…`);
  if (w) {
    came = await visit(w, want.url, { signal, here: !!want.here, soon: !want.play, tools }).catch((e) => { signal.throwIfAborted(); return false; });
    await focus(w);
    // It has no keyboard for this, or took the letters elsewhere: the browser is asked to do it.
    if (!came) {
      const { title } = (await tools.clients()).find((c) => c.address === w.address) ?? {};
      if (title === undefined || title === w.title || empty(title)) await tools.run("/usr/share/omarchy/bin/omarchy-launch-browser", [want.url]);
    }
  } else {
    const had = new Set(all.map((c) => c.address));
    await tools.run("/usr/share/omarchy/bin/omarchy-launch-browser", ["--new-window", want.url]);
    for (const end = performance.now() + 9000; performance.now() < end && !came; await sleep(60, undefined, { signal })) {
      w = usable(await tools.clients()).find((c) => !had.has(c.address) && browsers.test(c.class)) ?? null;
      came = !!w && !empty(w.title);
    }
    if (!w) return say(`I couldn’t open ${want.site}.`, { done: false, paused: true });
  }
  if (!want.query) return say(`Opened ${want.site}.`);
  latest = { window: w.address, want };
  if (!want.play) return say(`Here are the results for “${want.query}” on ${want.site}.`);
  if (want.key === "youtube") {
    const it = await open(w, { signal, tools, status });
    if (it?.name) return say(`Playing “${it.name}”.`);
  }
  // The results are there. Which of them it is, and how it is played there, needs a look.
  return task.perform({ type: "see", goal: flat(input), text: flat(input), windows: [w.address], began: null }, { input, signal, status, voice });
}
const VIDEO = /^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?v=([\w-]{6,20})/;
const length = /[\s,]+(?:\d+ (?:hours?|minutes?|seconds?)(?:, )?)+$/i;
// The videos of a page of YouTube, as they stand there from top to bottom. Advertisements lead elsewhere.
function videos(links) {
  const list = [], had = new Set();
  for (const [at, c] of (links ?? []).entries()) {
    const id = VIDEO.exec(c.to ?? "")?.[1], name = flat(c.name).replace(length, "");
    if (!id || c.paid || had.has(id) || name.length < 3 || /^(?:mix\b|\d+:\d+|play all\b|watch later$)/i.test(name)) continue;
    had.add(id);
    list.push({ name, at, to: c.to });
  }
  return list;
}
// The results of a search with Google: each names its address. Maps, questions and what is
// advertised lead elsewhere or don't.
function results(links) {
  const list = [], had = new Set();
  for (const [at, c] of (links ?? []).entries()) {
    const name = flat(c.name), cut = name.search(/ (?:https?:\/\/|[\w-]+(?:\.[\w-]+)+ ›)/);
    if (cut < 3 || c.paid || had.has(c.to) || !/^https?:/.test(c.to) || /^https?:\/\/(?:[\w-]+\.)*(?:google\.[a-z.]+|googleadservices\.com|doubleclick\.net)\//i.test(c.to)) continue;
    had.add(c.to);
    list.push({ name: name.slice(0, cut), at, to: c.to });
  }
  return list;
}
// Of which page the entries can be told: "youtube", "google" or nothing.
const listed = (w) => (!w || !browsers.test(w.class) ? null : shows(w, "YouTube") ? "youtube" : / - Google Search$/.test(bareTitle(w.title)) ? "google" : null);
// Opens the entry with this number of the page's list, once that is there. Answers { name } when the
// window shows it, { it } when only the entry was found, and null when there is none.
function open(w, { signal, tools = real(signal), n = 1, ms = 8000, texts, status = () => {} } = {}) {
  return reading(texts, tools, async (texts) => {
    for (const end = performance.now() + ms; ; await sleep(80, undefined, { signal })) {
      const now = (await tools.clients()).find((c) => c.address === w.address);
      if (!now) return null;
      const late = performance.now() > end;
      if (coming(now.title) && !late) continue;
      const got = (await tools.links(now, texts))?.links ?? [], list = (listed(now) === "google" ? results : videos)(got), it = list.at(n < 0 ? n : n - 1);
      note("links", got.length, "entries", list.length);
      if (it && list.length >= n) {
        status(`Opening “${it.name.slice(0, 50)}”…`);
        return (await play(now, it, { signal, tools, texts })) ? it : { it };
      }
      if (late) return null;
    }
  });
}
module.exports = { wants, act, visit, play, open, listed, videos, results, address, site, shows, near, empty, coming, bareTitle };
