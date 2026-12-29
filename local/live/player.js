"use strict";
// "Pause it", "play", "skip ahead 30 seconds", "next song", "mute the video", "play the second video".
// What plays tells the desktop so itself (MPRIS), and takes pause, play, next and a jump from it as
// commands: nobody has to find a button in a picture that moves. YouTube's own keys do the rest.
const run = require("node:util").promisify(require("node:child_process").execFile);
const { setTimeout: sleep } = require("node:timers/promises");
const { browsers, usable } = require("./desk-moves");
const goto = require("./goto");
const PATH = "/org/mpris/MediaPlayer2", FACE = "org.mpris.MediaPlayer2.Player";

const lead = /^\W*(?:(?:hey|open ?sky|ok(?:ay)?|now|then|so|and|please|pls|just|alright|(?:can|could|would|will) you|go ahead and)\b\W*)*/i;
const tail = /[\s.!?,]*(?:\b(?:please|for me|right now|now|thanks|for a (?:second|sec|moment|minute))\b[\s.!?,]*)*$/i;
const it = "(?:it|that|this|(?:the|this|that|my) (?:video|music|song|track|movie|film|show|episode|podcast|clip|audio|playback|player|sound)|youtube|netflix|spotify|the youtube video)";
const count = { a: 1, an: 1, one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, "forty five": 45, sixty: 60, "a few": 10, "a couple": 2, "a couple of": 2, half: 0.5, "half a": 0.5 };
const order = { first: 1, top: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, last: -1 };
const some = `(\\d+|${Object.keys(count).sort((a, b) => b.length - a.length).join("|")})`;
const re = (s) => new RegExp(`^(?:${s})$`, "i");
const forms = [
  ["pause", re(`(?:pause|stop playing) ${it}|turn (?:the )?(?:video|music|song|podcast) off|turn off (?:the )?(?:video|music|song|podcast)|(?:stop|hold) (?:the |this |that )?(?:video|music|song|movie|film|show|podcast|playback|audio|youtube|spotify)`)],
  ["play", re(`(?:resume|unpause|un-pause|continue(?: playing)?|keep playing|start) (?:${it})|(?:play|start) (?:it|the video|the music|the song|the movie)(?: again)?|(?:keep|continue) playing|unpause|hit play|press play`)],
  ["next", re("(?:(?:play|go to|skip to) )?(?:the )?next (?:song|track|video|episode|one)|skip (?:this|the) (?:song|track|video)|skip to the next(?: (?:song|track|video|one))?")],
  ["previous", re("(?:(?:play|go (?:back )?to) )?(?:the )?(?:previous|last) (?:song|track)")],
  ["jump", re(`(?:skip|go|jump|fast[ -]?forward|move|seek)(?: it| the video)? ?(ahead|forwards?|back(?:wards?)?|on)?(?: by)? ${some} (sec(?:ond)?s?|min(?:ute)?s?)(?: (ahead|forwards?|back(?:wards?)?|on))?|(rewind)(?: it| the video)?(?: by)? ${some} (sec(?:ond)?s?|min(?:ute)?s?)`)],
  ["mute", re(`mute ${it}|turn off the sound (?:of|on) ${it}`)],
  ["unmute", re(`unmute(?: ${it})?|turn (?:the sound|${it}) back on`)],
  ["full", re(`(?:(?:make|put|play|watch|show|open|turn) ${it}|go|enter)(?: in| into| to)? full ?-?screen(?: mode)?|full ?-?screen(?: ${it}| mode)?`)],
  ["small", re("(?:exit|leave|get out of|close|end|stop) (?:the )?full ?-?screen(?: mode)?")],
];
const nth = /^(?:(?:open|play|watch|click(?: on)?|press|start|put on|show me|select|choose) )(?:the )?(first|top|second|third|fourth|fifth|sixth|last|\d(?:st|nd|rd|th)) (?:one|video|(?:search )?result|link|site|website|song|clip)(?: (?:on|in|from) (?:the )?(?:list|page|results|youtube|google))?$/i;
const plays = /\b(?:youtube|netflix|spotify|vimeo|twitch|soundcloud|prime video|disney\+?|hulu|max|plex|jellyfin|mpv|vlc|celluloid|omaview|music|podcasts?)\b/i;
const tube = (w) => browsers.test(w.class) && goto.shows(w, "YouTube") > 0;
// { do, by?, n? } or null. "clients": the open windows, the one in front first.
function wants(input, clients) {
  if (typeof input !== "string" || input.length > 120) return null;
  const s = input.normalize("NFKC").replace(/\s+/g, " ").replace(lead, "").replace(tail, ""), all = usable(require("./here").seen(clients ?? [])), front = all[0];
  const m = nth.exec(s);
  if (m) return front && goto.listed(front) ? { do: "nth", n: order[m[1].toLowerCase()] ?? parseInt(m[1], 10) } : null;
  // Without anything open that can play, the words are about something else.
  if (!all.some((w) => plays.test(`${w.title} ${w.class}`))) return null;
  const f = forms.find(([, is]) => is.test(s));
  if (!f) return null;
  const [what, is] = f;
  if (["mute", "unmute", "full", "small"].includes(what)) return front && tube(front) ? { do: what } : null;
  if (what !== "jump") return { do: what };
  const g = is.exec(s), n = g[2] ?? g[6], unit = g[3] ?? g[7], by = (count[n.toLowerCase()] ?? Number(n)) * (/^min/i.test(unit) ? 60 : 1);
  return by > 0 ? { do: "jump", by: g[5] || /^back/i.test(g[1] ?? g[4] ?? "") ? -by : by } : null;
}

const bus = (signal) => async (...args) => (await run("/usr/bin/busctl", ["--user", "--timeout=2", ...args], { signal, timeout: 3000 })).stdout.trim();
// Everything that can play now: { name, status, title }.
const note = (...a) => { if (require("./see-switch").lab()) console.error("PLAY", Math.round(performance.now()), ...a); };
async function players(call) {
  const names = [...(await call("--list", "--no-legend", "list")).matchAll(/^(org\.mpris\.MediaPlayer2\.\S+)/gm)].map((m) => m[1]);
  const one = async (name) => {
    try {
      const status = /"(\w+)"/.exec(await call("get-property", name, PATH, FACE, "PlaybackStatus"))?.[1];
      return { name, status };
    } catch {
      return null;
    }
  };
  return (await Promise.all(names.map(one))).filter(Boolean);
}
// The buttons of a window by their names.
async function named(w, signal) {
  const { NativeReader } = require("./native-read"), by = Object.assign(new NativeReader(), { sight: true, numbers: true });
  try {
    const state = await by.read([{ native: true, browser: false, pid: w.pid, address: w.address, class: w.class, workspace: w.workspace?.id, rect: [...w.at, ...w.size], title: String(w.title || ""), x11: w.xwayland === true }], { signal });
    return [...(state?.controls ?? []), ...(state?.unnamed ?? [])].filter((c) => c.role === "button").map((c) => c.name ?? "");
  } catch {
    signal.throwIfAborted();
    return [];
  } finally {
    by.close();
  }
}
const said = { pause: "Paused.", play: "Playing.", next: "Next one.", previous: "The one before." };
async function act(task, want, { signal, status = () => {}, input, voice }, { call = bus(signal), tools, open = goto.open, buttons = named } = {}) {
  const say = (text, more) => task.say(text, { source: "Opensky", goal: String(input ?? "").slice(0, 280), done: true, ...more });
  const instead = (why = "") => (note("instead", want.do, why), task.perform({ type: "see", goal: input, text: input }, { input, signal, status, voice }));
  const x11 = require("./x11-text"), info = require("./hypr-info");
  tools ??= { clients: () => info.read("clients", signal), send: async (code) => (await x11.ask(info.endpoint(process.env), "dispatch " + code, signal)).trim() === "ok" };
  const all = usable(require("./here").seen(await tools.clients())), front = all[0];
  const press = (w, mods, k) => tools.send(`hl.dsp.send_shortcut({ mods = "${mods}", key = "${k}", window = "address:${w.address}" })`);
  const focus = async () => {
    await tools.send(`hl.dsp.focus({ window = "address:${front.address}" })`);
    await came((w) => w.focusHistoryID === 0, 600);
  };
  // Whether the window came to be so within a moment.
  const came = async (is, ms = 2500) => {
    for (const end = performance.now() + ms; ; await sleep(50, undefined, { signal })) {
      const w = (await tools.clients()).find((c) => c.address === front.address);
      if (w && is(w)) return true;
      if (!w || performance.now() > end) return false;
    }
  };
  if (want.do === "nth") {
    const got = front && (await open(front, { signal, n: want.n, ms: 6000, status }));
    return got?.name ? say(`${goto.listed(front) === "google" ? "Opened" : "Playing"} “${got.name}”.`) : instead();
  }
  if (["mute", "unmute", "full", "small"].includes(want.do)) {
    const names = await buttons(front, signal);
    // The key turns it over, so the name of its button tells whether that is wanted.
    const is = (r) => names.some((n) => r.test(n));
    note(want.do, names.filter((n) => /mute|full ?screen/i.test(n)).join(" | "), front.fullscreen);
    if (want.do === "mute" && is(/^unmute\b/i)) return say("It is muted already.");
    if (want.do === "unmute" && is(/^mute\b(?! tab)/i)) return say("The sound is on already.");
    if (want.do === "full" && is(/^exit full ?screen/i)) return say("It is on the full screen already.");
    // A page only gets the whole screen while its window has the keyboard, and the bar had it.
    if (want.do === "full") {
      await focus();
    }
    await press(front, "", { mute: "m", unmute: "m", full: "f", small: "Escape" }[want.do]);
    // A page that has its keyboard in a field takes the letter there. So it is looked at again.
    const heard = async () => {
      for (const end = performance.now() + 3000; performance.now() < end; await sleep(60, undefined, { signal }))
        if ((await buttons(front, signal)).some((n) => (want.do === "mute" ? /^unmute\b/i : /^mute\b(?! tab)/i).test(n))) return true;
      return false;
    };
    if (!(await (["full", "small"].includes(want.do) ? came((w) => !!w.fullscreen === (want.do === "full"), 4000) : heard()))) return instead();
    return say({ mute: "Muted.", unmute: "The sound is on.", full: "On the full screen.", small: "Out of the full screen." }[want.do]);
  }
  let list;
  try {
    list = await players(call);
  } catch {
    signal.throwIfAborted();
    return instead();
  }
  const on = list.find((p) => p.status === "Playing"), off = list.find((p) => p.status === "Paused");
  const it = want.do === "play" ? off ?? on : on ?? off;
  if (!it) return instead();
  if (want.do === "pause" && it.status !== "Playing") return say("It is paused already.");
  if (want.do === "play" && it.status === "Playing") return say("It is playing already.");
  // YouTube's next video has a key of its own. To the desktop it only has one in a playlist.
  if (["next"].includes(want.do) && front && tube(front)) {
    await press(front, "SHIFT", "n");
    return (await came((w) => w.title !== front.title, 4000)) ? say(said.next) : instead();
  }
  try {
    if (want.do === "jump") {
      const at = async () => {
        try {
          return Number(/^x (-?\d+)/.exec(await call("get-property", it.name, PATH, FACE, "Position"))?.[1] ?? NaN) / 1e6;
        } catch {
          return NaN;
        }
      };
      const from = await at(), t0 = performance.now(), video = all.find((w) => tube(w) && plays.test(w.title));
      // YouTube takes this command from the desktop without a word and stays where it is. Its keys
      // do it: ten seconds each, and five with the arrows.
      let send = null;
      const tens = Math.floor(Math.abs(want.by) / 10), fives = Math.round((Math.abs(want.by) - tens * 10) / 5);
      if (video && tens <= 60) {
        const keys = [...Array(tens).fill(want.by < 0 ? "j" : "l"), ...Array(fives).fill(want.by < 0 ? "Left" : "Right")];
        send = async () => { for (const k of keys.length ? keys : [want.by < 0 ? "Left" : "Right"]) await press(video, "", k); };
        await send();
      } else await call("call", it.name, PATH, FACE, "Seek", "x", "--", String(Math.round(want.by * 1e6)));
      // It is asked where it is now. A video that plays goes on by itself meanwhile.
      if (Number.isFinite(from)) {
        const gone = async () => {
          const is = await at(), alone = it.status === "Playing" ? (performance.now() - t0) / 1000 : 0;
          return want.by > 0 ? is - from - alone > Math.min(want.by / 2, 3) : is < from || is < 1;
        };
        note("jump", from, it.status, video?.title);
        let moved = await gone();
        for (let i = 0; i < 60 && !moved; i++) {
          // A page can pass over keys as long as it hasn't got the focus.
          if (i === 30 && send && video === front) {
            await focus();
            if ((moved = await gone())) break;
            await send();
          }
          await sleep(50, undefined, { signal });
          moved = await gone();
        }
        // Nobody can jump in an advertisement, and to look for a way only costs time.
        if (!moved && video && (await buttons(video, signal)).some((n) => /^(?:skip(?: ads?)?|my ad cent(?:er|re)|visit advertiser|why this ad\b.*|sponsored\b.*|video will play after ad\b.*)$/i.test(n)))
          return say("An advertisement is on, so I can’t jump. Say “skip the ad” once YouTube offers that, or ask again after it.", { done: false });
        if (!moved) return instead(`is ${await at()}`);
      }
      const n = Math.abs(want.by);
      return say(`${n % 60 ? `${n} second${n === 1 ? "" : "s"}` : `${n / 60} minute${n === 60 ? "" : "s"}`} ${want.by < 0 ? "back" : "ahead"}.`);
    }
    await call("call", it.name, PATH, FACE, { pause: "Pause", play: "Play", next: "Next", previous: "Previous" }[want.do]);
    // Whether it did is asked, not taken for granted.
    if (["pause", "play"].includes(want.do)) {
      const now = want.do === "pause" ? "Paused" : "Playing";
      let is;
      for (let i = 0; i < 20; i++) {
        is = (await players(call)).find((p) => p.name === it.name)?.status;
        if (is === now || (want.do === "pause" && is !== "Playing")) return say(said[want.do]);
        await sleep(50, undefined, { signal });
      }
      return instead();
    }
    return say(said[want.do]);
  } catch {
    signal.throwIfAborted();
    return instead();
  }
}
module.exports = { wants, act, players };
