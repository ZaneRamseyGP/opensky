"use strict";
// The microphone stays on until the person turns it off, or says goodbye: "thank you", "we're
// done", "that's all for now". Only when nothing else is said: "thanks, now open the mail" is a request.
const lead = "(?:ok(?:ay)?|all right|alright|right|great|perfect|cool|nice|good|awesome|excellent|lovely|well|yes|yeah|yep|and|so|no|nope|opensky|open sky|hey)";
const tail = "(?:for now|for today|now|today|here|then|opensky|open sky|everyone|again|a lot|so much|very much|a bunch|for (?:that|your help|the help|everything|helping))";
const bye = [
  "thank you", "thanks", "many thanks", "cheers", "thx",
  "(?:that['’]?s|that is|that['’]?ll be|that will be|this is) (?:all|it|everything|enough)(?: (?:i|we) (?:need|needed|wanted|have|had))?",
  "(?:we|i)(?:['’]?re|['’]?m| are| am) (?:all )?(?:done|none|finished|good|set|through)(?: (?:here|talking|with (?:this|that|it|you)))?",
  "(?:all )?done", "all good", "all set", "finished",
  "good ?bye", "bye(?:[ -]bye)?", "good ?night", "see (?:you|ya)(?: (?:later|soon|tomorrow))?", "talk to you later",
  "(?:you can )?(?:stop|quit) listening", "(?:turn|switch|shut) (?:off (?:the |your |my )?(?:mic|mike|microphone)|(?:the |your |my )?(?:mic|mike|microphone) off)",
  "(?:mic|mike|microphone) off", "mute(?: (?:yourself|the mic|the microphone))?", "go to sleep", "end (?:the |this |our )?conversation",
].join("|");
const gap = "[\\s,.!;–—-]+";
const over = new RegExp(`^\\W*(?:${lead}${gap})*(?:${bye})(?:${gap}(?:${tail}|${lead}|${bye}))*\\W*$`, "i");
// "No thanks" answers a question.
const declines = /^\W*(?:no|nope),? (?:thanks|thank you)\b/i;
const farewell = (text) => typeof text === "string" && text.length <= 120 && !/\?\s*$/.test(text) && !declines.test(text) && over.test(text);
module.exports = { farewell };
