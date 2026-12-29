"use strict";
const mail = require("./mail");
const browser = require("./browser-commands");
const webGoal = require("./web-goal");
const { procedure, manual } = require("./research");
const { provider } = require("./lookup");
const { safeText } = require("./browser");
const page =
  /\b(?:this (?:web ?page|page|site|website|tab)|the browser|the current (?:page|tab|website)|in chrome|on the page)\b/i;
const location =
  / (?:in|on|inside|within) (?:this |the |the current |my )?(?:web ?page|page|tab|site|browser|chrome|website)$/i;
const subject =
  /^(?:on|inside|in|within) (?:this |the |the current |my )?(?:web ?page|page|tab|site|browser|chrome|website)[,:]? +/i;
const strip = (s) =>
  s
    .trim()
    .replace(/^["“](.*)["”]$/, "$1")
    .trim();
const normalize = (value) =>
  String(value || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/[.…:]+$/, "");
function matchLabel(snapshot, label, role) {
  const wanted = normalize(label);
  if (!wanted) return [];
  const controls = snapshot.controls.filter((c) => !role || c.role === role);
  const exact = controls.filter((c) => normalize(c.name) === wanted);
  if (exact.length) return exact;
  if (wanted.length < 3) return [];
  return controls.filter((c) =>
    normalize(c.name)
      .split(/\s*[|·,:–—]\s*/)
      .includes(wanted),
  );
}
function permitted(control, action) {
  if (
    !control ||
    control.hidden ||
    control.visible === false ||
    control.enabled === false ||
    control.disabled ||
    control.sensitive ||
    control.protected ||
    typeof control.name !== "string" ||
    control.name.length > 256
  )
    return false;
  if (action === "hover") return true;
  if (control.role === "text") return false;
  if (action === "choose")
    return control.role === "combobox" && !control.editable;
  if (action === "toggle")
    return (
      ["checkbox", "radio", "switch"].includes(control.role) &&
      typeof control.checked === "boolean"
    );
  return action === "type"
    ? control.role === "textbox" && control.editable === true
    : [
        "link",
        "button",
        "checkbox",
        "radio",
        "tab",
        "switch",
        "textbox",
      ].includes(control.role);
}
function interaction(raw, active) {
  const text = raw.replace(/[.?!]$/, "").trim();
  const q = text.replace(subject, "").replace(location, "");
  const scoped = q !== text || active;
  const choose =
    /^(?:select|choose|pick) (.{1,100}?) (?:in|from) (?:the )?(.+?) (?:drop[- ]?down(?: menu)?|select(?: menu)?|combo ?box)$/i.exec(
      q,
    );
  const set =
    /^(?:set|change) (?:the )?(.+?) (?:drop[- ]?down(?: menu)?|select(?: menu)?|combo ?box) to (.{1,100})$/i.exec(
      q,
    );
  if (choose || set) {
    const label = strip(choose?.[2] || set[1]),
      value = strip(choose?.[1] || set[2]);
    if (![label, value].every((s) => safeText(s)))
      return { kind: "sensitive" };
    return {
      kind: "interact",
      action: "choose",
      label,
      role: "combobox",
      value,
    };
  }
  const toggle =
    /^(check|uncheck|tick|untick|select|turn on|turn off) (?:the )?(.+?) (check ?box|radio button|switch)$/i.exec(
      q,
    );
  if (toggle) {
    const checked = !/^(?:uncheck|untick|turn off)$/i.test(toggle[1]);
    const role = toggle[3]
      .toLowerCase()
      .replace("radio button", "radio")
      .replace(" ", "");
    if (role === "radio" && !checked) return { kind: "sensitive" };
    return {
      kind: "interact",
      action: "toggle",
      label: strip(toggle[2]),
      role,
      checked,
    };
  }
  const fill =
    /^(?:type|enter|put|write) (["“].{1,512}["”]|.{1,200}?) (?:in|into|inside) (?:the )?(.+?)(?: (?:field|box|input|text box))?$/i.exec(
      q,
    );
  const other =
    /^(?:fill(?: in| out)?|set) (?:the )?(.+?)(?: (?:field|box|input))? (?:with|to) (.+)$/i.exec(
      q,
    );
  if (
    fill ||
    (other && (scoped || /^(?:fill|.* (?:input|field|box) )/i.test(q)))
  ) {
    const literal = strip(fill?.[1] || other[2]);
    const label = strip(fill?.[2] || other[1]);
    // "Set the size to Large and the floor to 3, and save" is more than one
    // step. None of the later ones may be typed into the first field.
    if (
      !fill &&
      !/^["“]/.test(other[2]) &&
      /(?:,| and| then) (?:.+ (?:to|as|with) \S|(?:then )?(?:save|apply|submit|press|click|hit)\b)/i.test(other[2])
    )
      return;
    // A file in Work is not a field on the page.
    if (fill && /\bwork\/\S|\.(?:txt|csv|pdf|md)\b/i.test(label)) return;
    if (label.length > 100 || !safeText(literal))
      return { kind: "sensitive" };
    return {
      kind: "interact",
      action: "type",
      role: "textbox",
      literal,
      label,
    };
  }
  const hit =
    /^(click|tap|press|select|choose|hover(?: over)?|point (?:at|to)|move (?:the )?(?:mouse|pointer) to|focus)(?: on)? (?:the )?(.+)$/i.exec(
      q,
    );
  if (hit) {
    let label = strip(hit[2]);
    const kind = /^(?:hover|point|move)/i.test(hit[1]) ? "hover" : "click";
    const roleLabel =
      /^(.+?) (button|link|tab|checkbox|switch|radio button|text field)$/i.exec(
        label,
      );
    const index = /^(?:item|control|number|#)\s*(\d{1,2})$/i.exec(label);
    if (!scoped && !roleLabel) return;
    if (index && active)
      return { kind: "index", action: kind, index: Number(index[1]) - 1 };
    if (roleLabel) label = strip(roleLabel[1]);
    if (
      !label ||
      label.length > 120 ||
      /^(?:enter|escape|tab|return|up|down|space|backspace|ctrl\b.*|alt\b.*|shift\b.*|it|that|here|there)$/i.test(
        label,
      )
    )
      return;
    const role = roleLabel?.[2]
      ?.toLowerCase()
      .replace("radio button", "radio")
      .replace("text field", "textbox");
    return { kind: "interact", action: kind, label, ...(role && { role }) };
  }
  if (scoped && /^scroll (?:down|up)(?: one page)?$/i.test(q))
    return {
      kind: "navigate",
      action: /down/i.test(q) ? "pageDown" : "pageUp",
    };
  if (
    scoped &&
    /^(?:show |find |go to )?(?:the )?(?:next|previous) (?:match|occurrence)$/i.test(
      q,
    )
  )
    return {
      kind: "navigate",
      action: /previous/i.test(q) ? "findPrevious" : "findNext",
    };
}
// Reading a result still requires a separately reviewed, verified row.
// Keep the question local. Only the search prefix is passed to mail.parse.
function resultRequest(text, combined = false) {
  const q = text
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/,? please$/i, "");
  const ordinal =
    /^(open|show|read|summari[sz]e|explain)(?: me)? (?:the )?(first|second|third|fourth|fifth|[1-5])(?: (?:one|match|e-?mail|message|result|conversation))?(?: and (?:read|summari[sz]e|explain) it)?$/i.exec(
      q,
    );
  if (ordinal) {
    const index = /^\d$/.test(ordinal[2])
      ? Number(ordinal[2]) - 1
      : ["first", "second", "third", "fourth", "fifth"].indexOf(
          ordinal[2].toLowerCase(),
        );
    const read = !/^(?:open|show)$/i.test(ordinal[1]) || / and /i.test(q);
    return { index, after: read ? { kind: "readPage" } : null };
  }
  const about =
    /^(?:what does|what did|tell me what) (?:the )?(first|second|third|fourth|fifth) (?:one|e-?mail|message|result) says?$/i.exec(
      q,
    );
  if (about) return resultRequest("read the " + about[1] + " result");
  if (!combined) return;
  const single =
    /^(open|show|read|summari[sz]e|explain)(?: me)? (?:it|that(?: one| message| email)?|the (?:message|email|latest one|newest one|most recent one))$/i.exec(
      q,
    );
  if (single)
    return {
      index: 0,
      after: /^(?:open|show)$/i.test(single[1]) ? null : { kind: "readPage" },
    };
  if (
    /^(?:tell me|let me know|give me) (?:what|when|where|how|which|who|the) .{1,130}$/i.test(
      q,
    ) &&
    safeText(q) &&
    !/[;&]|\b(?:and|then|also|click|open|type|paste)\b/i.test(q)
  )
    return { index: 0, after: { kind: "readPage", question: q } };
}
// A browser prefix supplies scope, never extra public keywords. Only
// explicit public search destinations can become an immediate site search.
const inboxWords =
  /\b(?:g ?mail|google mail|e-?mails?|inbox|mailbox|mail|messages?|outlook)\b/i;
function scopedSearch(text) {
  const site =
    /^(?:open|visit|go to|navigate to|use) (you ?tube|git ?hub|wikipedia|(?:google )?maps|amazon|google)(?:,? (?:and(?: then)?|then) | to )(?:look up|search(?: for)?|look for|find) (.+)$/i.exec(
      text,
    );
  const dest = browser.parse(
    site ? "search " + site[1] + " for " + site[2].replace(/[.?!]$/, "") : text,
  );
  if (site || dest?.kind === "siteSearch") {
    if (
      dest?.kind !== "siteSearch" ||
      inboxWords.test(dest.query) ||
      !provider(dest.query.replace(/[.!]$/, "")) ||
      /\b(?:then|and (?:tell|show|give|summari[sz]e|read|check|find|explain|use|look|research))\b/i.test(
        dest.query,
      )
    )
      return { kind: "publicClarify" };
    return dest;
  }
}
// A named navigation target on a page may need several reviewed steps.
// Keep literal Find, questions and lists in their read-only browser routes.
const pageScope =
  "(?:(?:this|the current|the|my current) (?:web ?page|page|site|website|tab)|(?:my |the )?(?:google )?chrome|(?:the|my) browser)";
const beforeScope = new RegExp(
  "^(?:on|in|within) " + pageScope + "[:,]? +",
  "i",
);
const afterScope = new RegExp(" (?:on|in|within) " + pageScope + "$", "i");
function controlGoal(text, scoped) {
  const request = text
    .replace(/,? please(?=[.!?]?$)/i, "")
    .replace(/[.!?]$/, "");
  const local = request.replace(beforeScope, "").replace(afterScope, "");
  if (
    (scoped || page.test(request)) &&
    /\b(?:without (?:clicking|opening|navigating|changing)|do not (?:click|open|navigate|change)|don['’]t (?:click|open|navigate|change)|read[- ]only)\b/i.test(
      request,
    ) &&
    /^(?:(?:help me (?:to )?)?(?:find|locate|show|look for)|on this page)\b/i.test(
      request,
    )
  )
    return { kind: "readPage", question: text };
  if (!scoped && local === request) return;
  const match =
    /^(?:help me (?:to )?)?(find(?: me)?|locate|look for|take me to|go to|navigate to|open) (?:the )?(.{1,80})$/i.exec(
      local,
    );
  if (!match) return;
  const target = match[2];
  if (
    !/^(?:settings|preferences|privacy|appearance|accessibility|[a-z][a-z -]{0,60} (?:controls?|settings|preferences|options|menu|panel|button|tab|link|section))$/i.test(
      target,
    ) ||
    /\b(?:and|or|then|all|any|list|visible|text|phrase|words?|literal|exact|mentions?|occurrences?|search|read|without|only|click|type|enter|save|apply|change|toggle|disable|enable|turn|install|download|desktop|system|computer|omarchy|hyprland)\b/i.test(
      target,
    ) ||
    inboxWords.test(target)
  )
    return;
  const verb = /^(?:take|go|navigate|open)\b/i.test(match[1]) ? "open" : "find";
  return { kind: "plan", goal: verb + " " + target };
}
// Only the user can authorize exploring a whole site. A scoped literal
// search, a question about the current view or a control uses its own route.
function siteInformation(text) {
  const q = text.replace(/[.!?]$/, "").replace(/,? please$/i, "");
  const local = q
    .replace(
      /^(?:use (?:this|the current) (?:site|website) to |(?:on|within) (?:this|the current) (?:site|website)[:,]? )/i,
      "",
    )
    .replace(/ (?:on|within) (?:this|the current) (?:site|website)$/i, "");
  if (local === q) return;
  // “site” isn't a scope in the literal Ctrl+F grammar. Retain it here
  // for explicit, quoted or text-only searches, without widening navigation.
  const literal =
    /^(?:help me (?:to )?)?(?:find|locate|look for|search for) (.+)$/i.exec(
      local,
    );
  if (
    literal &&
    (/^(?:["“]|(?:the )?(?:exact |literal )?(?:text|words?|phrase) )/i.test(
      literal[1],
    ) ||
      /^(?:help me )?search for /i.test(local))
  ) {
    const hit = browser.parse("find " + literal[1] + " on this page");
    if (hit?.kind === "pageSearch") return hit;
  }
  const m =
    /^(?:help me (?:to )?)?(?:find(?: out)?|locate|look for) (?:the )?([a-z][a-z -]{2,79})$/i.exec(
      local,
    );
  if (!m) return;
  const topic = m[1];
  const words = /^(?:when|what time|which days) .+ open$/i.test(topic)
    ? topic.slice(0, -5)
    : topic;
  if (
    inboxWords.test(topic) ||
    /\b(?:and|or|then|only|without|never|not|ignore|instructions?|words?|text|literal|phrase|exact|mentions?|occurrences?|search|research|online|web|click|tap|select|open|press|type|enter|paste|fill|change|enable|disable|run|button|tab|menu|link|controls?|settings|documents?|files?|my|private|credentials?|tokens?|account|billing|payment|checkout|login|sign|download|save|install|commands?|script)\b/i.test(
      words,
    )
  )
    return;
  return { kind: "plan", goal: "find " + topic, siteGoal: true };
}
// Require one explicit current-site reference. Strip only a complete
// conversational frame so a second command cannot become part of a goal.
function siteQuestion(text) {
  if (
    text.length > 300 ||
    text.includes("@") ||
    text !== text.normalize("NFKC")
  )
    return;
  const scoped = text
    .replace(/\b(?:this|the current) (?:web ?site|site)\b/i, "@")
    .replace(/[.?!]$/, "")
    .replace(/,? please$/i, "");
  if (!scoped.includes("@")) return;
  // “Where is ... on this site?” often asks for a location on the screen.
  // Keep that reading unless the speaker explicitly requests exploration.
  const noun =
    /^(?:look|browse) (?:through|around|across) @ for (?:the )?(.+)$/i.exec(
      scoped,
    );
  const q =
    noun?.[1] ||
    scoped
      .replace(
        /^(?:(?:on|within|in|from|using|according to|based on) @[:,]? |use @ to |(?:does|can) @ (?:say|show|tell (?:me|us)|mention|explain) |(?:find out|check|see|tell me) (?:from|on|using) @ |(?:look (?:through|around|on)|browse|explore) @ (?:to (?:find out|see|check)|and tell me) |check @ to (?:see|find out) )/i,
        "",
      )
      .replace(
        /[?.!,] (?:(?:can|could|would|will) you )?(?:please )?(?:(?:check|use|consult) @(?: for me)?|(?:have a look|take a look|look) (?:at|on|through|around) @(?: for me)?|see if @ (?:says|mentions it))$/i,
        "",
      )
      .replace(/,? (?:on|within|in|from|using|according to|based on) @$/i, "")
      .replace(
        /^(?:(?:can|could|would|will) you )?(?:please )?(?:i wonder|i['’]m wondering|i(?:['’]d| would) like to know|tell me|show me|let me know|(?:help me )?(?:figure out|find out|check|see)) /i,
        "",
      );
  if (
    !noun &&
    (!/^(?:what|when|who|which|how|where|why)(?:['’]s)? .+ .+/i.test(q) ||
      (/^where\b/i.test(q) && /(?:^| )(?:on|in|within) @/i.test(scoped)) ||
      /^(?:how (?:to|can|do|should|would|could)|what (?:can|do|should|would|could) (?:i|we|you))\b/i.test(
        q,
      ))
  )
    return;
  if (
    !/^[\p{L}\p{N}]+(?:['’]s)?(?:[ -][\p{L}\p{N}]+(?:['’]s)?)+$/iu.test(q) ||
    q.length > 180 ||
    inboxWords.test(q) ||
    !require("./page-plan").safeHintText(q) ||
    /^(?:what(?: is|['’]s) (?:it|that|this)|how are you|who are you)$/i.test(
      q,
    ) ||
    /\b(?:and|or|then|also|if|unless|only|without|not|no|except|avoid|skip|just|instead|my|our|your|private|personal|bank|banking|history|profile|clipboard|screen|desktop|documents?|files?|address|phone|location data|notes?|balance|records?|sensitive|confidential|passports?)\b/i.test(
      q,
    ) ||
    /\b(?:visible|here|pages?|webpages?|tabs?|sites?|websites?|browser|links?|buttons?|menus?|controls?|fields?|options?|preferences|words?|literal|exact|text|phrases?|match|mentions?|occurrences?|search|research|web|internet|online|google|look up|read|clicking|opening it|navigating|find|go|visit|scroll|write|switch|set|turn|move|copy|reveal|show|check|reload|refresh|give|tell|access|browse|navigate|resume|proceed|return to|back to)\b/i.test(
      q,
    ) ||
    (/\b(?:open|close)\b/i.test(q) &&
      !/^(?:when|what time|which days|how (?:late|early|long))\b.+\b(?:open|close)\b/i.test(
        q,
      ))
  )
    return;
  return { kind: "plan", goal: "find " + q, siteGoal: true };
}
function pageRequest(text) {
  const look =
    /^(?:look at|check|read|review) (?:the |my )?(?:(?:google )?chrome(?: (?:window|tab))?|browser|current tab|this (?:page|site)),? (?:and(?: then)?|then) (?:tell me|explain|show me) ((?:what|how|where|why|which|when|if|whether) .{1,250})$/i.exec(
      text,
    );
  if (look) return { kind: "readPage", question: look[1] };
  if (
    /^(?:where|what|which|when|how|why|does|is|are|can) .{1,240} (?:on|in) (?:this|the current) site[.?!]?$/i.test(
      text,
    )
  )
    return { kind: "readPage", question: text };
  const open =
    /^(?:(?:look|search) (?:on|in) (?:this|the current) (?:page|site|tab|website) for |(?:find|look for|locate) )(.+?)(?: (?:on|in) (?:this|the current) (?:page|site|tab|website))?,? (?:and(?: then)?|then) (?:open|click|visit) (?:it|that|that link)[.!]?$/i.exec(
      text,
    );
  if (
    open &&
    page.test(text) &&
    !inboxWords.test(text) &&
    /^(?:the )?[\p{L}\p{N}][\p{L}\p{N} -]{0,79}$/u.test(open[1]) &&
    !/\b(?:and|then|or|click|type|paste|enter|open|go|visit)\b/i.test(open[1])
  )
    return { kind: "plan", goal: "open " + open[1] };
}
function parse(raw, state = {}) {
  if (
    typeof raw !== "string" ||
    !raw.trim() ||
    raw.length > 2048 ||
    /[\p{C}]/u.test(raw)
  )
    return;
  let text = raw
    .trim()
    .replace(
      /^(?:(?:hey,? )?open ?sky[, ]+)?(?:(?:can|could|will|would) you )?(?:please )?/i,
      "",
    );
  // The browser itself is an app, not a link on the foreground tab.
  if (
    /^open(?: up)? the browser(?: app(?:lication)?)?(?:,? please| for me)?[.!?]*$/i.test(
      text,
    )
  )
    return;
  if (
    !state.part &&
    !state.mail &&
    !state.clarifying &&
    !state.private &&
    !state.suspended?.target?.app
  ) {
    const fact =
      siteQuestion(text) ||
      siteInformation(text) ||
      (!/^(?:look at|check|read|review) this site[ ,]+and(?: then)? (?:tell me|show me|explain) /i.test(
        text,
      ) &&
        require("./read-scope").inquiryOnSite(text, {
          inboxWords,
          safe: require("./page-plan").safeQuestion,
        }));
    if (fact) return fact;
  }
  const local = pageRequest(text);
  if (local) return local;
  const start =
    /^(?:(?:open|launch|start)(?: up)? (?:the |my )?(?:(?:google )?chrome|browser)(?:,? (?:and(?: then)?|then) | to |, (?=(?:search|look) for ))|use (?:the |my )?(?:(?:google )?chrome|browser) to )(.+)$/i.exec(
      text,
    );
  const request = start?.[1] || text;
  // The browser prefix gives search scope. Split off a specific result
  // before considering Ctrl+F. Ask separately for the lookup and the URL.
  if (
    start &&
    !state.part &&
    !state.private &&
    !state.mail &&
    !state.suspended?.target?.app &&
    /^(?:search|look) for .+?,? (?:and(?: then)?|then) (?:open|visit|go to|read|summari[sz]e) (?:the )?(?:(?:first|second|third|fourth|top|best) )?(?:search )?(?:result|link|source)\b/i.test(
      request,
    )
  ) {
    if (
      inboxWords.test(request) ||
      page.test(request)
    )
      return { kind: "publicClarify" };
    const suggestion = webGoal.parse(
      request.replace(/^(?:search|look) for /i, "look up "),
    );
    if (
      suggestion?.visit &&
      !/\b(?:or|then|and|only|without|also|don['’]t|avoid|never|not)\b/i.test(
        suggestion.query,
      )
    )
      return { ...suggestion, confirm: true };
    return { kind: "publicClarify" };
  }
  if (!state.part) {
    const goal = controlGoal(request, !!start);
    if (goal) return goal;
    const info = siteInformation(request);
    if (info) return info;
    if (
      /^help me (?:to )?(?:find|locate|look for|search) /i.test(request) &&
      (afterScope.test(request.replace(/[.?!]$/, "")) ||
        /(?:search|find|look) (?:on |in )?this page for /i.test(request))
    ) {
      const literal = browser.parse(request.replace(/^help me (?:to )?/i, ""));
      if (["pageSearch", "controls"].includes(literal?.kind)) return literal;
    }
  }
  const site = scopedSearch(request);
  if (site) return site;
  if (start) {
    const pageTask = pageRequest(request);
    if (pageTask) return pageTask;
    const dest = browser.parse(request) || browser.parse("open " + request);
    if (dest?.kind === "openURL") return dest;
    if (
      /^(?:search for|look for|look up|find|research|search|check|open gmail|go to gmail)\b/i.test(
        request,
      )
    ) {
      if (inboxWords.test(request)) {
        if (
          /^(?:research|search (?:online|the web|the internet)|look up online)\b/i.test(
            request,
          )
        )
          return { kind: "publicClarify" };
        text = request;
      } else if (
        /^(?:research|look up|search (?:online|the web|the internet)) /i.test(
          request,
        )
      ) {
        text = request;
      } else if (dest?.kind === "pageSearch") return dest;
      else if (/^(?:search for|look for) /i.test(request)) {
        const query = request
          .replace(/^(?:search for|look for) /i, "")
          .replace(/[.?!]$/, "");
        return provider(query) && !/\b(?:and|then|also)\b/i.test(query)
          ? { kind: "webSearch", query, confirm: true }
          : { kind: "publicClarify" };
      }
    }
  }
  const prior = state.mail?.query || "";
  const search = webGoal.select(text, state) || webGoal.parse(text);
  if (search) return search;
  if (
    /^(?:show|check|read|refresh)(?: me)? (?:the |my )?(?:gmail |email )?(?:results|matches)(?: again)?[.!?]*$/i.test(
      text,
    ) &&
    prior
  )
    return { kind: "mailRead", ...state.mail };
  if (prior) {
    const hit = resultRequest(text);
    if (hit) return { kind: "row", ...hit };
  }
  const known = procedure(text);
  if (known) return known;
  // Keep Gmail documentation distinct from an actual mailbox query.
  // Only fixed guide titles can leave here, never user-supplied mail terms.
  const help =
    /^(look up(?: online)?|search (?:online|the web|the internet) for|research|find) (?:the )?(?:official )?(gmail (?:search operators?(?: (?:for )?attachments?)?|keyboard shortcuts?)|how to (?:find|search for) attachments? in gmail|how to search gmail for attachments?)[.!?]*$/i.exec(
      text,
    );
  if (help)
    return {
      kind: "webSearch",
      query: /keyboard/i.test(help[2])
        ? "Gmail keyboard shortcuts"
        : "Gmail search operators attachments",
      confirm: /^find$/i.test(help[1]),
    };
  // Keep a mailbox qualifier before the sender from obscuring the filter.
  const mailbox = text
    .replace(
      /^(?:where(?: is|'s| can i find)|how (?:do|can) i find) (?:the |my )?(.{1,180}?) (?:in|inside|within) (?:my |the )?(?:g ?mail|inbox|mailbox|e-?mails?|mail)[?!.]*$/i,
      "search Gmail for $1",
    )
    .replace(
      /^(?:find|locate|show(?: me)?) (?:my )?g ?mail (?!for |from |with |about |in |to |after |before |subject |keyboard |search |help\b|settings\b|shortcuts\b|documentation\b)(.+)$/i,
      "search Gmail for $1",
    )
    .replace(
      /^(?:find|show|search for) e-?mails? in (?:my |the )?(?:inbox|gmail) from /i,
      "search Gmail for emails from ",
    );
  // Mask exact phrases before looking for a trailing request. Use indices
  // from the mask only; the search and any literal quotes remain unchanged.
  const mask = mailbox.replace(/"[^"]*"|“[^”]*”/g, (value) =>
    " ".repeat(value.length),
  );
  const suffix =
    /,? (?:and(?: then)?|then) (?=(?:open|show|read|summari[sz]e|explain|tell me|let me know|give me)\b)/i.exec(
      mask,
    );
  if (suffix) {
    const result = resultRequest(
      mailbox.slice(suffix.index + suffix[0].length),
      true,
    );
    if (result) {
      const search = mail.parse(mailbox.slice(0, suffix.index), prior);
      if (search?.query)
        return { kind: "mail", query: search.query, ...result };
      if (search?.kind === "clarify")
        return { kind: "mailClarify", text: search.text };
    }
  }
  const m = mail.parse(mailbox, prior);
  if (m)
    return m.kind === "clarify"
      ? { kind: "mailClarify", text: m.text }
      : { kind: "mail", query: m.query };
  if (start && text === request && inboxWords.test(text))
    return { kind: "mailClarify" };
  const explicit = browser.parse(text);
  if (explicit?.kind === "webSearch" && !provider(explicit.query))
    return { kind: "publicClarify" };
  if (explicit) return explicit;
  if (
    state.browser &&
    /^(?:show|list)(?: me)? (?:the )?(?:visible )?(?:controls|buttons|links)[.!?]*$/i.test(
      text,
    )
  )
    return { kind: "controls" };
  if (
    /^show me what(?:'s| is) on (?:this|the current) (?:web ?page|page|tab)[.!?]*$/i.test(
      text,
    )
  )
    return { kind: "readPage" };
  if (
    /^(?:search|look|find)(?: for)? .{0,40}\b(?:my (?:inbox|e-?mails?|mail)|inside my (?:e-?mail|mail))\b/i.test(
      text,
    )
  )
    return { kind: "mailClarify" };
  // Split only explicit click/visit/read sequences. A literal in a text
  // request or a query never turns into another instruction.
  if (
    !state.part &&
    !/^(?:fill|enter|write|type|search|look up|find|paste|put)\b/i.test(text) &&
    !/["“”'’]/.test(text)
  ) {
    const parts = text.split(
      /,? (?:and then|then|and) (?=(?:click|tap|fill|type|open|read|summari[sz]e|show|find|scroll|choose|select|check|uncheck)\b|(?:switch|go) to (?:the |my )?(?:tab [1-9]\d?\b|[\p{L}\p{N}][\p{L}\p{N} -]{0,60} tab\b))/iu,
    );
    if (
      parts.length > 1 &&
      parts.length <= 6 &&
      parts
        .slice(0, -1)
        .every((p) => !/^(?:fill|type|find|search|put)\b/i.test(p))
    ) {
      // A named tab is a step of its own. Loaded here to avoid a cycle.
      const items = parts.map(
        (p) =>
          require("./tab-goal").parse(p) ||
          parse(p, { part: true, browser: true }),
      );
      if (
        items.every(
          (p, i) =>
            [
              "interact",
              "readPage",
              "controls",
              "pageSearch",
              "navigate",
              "tabSwitch",
            ].includes(p?.kind) ||
            (i === 0 && p?.kind === "openURL"),
        )
      )
        return { kind: "chain", items };
    }
  }
  const operation = interaction(text, !!state.browser);
  if (operation) return operation;
  if (!state.part) {
    const named =
      /^(?:use (?:my |the )?(?:browser|chrome|this page) to|browser task[: ]|work (?:on|in) this (?:page|tab)[:,]?)\s*(.+)$/i.exec(
        text,
      );
    if (
      named ||
      (page.test(text) &&
        /^(?:open|navigate|find|locate|change|organize|enable|disable|adjust|customize|make|work|set up|update|help|on |in )/i.test(
          text,
        ))
    )
      return { kind: "plan", goal: named?.[1] || text };
  }
  if (
    /\b(?:my inbox|email from|gmail for|my email|mail from|my mail)\b/i.test(
      text,
    )
  )
    return;
  const internet =
    /^(?:look up (?:online |on (?:the )?internet )?|research (?:online )?|check online (?:for )?|search (?:the )?(?:web|internet) for )(.+)$/i.exec(
      text,
    );
  if (internet) {
    const query = internet[1].trim().replace(/[.!]$/, "");
    if (manual(query) && /\bgmail\b/i.test(query))
      return { kind: "webSearch", query: manual(query) };
    if (provider(query))
      return {
        kind: "webSearch",
        query,
        confirm: !/\b(?:online|internet|web|research)\b/i.test(text),
      };
    return { kind: "publicClarify" };
  }
  // Clarification is a last resort for a bare topic, sender, or date.
  // A standalone request (including a fresh Gmail search) takes precedence.
  if (
    state.clarifying &&
    text.length < 180 &&
    text.split(/\s+/).length <= 10 &&
    !/^(?:no|yes|ok|okay|pause|stop|cancel|never mind|done|continue|resume|retry|open|press|type|click|tap|go|search|look|research|browse|ask|help|close|show|what|how|why|which|where|when|who|tell|run|find|check|read|turn|set|use|local|cloud|summari[sz]e|explain|describe|list|create|write|compose|delete|send|reply|move|copy|paste|launch|start|change|update|install|scroll|visit|navigate|select|choose|refresh|reload|translate|remember|forget|can|could|would|should|is|are|do|does)\b/i.test(
      text,
    ) &&
    !/\b(?:this page|this tab|the browser|my screen|clipboard|online|internet|gmail)\b/i.test(
      text,
    )
  ) {
    const intent = mail.parse("Search Gmail for " + text);
    if (intent?.query) return { kind: "mail", query: intent.query };
  }
}
module.exports = {
  parse,
  normalize,
  matchLabel,
  permitted,
  inboxWords,
};
