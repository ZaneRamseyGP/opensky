"use strict";
// Who a typed request is about: a window that is open, or the computer, the
// web or nobody in particular. Only words are compared here. Nothing is sent,
// pressed or opened.
const { execFileSync } = require("node:child_process");
const { select, browserWindow } = require("./browser");
const words = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/'s\b/g, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
const joined = (s) => " " + words(s).join(" ") + " ";
// A short or everyday word in a title says nothing about the window.
const common = new Set(
  "this that then than from with into them they here there also have when make please page open same what your after before window windows untitled document file files home main general new list view edit tools help default first last next note notes mail photo photos music app the and for set name title".split(
    " ",
  ),
);
// "notes.txt - Text Editor" has two names, and an unsaved mark counts as none.
function names(w) {
  const title = String(w?.title ?? "").replace(/^[*•●○\s]+|[*•●○\s]+$/g, "");
  const app = String(w?.class ?? "")
    .split(".")
    .at(-1)
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ");
  return [...title.split(/\s+[-–—|·•]\s+|:\s+/), app].map((s) => s.trim()).filter((s) => words(s).join("").length >= 3);
}
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// 2 when the request names the window, 1 when it only shares a telling word.
function mentioned(input, w) {
  const text = joined(input);
  let some = 0;
  for (const name of names(w)) {
    const parts = words(name);
    if (parts.length > 1 && text.includes(joined(name))) return 2;
    if (parts.length === 1) {
      const one = escaped(name);
      // One word can be an ordinary one: "notes" is a field as well as an app.
      if (
        new RegExp("(?:^|[^\\p{L}\\p{N}])" + one + " (?:app|application|window|program)\\b", "iu").test(input) ||
        new RegExp("(?:^| )(?:in|on|inside|using|from|into) (?:the |my )?" + one + "(?=[,.;:]|$)", "iu").test(input) ||
        (/^\p{Lu}/u.test(name) &&
          new RegExp("(?:in|on|inside|using|from|into|to) (?:the |my )?" + one + "(?![\\p{L}\\p{N}]| (?:field|box|menu|button|tab|page|section|row|column|list|panel))", "u").test(input))
      )
        return 2;
    }
    if (parts.some((p) => p.length >= 4 && !common.has(p) && text.includes(" " + p + " "))) some = 1;
  }
  return some;
}

function clients() {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return null;
  try {
    return JSON.parse(
      execFileSync("/usr/bin/hyprctl", ["-j", "clients"], {
        timeout: 250,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  } catch {
    return null;
  }
}
// What is in front, and which open windows the request names.
function look(input, all = clients(), native = require("./native").nativeWindow) {
  if (!Array.isArray(all)) return null;
  const front = select(all, (w) => browserWindow(w) ?? native(w));
  const named = all
    .filter((w) => w.mapped === true && !w.hidden && w.pid !== process.pid)
    .map((w) => native(w))
    .filter((w) => w && mentioned(input, w) === 2);
  const open = all.filter((w) => w.mapped === true && !w.hidden && w.pid !== process.pid);
  const ordinary = open.map((w) => native(w)).filter(Boolean);
  return {
    front: front ?? null,
    named,
    // For a request about a page and a window together. See across.js.
    hinted: ordinary.filter((w) => mentioned(input, w) === 1),
    browsers: open.map(browserWindow).filter((w) => w && !(front && w.address === front.address && w.pid === front.pid)),
    all: ordinary,
  };
}

// ---- The words of the request ----
const polite =
  /^(?:(?:hey|ok|okay|hi)?,? ?(?:open ?sky)?[, ]+)?(?:(?:can|could|will|would) you |i(?:['’]d like| want| need) (?:you )?to )?(?:please |just |now |then |go ahead and )*/i;
// "In Mail Merge, …" or "On this form …" before the work itself.
const place = /^(?:in|on|over in|inside|using|with|from|for|within|under|at) [^,]{2,60}, ?/i;
const work =
  /^(?:add|adjust|alter|answer|append|apply|arrange|assign|attach|book|bring|bump|cancel|change|check|choose|clear|click|close|collapse|complete|confirm|copy|correct|create|cut|decrease|deselect|dismiss|draft|drag|drop|duplicate|edit|enable|disable|enter|expand|export|fill|find|finish|fix|flag|flip|go|group|hide|highlight|increase|insert|keep|link|log|lower|make|mark|merge|modify|move|mute|name|note|open|paste|pause|pick|pin|place|play|press|put|raise|record|register|remove|rename|reorder|replace|reply|reschedule|resize|reset|restore|save|schedule|scroll|search|select|set|share|show|sign|sort|split|star|start|stop|submit|swap|switch|tag|take|tap|tick|toggle|transfer|turn|type|uncheck|undo|unmark|unpin|unstar|untick|update|use|write|zoom)\b/i;
const here =
  /\b(?:this|the|that|these|those) (?:current |open |same )?(?:app|application|window|form|dialog|page|list|table|sheet|record|entry|card|panel|tab|row|column|item|section|site|contact|document|field)\b|\b(?:right )?here\b|\b(?:field|box|drop[- ]?down|checkbox|tick ?box|button|slider|menu|column|row)\b/i;
const question =
  /^(?:what|why|how|who|when|where|which|whose|is|are|was|were|does|do|did|am|has|have|should|tell me|explain|describe|summari[sz]e|look up|google|search (?:the )?(?:web|internet|online))\b/i;
// A request that is only "open my email" or "go to Settings".
const opens =
  /^(?:open(?: up)?|launch|bring up|start(?: up)?|switch to|focus|pull up|show me|show|go to|check) (?:(?:my|the|a|an) )?[\p{L}\p{N} .'-]{1,40}$/iu;
const said = (input) => String(input ?? "").trim().replace(polite, "").trim();
// Whether the words ask for something to be done, and where the work starts.
function task(input) {
  const text = said(input);
  const lead = place.exec(text);
  const body = said(lead ? text.slice(lead[0].length) : text);
  // "Write me a poem" is for the assistant, not for a window.
  if (!work.test(body) || question.test(body) || /^\w+ me\b/i.test(body)) return null;
  const joins = /(?:,| and | then |;|\. )/.test(body.replace(/"[^"]*"|“[^”]*”/g, "x"));
  return {
    body,
    where: lead?.[0],
    here: here.test(text),
    // Only bringing something up, with nothing to do in it.
    opening: opens.test(body.replace(/[.!?]+$/, "")) && !joins && !lead,
    long: words(body).length >= 5 || joins,
  };
}

const dull = new Set(
  "the and for with then that this from into onto them they their there please make sure set change update enter put add fill open close press click save apply done pick choose select move turn also just only not don without its his her our your you want need have has was are but than over under next back out off all any some new old same one two three first second last top bottom above below before after every each other type field box button menu list form page window app row name value number text item thing time today tomorrow".split(
    " ",
  ),
);
const stem = (w) => w.replace(/(?<=\p{L}{3})(?:ing|ed|es|s)$/u, "");
// How well the words fit what a window shows. "yes", "no" or "maybe".
function fits(input, { labels = [], lines = [], title = "" }) {
  const text = joined(input);
  const goal = [...new Set(words(input).filter((w) => w.length >= 3 && !dull.has(w)))];
  if (!goal.length) return "maybe";
  // A label that stands in the request as it is, longer than an everyday word.
  const whole = labels.filter((l) => {
    const p = words(l);
    return p.length && p.length <= 6 && p.some((w) => w.length >= 4 && !dull.has(w)) && text.includes(joined(l));
  });
  const shown = new Set([title, ...labels, ...lines].flatMap(words).map(stem));
  const found = goal.filter((w) => shown.has(stem(w)));
  if (whole.length >= 2 || (whole.length && found.length >= 2) || (found.length >= 2 && found.length * 2 >= goal.length))
    return "yes";
  return found.length ? "maybe" : "no";
}
// ---- Where a typed request goes ----
// "usual" is where it goes without looking at the windows. Returns another
// route when the request is work in a window that is open, or nothing.
const single = /^(?:click|press|tap|hit|push|hover|point|scroll|type|write|paste)\b/i;
// Not words to type, but words that say where the values are.
const elsewhere = /\b(?:details?|values?|data|info(?:rmation)?|numbers?|dates?|names?|text|amounts?)\b.*\bfrom\b/i;
// Words only count as an app, a chat or a lookup when that is all they ask.
const loose = new Set([undefined, "reason", "app", "lookup", "appinfo", "compose"]);
const steps = new Set(["interact", "native", "plan", "chain", "index"]);
// A page in front. Undefined means that it is not about one, and null that the
// usual way holds. What the page shows is compared later, in Task.fit().
function webPage(operator, input, usual) {
  const kind = usual?.type;
  const { own, asks, forNobody } = require("./page-intent");
  if (forNobody(input)) return null;
  // "Change the theme to the green one" can be about a menu on the page too.
  const themes = kind === "operator" && usual.intent?.kind === "themes";
  if ((kind === "operator" && !themes) || /\bwork\//i.test(input) || !(loose.has(kind) || own.has(kind) || themes)) return;
  const { front, named } = operator.look?.(input) ?? {};
  if (!front?.browser) return;
  if (named.length && mentioned(input, front) !== 2) return;
  // Another browser can't be worked in. Nothing else is in front either.
  if (!front.chrome) return null;
  const job = task(input);
  // "Open with the slow one" names no app that is here, and may name what the
  // page is about. Task.fit() compares that.
  if (job?.opening && kind !== "reason" && !(kind === "lookup" && !usual.info && words(input).length > 3)) return null;
  // "Click the red circle" may be about something without a name.
  if (kind === undefined && !job?.long) return null;
  if (job?.here && job.long && loose.has(kind) && !asks.test(input.trim())) return operator.pageTask(input) ?? null;
  return { type: "fit", text: input, usual, page: true };
}
function route(operator, input, usual) {
  if (typeof input !== "string" || input.length > 400 || /[\p{C}]/u.test(input)) return;
  const both = require("./across").route(operator, input, usual);
  if (both) return both;
  const page = webPage(operator, input, usual);
  if (page !== undefined) return page ?? undefined;
  const job = task(input);
  // Files in the Work folder have their own checked way.
  if (!job || job.opening || /\bwork\//i.test(input)) return;
  const kind = usual?.type;
  const step = kind === "operator" && steps.has(usual.intent?.kind) ? usual.intent : null;
  if (!loose.has(kind) && !step && !(kind === "proposal" && job.where)) return;
  const seen = operator.look?.(input);
  if (!seen) return;
  const { front, named } = seen;
  const web = front?.browser === true;
  const go = () => {
    const found = operator.desktopTask(input) ?? undefined;
    // Offered on a card of its own if the task gets stuck without it.
    if (found?.intent && web && front.chrome && !front.app) found.intent.near = front;
    return found;
  };
  // A page can have the name of an app. The one in front counts then.
  if (named.length && !(web && mentioned(input, front) === 2)) return go();
  if (!front) return;
  if (web) return;
  // One named control has its own review, and comes back when it isn't found.
  if (step && !job.long) return;
  if (
    step?.kind === "native" &&
    step.request?.role &&
    !/(?:,| and | then )/i.test(job.body) &&
    !(!/["“]/.test(job.body) && elsewhere.test(step.request.literal ?? ""))
  )
    return;
  if (kind === undefined && single.test(job.body) && !job.long) return;
  if (job.here && operator.sharesText?.()) return go();
  return { type: "fit", text: input, usual };
}
module.exports = { route, look, clients, mentioned, names, task, fits, words, joined };
