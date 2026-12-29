"use strict";
// A pin on a map or a board is not a PIN. Only phrases that cannot mean a code
// are taken out before the rules for secrets look at the text. Everything else,
// and any doubt, stays with those rules. native-read.py does the same.
const codelike =
  /\bPIN(?:['’]?s)?\b|(?:\d\W*){3,}/;
const about =
  /\b(?:codes?|numbers?|digits?|enter(?:ed|ing)?|typ(?:e|ed|ing)|your|cards?|bank\w*|(?:un)?lock\w*|log(?:ged|ging)?[ -]?(?:in|on)|sign(?:ed|ing)?[ -]?(?:in|on)|pass\w*|security|sim|forg[eo]t\w*|incorrect|wrong|confirm\w*|verif\w*|atm|access|secret\w*|otp|one[ -]time|pay\w*|cvv|cvc)\b|(?:\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b\W*){3,}/i;
const surface =
  "(?:top|map|boards?|side ?bar|task ?bar|tool ?bar|dock|start|home|desktop|panel|shelf|wall|profile|list|favou?rites|chat|channel|page|front|screen|corkboard|pinboard|noticeboard)";
// "Pin to top" is an order. "Choose a pin to start" is about a code.
const verb = ["a", "the", "new", "this", "that", "set", "with", "by", "use", "of", "my", "and"].map((w) => "(?<!\\b" + w + " )").join("");
const harmless = new RegExp(
  verb + "\\bpin (?:[^\\W\\d]+ ){0,4}(?:to|on|onto) (?:the |a |an |my |this )?" + surface + "\\b" +
    "|\\b(?:map|dropped|red|blue|green|yellow|orange|purple|black|white|pink|colou?red|push|drawing|safety|hair|rolling|bowling|enamel|lapel|location) pin\\b" +
    "|\\bdrop(?:s|ped|ping)? (?:a|the|another|this) pin\\b" +
    "|\\bpin (?:colou?rs?|icons?|shapes?|styles?|names?|titles?|labels?|board|tabs?|messages?|notes?|chats?|windows?|items?|posts?|photos?|pictures?|places?|locations?|here|conversations?|comments?|pages?|widgets?|apps?|files?|folders?)\\b" +
    "|\\b(?:names?|titles?|labels?|colou?rs?|places?|positions?) (?:of|for) (?:the|this|a|each) pin\\b",
  "gi",
);
// Only for a request: "open the pin for the old mill". On a screen those words
// can be the label of a code, so there they stay with the rules.
const pointed = /\b(?:choose|select|press|click|tap|open|move|drag|show|pick|find) (?:on )?(?:the|that|this) pin (?:for|at|on|near|of|in|called|named)\b/gi;
const unpinned = (text, request = false) => {
  const s = String(text ?? "");
  if (!/\bpin\b/i.test(s) || codelike.test(s) || about.test(s)) return s;
  return (request ? s.replace(pointed, " ") : s).replace(harmless, " ");
};
module.exports = { unpinned };
