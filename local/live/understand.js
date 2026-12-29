"use strict";
// People word the same job in endless ways. The fast cloud model turns a
// typed request into one known job. It sees the request only, and it can't
// do anything: each job still goes through its own checks and review card.
// Every name and value must come from what the person typed.
const system = `Turn one request to a desktop assistant into JSON. The request is from the user. Reply with JSON only, no other text. Choose exactly one job:
{"job":"theme","to":"dark"|"light"} change the computer's appearance.
{"job":"sort","dir":"Work/...","folders":["A","B"]} move files in a folder into named category folders. Use "folders":null when they should be sorted by file type.
{"job":"rename","dir":"Work/...","what":"photos"|"videos"|"songs"|"documents"|"files","base":"trip-","digits":1,"first":1,"last":5} rename files to a numbered series. "base" is the text before the number, with its separator. "digits" is how many digits the first number shows, so 01 is 2. Use "last":null when no final number or count was given.
{"job":"table","from":"Work/x.pdf","to":"Work/y.csv"} copy the table in a PDF into a new spreadsheet. Use "to":null when no name was given.
{"job":"copy","label":"invoice total","from":"Work/a.txt","to":"Work/b.txt"} find one labelled value in a text file and write it to another text file. "label" is the words that name the value.
{"job":"repeat","label":"red target"} press the same button or link again each time it comes back. "label" is its name without "button". Only when it keeps reappearing, not when several are on the page at once.
{"job":"page"} do something in the page, app or browser tabs already open: fill or change fields (also in a booking or order form that is already open), click, scroll, write a draft, move information between tabs.
{"job":"none"} anything else, including questions (also questions about the page or about what happened), explanations, a phone, TV, lamp or any other device, web searches, opening apps, sending, buying, deleting, a request with more than one of these jobs, a request that says not to do it, or one missing a detail the job needs.
"page", when given, says that a web page is open in front of the user: how many text fields, menus, boxes and buttons it has, "named", the words of the request that also stand on one of those, and "shared", its words that stand only in the text around them. You are told nothing else about it. With it, choose
{"job":"page"} also for a remark that gives something to put in, pick or change there, even if it names no field: a fact, name, number, choice, wish, need or correction. Someone who has a form open and tells you how something is, was or should be wants it on the form, in a field, menu, box or remark, also when "named" is empty and the words are vague. You are not told what the fields are, so do not call it unclear. Only greetings, thanks, feelings about you and small talk are not that. "waiting" means that a question about the page was just put to the user, and a reply to it is "page". This also holds when it ends with sending, ordering or handing in that form. Those steps are left to the user later.
{"job":"read"} for a question whose answer would stand on that page, going by "named" and "shared" or by words like "they", "it" and "this one" that need something in front of the user. So is a question about "the" thing, price, date, place or rule that the user has not explained, or about what "you" or "they" do, when general knowledge could not answer it. Known works, people and places are general knowledge.
An order that would make sense without any page, and shares no word with it, is "none". These words alone do not decide. General knowledge, sums with numbers from the request, advice, stories, translations and new texts that belong to no field stay "none". So do this computer's own sound, light, battery, network, storage, windows, apps and files, and opening a site or a tab, unless a field, form or page is meant.
Copy names, folders and values exactly as typed, without correcting them. A folder name can have several words, as in "Work/audio takes". Files and folders are inside Work: if the user names one without a folder, add "Work/" in front. Never invent a name or value.`;
const shapes = {
  theme: ["to"],
  sort: ["dir", "folders"],
  rename: ["dir", "what", "base", "digits", "first", "last"],
  table: ["from", "to"],
  copy: ["label", "from", "to"],
  repeat: ["label"],
  page: [],
  read: [],
};
const media = ["photos", "videos", "songs", "documents", "files"];
const otherDevice =
  /\b(?:phone|iphone|android|tablet|ipad|tv|television|watch|lamp|bulb|car|console|kindle|(?:his|her|their|work|other|office) (?:computer|laptop|pc|mac))\b/i;
const fold = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[\s_-]+/g, " ")
    .trim();
const text = (s, max = 120) =>
  typeof s === "string" &&
  s.trim() === s &&
  s.length > 0 &&
  s.length <= max &&
  !/[\p{C}\p{Zl}\p{Zp}]/u.test(s);
const whole = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;

// "Work/trip" is fine when the person typed "trip" or "the trip folder".
function typed(path, said) {
  if (!text(path) || !/^Work\/./.test(path) || path.includes("..")) return false;
  return path
    .slice(5)
    .split("/")
    .every((part) => part && said.includes(fold(part)));
}
function check(reply, request, page) {
  let j;
  try {
    j = JSON.parse(reply);
  } catch {
    return null;
  }
  const keys = j && typeof j === "object" && shapes[j.job];
  if (
    !Array.isArray(keys) ||
    Object.keys(j).sort().join() !== ["job", ...keys].sort().join()
  )
    return null;
  const said = fold(request);
  switch (j.job) {
    case "theme":
      return ["dark", "light"].includes(j.to) && !otherDevice.test(request)
        ? { kind: "theme", to: j.to }
        : null;
    case "page":
      return { kind: "page" };
    case "read":
      return page ? { kind: "read" } : null;
    case "repeat":
      return text(j.label, 60) && said.includes(fold(j.label))
        ? { kind: "repeat", label: j.label }
        : null;
    case "sort": {
      if (!typed(j.dir, said)) return null;
      if (j.folders === null) return { kind: "sort", dir: j.dir };
      const names = j.folders;
      if (
        !Array.isArray(names) ||
        !whole(names.length, 2, 10) ||
        !names.every((n) => text(n, 60) && !n.includes("/") && said.includes(fold(n))) ||
        new Set(names.map(fold)).size !== names.length
      )
        return null;
      return { kind: "sort", dir: j.dir, folders: names };
    }
    case "rename": {
      const { dir, what, base, digits, first, last } = j;
      if (
        !typed(dir, said) ||
        !media.includes(what) ||
        typeof base !== "string" ||
        !text(base.trim(), 60) ||
        /[\/\d]$/.test(base) ||
        !said.includes(fold(base)) ||
        !whole(digits, 1, 4) ||
        !whole(first, 0, 9999) ||
        !(last === null || whole(last, first, 9999))
      )
        return null;
      return { kind: "rename", dir, what, base, digits, first, ...(last !== null && { last }) };
    }
    case "table":
      if (!typed(j.from, said) || !/\.pdf$/i.test(j.from)) return null;
      // A made-up name is dropped. The job then picks one and shows it.
      return j.to !== null && typed(j.to, said)
        ? { kind: "table", from: j.from, file: j.to }
        : { kind: "table", from: j.from };
    case "copy":
      return typed(j.from, said) &&
        typed(j.to, said) &&
        j.from !== j.to &&
        text(j.label, 60) &&
        // Allow for one mistyped word. The value found is shown before saving.
        fold(j.label).split(" ").filter((w) => !said.includes(w)).length <=
          (fold(j.label).includes(" ") ? 1 : 0)
        ? { kind: "copy", label: j.label, from: j.from, to: j.to }
        : null;
  }
}
// Plain questions skip this step, so they are not slowed down.
const question =
  /^(?:so |ok |and )?(?:what|why|how|who|when|where|which|whose|is|are|was|were|does|do|did|am|has|have|should|tell me (?:about|why|how|what))\b/i;
const names = /\bwork\/|\.(?:txt|pdf|csv|md)\b/i;
const worthAsking = (s) => names.test(s) || !question.test(s.trim());
// Null means "not one of these jobs", so the usual answer follows. "page" is
// what page-intent.js tells about the page in front, if there is one.
async function understand(fast, request, signal, page) {
  if (
    typeof request !== "string" ||
    !request.trim() ||
    (!page && !worthAsking(request)) ||
    request.length > 600 ||
    !require("./consent").may(request) ||
    fast?.ready("text") !== true
  )
    return null;
  try {
    const reply = await fast.ask({
      scope: "text",
      system,
      text: JSON.stringify({ request, ...(page && { page }) }),
      signal,
      ms: page ? 4000 : 2500,
    });
    signal?.throwIfAborted();
    return check(reply, request, page);
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
// Sends nothing but the fixed instructions above.
function prepare(fast) {
  try {
    if (fast?.ready("text") === true) fast.prepare(system);
  } catch {}
}
module.exports = { understand, worthAsking, prepare, check, system };
