"use strict";
// Whether the last steps of a task worked, found out on this computer. The model says
// with them what the window shows once they have, and here that is held against the
// picture right before the last press and the one after it. Without a clear yes the
// model gets the next picture and decides, as always: a wrong "done" is worse than
// a second more.
const sight = require("./see-point-read");
const bare = require("./see-point-tap");
const { doubled, loose, matching, naming, read, whole } = require("./see-pick");
const { plain, holds, middle, grow } = sight;
const joined = (a, b) => {
  const [x, y] = [Math.min(a[0], b[0]), Math.min(a[1], b[1])];
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};

// ---- What the model wrote ----
// done if "Saved" or "Order placed": Ordered two lamps.
// done if changed: The lamp is on.
// Answers { proof, text }, or null when it is an ordinary ending.
function claim(said) {
  const s = String(said).trim();
  const head = /^\W{0,2}if\b((?:\s*"(?:[^"\\]|\\.)*"|[^":\n]){1,300}?):\s*(.*)$/is.exec(s)
    ?? /^\W{0,2}if\s+((?:(?:"(?:[^"\\]|\\.)*"|on|off|changed|closed)(?:\s*(?:,|\/|or|and)\s*(?=")|\s*[,.;-]?\s+))+)(.*)$/is.exec(s);
  if (!head) return null;
  const words = [...head[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, "$1").trim()).filter((w) => plain(w).replace(/\s/g, "").length > 1);
  const rest = head[1].replace(/"(?:[^"\\]|\\.)*"/g, " ");
  const proof = { words, all: words.length > 1 && /\band\b/i.test(rest) };
  if (/\bclose[sd]?\b|\bgone\b|\bdisappear/i.test(rest)) proof.closed = true;
  if (/\bchange[sd]?\b|\blooks? different\b/i.test(rest)) proof.changed = true;
  const way = /\b(on|off)\b/i.exec(rest)?.[1].toLowerCase();
  if (way && !words.length) (proof.changed = true), (proof.on = way === "on");
  if (!words.length && !proof.closed && !proof.changed) {
    // The quotes were left out: if Order placed or Thank you: ...
    if (!/^\W{0,2}if [^:]{2,80}:/.test(s)) return null;
    for (const w of rest.replace(/^\W*(?:it |the window )?(?:shows? |says? )?/i, "").split(/\s+or\s+|\s*[,/]\s*/i)) if (bits(w).length && bits(w).length < 6) words.push(w.trim());
    if (!words.length) return null;
  }
  return { proof, text: head[2].trim().replace(/^"([^"]*)"$/, "$1") };
}

// ---- Words in the window ----
// What an app writes when it did not work, or not yet, or asks something.
// An entry that is cut off ends in dots too: only with a verb do they mean anything.
const trouble = /\?|\b(?!\w*thing\b)\w+ing\b[^.…]{0,40}(?:…|\.{3})|\b(?:not|no|never|un\w*(?:able|saved|sent|successful\w*|available)|can['’]?t|cannot|could|couldn|didn|doesn|don|isn|wasn|won|n['’]t|errors?|fail\w*|invalid|wrong|refused|denied|declined|reject\w*|require[sd]?|must|missing|need(?:s|ed)?|please|try|again|retry|once more|busy|taken|full|closed|offline|lost|unknown|only|too|draft|pending|waiting|choose|select|enter|fill|first|before|until|will be|restart|warning|problem|sorry|oops|conflict|overlap\w*|exists?|already|zero|nothing|nobody|niet|geen|kan|fout|mislukt|verplicht|ongeldig|nicht|kein\w*|fehl\w*|ung[üu]ltig|erneut|bitte|pas|erreur|échec|impossible|veuillez|(?:sav|send|load|work|process|connect|check|updat|upload|submitt|order|reserv)ing)\b/i;
// It is still at it: "Saving…", "Please wait".
const busy = /^\W*(?:(?:sav|send|load|work|process|connect|check|updat|upload|submitt|order|reserv|book)ing|(?:please )?wait|one moment)\b[^.…?!]{0,24}(?:…|\.{1,3})?\s*$/i;
// The words an app has for a thing that was done, for the button that did it.
const past = {
  save: "saved", send: "sent", submit: "submitted|sent|received", book: "booked|confirmed", order: "ordered|order placed|order confirmed", place: "placed|ordered", add: "added", create: "created", update: "updated|saved",
  apply: "applied|saved", reserve: "reserved|confirmed", pay: "paid|payment received", export: "exported", upload: "uploaded", publish: "published", post: "posted", register: "registered|signed up", "sign up": "signed up|registered", confirm: "confirmed",
  finish: "finished|completed", complete: "completed", delete: "deleted", remove: "removed", archive: "archived", request: "requested|request sent", share: "shared", schedule: "scheduled", store: "stored|saved", import: "imported", issue: "issued",
};
const thanks = "thank you|thanks|successful|successfully|success";
// The answer to a question, or the last of several pages, says nothing of what it finishes.
const open = /\b(?:ok(?:ay)?|yes|confirm|replace|overwrite|continue|finish|done|complete|go|proceed)\b/i;
const usual = (what) => {
  const verbs = Object.keys(past).filter((v) => new RegExp("\\b" + v + "\\b", "i").test(what));
  const words = open.test(what) ? Object.values(past) : verbs.map((v) => past[v]);
  return words.length ? new RegExp("\\b(?:" + [...words, thanks].join("|") + ")\\b", "i") : null;
};
const bits = (s) => plain(s).split(" ").filter(Boolean).map(loose);
// Whether a line has these words, one after the other and each as a whole.
function has(line, words) {
  const all = bits(line), want = bits(words);
  if (!want.length) return false;
  for (let i = 0; i + want.length <= all.length; i++) if (want.every((w, k) => all[i + k] === w)) return true;
  // The reader leaves out a gap now and then.
  return want.join("").length > 5 && loose(line) === want.join("");
}
const count = (lines, test) => lines.filter((l) => test(l.text) && !trouble.test(l.text)).length;
// More often than before. "was" and "is": the lines as they were read; put together
// where one stands beside the other only when no line has the words by itself.
function more(was, is, test) {
  const [a, b] = [count(was, test), count(is, test)];
  return a || b ? b > a : count(whole(is), test) > count(whole(was), test);
}
// The same lines in the same words are nothing new, wherever they stand now.
const fresh = (was, is) => {
  const old = new Map();
  for (const l of was) old.set(loose(l.text), (old.get(loose(l.text)) ?? 0) + 1);
  return is.filter((l) => {
    const n = old.get(loose(l.text)) ?? 0;
    if (n) old.set(loose(l.text), n - 1);
    return !n;
  });
};

// ---- Whether the request is through ----
// "done if" can come after the first of two things that were asked. What the person is
// told has to speak of all of it: every name and figure of the request, and something of
// each part that asks for anything.
const asks = /\b(?:please|pls|can (?:yo)?u|could you|would you|need|needs|want|wants|should|must|move|call|name|rename|send|save|put|add|set|turn|switch|make|book|order|give|change|delete|remove|mark|create|open|close|copy|print|share|reply|answer|write|tell|remind|tick|un-?tick|export|archive|upload|download|schedule|cancel|pay|buy|play|stop|start|take|get|bring|fix|pick|choose|select|enter|fill|note|sign|press|confirm|apply|belongs?|counts?|plan|insert|replace|extend|renew|return|rotate|invite|accept|decline|assign|import|sort|clear|empty|pause|mute|lock|hide|show)\b/i;
const small = new Set("please pls can could would you your yours need needs want wants should must have has had this that these those them they their there then than with from into onto over under about after before while when what which where whose will just also only some another other same mine ours here it's its i'm i've it'll very much many more most make made give take bring back like been being were was are the and but for not don't doesn't dont can't cant isn't his her him she our out off one two today now thing things thank thanks hello instead insted sure really again already still until till first last next change move put set get fix calendar notes contacts settings menu menus app window page computer screen may".split(" "));
const said = (s) => String(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? [];
// Endings aside: "extended" speaks of "extend", "Oskar's" of "Oskar".
const stem = (w) => w.replace(/['’]s?$/, "").replace(/(?:ing|ed|es|s|e)$/, "").slice(0, 6);
function covers(goal, told) {
  const have = new Set(said(told).map(stem)), all = [...have].join(" ");
  const there = (w) => (w = w.toLowerCase()) && (have.has(stem(w)) || (stem(w).length > 3 && all.includes(stem(w).slice(0, 5))));
  const text = String(goal);
  // Names inside a sentence, and figures.
  for (const m of text.matchAll(/(?<![.!?\n]\s*|^\s*|[\p{L}\p{N}'’])(\p{Lu}[\p{L}'’]{2,}|\d+)(?![\p{L}\p{N}])/gu)) if (!small.has(m[1].toLowerCase()) && !there(m[1])) return m[1];
  for (const part of text.split(/[.;:!?\n]|,|\b(?:and|then|but|also)\b/i)) {
    if (!asks.test(part) || /\b(?:not|don['’]?t|no|never|without|leave|may|fine)\b/i.test(part)) continue;
    const words = said(part).filter((w) => (w.length > 3 || /\d/.test(w)) && !small.has(w));
    const verbs = said(part).filter((w) => asks.test(w) && !small.has(w));
    // "Please enter that" means what was said before it.
    if (/\b(?:that|this|it|them|these|those|so)\b/i.test(part) && said(part).every((w) => small.has(w) || /^(?:please|that|this|it|them|these|those|so|enter|do|set|put|make|change|update|fill|note|arrange|in|for|me|now|the|can|could|you)$/i.test(w))) continue;
    const list = words.length ? words : verbs;
    if (list.length && list.filter(there).length < list.length / 3) return part.trim();
  }
  return "";
}

// A part of a picture, as a picture of its own.
function part(pic, box) {
  const [l, t, w, h] = sight.pixels(pic, box);
  if (l === 0 && t === 0 && w === pic.w && h === pic.h) return pic;
  const gray = new Uint8Array(w * h), rgb = pic.rgb ? Buffer.alloc(3 * w * h) : null;
  for (let y = 0; y < h; y++) {
    const from = (t + y) * pic.w + l;
    gray.set(pic.gray.subarray(from, from + w), y * w);
    rgb?.set(pic.rgb.subarray(3 * from, 3 * (from + w)), 3 * y * w);
  }
  return { w, h, scale: pic.scale, x: pic.x + l / pic.scale, y: pic.y + t / pic.scale, gray, rgb, time: pic.time };
}
const frame = (pic) => [pic.x, pic.y, pic.w / pic.scale, pic.h / pic.scale];
const alike = (a, b) => a.w === b.w && a.h === b.h && a.x === b.x && a.y === b.y && a.scale === b.scale;

// Whether a field shows this text, read from a picture. Only a clear yes counts.
async function stands(point, pic, p, text, signal) {
  const want = loose(text);
  if (!want || !p) return false;
  const f = sight.face(pic, p, { wide: 900, high: 400 });
  if (!f || f.open || f.box[2] < 20 || f.box[3] < 12) return false;
  const yes = (got) => got === want || (want.length > 5 && got.includes(want.slice(0, 40))) || (want.length > 2 && got.includes(want) && got.length < want.length + 3);
  if (f.box[3] <= 56) {
    const one = await sight.line(pic, [f.box[0] + 3, f.box[1] + 3, f.box[2] - 6, f.box[3] - 6], { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), null));
    if (one && yes(loose(one.text))) return true;
  }
  const lines = await read(pic, f.box, { signal, read: point.text });
  return yes(loose(lines.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]).map((l) => l.text).join(" ")));
}

// Whether a card stands in the column it was dragged to. In a list, or where the place
// is a time of day, a little beside it is something else: there only the picture tells.
function moved({ what, spot, to }, was, is) {
  if (!what || !spot || !to || Math.abs(to.x - spot.x) < 100) return false;
  const name = what.replace(/\s+(?:card|note|tile|block|task|ticket)$/i, "");
  const [one, two] = [was, is].map((l) => matching(l, name));
  if (one.length !== 1 || two.length !== 1) return false;
  if (is.filter((l) => /\b\d{1,2}[:.]\d\d\b/.test(l.text)).length > 2) return false;
  const far = middle(two[0].box).x - middle(one[0].box).x, wanted = to.x - spot.x;
  return Math.abs(far - wanted) < Math.min(80, 0.3 * Math.abs(wanted));
}
// Whether the number beside plus and minus went by as many as the button was pressed.
const stepper = /\b(?:plus|minus|more|fewer|less|increase|decrease|increment|decrement|one (?:up|down))\b|^\W*[+−–-]/i;
function counted(steps, was, is) {
  const { spot } = steps.at(-1);
  if (!spot || steps.some((s) => !s.spot || Math.hypot(s.spot.x - spot.x, s.spot.y - spot.y) > 6)) return false;
  const row = (list) => list.filter((l) => /^\d{1,5}$/.test(l.text.trim()) && Math.abs(middle(l.box).y - spot.y) < 16 && Math.abs(middle(l.box).x - spot.x) < 260);
  const pairs = row(is).map((l) => [row(was).find((o) => Math.abs(middle(o.box).x - middle(l.box).x) < 12), l]).filter(([o, l]) => o && o.text.trim() !== l.text.trim());
  const [far] = pairs.map(([o, l]) => Number(l.text) - Number(o.text));
  return pairs.length > 0 && pairs.every(([o, l]) => Number(l.text) - Number(o.text) === far) && Math.abs(far) === steps.length;
}
// Whether the words of a pressed entry stand at a place where they did not stand before.
function shows({ what, spot }, was, is) {
  const name = naming(what);
  if (loose(name).length < 3) return false;
  const at = (l) => middle(l.box);
  return is.some((l) => l.text.length < 80 && has(l.text, name) && !trouble.test(l.text) && Math.hypot(at(l).x - spot.x, at(l).y - spot.y) > 30 && !was.some((o) => has(o.text, name) && Math.abs(at(o).y - at(l).y) < 12 && Math.abs(at(o).x - at(l).x) < 90));
}

const SURE = 550; // How long after a press a thing has to stay as it is.
const toggle = /\b(?:tick|tick ?box|check ?box|switch|toggle|radio)\b/i;
// Buttons that take what a form says.
const takes = /^\W*(?:save|send|submit|book|order|apply|confirm|reserve|pay|update|publish|post|sign up|register|place|store|request|ok|next|continue)\b/i;
// Buttons that answer a question.
const answers = /^\W*(?:ok(?:ay)?|yes|confirm|replace|overwrite|continue|save|delete|remove|discard|apply|send|book|move|rename)\b/i;
const opens = /\b(?:list|drop-?down|combo|select(?:or|ion)?|picker)\b/i;

// "seen": the screen as in the model's picture. "before": right before the last press.
// "steps": what this answer did: { kind, what, spot, text }. "finishing": the last press
// is on a button that finishes something. "gone": the window it was in has closed.
// "bars": Opensky's own windows, which are no part of it.
// Answers { ok, why }.
async function proven(point, claim) {
  const got = await judged(point, claim);
  if (!got.ok || claim.finishing || ["title", "answered", "closed"].includes(got.why)) return got;
  // A choice in a form is nothing yet while the button that takes it is still waiting there.
  const { own, bars = [], gone, signal, seen } = claim;
  if (gone) return got;
  const now = await point.shot(own ?? frame(seen), signal, seen.scale);
  const t0 = performance.now(), all = faces(now).filter((b) => !bars.some((o) => holds(o, middle(b))));
  // More than that is a table or a calendar, where the lowest are the most likely.
  const texts = await Promise.all(all.slice(-90).map((b) => sight.line(now, grow(b, -2), { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), null))));
  const left = texts.find((l) => l && l.text.length <= 28 && takes.test(l.text));
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("PROOF buttons", all.length, Math.round(performance.now() - t0));
  if (!left) return got;
  if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("PROOF but", left.text);
  return { ok: false, why: "not taken" };
}
// Everything in a window that has the size of a button: areas of one colour with an edge all
// around. Reading the whole window at once leaves out many a button, so each is read alone.
function faces(pic) {
  const s = pic.scale, w = Math.floor(pic.w / s), h = Math.floor(pic.h / s), { rgb } = pic;
  const seen = new Uint8Array(w * h), queue = new Int32Array(w * h), out = [];
  const at = (k) => 3 * (Math.floor(Math.floor(k / w) * s) * pic.w + Math.floor((k % w) * s));
  const off = (i, j) => Math.max(Math.abs(rgb[i] - rgb[j]), Math.abs(rgb[i + 1] - rgb[j + 1]), Math.abs(rgb[i + 2] - rgb[j + 2]));
  for (let from = 0; from < seen.length; from++) {
    if (seen[from]) continue;
    seen[from] = 1;
    queue[0] = from;
    const first = at(from);
    let n = 1, x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let q = 0; q < n; q++) {
      const k = queue[q], x = k % w, y = (k - x) / w, i = at(k);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let d = 0; d < 4; d++) {
        const u = d === 0 ? k - 1 : d === 1 ? k + 1 : d === 2 ? k - w : k + w;
        if ((d === 0 && !x) || (d === 1 && x === w - 1) || u < 0 || u >= seen.length || seen[u]) continue;
        const j = at(u);
        if (off(i, j) > 3 || off(first, j) > 14) continue;
        seen[u] = 1;
        queue[n++] = u;
      }
    }
    const box = [pic.x + x0, pic.y + y0, x1 - x0 + 1, y1 - y0 + 1];
    if (box[2] >= 28 && box[2] <= 420 && box[3] >= 16 && box[3] <= 64 && n > 0.45 * box[2] * box[3]) out.push(box);
  }
  return out;
}
// Whether nearly all that came up between "page" and "open" is gone again.
function undone(page, open, now) {
  let came = 0, gone = 0;
  for (let i = 0; i < page.gray.length; i += 3) {
    if (Math.abs(open.gray[i] - page.gray[i]) <= 24) continue;
    came++;
    if (Math.abs(now.gray[i] - page.gray[i]) <= 24) gone++;
  }
  return came > 800 && gone >= 0.9 * came;
}
async function judged(point, { proof, seen, own, before, steps, entered, ordered, finishing = false, gone = false, came = false, page, bars = [], titles = [], since = 0, signal }) {
  const lab = process.env.OPENSKY_PRIVATE_LAB === "yes";
  const t0 = performance.now();
  const out = (ok, why, more = "") => {
    if (lab) console.error("PROOF", ok ? "yes" : "no", why, Math.round(performance.now() - t0), JSON.stringify(proof), more);
    return { ok, why };
  };
  const last = steps.at(-1);
  if (!last || !seen || (finishing && !before)) return out(false, "blind");
  const base = finishing ? before : part(seen, before ? frame(before) : (own ?? frame(seen)));
  const box = frame(base);
  // Without words to go by, what is seen has to have stayed so for a moment: some go back
  // at once, when what they switch doesn't answer.
  const left = proof.words.length && last.kind !== "order" && !entered ? 0 : SURE - (performance.now() - since);
  if (left > 0) await point.wait(left, undefined, { signal });
  const now = await point.shot(box, signal, base.scale);
  if (!alike(base, now)) return out(false, "size");
  if (sight.dimmed(base, now, box) === "dark") return out(false, "dimmed");
  const words = (pic, area) => read(pic, area, { signal, read: point.text }).then((l) => l.filter((x) => !bars.some((b) => holds(b, middle(x.box)))));

  // What this answer chose and ticked, as it stood right before the last press: a
  // choice that was not taken shows there.
  const then = finishing ? before : now;
  const old = part(seen, frame(then));
  const boxes = steps.filter((s, i) => s.kind === "press" && s.spot && toggle.test(s.what) && (finishing ? i < steps.length - 1 : true));
  if (boxes.length && !alike(old, then)) return out(false, "size");
  for (const s of boxes) {
    const times = boxes.filter((o) => Math.hypot(o.spot.x - s.spot.x, o.spot.y - s.spot.y) < 6).length;
    if (times === 1 && !point.altered(old, then, s.spot)) return out(false, "not ticked", s.what);
  }
  // And what it typed: a field can take its old value back as soon as the caret leaves it.
  const fills = steps.filter((s) => s.kind === "fill" && s.text);
  const taken = await Promise.all(fills.map(async (s) => {
    const text = s.text.replace(/[\n\t]+$/, "");
    // It was read there right before the button was pressed.
    if (finishing && s.read) return true;
    if ((await stands(point, then, s.spot, text, signal)) !== false) return true;
    // One or two signs are seldom read. That something else stands there than before is enough.
    const f = loose(text).length < 3 && alike(old, then) && sight.face(then, s.spot, { wide: 900, high: 60 });
    return !!f && !f.open && f.box[2] > 24 && f.box[3] > 12 && !sight.identical(old, then, grow(f.box, -4)) && !point.blank(then, s.spot);
  }));
  if (taken.includes(false)) return out(false, "not typed", fills[taken.indexOf(false)].what);
  const loosely = steps.filter((s) => s.kind === "type").flatMap((s) => s.text.split(/[\n\t]/).filter((t) => bits(t).length));
  if (loosely.length) {
    const lines = loosely.length < 9 ? await words(then, box) : [];
    const all = [...lines, ...whole(lines)];
    const no = loosely.find((t) => !all.some((l) => has(l.text, t)));
    if (no) return out(false, "not typed", no);
  }
  for (const [i, s] of steps.entries()) {
    const list = steps[i - 1];
    if (s.kind !== "pick" || list?.kind !== "press" || !list.spot || !opens.test(list.what)) continue;
    if (await point.says(list.spot, s.what, signal, { pic: then }, [box[0], 0, box[2], 0]).catch(() => (signal?.throwIfAborted(), false))) continue;
    if ((await point.says(list.spot, s.what, signal, { pic: then })) || (await stands(point, then, list.spot, s.what, signal))) continue;
    // A single figure is seldom read. That there is another one now is enough.
    const f = loose(s.what).length < 3 && alike(old, then) && sight.face(then, list.spot, { wide: 900, high: 60 });
    if (f && !f.open && f.box[2] > 24 && f.box[3] > 12 && !sight.identical(old, then, grow(f.box, -4))) continue;
    return out(false, "not chosen", s.what);
  }

  const d = sight.difference(base, now, 24, bars);
  const title = proof.words.length > 0 && !proof.all && titles.some(([a, b]) => a !== b && proof.words.some((w) => has(b, w) && !has(a, w)) && !trouble.test(b));
  if (!d) return out(title, title ? "title" : "nothing");
  const area = grow(d, 24, 10);
  const room = [Math.max(box[0], area[0]), Math.max(box[1], area[1])];
  room.push(Math.min(box[0] + box[2], area[0] + area[2]) - room[0], Math.min(box[1] + box[3], area[1] + area[3]) - room[1]);
  let [was, is] = await Promise.all([words(base, room), words(now, room)]);
  // A word right beside a button is lost among the rest. Such parts are read alone.
  const parts = d.parts().filter((b) => b[2] >= 8 && b[2] < 700 && b[3] >= 8 && b[3] <= 32).slice(0, 10).map((b) => grow(b, 3));
  const alone = async (pic, had) => (await Promise.all(parts.filter((b) => !had.some((l) => holds(b, middle(l.box)))).map((b) => sight.line(pic, b, { signal, read: point.text }).catch(() => (signal?.throwIfAborted(), null))))).filter((l) => l && l.sure > 60 && bits(l.text).length);
  const [lone, now1] = await Promise.all([alone(base, was), alone(now, is)]);
  (was = [...was, ...lone]), (is = [...is, ...now1]);
  // What was typed stands in its field, whether it was taken or not.
  const typed = steps.filter((s) => s.kind === "fill" && s.spot).map((s) => [s.spot.x - 170, s.spot.y - 14, 340, 28]);
  const field = (l) => typed.some((b) => holds(b, middle(l.box)));
  const news = fresh(was, is).filter((l) => !field(l));
  // It was the dialog or form of this button that closed. Then the page is held against
  // what it was before that opened: the rest of it was there all the time.
  const old1 = page && ["press", "pick"].includes(last.kind) ? part(page, frame(now)) : null;
  if (old1 && alike(old1, now) && !sight.dimmed(old1, now, box) && undone(old1, base, now)) {
    const gap = sight.difference(old1, now, 24, bars);
    const [had, has1] = gap ? await Promise.all([old1, now].map((pic) => words(pic, grow(gap, 24, 10)))) : [[], []];
    const more1 = fresh(had, has1), odd = more1.find((l) => trouble.test(l.text));
    if (odd) return out(false, busy.test(odd.text) ? "busy" : "trouble", odd.text);
    // What was entered in it stands in the page now.
    const entered1 = steps.filter((s) => (s.kind === "fill" && s.text) || s.kind === "pick").map((s) => (s.kind === "fill" ? s.text.trim() : s.what));
    if (proof.closed || (proof.changed && gap) || entered1.some((t) => bits(t).length && more1.some((l) => has(l.text, t)))) return out(true, "closed over");
  }
  const bad = [...news, ...fresh(whole(was), whole(is)).filter((l) => !field(l))].filter((l) => trouble.test(l.text) && !proof.words.some((w) => plain(w) === plain(l.text)));
  if (bad.length) return out(false, bad.every((l) => busy.test(l.text)) ? "busy" : "trouble", bad[0].text);
  if (title) return out(true, "title");
  (was = was.filter((l) => !field(l))), (is = is.filter((l) => !field(l)));

  // Nor do words that were only just typed say anything.
  const wrote = steps.filter((s) => s.kind === "type" || (s.kind === "fill" && s === last)).map((s) => s.text);
  // A file name that was typed before the old ending has it twice now.
  if (wrote.some((t) => t.split(/[\n\t]/).some((n) => is.some((l) => doubled(l.text, n)) && !was.some((l) => doubled(l.text, n))))) return out(false, "ending twice");
  if (proof.words.length && !proof.words.some((w) => wrote.some((t) => has(t, w)))) {
    const there = proof.words.filter((w) => more(was, is, (t) => has(t, w)));
    if (proof.all ? there.length === proof.words.length : there.length) return out(true, "words", there.join("|"));
  }
  // Something came up at the very press and may have caught it. Only the words could tell.
  if (came) return out(false, "came", JSON.stringify([was, is].map((l) => l.map((x) => x.text).slice(0, 12))));
  if (finishing) {
    const says = !proof.all && usual(last.what);
    const line = says && news.find((l) => says.test(l.text) && l.text.length < 70);
    if (line && more(was, is, (t) => says.test(t))) return out(true, "usual", line.text);
    if (gone && (proof.closed || !proof.all)) return out(true, "closed");
    // A dialog that is a part of the page: its button is no longer there, and nothing
    // else has come in its place.
    if (proof.closed && news.length < 4 && point.altered(base, now, last.spot) && !(await point.says(last.spot, last.what, signal, { pic: now }))) return out(true, "closed here");
    return out(false, "no words", JSON.stringify(news.map((l) => l.text).slice(0, 12)));
  }
  if (gone && (proof.closed || (!proof.words.length && answers.test(last.what)))) return out(true, "closed");
  // The rows were read again and stand as they were wanted.
  if (last.kind === "order") return out(!!ordered && (await ordered()), "order");
  // The text that was typed stands there, and its place looks different since the Enter:
  // the field it was typed into is closed, or it stands in a list by now.
  if (entered && proof.words.length) {
    const then = alike(entered, now) ? now : part(now, frame(entered));
    // More than a caret that blinks.
    const parts = (alike(entered, then) && sight.difference(entered, then, 24, bars)?.parts().filter((b) => b[2] >= 24)) || [];
    const taken = (w) => is.some((l) => has(l.text, w) && !was.some((o) => has(o.text, w)) && parts.some((b) => sight.cross(b, grow(l.box, 8, 14))));
    if (proof.words.some((w) => wrote.some((t) => has(t, w)) && taken(w))) return out(true, "entered");
  }
  if (proof.words.length) return out(false, "no words", JSON.stringify(news.map((l) => l.text).slice(0, 12)));
  if (last.kind === "drag") return out(steps.every((s) => s.kind !== "drag" || moved(s, was, is)), "moved");
  if (last.spot && ["press", "pick"].includes(last.kind)) {
    const other = point.altered(base, now, last.spot);
    // The answer to a question that lay over the page: it is gone, and nothing came instead.
    if (other && answers.test(last.what) && news.length < 4 && sight.dimmed(base, now, box) === "light" && !(await point.says(last.spot, last.what, signal, { pic: now }))) return out(true, "answered");
    if (!proof.changed) return out(false, "no words");
    if (steps.every((s) => s.kind === "press") && stepper.test(last.what)) return out(counted(steps, was, is), "counted");
    // What was chosen in a menu stands somewhere else now: in the field, or in a caption.
    const list = steps.at(-2);
    if (last.kind === "pick" && list?.kind === "press" && list.spot && opens.test(list.what) && point.altered(base, now, list.spot)) return out(true, "chosen");
    if (other && shows(last, was, is)) return out(true, "shows");
    if (bare.risen(base, now, last.spot, bars)) return out(false, "risen");
    return out(other, other ? "changed" : "same");
  }
  return out(false, "no words", JSON.stringify(news.map((l) => l.text).slice(0, 12)));
}
// The inside of a field with something in it, or null. A pale example in an empty one
// is nothing, and neither is a text that is the same as the one typed.
async function field(point, pic, p, text, signal) {
  const f = sight.face(pic, p, { wide: 500, high: 40 });
  if (!f || f.open || f.wide || f.box[2] < 24 || f.box[3] < 14) return null;
  const inside = part(pic, [f.box[0] + 4, f.box[1] + 4, f.box[2] - 8, f.box[3] - 8]);
  let low = 255, high = 0;
  for (const v of inside.gray) (v < low && (low = v)), (v > high && (high = v));
  if (high - low < 160 || (await stands(point, pic, p, text, signal))) return null;
  return inside;
}
async function asBefore(point, was, signal) {
  const now = await point.shot(frame(was), signal, was.scale);
  return alike(was, now) && sight.identical(was, now, frame(was));
}
// Whether a press left the window just as it was right before it.
function flat(before, now, bars = []) {
  if (!before || !now || before.scale !== now.scale) return false;
  const after = part(now, frame(before));
  return alike(before, after) && !sight.difference(before, after, 24, bars);
}
// What the page says after a dialog closed that it didn't say before, when that is trouble.
async function complains(point, page, now, own, bars, signal) {
  const [one, two] = [part(page, own), part(now, own)];
  if (!alike(one, two)) return "";
  const d = sight.difference(one, two, 24, bars);
  if (!d) return "";
  const [was, is] = await Promise.all([one, two].map((pic) => read(pic, grow(d, 24, 10), { signal, read: point.text })));
  return fresh(was, is).find((l) => trouble.test(l.text) && plain(l.text).length > 5)?.text ?? "";
}
// Whether the window tells something else by now than in the picture that the model said
// "done" to: a switch that went back, or a message that came a moment later.
// "apart": where the model's own picture differs from "seen", which is taken a moment later.
async function turned(point, { seen: all, own, spot, apart = [], bars = [], signal }) {
  const seen = own ? part(all, own) : all;
  const now = await point.shot(frame(seen), signal, seen.scale);
  if (!alike(seen, now)) return "";
  const d = sight.difference(seen, now, 24, bars);
  if (spot && apart.some((b) => Math.abs(middle(b).x - spot.x) < 24 && Math.abs(middle(b).y - spot.y) < 14)) return "What you pressed last looks different again.";
  if (!d && !apart.length) return "";
  if (d && spot && point.altered(seen, now, spot)) return "What you pressed last looks different again.";
  const [was, is] = d ? await Promise.all([seen, now].map((pic) => read(pic, grow(d, 24, 10), { signal, read: point.text }))) : [[], []];
  const missed = apart.length ? await read(now, grow(apart.reduce(joined), 24, 10), { signal, read: point.text }) : [];
  // What only stands between two places that changed is read again too, and is no news.
  const drawn = ({ box: [x, y, w, h] }) => {
    for (let u = x + 16; ; u += 48) {
      if (d.at({ x: Math.min(u, x + w), y: y + h / 2 })) return true;
      if (u >= x + w) return false;
    }
  };
  // A new line differs along its words. A letter here and there is only drawn otherwise.
  const newer = ({ box }) => new Set(apart.filter((b) => holds(box, middle(b))).map((b) => Math.floor(b[0] / 8))).size * 32 > box[2];
  const line = [...fresh(was, is).filter(drawn), ...missed.filter(newer)].find((l) => trouble.test(l.text) && plain(l.text).length > 8 && !bars.some((b) => holds(b, middle(l.box))));
  return line ? `The window says now: "${line.text.slice(0, 120)}".` : "";
}
module.exports = { complains, claim, covers, flat, moved, shows, field, asBefore, turned, proven, has, fresh, more, trouble, usual, part, faces };
