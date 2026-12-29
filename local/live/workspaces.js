"use strict";
// "Switch to workspace five and open my mail", "take me to the next workspace", "move this window
// to workspace 3 and go there", "go back to where I was": done at once and without any model. What
// else the request says is done on the workspace it went to.
const { setTimeout: sleep } = require("node:timers/promises");
const execFile = require("node:util").promisify(require("node:child_process").execFile);
const here = require("./here");
const hyprctl = async (args, signal) => (await execFile("/usr/bin/hyprctl", args, { signal, timeout: 3000 })).stdout.trim();

const names = "one two three four five six seven eight nine ten".split(" "), order = "first second third fourth fifth sixth seventh eighth ninth tenth".split(" ");
const number = `(?:number |no\\.? ?|nr\\.? ?|#)?(?:10|[1-9]|${names.join("|")})`, nth = `(?:${order.join("|")}|10th|[1-9](?:st|nd|rd|th))`;
const kind = "(?:virtual )?(?:work[ -]?space|desktop)";
// "Workspace for" is how a dictation writes four, when nothing comes after it.
const spot = `(?:the |my |an? )?(?:${kind} (?<n>${number})|${kind} (?<heard>to|too|for)(?=[\\s.!?]*$)|(?<nth>${nth}) ${kind}|(?<way>next|previous|prior|left|right|last|other|former|empty|new|free|fresh|blank|unused|clean)(?: empty)? ${kind}|${kind} (?:on|to) the (?<side>left|right))(?![\\p{L}\\p{N}])`;
const please = "^\\W*(?:(?:hey|open ?sky|ok(?:ay)?|now|then|so|and|please|pls|just|alright|(?:can|could|would|will) you|i(?:['’]d like| want| need) (?:you )?to|let['’]?s|let us)\\b\\W*)*";
const go = "(?:(?:(?:switch|go|jump|move|change|flip|hop|skip|get|head|navigate|return|swap|shift)(?: me| us)?(?: back| over| on)?|(?:take|bring|put|send|get) (?:me|us)(?: back| over)?)(?: to| onto| into| on| in)?|(?:open|show|use|focus|activate|view|work)(?: up| on| in| me)?)";
const re = (s) => new RegExp(s, "iu");
const forms = {
  go: re(`${please}${go} ${spot}`),
  on: re(`${please}(?:on|in|over on) ${spot}(?=\\W*\\s+\\p{L})`),
  bare: re(`${please}${spot}[\\s.!?]*(?:please)?[\\s.!?]*$`),
  move: re(`${please}(?:move|send|put|bring|throw|take|shift|push) (?<what>(?:this|that|it|the|my|a|an)?(?:(?! and | then )[^,;:.!?]){0,60}?) (?:over )?(?:to|on|onto|in|into) ${spot}`),
  open: re(`${please}(?<front>(?:open|launch|start|run|bring up|pull up)(?: up)? [^;:!?]{2,120}?),? (?:on|in|onto) ${spot}[\\s.!?]*(?:please)?[\\s.!?]*$`),
  back: re(`${please}(?:(?:switch|go|jump|move|take me|bring me|get)(?: me)? )?back(?: over)? to (?:where i (?:was|came from|started)(?: before)?|the (?:one|workspace) (?:i was on|before))(?![\\p{L}\\p{N}])`),
  // Right after such a request: "and now 3", "go to the next one", "back to 1".
  more: re(`${please}(?:${go} |back to |to )?(?:the |number )?(?:(?<n>${number})|(?<way>next|previous|last|other)(?: one)?)[\\s.!?]*(?:please)?[\\s.!?]*$`),
  // The same a little later still, but only with "back".
  home: re(`${please}(?:(?:switch|go|jump|move|take me|bring me|get)(?: me)? )?back(?: over)? to (?:number )?(?<n>${number})[\\s.!?]*(?:please)?[\\s.!?]*$`),
  again: re(`${please}(?:(?:switch|go|jump|move|take me|bring me)(?: me)? )?back(?: again)?[\\s.!?]*(?:please)?[\\s.!?]*$`),
};
const this_ = /^(?:this|that|it|this one|(?:this|that|the|my)(?: (?:current|active|focused|front|open))? (?:window|app|application|program|page|one))$/i;
// "Do stuff" says nothing yet about what.
const vague = /^(?:(?:start|begin|let['’]?s|i(?:['’]ll)?) )?(?:do(?:ing)?|get(?:ting)?|work(?:ing)?|continue|go on|carry on)(?: (?:some|the|my|a few|on|with|with the))*(?: (?:stuff|things?|something|work|whatever|tasks?|done))*(?: (?:there|here|for me|done|in there|on there))*$/i;
const joins = /^\s*(?:[,;.:]\s*)*(?:and then|and also|and|then|to|where you(?: should| can)?|so (?:that )?you can)\b[\s,]*|^\s*[,;.:]+\s*/i;

const value = (s) => {
  const t = String(s).toLowerCase().replace(/^(?:number |no\.? ?|nr\.? ?|#)/, "");
  return /^\d/.test(t) ? parseInt(t, 10) : (names.indexOf(t) + 1 || order.indexOf(t) + 1);
};
function place(g) {
  if (g.n) return value(g.n);
  if (g.heard) return /^for$/i.test(g.heard) ? 4 : 2;
  if (g.nth) return value(g.nth);
  const way = (g.way ?? g.side).toLowerCase();
  if (/^(?:next|right)$/.test(way)) return "next";
  if (/^(?:previous|prior|left)$/.test(way)) return "before";
  return /^(?:last|other|former)$/.test(way) ? "last" : "empty";
}
// What comes after the workspace: { rest } or { vague }, or null when the words mean something else.
function after(text) {
  if (!/[\p{L}\p{N}]/u.test(text)) return {};
  const m = joins.exec(text);
  if (!m) return /^\s*(?:please|for me|now|thanks|thank you)\W*$/i.test(text) ? {} : null;
  let rest = text.slice(m[0].length).trim();
  if (/^to\b/i.test(m[0].trim()) && /^(?:be|become|have|the|a|an|my|\d)\b/i.test(rest)) return null;
  for (let was; was !== rest; ) (was = rest), (rest = rest.replace(joins, "").replace(/^(?:please|then|also)\s+/i, "").trim());
  const plain = rest.replace(/[.!?\s]+$/, "").replace(/\s+please$/i, "");
  if (!plain) return {};
  if (vague.test(plain)) return { vague: true };
  // "Open the files app there": there is where it is now.
  return { rest: rest.replace(/\s+(?:(?:in|on|over) there|there|on it|in it|on that (?:one|workspace)|in that (?:one|workspace))(?=[.!?\s]*$)/i, "") };
}
// { to: 5 | "next" | "before" | "last" | "empty", move?: "this" | name, stay?, rest?, vague? } or null.
// "moved": the request before this one was about a workspace. "lately": one not long ago was.
function parse(input, { moved = false, lately = moved } = {}) {
  if (typeof input !== "string" || input.length > 2000 || /\n/.test(input.trim())) return null;
  const s = input.trim().replace(/\s+/g, " ");
  let m = forms.back.exec(s);
  if (m) {
    const more = after(s.slice(m[0].length));
    return more && { to: "last", ...more };
  }
  if ((m = forms.go.exec(s) ?? forms.bare.exec(s))) {
    const more = after(s.slice(m[0].length));
    if (more) return { to: place(m.groups), ...more };
  }
  if ((m = forms.on.exec(s))) {
    const rest = s.slice(m[0].length).replace(/^[\s,;:.]+(?:please )?/i, "");
    // "On workspace 5 is my mail" says something, and asks for nothing.
    if (!/^(?:is|are|was|were|has|have|there|i|my|the)\b/i.test(rest)) return { to: place(m.groups), ...(vague.test(rest.replace(/[.!?\s]+$/, "")) ? { vague: true } : { rest }) };
  }
  if ((m = forms.open.exec(s))) return { to: place(m.groups), rest: m.groups.front };
  if ((m = forms.move.exec(s))) {
    const what = m.groups.what.trim(), more = after(s.slice(m[0].length));
    if (what && more && !/^(?:me|us)$/i.test(what)) {
      const follow = /^(?:go|follow|switch|take me|come|move)(?: (?:there|over|along|to it|with it|me|it|too))*[.!?\s]*$/i.test(more.rest ?? "");
      return { to: place(m.groups), move: this_.test(what) ? "this" : what.replace(/^(?:the|my|a|an)\s+/i, "").replace(/\s+(?:window|app)$/i, ""), ...(follow ? {} : { stay: !more.rest && !more.vague, ...more }) };
    }
  }
  if (lately && (m = forms.home.exec(s))) return { to: place(m.groups) };
  if (!moved) return null;
  if ((m = forms.more.exec(s))) return { to: place(m.groups) };
  return forms.again.test(s) ? { to: "last" } : null;
}

const usable = (list) => list.filter((w) => w.mapped && !w.hidden && w.pid !== process.pid && w.workspace?.id > 0 && /^0x[0-9a-f]+$/i.test(w.address)).sort((a, b) => a.focusHistoryID - b.focusHistoryID);
// Does it. Answers what to say, or what the rest of the request came to.
async function act(task, want, { input, signal, status = () => {}, voice }, { ctl = hyprctl, wait = 1200 } = {}) {
  const json = async (what) => JSON.parse(await ctl(["-j", what], signal));
  const say = (text, more) => task.say(text, { source: "Opensky", goal: input.slice(0, 280), user: input, ...more });
  const reach = async (is) => {
    for (const end = performance.now() + wait; ; await sleep(25, undefined, { signal })) {
      if (await is()) return true;
      if (performance.now() > end) return false;
    }
  };
  const on = async () => (await json("activeworkspace")).id;
  let was, to = want.to, clients;
  try {
    [was, clients] = [await on(), usable(await json("clients"))];
    if (to === "next") to = was + 1;
    if (to === "before") to = was - 1;
    if (to === "last") to = task.wasOn && task.wasOn !== was ? task.wasOn : ((await json("workspaces")).filter((w) => w.id > 0 && w.id !== was).length ? "previous" : null);
    if (to === "empty") to = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].find((n) => n !== was && !clients.some((c) => c.workspace.id === n)) ?? null;
    if (to === null) return say(want.to === "empty" ? "All ten workspaces have windows on them." : "I don’t know of another workspace you were on.", { paused: true });
    if (to < 1 || to > 10) return say(`You’re on workspace ${was}, and there is none ${to < 1 ? "before" : "after"} it.`, { paused: true });
    status(want.move ? "Moving the window…" : "Switching workspace…");
    if (want.move) {
      const fit = want.move === "this" ? clients.filter((c) => c.workspace.id === was).slice(0, 1) : require("./plain-open").match(want.move, clients);
      const w = fit.find((c) => c.workspace.id === was) ?? fit[0];
      if (!w) return say(want.move === "this" ? "There is no window on this workspace to move." : `I don’t see a window called “${want.move}”.`, { paused: true });
      const target = to === "previous" ? "previous" : String(to);
      await ctl(["dispatch", `hl.dsp.window.move({ workspace = "${target}", follow = false, window = "address:${w.address}" })`], signal);
      let now;
      if (!(await reach(async () => ((now = (await json("clients")).find((c) => c.address === w.address)?.workspace.id), to === "previous" ? now !== w.workspace.id : now === to)))) return say(`I couldn’t move “${w.title || w.class}”.`, { paused: true });
      to = now;
      if (want.stay) return (task.movedAt = Date.now()), say(`“${w.title || w.class}” is on workspace ${to} now.`);
    }
    if (to !== was) {
      await ctl(["dispatch", `hl.dsp.focus({ workspace = "${to}" })`], signal);
      if (!(await reach(async () => (to === "previous" ? (await on()) !== was : (await on()) === to)))) return say(`I couldn’t switch to workspace ${to}.`, { paused: true });
      if (to === "previous") to = await on();
      Object.assign(task, { wasOn: was, wentAt: Date.now() });
    }
  } catch (e) {
    signal?.throwIfAborted();
    return say("I couldn’t switch the workspace: Hyprland didn’t answer.", { paused: true });
  }
  task.movedAt = Date.now();
  here.set(to);
  const there = want.move ? `The window is on workspace ${to}, and so are you.` : to === was ? `You’re on workspace ${to} already.` : `You’re on workspace ${to}.`;
  if (!want.rest) return say(there + (want.vague ? " What shall I do here?" : ""));
  return here.within(to, async () => {
    const next = task.route(want.rest, voice ? { voice } : {}) ?? { type: "reason", text: want.rest, allowCloud: true };
    const got = await task.carryOut(next, { input: want.rest, signal, status, voice });
    signal?.throwIfAborted();
    return got;
  });
}
module.exports = { parse, act };
