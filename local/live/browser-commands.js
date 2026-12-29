"use strict";

// Pure interpretation only. A syntactically public hostname doesn't establish
// where DNS will route it. Only the caller can authorize opening a destination.
const unsafe = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const page =
  "(?:(?:this|the current|the|my current|current) (?:web ?page|page|tab|website)|the browser page)";
const navigation = [
  [
    "reopenTab",
    /^(?:re[- ]?open|restore|undo close|undo closing) (?:the |my )?(?:(?:last|most recently) )?(?:closed )?tab$/,
  ],
  [
    "newTab",
    /^(?:(?:open|create|start|give me) )?(?:a new |new |another )(?:browser )?tab$/,
  ],
  [
    "closeTab",
    /^close (?:(?:the |this |my )?(?:current |active )?)(?:browser )?tab$/,
  ],
  [
    "previousTab",
    /^(?:(?:go|move|switch|jump)(?: back)? to |select |show )?(?:the )?(?:previous|prior|prev) (?:browser )?tab$/,
  ],
  [
    "nextTab",
    /^(?:(?:go|move|switch|jump) to |select |show )?(?:the )?next (?:browser )?tab$/,
  ],
  [
    "back",
    /^(?:go |navigate |take me |browser )?back(?: one page| a page| in (?:my |the )?browser)?$/,
  ],
  [
    "forward",
    /^(?:go |navigate |take me |browser )?forward(?: one page| a page| in (?:my |the )?browser)?$/,
  ],
  [
    "reload",
    /^(?:reload|refresh)(?: (?:(?:this|the|current|the current) )?(?:web ?page|page|tab|site|browser))?$/,
  ],
  ["zoomIn", /^zoom in(?: on (?:this|the) (?:page|tab))?$/],
  ["zoomOut", /^zoom out(?: on (?:this|the) (?:page|tab))?$/],
  [
    "resetZoom",
    /^(?:reset (?:the )?(?:page |browser )?zoom|(?:set )?zoom (?:back )?to 100(?:%| percent)|actual size)$/,
  ],
  [
    "top",
    /^(?:(?:scroll|go|jump|move)(?: up)? to (?:the )?top(?: of (?:this|the) (?:page|website))?|scroll (?:all the way )?up to the top)$/,
  ],
  [
    "bottom",
    /^(?:(?:scroll|go|jump|move)(?: down)? to (?:the )?bottom(?: of (?:this|the) (?:page|website))?|scroll (?:all the way )?down to the bottom)$/,
  ],
];
const sites = {
  youtube: "https://www.youtube.com/results?search_query=",
  github: "https://github.com/search?q=",
  wikipedia: "https://en.wikipedia.org/wiki/Special:Search?search=",
  maps: "https://www.google.com/maps/search/?api=1&query=",
  amazon: "https://www.amazon.com/s?k=",
  google: "https://www.google.com/search?q=",
};
const engines = "(you ?tube|git ?hub|wikipedia|(?:google )?maps|amazon|google)";
const onSite = new RegExp(
  "^(?:(?:search|look on|look in|find on) (?:on |in )?" +
    engines +
    "(?: for | about |: )|" +
    engines +
    " (?:search for |search: |search ))(.+)$",
  "i",
);
const viaSite = new RegExp(
  "^(?:search for|find|look up|look for) (.+) (?:on|using|in) " +
    engines +
    "[.?!]?$",
  "i",
);
const onPage = new RegExp(
  "^(?:find|search|look)(?: (?:on|in|within|through))? (?:" +
    page +
    "|page)(?: for|:|,)? (.+)$",
  "i",
);
const inPage = new RegExp(
  "^(?:search(?: for)?|find|look for|locate) (.+) (?:on|in|within) " +
    page +
    "[.?!]?$",
  "i",
);
const showControls = new RegExp(
  "^(?:(?:show(?: me)?|list|identify|highlight|find|number) (?:all |the |all the )?(?:clickable (?:items|things|elements|controls|buttons|links)|controls|buttons|links|interactive elements|form fields)(?: (?:on|in) " +
    page +
    ")|what can i click (?:on |in )?" +
    page +
    "|show (?:me )?(?:the )?(?:page|browser) controls|show (?:me )?" +
    page +
    "'s controls|what (?:buttons|links|controls) are (?:on|in) " +
    page +
    ")$",
  "i",
);
const summary = new RegExp(
  "^(?:(?:read|summari[sz]e|explain|describe|review|give me (?:a )?(?:brief |quick )?summary of) " +
    page +
    "(?: for me)?|what(?:'s| is) (?:on )?" +
    page +
    "(?: about)?|what does " +
    page +
    " say)$",
  "i",
);
const question = new RegExp(
  "^(?:(?:what|where|when|how|why|who|which|does|is|are|can|did) .{0,260}\\b" +
    page +
    "(?: .*)?|(?:read|summari[sz]e|explain|describe) .+ (?:on|in|from) " +
    page +
    "|read " +
    page +
    " and (?:tell me|explain|summari[sz]e) .+)$",
  "i",
);

// Deliberately conservative. A bare notes.md, archive.zip or setup.sh may be
// a file. Require an explicit https scheme for ambiguous country suffixes.
const suffixes = new Set(
  (
    "com org net edu gov mil int info biz name pro museum aero coop travel jobs mobi cat tel asia post xyz app dev cloud tech technology online site website shop store blog news media digital art design live world space studio software systems computer tools solutions services finance money photos photography video music games game social agency center foundation company group global network email wiki today link one top club team support codes directory education academy science engineering london berlin paris tokyo google microsoft apple amazon " +
    "ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw"
  ).split(" "),
);
const blockedHost =
  /(?:^|\.)(?:localhost|localdomain|home\.arpa|localhost\.localdomain|localtest\.me|lvh\.me|nip\.io|sslip\.io|xip\.io|vcap\.me|localhost\.run|gmail\.com|mail\.google\.com|outlook\.live\.com|outlook\.office\.com|mail\.yahoo\.com)$/i;
function publicURL(value) {
  if (
    !/^[\x21-\x7e]+$/.test(value) ||
    /[\\<>"`]/.test(value) ||
    /%(?![0-9a-f]{2})/i.test(value)
  )
    return null;
  const m = /^(https:\/\/)?([a-z0-9.-]+)(?::443)?([/?#].*)?$/i.exec(value);
  if (!m || m[2].length > 253 || blockedHost.test(m[2])) return null;
  const labels = m[2].toLowerCase().split(".");
  if (
    labels.length < 2 ||
    !suffixes.has(labels.at(-1)) ||
    labels.some(
      (l) =>
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l) ||
        l.startsWith("xn--"),
    ) ||
    (!m[1] &&
      /^(?:md|sh|py|rs|pl|cc|so|ts|mk|ps|as|ms|am|ma|ac|cu|do|inc|gs|es|pm)$/.test(
        labels.at(-1),
      ))
  )
    return null;
  try {
    const target = new URL(m[1] ? value : "https://" + value);
    if (
      target.hostname !== m[2].toLowerCase() ||
      unsafe.test(decodeURIComponent(value))
    )
      return null;
    return { kind: "openURL", url: target.href };
  } catch {
    return null;
  }
}
function search(kind, q, engine) {
  const query = q.trim();
  if (
    !query ||
    query.length > 512 ||
    /^(?:for|search for|search|look for|find) (?:in |on )?(?:this |the )?(?:current )?(?:page|tab|site|browser|website|webpage)$/i.test(
      query,
    ) ||
    /^(?:for|about|search|it|that|this|me|please|something|anything|for me|for it|for that|the above|my selection|my clipboard)$/i.test(
      query,
    )
  )
    return null;
  if (!engine) return { kind, query };
  const site = engine
    .toLowerCase()
    .replace(/ /g, "")
    .replace(/^googlemaps$/, "maps");
  if (!Object.hasOwn(sites, site)) return null;
  return { kind, site, query, url: sites[site] + encodeURIComponent(query) };
}
function parse(input) {
  if (
    typeof input !== "string" ||
    !input.trim() ||
    input.length > 1024 ||
    unsafe.test(input)
  )
    return null;
  const text = input
    .trim()
    .replace(
      /^(?:(?:hey,? )?open ?sky[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i,
      "",
    );
  const cmd = text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.?!]+$/, "")
    .replace(/,? please$/, "")
    .replace(/ +/g, " ");
  // Never reinterpret private app and storage requests as web queries.
  if (
    /\b(?:g ?mail|google mail|inbox|e-?mails?|mail|mailto|compose|draft|outlook|thunderbird|my files|my documents|local files|work files|my downloads|my folder|file manager|file system|search (?:my )?(?:files|documents|downloads|notes|folders)|google (?:docs|drive|slides|photos|sheets|calendar) for)\b/i.test(
      text,
    )
  )
    return null;
  if (
    /(?:\b(?:and then|then|also|after that)\b|&&|\|\||[;&,|]|\band\b)\s*(?:(?:please|also|then)\s+)?(?:click|tap|press|type|paste|enter|submit|send|delete|erase|remove|move|copy|save|buy|order|pay|download|install|run|execute|launch|open|visit|navigate|go|close|switch|search|refresh|reload|forward|log in|sign in|fill|share|post|upload|reply|follow|ignore|approve|confirm)\b/i.test(
      text,
    )
  )
    return null;
  if (/(?:&&|\|\||;\s*\w|\b(?:and then|then|after that)\b\s+\w)/i.test(text))
    return null;
  const action = navigation.find(([, re]) => re.test(cmd));
  if (action) return { kind: "navigate", action: action[0] };
  const target =
    /^(?:open(?: up)?|go to|visit|navigate to|take me to|load|browse to) (?:the website |the site |the url )?(\S+?)(?: in (?:my |the )?browser)?$/i.exec(
      text,
    );
  if (target) {
    // Only remove sentence punctuation from a bare hostname, never a path.
    const value = /^[a-z0-9.-]+\.[a-z]{2,}[.?!]$/i.test(target[1])
      ? target[1].slice(0, -1)
      : target[1];
    return publicURL(value);
  }
  if (showControls.test(cmd)) return { kind: "controls" };
  if (summary.test(cmd)) return { kind: "readPage" };
  if (
    /^how (?:can|do|would) i (?:close|open|reload|refresh|bookmark|print|save|share|find|search) /i.test(
      cmd,
    )
  )
    return null;
  if (question.test(cmd.replace(/^tell me /, "")) && text.length <= 512)
    return { kind: "readPage", question: text };
  // An explicit page search always stays in the current page, even when
  // the literal search text names an engine.
  let match = onPage.exec(text) || inPage.exec(text);
  if (match) return search("pageSearch", match[1]);
  match = onSite.exec(text);
  if (match) return search("siteSearch", match[3], match[1] || match[2]);
  match = viaSite.exec(text);
  if (match) return search("siteSearch", match[1], match[2]);
  match = /^google (?:for |search for )?(.+)$/i.exec(text);
  if (
    match &&
    !/^(?:maps|chrome|docs|drive|calendar|sheets|slides|photos|meet|account|settings|translate|news|search|file|play|classroom|workspace|tasks|keep|contacts|chat|groups|my|it|that|this)\b/i.test(
      match[1],
    )
  )
    return search("siteSearch", match[1], "google");
  match =
    /^(?:(?:search|check|browse) (?:the )?(?:web|internet|net|online) for |(?:web|internet|online) search(?: for|:)? )(.+)$/i.exec(
      text,
    ) ||
    /^(?:search for|find|look up|look for) (.+) (?:on (?:the )?(?:web|internet)|online)$/i.exec(
      text,
    );
  return match ? search("webSearch", match[1]) : null;
}
module.exports = { parse, publicURL };
