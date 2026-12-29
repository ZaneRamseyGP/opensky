"use strict";
// What is said about a task comes from its own record of checked steps. The
// model's words may only ask. A sentence in which it reports something, about
// its own work or about how the page took it, is left out.
const did = "(?:entered|typed|filled|set|saved|pressed|clicked|submitted|changed|added|updated|selected|chose|chosen|picked|ticked|unticked|checked|completed|finished|done|moved|opened|booked|sent|put|written|wrote|corrected|replaced)";
const claims = [
  /^(?:clicking|pressing|choosing|selecting|dragging|scrolling|filling|typing|entering|saving|dismissing|closing)\b[^?]*$/i,
  new RegExp("\\b(?:i|we|it|that|this|they|you)(?:['’]ve|['’]s| have| has| is| are| was| were)?(?: (?!to\\b)\\w+){0,2} " + did + "\\b", "i"),
  new RegExp("\\b(?:has|have|had|was|were|been|is|are|got|gets?)(?: (?:now|already|just|successfully|correctly))? " + did + "\\b(?! (?:by|for|as|in) (?:default|you)\\b)", "i"),
  new RegExp("\\b(?:with|now that|after|since|once) [^?]{0,60}\\b" + did + "\\b", "i"),
  /\bafter (?!you\b)\w+ing\b|\b(?:filled|typed) (?:in|out)\b(?![^?]*\?)/i,
  /^(?:done|finished|completed|saved|filled|set|entered|added|updated|selected|submitted)\b[^?]*$/i,
  /\b(?:is|are) now\b|\bnow (?:is|are|shows?|holds?|reads?|says?|has|contains?)\b|\balready (?:shows?|holds?|has|contains?|in)\b/i,
  // "The page keeps refusing 3" is about a check of ours, not about the page.
  /\b(?:refus\w*|reject\w*|(?:does ?n['’]?t|did ?n['’]?t|won['’]?t|not|keeps?) (?:accept\w*|allow\w*|take|let\w*)|not accepted|fail(?:s|ed|ing)?)\b/i,
];
// "labels" are the names on the page. A statement about one of them would be a
// report of what the field holds, and that comes from the reader alone.
const onlyAsks = (text, labels = []) =>
  String(text)
    .split(/(?<=[.?!]["”’']?)\s+/)
    .filter((part) => !claims.some((c) => c.test(part)) && (/\?\s*$/.test(part) || !labels.some((l) => l.length > 2 && part.toLowerCase().includes(l.toLowerCase()))))
    .join(" ");
module.exports = { onlyAsks };
