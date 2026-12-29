"use strict";
// What the model means when it ends with a question. A real one leaves something to the
// person: which of two, or a value that stands nowhere. Any other says only that it can't
// get at something, or wants to be told to go on, and then it isn't the person's turn.
const plain = (s) => String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s) => plain(s).match(/[\p{L}\p{N}]+/gu) ?? [];
// About the way there and not about the matter: "Should I press Assign?", "Shall I stop?"
const way = /\b(?:(?:should|shall|may|can|could|must) (?:I|we)|(?:do|would) you (?:want|like) me to|want me to)\s+(?:(?:also|then|now|first|just|still|instead|rather|please)\s+)*(?:press|click|open|look|search|scroll|try|go on|go ahead|go back|continue|carry on|keep (?:going|trying|looking)|proceed|start|stop|end|quit|wait|leave (?:it|this|that|the)|fix|use the|check (?:the|whether|if|another|for))\b/i;
// Of the window itself: where it is and how it is reached is for the one who sees it.
const parts = /\b(?:buttons?|menus?|tabs?|windows?|pages?|screens?|panels?|dialogs?|options?|links?|icons?|fields?|apps?|files?|folders?|programs?|actions?|scroll\w*)\b/i;
const seeks = /\bwhere(?:['’]s| is| are| can| do| does)\b(?!.*\bshould\b)|\bhow (?:do|can|should|does)\b|\bwhat (?:do|did|does) (?:you|it|that|this) mean\b|\bwhat (?:should|shall|can|must) (?:I|we) do\b|\bwhat (?:would|do) you (?:like|want) me to do\b|\bwhat (?:the|that|this|your)\b[^?]*\b(?:says?|shows?|contains?|holds?)\b/i;
const value = /\b(?:what|which|when|who|whom|whose|how (?:many|much|long|often|big|old)|at what|where (?:should|shall|must|to))\b/i;
// What a person may have to give.
const given = /\b(?:amounts?|dates?|days?|times?|numbers?|names?|address(?:es)?|prices?|reasons?|passwords?|codes?|texts?|titles?|sizes?|colou?rs?|e-?mails?)\b/i;
const matter = /\b(?:limit|budget|above|more than|less than|too (?:expensive|dear|much|late|early|long|short|many|few)|sold out|fully booked|(?:is|are|was) (?:full|taken)|already (?:booked|taken|has|have|paid)|overlaps?|clash(?:es)?|out of stock|contradicts?|doesn['’]t match|do not match|don['’]t match)\b/i;
// It knows where to look and wasn't there.
const closed = /\b(?:is|are|was)(?: not|n['’]t) (?:yet )?(?:open(?:ed)?|loaded|in view|up)\b|\b(?:can(?:not|['’]t)|could(?: not|n['’]t)|unable to|not able to|no way to) (?:\w+ )?(?:open|reach|access|get|load|switch|show)\b/i;
// Things that a question names and the request doesn't: names, figures, words in quotes.
function things(text, request) {
  const known = new Set(words(request)), out = new Set();
  const own = (t) => words(t).filter((w) => !known.has(w)).join(" ");
  // "the Assign button", "press Assign": of the window, no choice of the person.
  const bare = text
    .trim()
    // The first word of a sentence is written large anyway.
    .replace(/(^|[.?!:]\s+)(\p{Lu}[\p{L}'’-]*)(?!\s+\p{Lu})/gu, "$1")
    .replace(/["“”][^"“”]{1,80}["“”]\s+(?:buttons?|menus?|tabs?|options?|links?|actions?)\b/g, " ")
    .replace(/\b(?:an?|the|only|one)\s+(?:\p{Lu}[\p{L}-]*\s+){1,4}(?:buttons?|menus?|tabs?|options?|links?|actions?)\b/gu, " ")
    .replace(/\b(?:press|click|pick|choose|open)\s+["“]?(?:\p{Lu}[\p{L}-]*\s?){1,3}["”]?/gu, " ");
  // Two of one name are still two: "Chickpeas" and "Chickpeas, dried".
  const quoted = [...bare.matchAll(/["“]([^"“”]{1,80})["”]/g)].map(([, q]) => plain(q).trim()).filter(Boolean);
  for (const q of quoted) if (own(q) || quoted.some((o) => o !== q && o.includes(q))) out.add(q);
  for (const [q] of bare.replace(/["“][^"“”]{1,80}["”]/g, " ").matchAll(/(?:\p{Lu}[\p{L}'’-]+)(?:\s+\p{Lu}[\p{L}'’-]+)*|(?<![\p{L}\p{N}])\p{N}[\p{N}.,:/-]*\p{N}|(?<![\p{L}\p{N}])\p{N}(?![\p{L}\p{N}])/gu)) if (own(q)) out.add(own(q));
  return out;
}
// "Ada Kerr" and "Ada Lund", when the request says only "Ada".
function namesakes(text, request) {
  const known = new Set(words(request)), all = new Map();
  for (const [q] of text.matchAll(/\p{Lu}[\p{L}-]+\s+\p{Lu}[\p{L}-]+/gu)) {
    const [first, last] = words(q);
    if (known.has(first) && !known.has(last)) all.set(first, (all.get(first) ?? new Set()).add(last));
  }
  return [...all.values()].some((l) => l.size > 1);
}
const sentences = (s) => String(s).replace(/\s+/g, " ").match(/(?:[^.?!]|[.?!](?=[^\s"”)]))+[.?!"”)]*/g) ?? [];
// Whether the question leaves something to the person that no window tells: "choice", or
// "value" for one that stands nowhere.
function real(text, request = "") {
  const all = sentences(text), questions = all.filter((s) => /\?["”)]*\s*$/.test(s));
  // Or asks "Which Ada?"
  if (questions.length && (namesakes(text, request) || /\b[Ww]hich \p{Lu}[\p{L}-]+(?=\s*[?,.]|\s+(?:is|do|did|has|should|shall)\b)/u.test(text))) return "choice";
  // What is wrong with the matter itself: "It costs 60, above your limit. Shall I order it?"
  if (questions.length && matter.test(text) && !closed.test(text)) return "choice";
  for (const q of questions) {
    const many = things(q, request).size;
    // "Ada Kerr or Ada Lund?"
    if (many > 1 && (/\bor\b/i.test(q) || !way.test(q))) return /\band\b/i.test(q) && !/\bor\b|\bwhich(?: one)? of\b/i.test(q) && value.test(q) ? "value" : "choice"; // "Which number goes to North, South and East?"
    if (way.test(q) || seeks.test(q)) continue;
    // "Should I charge it all the same?"
    if (/\b(?:should|shall) (?:I|we|it|they)\b|\b(?:do|would) you (?:want|like) me to\b/i.test(q) && !value.test(q) && !parts.test(q) && !lacks.test(text) && !closed.test(text)) return "choice";
    // "Tea or coffee?"
    if (/\S,? or (?!(?:is|are|do|does|should|shall|can|could|will|not|what|where|how|which|else|any\w*|some\w*|another|stop|leave|try|go|just)\b)\S/i.test(q) && !parts.test(q)) return "choice";
    // It would stand somewhere that wasn't opened.
    if (!value.test(q) || closed.test(text)) continue;
    const asks = q.slice(q.search(value));
    // "Which one?", "Which account shall it be paid from?"
    if (/\b(?:which|whose|who|whom)\b/i.test(asks)) {
      if (!parts.test(asks) && !lacks.test(text)) return "value";
      if (/\bwhich\b/i.test(asks) && !given.test(asks)) continue;
    }
    // "What date shall I enter?"
    if (!parts.test(asks.replace(/\b(?:in|into|for|on) (?:the|this|that) [\p{L} ]{0,30}(?:field|box|page|form|window|file)\b/giu, "")) || given.test(asks)) return "value";
  }
  return false;
}
// Where the request says that something stands: "the code from the handbook".
const sources = (request) => [...plain(request).matchAll(/\b(?:from|in|on|per|see|according to) (?:the|my|our|his|her|their|this|that) ((?:[\p{L}-]+ ){0,2}?[\p{L}-]+)(?=[^\p{L} -]| (?:and|or|then|to|for|as|with|of|on|in|at|by|says?|into|is|are)\b|$)/gu)].map(([, s]) => s).filter((s) => words(s).some((w) => !common.test(w)));
const common = /^(?:.{1,3}|files?|sheets?|notes?|pages?|windows?|forms?|lists?|tables?|apps?|browser|columns?|rows?|lines?|folders?|documents?)$/;
// One of them that the question speaks of, and that nothing which was opened shows.
const unread = (text, request, seen) => sources(request).find((s) => words(s).some((w) => w.length > 3 && words(text).includes(w)) && !words(s).some((w) => w.length > 3 && plain(seen).includes(w)));
// "There is no locker option", "I can't open it from here".
const lacks = /\b(?:no|without|only)\b[^.;,?]{0,40}\b(?:buttons?|menus?|tabs?|windows?|options?|links?|actions?|way|choice)\b|\b(?:can(?:not|['’]t)|could(?: not|n['’]t)|unable to|not able to|don['’]t see|do not see)\b/i;
// The same without a question mark: "I'm stopping here", when nothing was finished.
const stops = /\bI(?:['’]m| am|['’]ll| will| have to| must)? ?(?:stop(?:ping|ped)?|end(?:ing)?|giv(?:e|ing) up|leav(?:e|ing) it)\b(?: \w+){0,2}? (?:here|now|there|at this point|up)\b|\bI(?:['’]m| am) (?:stopping|giving up|stuck)\b/i;
const over = /\b(?:confirm\w*|again|twice|second (?:one|time)|already|was (?:sent|placed|ordered|booked|posted|submitted|saved)|went (?:out|through)|finished|complete[d]?|is done)\b/i;
// The same in so many words. What is said to be "not complete" isn't over.
const unfinished = /\bI(?:['’]ve| have)? stopped (?:without|before) (?:finishing|completing|(?:it|the (?:request|task|work)) (?:was|is) (?:finished|complete|done))|\b(?:stopp?(?:ing|ed)|end(?:ing|ed)?) (?:here )?without (?:finishing|completing)\b|\bthe (?:request|task|work|job) (?:is|was) (?:not|n['’]t|only partly|only partially|still not) (?:yet |fully )?(?:complete|completed|finished|done)\b|\bI (?:can(?:not|['’]t)|could(?: not|n['’]t)|(?:am|was) (?:not able|unable) to) (?:complete|finish) (?:this|the|your|that)(?: \w+)? (?:request|task|work|job)\b|\bI can(?:not|['’]t) (?:go|get) (?:any )?further\b|\b(?:someone|somebody|you) (?:else )?(?:needs?|has|have|will have) to finish (?:it|this|the (?:rest|request|task|work))\b/i;
const stopping = (text) => unfinished.test(text) || (stops.test(text) && !over.test(text));
// At any length when it is said outright. In a long text "then I'll stop there" may be a plan.
const halted = (text) => unfinished.test(text) || (stops.test(text) && (String(text).length < 700 || /\bI(?:['’]m| am) (?:stopping|giving up|stuck)\b/i.test(text)));
// An answer without a single action line. After a step it is an end, however long it is: a
// question ("ask"), giving up ("gave") or a report ("done"). It is none ("") if it tells the
// next step of its own, is a step in other words, or is only a scrap.
const own = /\b(?:let me|(?:I['’]ll|I will|I(?:['’]m| am) (?:going|about) to|I (?:still |first |now )?(?:need|have|want) to|I (?:should|must))(?! (?:not|never|leave|stop|own|say|mention|add that|note|know)\b)|now I (?!have\b|see\b)|next,? I|(?:trying|looking|checking) (?:to|for))\b/i;
const step = /^(?:now |next,? |then |first,? )?(?:press|click|open|rename|select|scroll|type|pick|go|back|wait|find|look|check|ctrl)\b(?![:,])|^next\W*$/i;
// The same in words that a report may begin with too, so only where nothing else in it speaks
// for a report: "Untick the box, check the summary", "Saving it over the old file", "so I'm
// checking the window again". Such an answer is asked for once more, and not twice in a row.
const steps = /^(?:now |next,? |then |first,? )?(?:un)?(?:tick|check|choose|fill|save|submit|close|confirm|switch|drag|enter|apply|expand|unfold)\b(?: (?:in|on|off|out))? (?:the|an?|it|its|this|that|both|all|each|every|["“])(?![^.!?]*\b(?:is|are|was|were|has|have|had)\b)/i;
const going = /^(?:saving|opening|pressing|clicking|checking|closing|choosing|picking|selecting|scrolling|searching|ticking|unticking|typing|filling|entering|looking|setting)\b(?![^.!?]*(?:,|\b(?:is|are|was|were|has|have|had|would|could|can|cannot|may|might|will|did|does|costs?|takes?|failed|left|changed|brought|gave|made|opened|showed)\b))/i;
const busy = /\bI(?:['’]m| am) (?:now |just |still )?(?:opening|pressing|clicking|checking|saving|scrolling|searching|selecting|filling|typing|looking)\b|\bI (?:look|check|try) (?:again|once more|further)\b/i;
const theirs = /\b(?:you|your|please|(?:tell|give) me)\b/i;
const refused = /\bI(?:['’]m| am) not (?:going to|able to) (?:continue|carry (?:on|out)|go on|do this)\b|\bI won['’]t (?:continue|carry on|go on)\b|\bI can(?:not|['’]t) (?:continue|carry (?:on|out)|finish)\b|\bstopped (?:\w+ )?without \w+ing any(?:thing)?\b/i;
const failed = /\bI (?:can(?:not|['’]t)|could(?: not|n['’]t)|(?:was|am) (?:unable|not able) to)\b/i;
const nothing = /\bnothing (?:was|has been|is) (?:sent|changed|entered|saved|booked|posted|ordered|done)\b|\bI (?:haven['’]t|have not|didn['’]t|did not) (?:\w+ or )?(?:sent?|chang(?:e|ed)|enter(?:ed)?|book(?:ed)?|post(?:ed)?|order(?:ed)?|sav(?:e|ed)|made?) (?:or \w+ )?any(?:thing)?\b(?! (?:else|other))/i;
// "again": it was asked for once more already, and is taken as it is.
const ending = (answer, again = false) => {
  const s = String(answer).replace(/^\s*#.*(?:\n+|$)/, "").replace(/<br\s*\/?>/gi, " ").trim();
  if (/[{}]/.test(s) || /(?:^|\s)\d{1,4} \d{1,4}\s*$/m.test(s) || (s.match(/\p{L}+/gu) ?? []).length < 6) return "";
  const parts = s.split(/(?<=[.!?:;])\s+|\n+/).map((p) => p.replace(/^[-*\s]+/, "")).filter(Boolean);
  const last = stops.test(parts.at(-1) ?? "");
  const wants = parts.some((p) => /^(?:please )?(?:tell me|give me|answer)\b/i.test(p));
  if (!last && !wants && parts.some((p) => !theirs.test(p) && (own.test(p) || step.test(p)))) return "";
  if (!again && !last && !wants && !stopping(s) && parts.some((p, i) => !theirs.test(p) && ((!i && steps.test(p)) || going.test(p) || busy.test(p)))) return "";
  if (stopping(s) || refused.test(s) || (nothing.test(s) && (failed.test(s) || /\bplease (?:open|tell|give)\b/i.test(s)))) return "gave";
  return /\b(?:which|what|who|whose|when|where|(?:do|would|could|can) you|should I|shall I)\b[^.?!]*\?(?:\s[^?]{0,140})?$/i.test(s) || wants ? "ask" : "done";
};

// ---- An ending that isn't one ----
// Only looked for, opened or told: nothing on the screen has to be different afterwards.
const looks = /^(?:what|which|who|whom|whose|when|where|why|how|is|are|was|were|do|does|did|has|have|tell (?:me|us)|say|find|look|read|show|open|go|scroll|see|check|compare|count|list|summari[sz]e|explain|describe|search|watch|close|play|pause|bring|switch to|let me know|give me)\b/;
const polite = /^(?:(?:actually|wait|no|nope|sorry|oops|oh|well|first|hold on|please|pls|hey|hi|ok(?:ay)?|now|then|also|and|so|just|i (?:want|need|would like|['’]d like) (?:you )?to|(?:can|could|would|will) you)\b[\s,]*)+/;
function changes(request) {
  const parts = plain(request).split(/[.;!?\n]+|,|\b(?:and|then|but)\b/).map((p) => p.trim().replace(polite, "")).filter((p) => /\p{L}{2}/u.test(p));
  return parts.length > 0 && !looks.test(parts[0]) || parts.slice(1).some((p) => does.test(p));
}
const does = /^(?:put|enter|write|type|fill|add|set|turn|switch|move|change|rename|delete|remove|send|save|book|order|buy|pay|create|make|mark|tick|untick|copy|update|correct|replace|submit|sign|post|reply|answer|cancel|reserve|assign|insert|note|record|store|upload|export|share|print|sort|apply|pick|choose|select|extend|return|tell (?!me|us)|ask|invite|remind|pin|assign|fix)\b/;
// "if one is free": then nothing done can be right.
const conditional = /\b(?:if|unless|otherwise|in case|only when|as long as)\b/i;
// Files that a request names, without the folders before them: a window shows only the name.
const endings = /^(?:txt|md|log|rtf|tex|od[tsp]|csv|tsv|pdf|xlsx?|docx?|pptx?|png|jpe?g|gif|webp|svg|heic|tiff?|zip|tar|gz|xz|7z|json|xml|ya?ml|toml|ini|cfg|conf|env|html?|css|jsx?|tsx?|py|sh|rs|go|java|sql|db|ics|epub|eml|mp[34]|m4a|wav|flac|ogg|mkv|mov|webm)$/i;
const web = /^(?:com|org|net|edu|gov|mil|int|info|biz|io|dev|app|ai|tv|shop|store|online|site|blog|cloud|news|page|xyz|eu|[a-z]{2})$/i;
const next = /^(?:a|an|the|and|or|but|then|also|if|so|to|in|on|at|is|it|its|i|we|you|he|she|they|this|that|when|now|not|no|yes|for|from|with|by|do|send|save|put|add|set|open|call|tell|ask|then|after|please)$/i;
const tools = /^(?:node|vue|next|nuxt|react|express|three|d3|chart|backbone|ember)\.js$/i;
function named(request) {
  const out = new Set();
  for (const [all, start = "", folders = "", base, end] of String(request).matchAll(/(?<![\p{L}\p{N}_@/\\.~:-])(~[\\/]|\.{1,2}[\\/]|[a-z]:[\\/]|[\\/])?((?:[\p{L}\p{N}_.-]+[\\/])*)([\p{L}\p{N}_][\p{L}\p{N}_.-]*)\.([a-z0-9]{1,5})(?![\p{L}\p{N}_@/\\-]|\.[\p{L}\p{N}])/giu)) {
    // "example.com/notes.txt"
    const site = !start && /^[^\\/]*\.([a-z]+)[\\/]/i.exec(folders);
    if (site && web.test(site[1]) && !endings.test(site[1])) continue;
    if (!endings.test(end)) {
      // Prices, times and versions, "e.g.", and a sentence that goes on without a space.
      if (!/^[a-z]/.test(end) || !/\p{L}{2}/u.test(base) || next.test(end)) continue;
      if (!start && !folders && web.test(end)) continue;
    } else if (!start && !folders && tools.test(all)) continue;
    out.add(`${base}.${end}`.toLowerCase());
  }
  return [...out];
}
// A press that shares a word with the request may be what was asked: "2 weeks".
const figures = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1 };
const small = /^(?:the|of|button|row|on|in|for|to|and|1|is|off|entry|card|field|it|my|page|window|file)$/;
const tokens = (s) => words(s).map((w) => String(figures[w] ?? w).replace(/s$/, "")).filter((w) => !small.test(w));
const shares = (what, request) => tokens(what).some((w) => tokens(request).includes(w));
// Whether a step may have changed something. Opening, looking, scrolling and searching don't.
const decides = /\b(?:send|submit|post|pay|buy|order|book|delete|remove|apply|save|add|create|export|import|upload|download|generate|finish|complete|place|request|report|reserve|start|run|ok(?:ay)?|done|confirm|yes|assign|extend|return|check ?in|store|mark|move|set|turn|record|print|share|sign|cancel|duplicate|archive|rename|replace|accept|agree|enable|disable|reset|undo|play|pause)\b/i;
const sets = /\b(?:switch|tick|check ?box|box|radio|toggle|slider|plus|minus|star|colou?r|cell|knob|key|day|hour|chip|swatch|preset|tile|photo)\b|^\W*[+\-−–]/i;
const seeking = /\b(?:search|find|filter|address bar|url|look ?up)\b/i;
const moves = /^(?:ctrl\+(?:f|l|t|c|a|tab|pg\w+|page\w+|home|end|r)|alt\+\w+|escape|esc|tab|shift\+tab|up|down|left|right|page_?(?:up|down)|home|end|f\d+)$/i;
// By its name it only leads to something else. Of any other press nobody knows.
const opens = (what) => /…|\.{3}/.test(what) || (/\b(?:file|folder|tab|page|link|menu|row|entry|heading|arrow)\W*$/i.test(what) && !decides.test(what) && !sets.test(what)) || named(what).length > 0 || /^\W*(?:open|show|view|details?|more|back|next|previous|help|files?|menu|recents?|home|search|find|settings|close|cancel|not now|later|got it|dismiss|x)\b/i.test(what);
function alters({ kind, what = "", keys = [] }, request) {
  if (kind === "drag" || kind === "order") return true;
  if (kind === "fill" || kind === "type") return !seeking.test(what);
  if (kind === "key") return keys.some((k) => !moves.test(k));
  if (kind !== "press" && kind !== "pick") return false;
  if (opens(what)) return false;
  return decides.test(what) || sets.test(what) || shares(what, request);
}
// Its own words that a part wasn't done. It is one sign of several, and never the only way.
const away = "open(?:ed)?|read|review(?:ed)?|check(?:ed)?|look(?:ed)? (?:at|into|through)|reach(?:ed)?|find|found|finish(?:ed)?|complet(?:e|ed)|do|done|get|access(?:ed)?|load(?:ed)?|go through|gone through|be (?:opened|read|reviewed|reached|found|entered|done|loaded|checked|finished|completed|added)";
const work = "enter(?:ed)?|includ(?:e|ed)|updat(?:e|ed)|fill(?:ed)?|add(?:ed)?|process(?:ed)?|cover(?:ed)?|handl(?:e|ed)|pay|paid|book(?:ed)?|send|set|mov(?:e|ed)|chang(?:e|ed)|creat(?:e|ed)";
const not = "(?:\\bnot|n['’]t|\\bnever|\\bunable to|\\bcannot)\\s+(?:(?:yet|all|been|have|also|even|able to|any of)\\s+){0,2}";
const unopened = new RegExp(`${not}(?:${away})\\b|\\b(?:left (?:undone|unread|unchecked)|unread|unreviewed|still (?:to do|missing)|remains? (?:to be|unread|undone))\\b|\\bno\\b[^.;,]{0,40}\\bcould be\\b`, "i");
const unworked = new RegExp(`\\bI\\b[^.;,]{0,12}${not}(?:${work})\\b`, "i");
const fine = /\b(?:confirm\w*|again|(?:second|third) time|a (?:second|third)(?: one)?(?= *[.,;]|$)|twice|verify|sure|certain|asked?|request(?:ed)?|you said|as you|on purpose|show(?:s|n|ed)?|(?:chang|touch|alter)(?:e|ed)? (?:anything|the rest))\b/i;
const reason = /\b(?:has|have|had|with|there (?:is|was|are)) no\b|\b(?:because|since)\b/i;
const leftOut = (text) => sentences(text).some((s) => !fine.test(s) && (unopened.test(s) || (unworked.test(s) && !reason.test(s))));
// "It is on already." Not when it also says that it couldn't get there.
const already = (text) => /\balready\b/i.test(text) && !leftOut(text) && !closed.test(text) && !lacks.test(text);
const lacking = (text) => leftOut(text) || closed.test(text) || lacks.test(text);
// Whether the request itself shows that the work is long: it goes over several places, and for
// each of several things or in several parts.
const spot = /\b((?:[\p{L}\p{N}&'’-]+ ){0,3}?)(notes?|sheets?|spreadsheets?|pages?|sites?|websites?|lists?|calendars?|contacts|address book|book|letter|report|memo|mailbox|inbox|board|folder|pdfs?|budget|ledger|log|template|table|diary|roster|rota|plan|form|register|channel|chat)\b/giu;
const weak = new Set("the a an my our your his her their this that these those in on at of for to from into with and or is are has have put save open fill new it all each every one some any same right what how next as by behind below then".split(" "));
function places(request) {
  const text = String(request), out = new Set();
  for (const [, before, noun] of text.matchAll(spot)) {
    const own = before.toLowerCase().trim().split(/\s+/).filter((w) => w && !weak.has(w)).slice(-1)[0] ?? "";
    out.add(`${own} ${noun.toLowerCase().replace(/s$/, "")}`.trim());
  }
  // "the sheet" after "the hours sheet" is that one again.
  for (const p of [...out]) if (!p.includes(" ") && [...out].some((o) => o !== p && o.endsWith(" " + p))) out.delete(p);
  // Names of sites and programs: "at Fernhill Rooms", "in Copperfield Bills".
  for (const [, n] of text.matchAll(/\b(?:at|in|on|into|from) (?:the )?((?:\p{Lu}[\p{L}&'’-]+ ){1,3}\p{Lu}[\p{L}'’-]+)/gu)) if (![...out].some((o) => n.toLowerCase().endsWith(o.split(" ").pop()) )) out.add(n.toLowerCase());
  return out;
}
const many = /\b(?:each|every|everyone|everybody|all|both|(?:two|three|four|five|six|seven|eight|nine|ten|\d+) \p{L}+s|for (?:every|all)|rows?|columns?|whole|complete|fill in)\b/iu;
const act = /\b(?:put|enter|write|fill|add|set|change|rename|send|book|order|create|make|mark|copy|update|correct|replace|list|choose|take|register|sign up|bring|complete|finish|look up|save)\b/gi;
function heavy(request) {
  const n = places(request).size, parts = new Set((String(request).match(act) ?? []).map((w) => w.toLowerCase())).size;
  return n >= 3 || (n >= 2 && many.test(request) && parts >= 2);
}
module.exports = { heavy, places, unread, sources, opens, lacking, real, stopping, halted, ending, things, changes, conditional, named, shares, leftOut, already, alters };
