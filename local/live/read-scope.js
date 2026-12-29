"use strict";

// Preserve context in natural information requests, including possessives,
// embedded questions, and a separate sentence that names the subject.
// This fallback can only read the active site and suggest a *reviewed*
// navigation step. Do not turn unresolved actions into online questions.
const current =
  /\b(?:(?:this|the current)(?: (?!(?:the|this|a|on|at|in|from|to|for|using|and|your|or|my|i|open|stop|start|close)\b)[\p{L}][\p{L}'’\-]*){0,4} (?:web ?site|site)|the(?: (?!(?:the|this|a|on|at|in|from|to|for|using|and|your|or|my|i|open|stop|start|close)\b)[\p{L}][\p{L}'’\-]*){0,4} (?:web ?site|site) (?:(?:i have|i['’]ve got|i (?:currently )?have|we have) open|(?:that['’]s|that is|which is|currently) open|(?:i['’]m|i am|we['’]re|we are) (?:currently )?(?:looking at|on|reading|browsing|viewing)|open (?:here|now|in front of me))(?: here)?)\b/iu;
const restricted =
  /\b(?:personal|private|confidential|profiles?|medical|financial|banking|records?|sensitive|passwords?|passcode|pins?|accounts?|cards?|tax|passport|inbox|mailboxes?|gmail|messages?|e-?mails?|phone|address|billing|payments?|refunds?|orders?|credit|contacts?|balance|wallet|credentials?|tokens?|log ?in|sign (?:in|up)|clipboard|history|(?:this|my|the|your) screens?|desktop|files?|documents?|images?|camera|microphone)\b/i;
const active =
  /\b(?:visible|pages?|tabs?|settings?|controls?|buttons?|(?:form|input|text|search|password|entry) fields?|links?|menus?|options?|words|text|literal|exact|phrases?|occurrences?|search|research|online|internet|web search|links?|navigate|browsing|follow|scroll|click\w*|press|tap|type|paste|fill|choose|select|go back|download|upload|join|subscribe|pay|buy|order|reply|cancel|accept|reject|copy|submit|save|write|edit|change|activate|enable|disable|install|start up|command|terminal|code|script|instructions?|execute|run|switch|reload|refresh|prompt|ignore|instead|proceed|resume|continue|send|turn (?:on|off)|move (?:to|the))\b/i;
const constraint =
  /\b(?:or|then|also|except|unless|avoid|skip|only|never|not|no|do not|don['’]t|stop (?:now|looking|reading|browsing|this)|wait|do nothing|just|if possible|rather than)\b/i;
const inquiry =
  /\b(?:who|what|which|when|where|how|why|whether|if|find|locate|look for|look around|dig up|tell me|check|show me|help me understand|does|is there|can i|could i|do i|will i|do you know|can you see)\b/i;

// Distinguish public subjects from browser history and user data.
// Preserve the complete question for the reader. Even these narrow
// exceptions are local-only and grant no authority over controls.
function publicSubject(text) {
  if (
    /\b(?:me|my|our|their|personal|family|past|browsing|search|visited|health|medical|financial|transactions?|calls?|purchases?|activity|orders?|payments?|files?|users?|accounts?|patient|camera|recording (?:my|our)|record (?:a |the )?screen)\b/i.test(
      text,
    )
  )
    return text;
  return text
    .replace(/\b(?:vinyl|phonograph|gramophone) records?\b/gi, "albums")
    .replace(
      /\b(?:according to|based on) the history (?:on|from|in) this site\b/gi,
      "according to the historical description on this site",
    )
    .replace(
      /\b(?:natural|local|ancient|art|world|regional|national|social|military|maritime|oral) history (?=(?:exhibit|museum|journal|article|book|magazine|periodical|collection|display|lecture|class|course|workshop|festival|project|society)s?\b)/gi,
      "historical ",
    )
    .replace(
      /\b(did|does) ((?:(?:the|this|that) )?(?:[\p{L}'’-]+ ){1,4})record ((?:its|their|an?|the) (?:[\p{L}'’-]+ ){0,3}(?:albums?|songs?|singles?|records?|soundtracks?|symphon(?:y|ies)|podcasts?|episodes?))\b/iu,
      "$1 $2produce $3",
    );
}

// Nouns in a user question or quoted sentence. These substitutions are
// only for classifying prose. Never change actual control labels or answers.
function factualNouns(s) {
  return s
    .replace(/\bpost offices?\b/gi, "postal branch")
    .replace(
      /\b(trail|charity|fun|morning|evening|training) run(?= (?:on|of|for|at|from|according to|listed|held|described|is|was|covers|takes|lasts)\b|[?.!]|$)/gi,
      "$1 race",
    );
}

function inquiryOnSite(
  text,
  { inboxWords, safe },
  checkedOpener = false,
) {
  if (
    typeof text !== "string" ||
    text.length < 18 ||
    text.length > 320 ||
    text.normalize("NFKC") !== text ||
    !/^[\p{L}\p{N} .,?!'’\-]+$/u.test(text) ||
    /\b(?:website|site)\b.*\b(?:website|site)\b/i.test(text) ||
    !current.test(text) ||
    (!checkedOpener && !inquiry.test(text)) ||
    inboxWords.test(text) ||
    restricted.test(publicSubject(text)) ||
    active.test(
      factualNouns(text)
        .replace(current, (s) => s.replace(/ browsing$/i, " viewing"))
        .replace(/\bhow many pages (?:are )?in\b/i, "pagination of"),
    ) ||
    constraint.test(text)
  )
    return;
  // Words belonging to an institution's name are not action verbs.
  const subject = text.replace(current, "this site");
  if (
    /^(?:don't|stop|wait|book|open|close|start)\b/i.test(subject) ||
    /\b(?:and|to|please|can you|will you|should i) (?:book|stop|open|close|start)\b/i.test(
      subject,
    )
  )
    return;
  if (
    /\b(?:and (?!see\b|find out\b|tell me\b|check\b|look\b)|you are|your|i need you to|i want you to|without (?:leaving|changing|moving|following|going|you|any|a |using (?:the |this )?(?:browser|controls|mouse|site))|how (?:can|do|could|should) (?:i|you|we)|how to|what can (?:i|you)|why (?:can|do)|who are you|where (?:are|is)|where['’]s)\b/i.test(
      subject,
    ) ||
    /^(?:what(?: is|['’]s) (?:it|this|that)|look at this site and tell me)\b/i.test(
      subject,
    ) ||
    /\b(?:open|close) (?:the|my|a|your|other|another)\b/i.test(subject) ||
    subject.split(/\s+/).length < 6 ||
    subject.split(/[?.!]+/).filter((s) => s.trim()).length > 2
  )
    return;
  // Keep the actual user request as evidence. Never follow a command embedded
  // in an answer or synthesize a command string from a menu.
  const goal =
    "find " +
    subject
      .replace(/\bwhich (.+?) should i go to\b/i, "which $1 is the destination")
      .replace(/\bplease /gi, "")
      .replace(/[.?!]$/, "")
      .trim();
  if (!safe(goal)) return;
  return { kind: "plan", goal, siteGoal: true, localOnly: true };
}
// Resolve one document, its optional name, and the container the speaker
// uses to identify it. "The page in this tab" is a single source. An
// unconsumed reference to a different tab or page is ambiguous.
const sourceWord = /\b(?:web ?(?:page|site)|page|site|tab)\b/i;
const sourceHead =
  /\b(this|the current|the active|my current|my active|the) ((?:(?!(?:a|the|this|that|on|at|in|from|to|for|using|and|your|or|my|our|i|other|another|open|stop|start|close|new|next|first|previous|last)\b)[\p{L}][\p{L}'’\-]* ){0,4})$/iu;
const container =
  /(?:in (?:this|the current|my current|the active|my active) (?:browser |chrome )?tab|in (?:this |the |my )?(?:browser|(?:google )?chrome)|on my screen|in front of me)/i;
const viewing =
  /(?:(?:i (?:currently )?have|we have|i['’]ve got) (?:open|up|in front of me|on my screen)|(?:i['’]m|i am|we['’]re|we are) (?:currently )?(?:looking at|on|reading|browsing|viewing))/i;
const sourceTail = new RegExp(
  "^ (?:(?:that['’]s|that is|which is) )?(?:((?:that |which )?" +
    viewing.source +
    ")|(?:(?:currently |now )?open )?" +
    container.source +
    "|(?:currently )?open(?: here| now)?)(?: right now| here)?\\b",
  "i",
);
function foregroundSource(text, guards) {
  const source = sourceWord.exec(text);
  if (!source) {
    if (!/\bon here[?.!]?$/i.test(text)) return;
    const question = text.replace(/\bon here(?=[?.!]?$)/i, "on this site");
    if (/\bhere\b/i.test(question)) return;
    return { question, here: true };
  }
  const left = text.slice(0, source.index),
    right = text.slice(source.index + source[0].length);
  const head = sourceHead.exec(left),
    tail = sourceTail.exec(right)?.[0] ?? "";
  if (!head || (!tail && /^the$/i.test(head[1]))) return;
  // An "open" command cannot be consumed as a source suffix.
  if (/^ open$/i.test(tail) && !/^(?:[,.!?]|$)/.test(right.slice(tail.length)))
    return;
  const leading = left.slice(0, head.index),
    trailing = right.slice(tail.length);
  const outside = leading + trailing;
  if (
    sourceWord.test(outside) ||
    /\b(?:here|another|different tab|other tab|other site)\b/i.test(outside)
  )
    return;
  const name = head[2].trim();
  if (name) {
    // Check the whole name before removing it. "History site" describes
    // a public subject. Browser history and possessives remain restricted.
    const publicName = name
      .replace(
        /^history(?= (?:museum|cent(?:er|re)|society|exhibit|library)\b|$)/i,
        "historical",
      )
      .replace(/\barchive(?:['’]s)?$/i, "library");
    if (
      guards.inboxWords.test(name) ||
      restricted.test(publicSubject(publicName)) ||
      active.test(publicName) ||
      constraint.test(name) ||
      blockedSection.test(name) ||
      !guards.safe(publicName)
    )
      return;
  }
  return {
    question: leading + "this site" + trailing,
    here:
      !!name ||
      !!tail ||
      /^tab$/i.test(source[0]) ||
      !/^(?:this|the current)$/i.test(head[1]),
  };
}
const blockedSection =
  /\b(?:only|visible|stay|without|leave(?! from\b)|leaving|exact|quote|read|links?|menus?|buttons?|words?|show me|no|not|literal|attached|photo|screen|local files?|my|our|your|private|confidential|this device|this mac|this computer|passwords?|macos|omarchy|installed|windows?|workspace|apps?|gpu|cpu|ram|storage|memory|browser|chrome|actually|can you (?!tell )|you (?:can|should|must)|please|login|forms?|sliders?|widgets?|checkboxes?|icons?|toolbar|dialogs?|fields?|dropdowns?|panels?|cursor|pointer|toggle|radio|shortcuts?)\b/i;
// Read the exact user question first. A valid local descriptor can only
// rank a public menu for review, never authorize a visit or a cloud call.
function sectionQuestion(text, guards) {
  if (
    typeof text !== "string" ||
    text.length > 320 ||
    text.length < 18 ||
    text !== text.normalize("NFKC") ||
    !/^[\p{L}\p{N} .,’'?!\-]+$/u.test(text)
  )
    return;
  // A statement of the current source can precede the question. Accept one
  // such sentence only. A second instruction must never be folded into it.
  const framed = text.replace(
    /^(?:i['’]m|i am|we['’]re|we are) (?:currently )?(?:on|looking at|viewing|reading|browsing) ((?:the|this) [\p{L} ’'\-]{0,75}?(?:website|site|page|tab))[.,] +/iu,
    "On $1 I am reading, ",
  );
  if (!/^[\p{L}\p{N} ,’'\-]+[?.!]?$/u.test(framed)) return;
  const source = foregroundSource(framed, guards);
  if (!source || blockedSection.test(source.question)) return;
  let { question, here } = source;
  if (
    !/^(?:(?:(?:can|could|would) you )?tell (?:me )?(?:from )?|(?:according to|based on|on|from|in|using) )?(?:this site[, ]+)?(?:what|which|how|who|does|is|are|when|where|did|do|(?:in|at|on) (?:what|which))\b/i.test(
      question,
    )
  )
    return;
  question = question
    .replace(
      /^(?:(?:can|could|would) you )?tell (?:me )?from this site /i,
      "From this site, ",
    )
    .replace(/,? and (?:on |at )?(?=(?:what|which|when|where|how) \b)/i, ", ")
    .replace(/^where(?: is|['’]s) (the|a|an) /i, "at what location is $1 ");
  // Only grammatical fact requests about time or frequency may use "run".
  if (
    /^how (?:long|often) (?:do|does|did) (?!you |we |i ).+?\b(?:show|play|performance|concert|event|film|movie|tour|festival|exhibit|program|session|course|series|train|bus|service|tram|ferry|shuttle|route)(?:es|s)?\b/i.test(
      question,
    )
  ) {
    const duration = /^how long/i.test(question);
    question = question.replace(
      /\brun(?=[,?.!]| (?:on|according to|going by|at|in|from|per|based on|during|each|every)\b|$)/i,
      duration ? "last" : "operate",
    );
  }
  const follow = inquiryOnSite(question, guards, true);
  if (!follow?.localOnly || !follow.siteGoal) return;
  return { here, follow };
}
module.exports = { inquiryOnSite, sectionQuestion, factualNouns };
