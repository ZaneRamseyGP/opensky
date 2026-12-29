"use strict";

// Gmail's documented operators: https://support.google.com/mail/answer/7190
// No mailbox reads, contact lookup, history, or launch side effects here.
const unsafe = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const valid = (s) =>
  typeof s === "string" && s.length <= 512 && s.trim() && !unsafe.test(s);
function url(query) {
  if (!valid(query)) throw new TypeError("Invalid Gmail search");
  const fragment = encodeURIComponent(query.trim()).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return "https://mail.google.com/mail/#search/" + fragment;
}
const ask = (
  text = "What should I search for in Gmail? Try a sender, subject or date.",
) => ({ kind: "clarify", text });
const datePrompt =
  "Which dates should I use? Try “after 2025-04-12” or “last week”.";
const field = (value) =>
  /\s/.test(value) && !/^"[^"]+"$/.test(value) ? '"' + value + '"' : value;
const operator =
  /(?:^|[\s{(])-?(?:from|to|subject|cc|bcc|after|before|newer|older|older_than|newer_than|in|is|has|filename|label|category|size|larger|smaller|list|deliveredto|header|rfc822msgid):/i;
const denied =
  /\b(?:compose|reply|forward|archive|delete|trash|unsubscribe|mark as|send|write|draft|move|download|sign in|log in|settings?|preferences?|password|default (?:app|client)|mail client|mail app|gmail app|email address|gmail account|email account|web search)\b/i;
const mailbox =
  "(?:(?:my|the|our) )?(?:g ?mail(?: inbox)?|google mail(?: inbox)?|inbox|e-?mails?|mailbox|mail)";
const flags = {
  unread: "is:unread",
  read: "is:read",
  starred: "is:starred",
  important: "is:important",
  archived: "in:archive",
  sent: "in:sent",
};
function dateString(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("/");
}
function calendar(period, now) {
  const year = now.getFullYear(),
    month = now.getMonth(),
    day = now.getDate();
  const range = (a, b) => "after:" + dateString(a) + " before:" + dateString(b);
  const offset = period.startsWith("last ") || period === "yesterday" ? -1 : 0;
  if (period.endsWith("year"))
    return range(
      new Date(year + offset, 0, 1),
      new Date(year + offset + 1, 0, 1),
    );
  if (period.endsWith("month"))
    return range(
      new Date(year, month + offset, 1),
      new Date(year, month + offset + 1, 1),
    );
  const week = period.endsWith("week");
  const start = week
    ? day - ((now.getDay() + 6) % 7) + 7 * offset
    : day + offset;
  return range(
    new Date(year, month, start),
    new Date(year, month, start + (week ? 7 : 1)),
  );
}
const months =
  "january february march april may june july august september october november december".split(
    " ",
  );
function dateFilter(value, now) {
  const period = value.toLowerCase();
  if (/^(?:today|yesterday|(?:this|last) (?:week|month|year))$/.test(period))
    return calendar(period, now);
  const span =
    /^(?:(?:the )?(?:last|past)|newer than|older than) (\d{1,3}|one|two|three|four|five|six|seven|ten|thirty) (day|week|month|year)s?$/.exec(
      period,
    );
  if (span) {
    const words = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      ten: 10,
      thirty: 30,
    };
    const n = Number(span[1]) || words[span[1]];
    if (!n) return null;
    return (
      (period.startsWith("older") ? "older_than:" : "newer_than:") +
      (span[2] === "week" ? n * 7 + "d" : n + span[2][0])
    );
  }
  const month =
    /^(after|since|before|on) ([a-z]+) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(
      period,
    );
  if (month && months.includes(month[2]))
    return dateFilter(
      month[1] +
        " " +
        month[4] +
        "-" +
        (months.indexOf(month[2]) + 1) +
        "-" +
        month[3],
      now,
    );
  const d = /^(after|since|before|on) (\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(
    period,
  );
  if (!d) return null;
  const [, op, y, m, day] = d;
  const dt = new Date(+y, +m - 1, +day);
  if (
    dt.getFullYear() !== +y ||
    dt.getMonth() !== +m - 1 ||
    dt.getDate() !== +day
  )
    return null;
  const start = (op === "before" ? "before:" : "after:") + dateString(dt);
  return op === "on"
    ? start + " before:" + dateString(new Date(+y, +m - 1, +day + 1))
    : start;
}

// A sender-existence question authorizes a search only. Without an explicit
// mailbox, “anything” and “message” might refer to another app. Do not use
// previous results to supply a missing scope or silently append old filters.
function senderQuestion(text) {
  const prefix =
    /^(?:(?:open|go to|check) (?:my |the )?(?:g ?mail(?: inbox)?|google mail|inbox|mailbox|email),? (?:and(?: then)?|then) |(?:in|inside) (?:my |the )?(?:g ?mail(?: inbox)?|google mail|inbox|mailbox|email),? )/i.exec(
      text,
    );
  const lead = /^(?:see|check|find out) (?:if|whether) (.+)$/i.exec(
    text.slice(prefix?.[0].length || 0),
  );
  if (!lead) return null;
  const question = lead[1];
  const sent =
    /^(.{1,80}?) (?:has )?(?:e-?mailed me|sent me (?:an? |any )?(e-?mails?|messages?))$/iu.exec(
      question,
    );
  const received =
    /^(?:i (?:have(?: received| got)?|got|received)|i['’]ve (?:got|received)|there (?:is|are)) (?:any |an? )?(?:(unread) )?(e-?mails?|mail|messages?|anything) from (.{1,80})$/iu.exec(
      question,
    );
  if (!sent && !received) return null;
  const noun = sent?.[2] || received?.[2] || "email";
  if (!prefix && /^(?:messages?|anything)$/i.test(noun)) return null;
  const name = sent?.[1] || received[3];
  // No directives, additional predicates, unresolved references or Gmail
  // operators in the sender slot. Preserve spelling, including apostrophes.
  const address = /^[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(
    name,
  );
  if (
    !address &&
    (!/^[\p{L}][\p{L}\p{M}]*(?:['’\- ][\p{L}][\p{L}\p{M}]*){0,4}$/u.test(
      name,
    ) ||
      name.split(" ").length > 3 ||
      /(?:^| )(?:i|my|our|the|a|an|me|you|he|she|we|it|they|him|her|them|their|that|this|someone|somebody|anyone|anybody|who|which|and|either|or|nor|also|then|but|not|no|never|without|except|instead|maybe|perhaps|if|unless|did|has|have|was|is|in|to|from|on|at|with|about|before|after|since|today|yesterday|last|recently|yet|just|already|only|unread|read|sent|email|mail|online|web|click|run|open|search|save|passcode|password|please)(?: |$)/i.test(
        name,
      ) ||
      /(?:n['’]t|['’]s)\b/i.test(name))
  )
    return ask("Which sender should I search for in Gmail?");
  return {
    kind: "search",
    query: "from:" + field(name) + (received?.[1] ? " is:unread" : ""),
  };
}

function scope(text) {
  // Opening the mailbox and searching it is one operation. Opening an
  // individual message or doing something with a result is outside this path.
  const directed = new RegExp(
    "^(?:open|go to|go into|in|inside) " +
      mailbox +
      "(?:,? (?:and |then )?)(?:search(?: for)?|find|look for)(?: (.*))?$",
    "i",
  ).exec(text);
  if (directed) text = "search Gmail for " + (directed[1] || "");
  text = text.replace(
    /^(?:what(?:'s| is) in|is there anything in|do i have anything in) /i,
    "search ",
  );
  if (
    /^(?:search for|look for|find) (?:gmail|e-?mail|mail) (?!from\b|to\b|about\b|with\b|subject\b|in\b|after\b|before\b|containing\b|regarding\b|for\b)/i.test(
      text,
    ) &&
    !operator.test(text)
  )
    return null;
  const sender =
    /^(?:did|has) (.{1,70}?) (?:e-?mail(?:ed)? me|sen[dt] me (?:an? )?e-?mail)(?: (.+))?$/i.exec(
      text,
    );
  if (sender) return "from " + sender[1] + (sender[2] ? " " + sender[2] : "");
  const verb =
    /^(?:search(?: through| inside(?: of)?| within| in)?|look (?:up|for|through|inside|in)|find(?: me)?|show(?: me)?|check(?: inside| in)?|pull up|locate|get me|do i have|have i (?:got|received)|did i (?:get|receive)|are there|is there|how many|what|which)\b[,:]? */i;
  const action = verb.exec(text)?.[0];
  let body = text.slice(action?.length || 0);
  // Move an explicit mailbox after its sender qualifier before parsing
  // "the latest unread email in my inbox from Pat".
  if (action)
    body = body.replace(
      /^((?:(?:the|my|an?|any|latest|last|most recent|recent|newest|unread|starred|important) )*(?:e-?mails?|messages?)) ((?:inside|in|within) (?:the |my )?(?:gmail|inbox|mailbox|e-?mail)) (from .+)$/i,
      "$1 $3 $2",
    );
  // Search terms may precede an explicit mailbox, e.g. “find invoices in Gmail”.
  const suffix = new RegExp(
    "^(?:for )?(.+?) (?:in|inside|within) " + mailbox + "$",
    "i",
  ).exec(body);
  if (action && suffix) {
    body = suffix[1]
      .replace(
        /^(?:(?:the|my|any) )?(?:latest|last|recent|newest|most recent) (?=(?:unread |starred )?(?:messages?|emails?)\b)/i,
        "",
      )
      .replace(
        /^(?:(?:that|an?|the|my|any) )?((?:(?:unread|read|starred|important) )*)(?:messages?|e-?mails?)\b/i,
        "$1emails",
      );
    if (
      !/^(?:(?:the|my|any) )?(?:(?:unread|starred|important) )?(?:e-?mails?|messages?|mail)\b/i.test(
        body,
      )
    )
      return body.replace(/^(?:all (?:my )?|my (?!last )|any )/i, "");
  }
  const scoped = new RegExp(
    "^(?:for )?(?:(?:a|an|my|the|any|all|all my|some) )?(?:(?:latest|last|recent|newest|most recent) )?((?:(?:unread|read|starred|important|archived|sent) )*)(?:" +
      mailbox +
      "|messages? in " +
      mailbox +
      ")(?:[,:] *| |$)(.*)$",
    "i",
  ).exec(body);
  if (!scoped) return null;
  if (!action && /^e-?mail (?:to|about|with|containing|subject)\b/i.test(text))
    return null;
  let rest = scoped[2].replace(
    /^(?:and |then )?(?:look for|search for|find|show me|for)\b */i,
    "",
  );
  rest = rest
    .replace(/^sent (?:to me )?by /i, "from ")
    .replace(/^sent to /i, "to ")
    .replace(
      /^(?:(?:the |an? |any )?(?:messages?|e-?mails?)|something|anything) (?=from |to |with |about |containing )/i,
      "",
    )
    .replace(/^the (?:word|phrase) /i, "");
  if (!action) {
    if (/^(?:gmail|g mail|google mail|inbox) search\b/i.test(body))
      rest = rest.replace(/^search[,:]? *(?:for )?/i, "");
    else if (
      !scoped[1] &&
      !/^(?:from|about|with|containing|subject|after|before|unread)\b/i.test(
        rest,
      ) &&
      !operator.test(rest)
    )
      return null;
  }
  if (!rest && !scoped[1] && /^(?:show|check|pull up)/i.test(action || ""))
    return null;
  if (
    /^(?:app|program|website|support|help|alternatives?|tutorial|login|shortcut|icon|button|web app)\b/i.test(
      rest,
    )
  )
    return null;
  if (
    !scoped[1] &&
    rest &&
    !/^(?:from|to|about|without|with|older|newer|containing|matching|regarding|subject|after|before|since|on|today|yesterday|last|this|unread|starred|important|sent|that|received)\b/i.test(
      rest,
    ) &&
    !operator.test(rest) &&
    !/(?:search|look (?:in|inside|through)|\bfor\b|\band find\b)/i.test(text)
  )
    return null;
  return (scoped[1] + rest).trim();
}
function terms(body, now) {
  if (operator.test(body)) {
    if (/(?:^|\s)\w+:$/.test(body)) return ask();
    return body;
  }
  const filters = [];
  let s = body
    .replace(/^i (?:think|believe) (?:it was|it is|it's) (?:an? )?/i, "")
    .replace(/^(?:(?:the|my) )?(?:latest|newest|most recent) (?=\S)/i, "")
    .replace(/^the (?=last (?:week|month|year)\b)/i, "")
    .replace(
      /^(?:the|my) last (?!(?:week|month|year|\d+|one|two|three|four|five|six|seven|ten|thirty)\b)(?=\S)/i,
      "",
    )
    .replace(/^(?:messages?|e-?mails?)\s+/i, "")
    .replace(/^(?:that are|that have|received) /i, "");
  // Extract only unquoted phrases. Exact terms must remain literal.
  const pieces = s.split(/("[^"]*")/g);
  let badDate = false;
  for (let i = 0; i < pieces.length; i += 2) {
    pieces[i] = pieces[i]
      .replace(
        /\b(?:(?:from|in|during|over|within) )?((?:today|yesterday|(?:last|this) (?:week|month|year)|(?:(?:the )?(?:last|past)|newer than|older than) (?:\d+|one|two|three|four|five|six|seven|ten|thirty) (?:day|week|month|year)s?|(?:after|since|before|on) [a-z]+ \d{1,2}(?:st|nd|rd|th)?,? \d{4}|(?:after|since|before|on) \d{4}[-/]\d{1,2}[-/]\d{1,2}))\b/gi,
        (_, date) => {
          const parsed = dateFilter(date, now);
          if (!parsed) badDate = true;
          else filters.push(parsed);
          return " ";
        },
      )
      .replace(
        /\b(?:with(?: an?|out)? |without |that have |has (?:an? )?)?(?:pdf )?attachments?\b/gi,
        (phrase) => {
          const neg = /^without/i.test(phrase) ? "-" : "";
          filters.push(
            neg + (/pdf/i.test(phrase) ? "filename:pdf" : "has:attachment"),
          );
          return " ";
        },
      );
  }
  s = pieces
    .join("")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:only |just )/i, "")
    .replace(/(?:,? and| only|,| with)$/i, "")
    .trim();
  if (
    /\b(?:days?|weeks?|months?|years?) ago\b|\b(?:from|on|in|during) (?:january|february|march|april|may|june|july|august|september|october|november|december|\d{4})\b/i.test(
      pieces.filter((_, i) => !(i % 2)).join(""),
    )
  )
    return ask(datePrompt);
  if (
    badDate ||
    /\b(?:after|since|before|last|yesterday|during|older than|newer than)\b/i.test(
      pieces.filter((_, i) => !(i % 2)).join(""),
    )
  )
    return ask(datePrompt);
  while (/^(?:unread|read|starred|important|archived|sent)\b/i.test(s)) {
    const [first] = s.split(" ");
    if (!Object.hasOwn(flags, first.toLowerCase())) return ask();
    filters.push(flags[first.toLowerCase()]);
    s = s
      .slice(first.length)
      .trim()
      .replace(/^(?:and |ones? |messages? |e-?mails? )/i, "");
    if (/^(?:ones?|messages?|e-?mails?)$/i.test(s)) s = "";
  }
  if (
    /^(?:from|to|subject|about|with|for|that|it|them|him|her|there|something|anything|inside|search|me|her|him|they|this|that one|that email|that message|someone|the email)$/i.test(
      s,
    )
  )
    return ask();
  s = s.replace(
    /^(?:with )?(?:the )?subjects? (?:containing|including|matching) /i,
    "subject ",
  );
  const sub =
    /(?:^| )(?:(?:with |and )?(?:the )?subject(?: line)?(?: of| is)?[: ]+)(.+)$/i.exec(
      s,
    );
  if (sub) {
    filters.push("subject:" + field(sub[1].trim()));
    s = s.slice(0, sub.index).trim();
  }
  const trailingPerson = /^(.+?) from (.+)$/i.exec(s);
  if (trailingPerson && !/^(?:from|to) /i.test(s) && !s.includes('"')) {
    s =
      "from " +
      trailingPerson[2] +
      " about " +
      trailingPerson[1].replace(/^about /i, "");
  }
  const person =
    /^(from|to) (.+?)(?:,? (?:about|regarding|containing|mentioning|with the words?) (.+))?$/i.exec(
      s,
    );
  if (person) {
    let name = person[2].trim().replace(/[, ]+$/, "");
    if (
      !name ||
      /^(?:him|her|them|that person|that sender|someone|who|you|my boss|my manager|my doctor)$/i.test(
        name,
      ) ||
      /\b(?:and|or|from|before|after|on|with|to|about)\b/i.test(
        name.replace(/"[^"]*"/g, ""),
      )
    )
      return ask("Which sender or recipient should I search for?");
    if (/ at \S+(?: dot \S+)+$/i.test(name))
      name = name.replace(/ at /i, "@").replace(/ dot /gi, ".");
    filters.unshift(person[1].toLowerCase() + ":" + field(name));
    s = person[3] || "";
  }
  s = s
    .replace(
      /^(?:about|for|regarding|containing|mentioning|matching|with the words?|and) /i,
      "",
    )
    .trim();
  if (s) filters.push(s);
  return [...new Set(filters)].join(" ");
}

function refine(previous, next) {
  if (/[{}()]|\b(?:OR|AND)\b/.test(previous))
    return ask(
      "Please restate the complete Gmail search to change that grouped query.",
    );
  if (
    previous
      .split('"')
      .some(
        (piece, index) =>
          index % 2 &&
          /(?:from|to|subject|is|has|after|before|newer_than|older_than):/i.test(
            piece,
          ),
      )
  )
    return ask(
      "Please restate the complete Gmail search to change quoted operators.",
    );
  if (/(?:^| )(?:newer_than|older_than):/.test(next))
    previous = previous.replace(/(?:^| )(?:before|after):\S+/gi, " ");
  else if (/(?:^| )(?:after|before):/.test(next))
    previous = previous.replace(/(?:^| )(?:older_than|newer_than):\S+/gi, " ");
  const fields = [
    "from",
    "to",
    "subject",
    "filename",
    "after",
    "before",
    "older_than",
    "newer_than",
  ];
  let base = previous;
  for (const key of fields) {
    if (new RegExp("(?:^| )" + key + ":", "i").test(next)) {
      base = base.replace(
        new RegExp("(?:^| )" + key + ':(?:"[^"]*"|[^ ]+)', "gi"),
        " ",
      );
    }
  }
  if (/\bis:(?:unread|read)\b/i.test(next))
    base = base.replace(/\bis:(?:unread|read)\b/gi, "");
  if (/has:attachment/i.test(next))
    base = base.replace(/-?has:attachment/gi, "");
  return (base + " " + next).trim().replace(/ +/g, " ");
}
function parse(input, previousQuery = "", now = new Date()) {
  if (
    typeof input !== "string" ||
    !input.trim() ||
    input.length > 1024 ||
    unsafe.test(input)
  )
    return null;
  const text = input
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[“”]/g, '"')
    .replace(
      /^(?:(?:hey,? )?open ?sky[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i,
      "",
    )
    .replace(/[.!?]+$/, "")
    .replace(/,? please$/i, "")
    .replace(
      /^(?:i need to |help me |i want to |i(?:'m| am) trying to )(?=(?:find|search|look for|locate)\b)/i,
      "",
    )
    .replace(
      /^(?:find|look for|locate) (?:something|anything|(?:an? |the )?(?:message|email)) (?:inside|in|within) (?:my |the )?(?:inbox|g ?mail|e-?mail|mailbox) (?:about|regarding|containing|for) /i,
      "search Gmail for ",
    )
    .replace(
      /^(?:check (?:whether|if) i (?:got|received|have) |is there )an? e-?mail about /i,
      "search Gmail for ",
    )
    .replace(/^find that e-?mail with (?:my |the )?/i, "search Gmail for ");
  if (
    /\b(?:and|then|also) (?:open|click|press|type|go to|run|launch|start|execute|show|copy|paste|reply|forward|download|save)\b/i.test(
      text.replace(/"[^"]*"/g, ""),
    )
  )
    return null;
  // A request to interpret a result is handled by the browser dispatcher.
  // Its words must never become literal Gmail search terms.
  if (
    /\b(?:and(?: then)?|then|also) (?:summari[sz]e|read (?:it|the|that)|tell me|let me know|explain|extract|give me)\b/i.test(
      text.replace(/"[^"]*"/g, ""),
    )
  )
    return null;
  if (
    denied.test(
      text.replace(/"[^"]*"|\b(?:in|subject|label|from|filename|to):\S+/gi, ""),
    ) ||
    /\b(?:the web|the internet|google for|online for|on google|on the web|use google)\b/i.test(
      text,
    )
  )
    return null;
  if (
    /^(?:search the (?:internet|web)|google (?!mail )|browse |find on |(?:open |go to )?https?:|how (?:do|can) i |(?:compose|send|email|e-mail|write) (?:me |to )?\S+@)/i.test(
      text,
    )
  )
    return null;
  if (
    /^(?:what did|what does|what was|what is|tell me what) .{0,70}\b(?:e-?mail(?:s|ed)?|gmail|inbox)\b.*\b(?:say|about|contain|mention)\b/i.test(
      text,
    )
  )
    return ask(
      "I can search Gmail by sender, date or subject. Which messages should I look for?",
    );
  const sender = senderQuestion(text);
  if (sender) return sender;
  let body = scope(text),
    follow = false;
  if (body === null && valid(previousQuery)) {
    const correction =
      /^(?:no[, ]+|actually[, ]+|i meant |instead[, ]+|what about |how about |make (?:that|it) |narrow (?:it|that|the search|those|the results) (?:down )?to |(?:and |also )?(?:only |just ))/i;
    let next = text
      .replace(correction, "")
      .replace(/ instead$/i, "")
      .replace(/^(?:and |also )/i, "");
    next = next.replace(
      /^(?:the |those |ones )(?=unread|read|starred|with )/i,
      "",
    );
    if (
      !/^(?:from |to |with(?:out)? (?:an? |pdf )?attachment|subject[ :]|(?:unread|starred|read|important|yesterday|today|last (?:week|month|year))(?: only| ones)?$|(?:after|before|since|on) \d|(?:the )?(?:last|past) \d)/i.test(
        next,
      ) &&
      !(operator.test(next) && /^-?[a-z_]+:/i.test(next))
    ) {
      if (
        !/^i meant /i.test(text) ||
        !/^[\p{L}0-9_.+-]+(?: [\p{L}0-9_.-]+)?$/u.test(next) ||
        !/^from:(?:"[^"]+"|\S+)$/i.test(
          previousQuery
            .replace(
              /(?:^| )(?:is:\w+|has:attachment|(?:after|before):[\d/]+)(?= |$)/gi,
              "",
            )
            .trim(),
        )
      )
        return null;
      next = "from " + next;
    }
    follow = true;
    body = next;
  }
  if (body === null) return null;
  if (!body || body.length > 512 || (body.match(/"/g) || []).length % 2)
    return ask();
  const result = terms(body, now);
  if (typeof result !== "string") return result;
  if (!result) return ask();
  const query = follow ? refine(previousQuery, result) : result;
  if (typeof query !== "string") return query;
  return valid(query) ? { kind: follow ? "refine" : "search", query } : ask();
}
module.exports = { parse, url };
