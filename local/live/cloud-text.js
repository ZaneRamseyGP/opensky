"use strict";
// The way text questions take to the fast cloud model. Whether one may go is
// decided by the sharing settings, by local-only mode and by the person's own
// words: a plain "keep this on this computer" in a request always wins.
const box = "(?:on|to|in|within|inside) (?:this|my|the|our) (?:own )?(?:computer|laptop|notebook|machine|device|pc|mac|desktop)";
const cloud = "(?:the |any )?(?:cloud|claude|anthropic|open ?ai|chat ?gpt|codex|haiku)";
const it = "(?:it|this|that|these|them|everything|anything|nothing|(?:all|any|none) of (?:it|this|that)|(?:this|my) (?:\\w+ )?(?:request|question|text|data|page|window|screen|file|document|letter|note|notes|message))";
const only = "(?:(?:just|only|strictly|fully|all|entirely|completely|always|right) )*";
const not = "(?:don't|dont|do not|does not|doesn't|must not|mustn't|should not|shouldn't|may not|can't|cannot|won't|never|not|without|stop|nothing|none|no)";
const end = "(?=(?: (?:please|thanks|thank you|and|but|while|ok(?:ay)?|for me)\\b)|\\s*(?:[.,;:!?)]|$))";
const wish = new RegExp(
  "\\b(?:" +
    [
      // "Keep this on this computer", "this stays on my laptop".
      `(?:keep|leave|hold) (?:${it} )?${only}${box}`,
      `(?:keep|keeping|kept) [^.!?;,\\n]{0,60}? ?(?:on|inside) (?:this|my) (?:own )?(?:computer|laptop|notebook|machine|device|pc|mac)`,
      `(?:processed|handled|done|answered|read) ${only}(?<=only |just |strictly )${box}|only (?:be )?(?:processed|handled|done|answered|read) ${box}`,
      `(?:keep|leave) (?:${it} )?${only}(?:local(?:ly)?|off-?line|on[- ]device|here)${end}`,
      `(?:keep|keeping) (?:this|that|everything|all of (?:it|this)) ${only}(?:private|to yourself)${end}`,
      `(?:stay|stays|staying|remain|remains) ${only}(?:${box}|local(?:ly)?${end}|private${end})`,
      `(?:only|just) ${box}|${box} only`,
      `local(?:ly)? only${end}|only locally|(?:do|does|don't|process|processed|handle|handled|answer|run|think|read|(?<!that |which |apps )work|summari[sz]e|translate|check) (?:${it} )?${only}(?:locally|on[- ]device|off-?line)${end}`,
      "(?:use|using|with|by|ask) (?:only |just )*(?:the |a |my |your )?(?:local|on[- ]device|off-?line|built[- ]in) (?:\\w+ )?(?:model|ai|assistant)|(?:use|ask|with) (?:only |just )*qwen",
      // "Nothing leaves this computer", "don't send this to Claude".
      `${not}\\b[^.!?;\\n]{0,40}? (?:leave|leaves|leaving) (?:this|my|the) (?:own )?(?:computer|laptop|notebook|machine|device|pc|mac)`,
      `${not}(?: \\w+){0,2}? (?:use|using|ask|asking|involve|involving|go to|going to|go through|going through) ${cloud}`,
      `${not}(?: \\w+){0,2}? (?:use|using) (?:any |the |an )?(?:ai|internet)${end}`,
      `${not}(?: \\w+){0,2}? (?:send|sending|sent|upload|uploading|uploaded|share|sharing|shared|show|showing|give|giving|pass|tell|telling|let)(?: ${it})? (?:to |with |by )?${cloud}`,
      `${not}(?: \\w+){0,2}? (?:send|sending|upload|uploading|share|sharing) ${it} (?:anywhere|any ?where else|out|online|to the internet|over the internet|off (?:this|my) \\w+)`,
      `(?:do not|don't|dont|never) upload ${it}${end}|nothing (?:should |must |may |is to |gets |is )?(?:be )?(?:uploaded|sent out|sent anywhere|goes out|goes online)${end}`,
      `${not} let (?:the |any |an )?ai (?:see|read|have|get|know)|(?:not |without )with any ai${end}`,
      `(?:no|without|skip|avoid|not with) ${cloud}${end}|(?:keep|leave) ${cloud} out`,
      `(?<!\\b(?:works?|working|run|have|has|game) )(?:not|no|without|off|via|through|over) (?:using |on |via |over |through |in )?(?:a |an |any |the |some |to )?(?:cloud|servers?|(?:inter)?net|web|ai compan(?:y|ies)|cloud service|uploads?|uploading)${end}`,
      `${not} (?:use|using) (?:a |any )?cloud service|without (?:going online|a connection)|(?:not |n't |not to |mustn't )(?:go|going) online`,
      `(?:model|ai|brain) (?:(?:that's|that is|that|runs|running|installed|only) )*(?:${box}|here${end})|local (?:brain|mode|processing)|(?<!\\w )offline mode`,
      `(?:on|with) (?:this|my) (?:very |own )*(?:computer|laptop|machine|device|pc|mac),? (?:not|and nowhere|only)|on (?:the |this |my )?(?:very |own )?device (?:itself|only)|on[- ]device${end}`,
      `(?<!(?:deliver|delivers|delivered|deliver it|grown|sourced|bought|sold|made|produced|available|live|lives|shop|buy|eat) )locally${end}`,
    ].join("|") +
    ")(?!\\p{L})",
  "iu",
);
// The same as a clause of its own: "Fix the commas, offline please".
const clause = /(?:^|[.,;:!?(\n]|(?<= )-)\s*(?:please |and |but )?(?:(?:do|keep|handle|answer|process|run) (?:it|this|that|everything) )?(?:strictly |only |just |all )?(?:local(?:ly)?|off-?line|on (?:this )?device|on[- ]device|no (?:cloud|internet)|without (?:the )?internet|off the internet)(?: only)?(?: please| thanks)?\s*(?:[.,;:!?)\n]|- |$)/iu;
// What is quoted, or said to somebody else, is no wish about this request.
const quoted = /"[^"\n]{0,2000}"|[“„«][^”“»\n]{0,2000}[”“»]/g;
const toOthers = /\b(?:saying|says|tell (?!me\b|us\b|claude\b|chatgpt\b|the (?:cloud|ai|model|assistant)\b)[\w']+(?: \w+)? (?:to|that)|(?:reply|respond|answer|write|e-?mail|text|message)(?: to)? \w+ (?:that|to say)) [^.!?\n]*/giu;
const flat = (s) => String(s ?? "").normalize("NFKC").replace(/[’‘`´]/g, "'").replace(/[‐‑‒–—―−]+/g, "-").replace(/[^\S\n]+/g, " ").trim();
const stayLocal = {
  test: (s) => {
    const own = flat(s).replace(quoted, " ").replace(toOthers, " ");
    return wish.test(own) || clause.test(own);
  },
};

const reader = (fast) => {
  // The person keeps this request here.
  if (require("./consent").keptHere()) return "Qwen";
  try {
    return fast?.ready("text") === true ? "Claude" : "Qwen";
  } catch {
    return "Qwen";
  }
};
const asking = (fast) => fast?.asking ?? "Asking Claude…";
// Who gets the next question, for a card that has to name it beforehand.
const goesTo = (cloud, scope = "text") => {
  const answer = require("./consent").here();
  const engine = answer?.go ? answer.engine : cloud?.next?.(scope);
  return engine === "openai" ? "ChatGPT" : "Claude";
};
// How the finished answer names its source.
const named = { Claude: "Claude Haiku", ChatGPT: "ChatGPT" };
// Undefined means the local model has to answer.
async function ask(fast, messages, signal, limit, progress, used, again = true) {
  if (
    reader(fast) !== "Claude" ||
    !Array.isArray(messages) ||
    messages[0]?.role !== "system" ||
    messages.length < 2 ||
    !messages.every((m) => typeof m?.content === "string")
  )
    return;
  const [{ content: system }, ...rest] = messages;
  if (
    rest.some(
      (m) =>
        m.role === "user" && !require("./consent").maySend(m.content),
    )
  )
    return;
  const text =
    rest.length === 1
      ? rest[0].content
      : "Conversation so far, oldest first. Reply as the assistant to the last entry.\n" +
        JSON.stringify(rest.map(({ role, content }) => ({ role, content })));
  const wishes = Object.values(require("./habits").told())[0], began = performance.now();
  try {
    const reply = await fast.ask({
      scope: "text",
      system,
      text: wishes ? `The person's standing wishes, kept where they fit: ${JSON.stringify(wishes)}\n\n${text}` : text,
      signal,
      ms: limit > 100 ? 9000 : 2500,
      ...(used && { used }),
    });
    signal?.throwIfAborted();
    if (typeof reply !== "string" || !reply.trim()) return;
    progress?.(reply);
    return reply;
  } catch (error) {
    signal?.throwIfAborted();
    // Someone stopped this question while the cloud still works. Loading the
    // large local model instead would slow the whole computer for nothing.
    const end = stopped(error, fast, "text");
    if (end) throw end;
    // One dropped line is no reason either: it is asked once more, on a new one.
    if (again && ["UNAVAILABLE", "NO_ANSWER"].includes(error?.code) && performance.now() - began < 5000) {
      try {
        require("./fast-cloud").shared().again();
      } catch {}
      return ask(fast, messages, signal, limit, progress, used, false);
    }
  }
}
function stopped(error, fast, scope) {
  if (error?.code !== "ENDED") return;
  try {
    if (fast.ready(scope) !== true) return;
  } catch {
    return;
  }
  return Object.assign(Error("That question was stopped. Ask it again."), {
    code: "ENDED",
  });
}
module.exports = {
  ask,
  asking,
  named,
  goesTo,
  reader,
  flat,
  stayLocal,
  // No text is held back for how it looks. Only for callers that still ask.
  holdsSecret: () => false,
  stopped,
};
