"use strict";
// Whether a typed request is about the page in front. "We need a bigger one"
// is work on an order form, and a wish to nobody in particular anywhere else.
// The names on the page are compared here, on this computer. The cloud model,
// asked about the wording alone, hears only how many fields the page has and
// which of the request's own words also stand on it.
const { words, joined, task } = require("./in-front");
const { spoken } = require("./numbers");
const small = new Set(
  "the and for with then that this from into onto them they there here their its his her our your you are was were has have had been being can could will would shall should may might must not but too also just only very much many some any all each every both than over under out off per via about what when where which who whom whose why how does did done get got let please thanks thank hey yes okay well now".split(" "),
);
const shared = (a, b) => {
  if (a === b) return true;
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  // "Booking" and "book", "crowns" and "crown", but not "computer" and "compare".
  return i >= 4 && i >= n * 0.75 && i * 2 >= Math.max(a.length, b.length);
};
const common = (input, texts) => {
  const there = new Set(texts.flatMap(words));
  // "Fifty" is on a page that says 50.
  const numbers = new Set([...there].filter((t) => /^\d+$/.test(t)).map(Number));
  return [...new Set(words(input))].filter(
    (w) => !small.has(w) && (w.length >= 3 || /\d/.test(w)) && (there.has(w) || [...spoken(w)].some((n) => n > 2 && numbers.has(n)) || (w.length >= 4 && [...there].some((t) => shared(w, t)))),
  );
};
const names = (seen) => seen.controls.flatMap((c) => [c.name, ...(c.choices ?? [])]);
const kinds = { fields: ["textbox"], menus: ["combobox"], boxes: ["checkbox", "switch", "radio"], buttons: ["button"] };
// All that is told about the page.
function hint(input, seen) {
  if (!seen) return;
  const labels = common(input, names(seen));
  return {
    ...Object.fromEntries(Object.entries(kinds).map(([k, roles]) => [k, seen.controls.filter((c) => roles.includes(c.role)).length])),
    // On a field, menu or button, or only in the text around them.
    named: labels.slice(0, 12),
    shared: common(input, seen.lines).filter((w) => !labels.includes(w)).slice(0, 12),
  };
}
// Names of controls that stand in the request as they are.
const told = (input, seen, roles) => {
  const text = joined(input);
  return seen.controls
    .filter((c) => !roles || roles.includes(c.role))
    .flatMap((c) => [c.name, ...(c.choices ?? [])])
    .filter((l) => {
      const p = words(l);
      return p.length && p.length <= 6 && p.some((w) => w.length >= 4 && !small.has(w)) && text.includes(joined(l));
    });
};
// An instruction that names what is on the page needs no question.
function plainly(input, seen) {
  if (!seen || !task(input)) return false;
  const whole = new Set(told(input, seen));
  return whole.size >= 2 || (whole.size === 1 && common(input, [...names(seen), ...seen.lines]).length >= 3);
}
const asks =
  /^(?:(?:so|ok(?:ay)?|and|but|um+|uh|hey|hi|well|oh)\b[, ]+)*(?:what(?:['’]?s)?|why|how|who|when|where|which|whose|is|are|was|were|does|do|did|am|has|have|should|tell me)\b/i;
// Work for the assistant itself, whatever words the page happens to share. It
// counts for the page only when the request says where the result goes.
const forChat =
  /\bhelp me (?:think|decide|come up|understand|learn|plan)\b|\b(?:translate|define)\b|^(?:please |can you |could you )*explain\b|\bwhat (?:does|do|is|are) .{1,60} (?:mean|stand for)\b|\bhow (?:do|can|would|should) (?:i|you|we|one)\b|\b(?:give|tell|suggest|recommend|find|show|think of|come up with|write|make up|compose|draft)(?: (?:me|us))? (?:a|an|some|any|the|\w+) (?:\w+ ){0,4}(?:ideas?|tips?|examples?|jokes?|stor(?:y|ies)|poems?|haikus?|limericks?|songs?|lyrics|riddles?|recipes?|suggestions?|facts?|speech(?:es)?|essays?)\b/i;
const placed = /\b(?:(?:in|into|on|onto|to|for) (?:the |this |that |my |our )?(?:\w+ ){0,3}(?:form|field|box|page|note|comment|list|table|row|column|draft|reply|menu)s?|here|fill|put (?:it|that|this|them) (?:in|on|down|there)|this (?:page|form|site))\b/i;
const elsewhere = (input) => forChat.test(input) && !placed.test(input);
// The computer has a volume, a theme and a battery, and a page can have a field
// with the same name. These routes count unless the page has it too.
const own = new Set(["proposal", "scheme", "relative", "widget", "diagnose", "check", "gpu", "moveWindow"]);
const fieldRoles = ["textbox", "combobox", "checkbox", "switch", "radio"];
// The desktop's own look and links, when the page has nothing called that.
const ofComputer = /\b(?:wallpaper|night ?light|blue ?tooth|wi-?fi|screen ?saver|louder|quieter|(?:turn|switch) (?:it|that) (?:up|down)|(?:the|my|this|our) (?:computer|laptop|pc|desktop|machine))\b/gi;
const computers = (input, seen) => {
  const said = input.match(ofComputer) ?? [];
  return said.length > 0 && !common(said.join(" "), [...names(seen), ...seen.lines]).length;
};
const contested = (input, seen) => !!seen && told(input, { ...seen, controls: seen.controls.map(({ role, name }) => ({ role, name })) }, fieldRoles).length > 0;
const touches = (input, seen) => {
  const { named, shared } = hint(input, seen) ?? { named: [], shared: [] };
  return named.length + shared.length > 0;
};
// Said to the assistant and to nobody else, and orders that only the computer
// can follow. The page is not even looked at for these.
const talk =
  /^(?:(?:hey|ok(?:ay)?|well|and|oh),? )?(?:hi|hey|hello|yo|good (?:morning|afternoon|evening|night|day)|(?:many |ok(?:ay)? |great,? )?thanks?(?: you)?(?: (?:a lot|so much|very much|a million|again|for (?:that|this|the help|your help)))*|thx|cheers|(?:good)?bye|see you(?: later| soon| tomorrow)?|how are you(?: doing)?(?: today)?|how(?:['’]?s| is) it going|what['’]?s up|nice to meet you|well done|good job|lol|ha(?:ha)+)(?:,? (?:there|open ?sky|again|everyone|mate|friend))?$/i;
const machine =
  /^(?:please )?(?:(?:un)?mute|(?:play|pause|resume)(?: (?:the |my )?(?:music|song|track|tune|playback|media))?|(?:stop|next|previous|skip) (?:the |this |my )?(?:music|song|track|tune|playback)|(?:play )?(?:the )?(?:next|previous|last) (?:song|track)|volume (?:up|down)|lock (?:(?:the|my|this) )?(?:screen|computer|laptop|pc)|(?:take a )?screenshot)(?: (?:please|now))?$/i;
const forNobody = (input) => {
  const s = input.trim().replace(/[\s.!?,]+$/, "");
  return talk.test(s) || machine.test(s);
};
// A question about the world. "The" and "it" in it point at nothing on a page.
const worldly =
  /^(?:(?:so|ok(?:ay)?|and|hey|hi|well|oh)\b[, ]+)*(?:who (?:wrote|painted|invented|discovered|founded|directed|sang|composed|won|played|(?:is|was|were) (?!(?:it|this|that|they|we|here|there|in|on|for)\b))\b|what (?:time|day|date|year|month) (?:is|was) it|(?:what(?:['’]?s| is| are| was| were)|how(?:['’]?s| is)|tell me) (?:the |today['’]?s )?(?:current )?(?:time|date|day|weather|temperature|news|capital|population|currency|meaning|definition|distance|difference|largest|biggest|smallest|tallest|highest|longest|fastest|oldest|deepest|square root|(?:first|last|\w{3,}est) (?:\w+ ){1,3}(?:in|on|of|to|ever)\b)|(?:when|where|why|how) (?:was|were|is|are|did|do|does) (?:the |an? )?(?:\w+ ){0,3}(?:invented|discovered|founded|built|born|die|died|start|end|begin|work|formed|made)\b|how (?:far|tall|old|big|high|deep|long|heavy|fast) (?:is|was|are|were) (?!(?:it|this|that|they|these|those|we|you|i)\b))/i;
// "When was the Eiffel Tower built": a name in the middle of the question.
const namesWorld = (input) => /\S\s+(?!I\b|I['’])\p{Lu}[\p{L}'’-]+/u.test(input.trim());
const about = (input) => worldly.test(input.trim()) || namesWorld(input);
// Whether to ask the cloud model at all. "The" thing nobody spoke of before,
// or "you" for whoever runs the site, can be on the page under another name.
const worth = (input, seen) => !!seen && !forNobody(input) && !elsewhere(input) && !computers(input, seen) && (!asks.test(input.trim()) || touches(input, seen) || /\b(?:this|here)\b/i.test(input) || (!about(input) && /\b(?:this|here|they|their|it|the|(?:do|are|can|will|did|have) (?:you|we|i))\b/i.test(input)));
// A short answer to a question that is open: "yes", "12", "the second one".
const reply = (input) => {
  const s = input.trim().replace(/[.!]+$/, "");
  return (
    /^(?:yes|yeah|yep|yup|no|nope|sure|ok(?:ay)?|right|correct|exactly|either|neither|both|that one|this one)\b(?!.*\?$)/i.test(s) && words(s).length <= 12 && !/^(?:no|nope)[, ]+(?:thanks?(?: you)?|never ?mind|stop|cancel|forget)/i.test(s) ||
    /^(?:the )?(?:first|second|third|fourth|fifth|last|top|bottom|left|right|upper|lower|other)(?: (?:one|option|choice|field|box|button))?$/i.test(s) ||
    /^[$€£]?\d[\d.,:]*%?(?: ?[ap]m)?$/i.test(s)
  );
};
module.exports = { forNobody, reply, common, elsewhere, computers, hint, plainly, contested, touches, worth, asks, own };
