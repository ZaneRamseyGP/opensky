"use strict";
// This is a closed list of previously supported commands. Local models
// suggest an index. It has no dispatcher. Only a fresh, explicit user choice
// can send the template through the normal, checked task handlers.
const list = [
  ["volume", "Check speaker volume and mute", "check volume", "check:audio"],
  [
    "brightness",
    "Check screen brightness",
    "check brightness",
    "check:display",
  ],
  [
    "battery",
    "Check remaining battery charge",
    "check battery",
    "check:battery",
  ],
  [
    "workspace",
    "Check the active workspace",
    "Which workspace am I on?",
    "check:workspaces",
  ],
  ["disk", "Check free disk space", "disk space", "diagnose:disk"],
  ["memory", "Check available RAM", "How much RAM is free?", "check:system"],
  ["gpu", "Check GPU utilization", "check GPU", "gpu"],
  [
    "processes",
    "Check resource-heavy processes",
    "check performance",
    "diagnose:performance",
  ],
  ["windows", "List open windows", "list open windows", "check:windows"],
  [
    "services",
    "List failed services",
    "show failed services",
    "diagnose:failed",
  ],
  ["theme", "Check current theme", "What theme am I using?", "check:theme"],
  [
    "defaults",
    "Check default apps",
    "What is my default browser?",
    "check:defaults",
  ],
  ["browser", "Open default browser", "open browser", "app:browser"],
  ["terminal", "Open terminal", "open terminal", "app:terminal"],
  ["files", "Open file manager", "open file manager", "app:files"],
  ["calculator", "Open calculator", "open calculator", "app:calculator"],
  ["editor", "Open text editor", "open text editor", "app:editor"],
  ["settings", "Open system settings", "open system settings", "app:settings"],
  ["chrome", "Open Google Chrome", "open Google Chrome", "app:chrome"],
].map(([id, label, command, route]) =>
  Object.freeze({ id, label, command, route }),
);
Object.freeze(list);
const excluded =
  /\b(?:don['’]?t|doesn['’]?t|didn['’]?t|can['’]?t|couldn['’]?t|wouldn['’]?t|won['’]?t|shouldn['’]?t|should|would it|might|maybe|perhaps|possibly|unsure|not|no|never|without|isn['’]?t|unless|avoid|leave|keep|stop|cancel(?:led|ed|ling|ing)?|forget|wait|hold (?:on|off)|changed my mind|refuse|decline|cannot|actually|i meant|skip|except|instead|ignore|only if|if|whether|after|before|until|then|also|and|or|else|except|but|rather than|why|explain|describe|define|compare|write|teach|instructions?|shortcuts?|usually|generally|advice|tips?|tutorial|difference|tradeoffs?|architecture|theory|remember|meaning|translate|recommend|examples?|guide|walk (?:me|us|someone) through|show (?:me|us) how|recommend(?:ed|ations?)?|ideal|advisable|good|better|best|normal|optimal|appropriate|typical|average|common|pros|cons|advice|tutorials?|history|earlier|previous|last time|yesterday|tomorrow|remind|script|sudo|commands?|admin|delete|remove|uninstall|install|set up|modify|configure|update|turn|mute|lower|raise|decrease|increase|dim|change|reboot|shutdown|restart|close|kill|move|rename|make|reset|connect|disconnect|clear|type|text into|enter|paste|copy|download|upload|search|find|send|forward|publish|post|share|broadcast|slack|peripherals?|mouse|mousepad|headsets?|headphones?|earbuds?|keyboard|controllers?|wireless|phone|airpods?|external|temporary|temperatures?|thermal|temps?|logs?|journal|status code|traces?|crash|errors?|serial|firmware|manual|troubleshoot(?:ing)?|fix|broken|disabled|duration|cycle count|health|capacity|bump|text (?!editor\b)|announce|quit|close|purchase|order|read|reply|email|mail|inbox|gmail|messages?|bank|private|passwords?|passcodes?|credentials?|tokens?|login|secret|billing|camera|microphone|accessibility|record|track|click|press|tap|scroll|websites?|pages?|links?|buttons?|tabs?|online|cloud|chatgpt|codex|qwen|hermes)\b|\bhow (?:can|do|could|would|should|to)\b|\bwhat (?:is|are) (?:a|an|the difference)\b/i;
const cue =
  /\b(?:volume|sound|loud|quiet|audio|speaker|speakers|brightness|bright|screen|display|battery|juice|power|charge|workspace|desktops?|disk|drive|ssd|space|storage|memory|ram|gpu|graphics|processor|apps?|programs?|processes|resource hogs|cpu|windows?|services?|systemd|units?|daemons?|theme|defaults?|browser|chrome|terminal|shell|files?|folders?|calculator|math|sums|arithmetic|editor|notepad|settings|preferences|computer|laptop|machine|mac|omarchy)\b/i;
// A shared noun is insufficient. Versions, selected audio devices, system
// configuration and thermal readings have no entry in this task list.
function outside(text) {
  return (
    /\b(?:usb|sd card|thumb drive|network drive|flash drive|portable drive|external drive|removable|plugged into|hdmi|displayport|another computer|someone else|across the room|of (?:my |the )?(?:browser|editor|app|game)|(?:my|the|this) (?:browser|editor|app|game)(?:['’]s)? (?:own |using |settings|theme|preferences)|(?:settings|preferences) (?:of|for|in) (?:this|the|my) app|comes? with|bundled with|shipped with|preinstalled)\b|\b(?!computer|this|my|laptop|mac|macbook|desktop|system|machine|omarchy|screen|display|monitor|battery)\w+['’]s (?:computer|mac|laptop|desktop|machine|pc)\b/i.test(
      text,
    ) ||
    /\b(?:create|(?:fresh|new|another|second) (?:[a-z]+ ){0,2}window|(?:folder|file) size|how (?:big|large) is|how many files|side by side|give .{1,30} a name|backups?|automatically|running on (?:ac|mains)|new folders?|largest folders?|folders? (?:is|are) largest|how many processes|process count|charge cycles?|terminate|end|suspend|hide|minimi[sz]e|maximi[sz]e|restore|tile|rearrange|unpin|pin|force quit|zoom|versions?|updates?|up to date|drivers?|automatic|adaptive|auto[ -]?(?:brightness|dimming)|bluetooth|hot|warm|overheating|degrees|focused window|window title|audio (?:output|input)|playing through|devices?|output device|per (?:file|folder|app)|folders? .*taking up|default (?:app|application|program) for (?:opening )?(?:pdfs?|music|movies|images?|photos?|documents?)|installed (?:in|on)|installed memory)\b/i.test(
      text,
    ) ||
    /\b(?:title|name) of (?:the |my )?(?:window|foreground app)\b/i.test(
      text,
    ) ||
    (/\b(?:services?|daemons?|systemd|units?)\b/i.test(text) &&
      !/\b(?:fail(?:ed|ing|ures?)?|unhealthy|broken|crashed|malfunctioning|didn['’]?t (?:start|load))\b/i.test(
        text,
      ))
  );
}
// A sentence about someone else's work, a quoted instruction, a physical
// object or a persistent preference is not a one-time desktop request.
// Apply this to both the exact templates and the local selectors. Keep
// apostrophes within words (I'm, what's, today's).
function indirect(text) {
  return (
    /(?<!\p{L})['’]|['’](?!\p{L})/u.test(text) ||
    /\b(?:i wish|figured out|worked out|i finished|i learned|already on screen|already open|the whole time|all the time|permanent(?:ly)?|keep showing|always (?:see|display|show)|physical|pocket|desk drawer|drawer|on (?:my|the) desk|wall outlet|power cord|plug (?:in|the|my)|hand me|pass me|proofreading|quotation|phrasing|sound natural|how to phrase|someone else|somebody else|(?:his|her|their|another|someone's|somebody's) (?:laptop|computer|desktop|pc|mac|machine))\b/i.test(
      text,
    )
  );
}
function single(text) {
  return (
    typeof text === "string" &&
    text.length >= 6 &&
    text.length <= 155 &&
    text === text.normalize("NFKC") &&
    /^[\p{L}][\p{L} ',’\-]*[!?.]?$/u.test(text) &&
    !excluded.test(text) &&
    !outside(text) &&
    !indirect(text) &&
    cue.test(text) &&
    text.trim().split(/\s+/).length >= 2
  );
}
// A description followed by one clear ask can qualify for *review only*.
// Never strip instructions, quoted text, negation or a compound command.
function phrase(text) {
  if (single(text)) return text;
  if (
    typeof text !== "string" ||
    text.length > 155 ||
    text !== text.normalize("NFKC") ||
    excluded.test(text) ||
    indirect(text)
  )
    return;
  const parts =
    /^((?:i(?:['’](?:m|ve|d)| have| am| like| need| want| feel| plan| think| was)|things (?:are|seem|feel)|time to|just checking on|it(?: is|['’]s)|(?:this|my) (?:computer|machine|laptop|mac|screen)) [\p{L} ',’\-]{2,55})[.!] +((?:(?:please |can |could |will |would |what|which|who |is |are |why |when |how |do |does |did |have |check |show |tell |give |bring |launch |open |start |pull |fire |list |report |get ).+))$/iu.exec(
      text,
    );
  if (
    !parts ||
    /\b(?:need you|open (?:up |a |my |the )|start|go to|open up|check (?:the|my) (?:battery|ram|screen)|launch|bring up|show me|switch|run|then|can't|cannot|decline|forget|cancel|doubt|wrong)\b/i.test(
      parts[1],
    )
  )
    return;
  if (single(parts[2])) return parts[2];
}
// `request` finds the ask inside longer or less literal wording. A local
// model may label it, for review only. See current.js for what it rejects.
const request = (text) => require("./current").request(text);
function eligible(text) {
  return !!request(text) || !!quick(text);
}
// Only suggest previously supported, precisely named intents. The entire
// request has to match. A candidate still needs normal route validation,
// a trusted one-use button and a fresh user choice before it can run.
const launchNames = new Map([
  ["chrome", /^(?:google(?:'s)? )?chrome(?: browser)?(?: window)?$/],
  [
    "browser",
    /^(?:(?:(?:default|usual) )?(?:web |internet )?browser(?: i (?:usually|normally) use)?|(?:whatever|whichever) (?:web )?browser (?:is )?(?:set as )?(?:my |the )?default)$/,
  ],
  [
    "terminal",
    /^(?:terminal|shell|command line)(?: emulator| window| prompt)?$/,
  ],
  [
    "calculator",
    /^(?:(?:desktop )?calculator(?: window)?|(?:app|program|tool) (?:i use )?(?:for |to )(?:(?:doing|do|basic|simple) )?(?:math|arithmetic|sums|calculations))$/,
  ],
  [
    "files",
    /^(?:file (?:manager|browser)|files|(?:app|program) (?:i use )?(?:to |for )(?:browse|browsing|manage|managing) (?:my )?(?:files|folders))$/,
  ],
  [
    "editor",
    /^(?:(?:(?:default|usual|simple|basic) )?(?:text editor|notepad|plain text editor|editor for plain text(?: files)?)|(?:whatever|the (?:app|program)) i use (?:to edit|for editing) (?:plain )?text)$/,
  ],
  [
    "settings",
    /^(?:(?:main|system|desktop|computer's|omarchy) )*(?:settings|preferences)(?: panel)?$/,
  ],
]);
const statusQuestions = new Map([
  [
    "volume",
    /^(?:what (?:percentage|level|percent) is (?:my |the )?(?:(?:computer|laptop|system) )?(?:speaker |output )?volume (?:set to|at)|how loud (?:is|are) (?:the |my )?(?:speakers?|sound|audio|volume)(?: set)?|(?:laptop |computer |system )?(?:audio |speaker |sound )?volume(?: level)?|(?:is |are )?(?:(?:my|the) )?(?:laptop |computer |system )?(?:audio|sound|speakers?|volume) (?:is |are )?(?:muted|on mute))$/,
  ],
  [
    "brightness",
    /^(?:how (?:bright is|far up is|high is) (?:the |my )?(?:screen|display)(?: brightness)?|(?:screen |display )?brightness(?: level| setting| percentage)?(?: of (?:my |the )?(?:laptop |computer )?(?:screen|display))?)$/,
  ],
  [
    "battery",
    /^(?:how much (?:battery(?: life| power| charge)?|charge|juice|power) (?:is (?:there )?left|remains|do i have(?: left)?|have i got(?: left)?)|(?:remaining )?battery(?: (?:percentage|charge|level|status|life))?|(?:(?:computer|laptop|mac)(?:'s)? )?(?:battery )?charge level|(?:do i|have i) (?:still )?(?:have |got )?(?:much |any )?(?:charge|battery|power|juice) left)$/,
  ],
  [
    "disk",
    /^(?:(?:got|do i have|have i got) (?:much |any )?(?:room|space) (?:left|free|available) on (?:my |the )?(?:internal |hard )?(?:drive|ssd|disk)|how much (?:free )?(?:disk space|drive space|storage(?: space)?|space|room) (?:is (?:still )?(?:free|left|available)|(?:do )?i have(?: left| available| free)?|have i got(?: left)?)(?: for (?:my )?files)?(?: on (?:the |my )?(?:disk|drive|hard drive|ssd))?|(?:free|available|remaining|left of (?:my|the)) (?:local |internal )?(?:disk space|storage(?: space)?)|how many (?:gigs|gigabytes|gb) of (?:disk space|storage|space) (?:are|do i have) (?:still )?(?:free|available|left)|how many (?:gigs|gigabytes|gb) (?:are (?:free|left)|can i (?:still )?fit) on (?:the |my )?(?:internal |hard )?(?:drive|disk|ssd))$/,
  ],
  [
    "memory",
    /^(?:how much (?:free )?(?:ram|memory) (?:do i have to spare|is (?:still )?(?:free|left|available)(?: for apps| for applications)?|do i have (?:free|left|available)|have i (?:still )?got (?:free|left|available))|(?:available|free|remaining) (?:ram|memory)|(?:memory|ram) (?:available|free|i have free))$/,
  ],
  [
    "gpu",
    /^(?:how busy is (?:my |the )?gpu|(?:gpu|graphics (?:card|chip|processor)) (?:usage|load|utili[sz]ation|activity)(?: percent(?:age)?)?|is (?:my |the )?(?:gpu|graphics (?:chip|processor)) (?:still )?(?:busy|maxed out|running flat out|fully loaded|getting (?:much|any|heavy) use|working hard)|what (?:percentage|percent) of (?:the |my )?(?:gpu|graphics (?:chip|processor)) (?:is (?:in use|busy)|am i using))$/,
  ],
  [
    "workspace",
    /^(?:(?:which|what) (?:omarchy |virtual )?(?:workspace|desktop)(?: number)? (?:is active|am i (?:using|on)|has focus|is focused)|(?:active |current )?workspace(?: number)?|what (?:number|id) is (?:the |my )?(?:virtual )?(?:desktop|workspace) (?:i'm|i am) on)$/,
  ],
  [
    "processes",
    /^(?:(?:(?:which|what) (?:process(?:es)?|apps?|programs?) (?:is |are )?|(?:what's|what is) )?(?:using|consuming|hogging|chewing through|eating(?: up)?|taking up) (?:the most |all (?:of )?)?(?:my |the )?(?:(?:cpu|processor)(?: time)?|memory|ram|resources)|(?:top|biggest|busiest|resource-heavy) (?:processes|resource hogs|(?:cpu|memory|ram|resource) (?:users|eaters|hogs))(?: running)?)$/,
  ],
  [
    "windows",
    /^(?:(?:what|which) (?:application )?(?:apps|programs|windows) (?:do i have open|have i got open|are (?:still )?(?:open|running|up))(?: across (?:my |the |all )?(?:desktops|workspaces))?|(?:all )?(?:open windows|running apps|windows i have open))$/,
  ],
  [
    "services",
    /^(?:did any (?:system |systemd )?(?:services|units|daemons) fail(?: to start)?|(?:what|which) (?:system |systemd )?(?:services|units|daemons) (?:have failed|failed|are failing|are (?:marked )?failed|are in (?:a |the )?failed state)|(?:any )?failed (?:system |systemd )?(?:services|units|daemons)|are (?:there )?any (?:of my )?(?:system |systemd )?(?:services|units|daemons) (?:in a failed state|failing))$/,
  ],
  [
    "theme",
    /^(?:(?:which|what) (?:(?:omarchy|desktop|system) )?theme (?:am i (?:using|running)|is active|(?:the |my )?(?:desktop|computer|laptop) is using)|(?:active |current )?(?:(?:omarchy|desktop|system) )?theme(?: name)?)$/,
  ],
  [
    "defaults",
    /^(?:default (?:web )?(?:browser|apps)|which (?:web )?browser is (?:my |the )?default)$/,
  ],
]);

// "Up and running" is an idiom only in a complete request for one
// application. Never erase a conjunction from a free-form model input.
function running(text) {
  if (
    typeof text !== "string" ||
    text.length > 120 ||
    !/^[a-zA-Z ]+[.?!]?$/.test(text)
  )
    return;
  const m =
    /^(?:(?:can|could|would|will) you )?(?:please )?get (?:my |the |a |an )?([a-z ]{2,40}) up and running(?: for me| please)?[.?!]?$/i.exec(
      text,
    );
  if (!m) return;
  for (const [id, pattern] of launchNames)
    if (pattern.test(m[1].toLowerCase())) return id;
}
// The label says "Open", and an existing window may come forward instead.
// That is close enough to offer, but only for a bare app name.
function fresh(text) {
  if (typeof text !== "string" || !/^[a-zA-Z ,]{6,90}[.?!]?$/.test(text))
    return;
  const m =
    /^(?:(?:can|could|would|will) you )?(?:please )?(?:(?:open|launch|start|bring up|pull up|pop open|get|give)(?: up)?(?: me)?|(?:can|could) i (?:get|have)|i(?: just)? (?:need|want)|i(?:'d| would) like) (?:(?:a|an|one|the) )?(?:brand )?(?:new|another|fresh|second|extra|more) ([a-z ]{2,40}?)(?:,? please| for me| (?:right )?now)?[.?!]?$/i.exec(
      text,
    );
  if (!m) return;
  const name = m[1].toLowerCase().replace(/ (?:instance|session)$/, "");
  for (const [id, pattern] of launchNames)
    if (pattern.test(name) || pattern.test(name.replace(/ window$/, "")))
      return id;
}
function literal(text) {
  // In a read-only question, "tell me if" is an interrogative. Leave
  // conditionals on all model paths excluded.
  const input =
    typeof text === "string"
      ? text.replace(
          /^((?:(?:can|could|would|will) you )?(?:please )?(?:tell(?: me)?|check)) (?:if|whether) (?=(?:the |my )?(?:laptop |computer |system )?(?:sound|audio|speakers?|volume) (?:is|are) (?:muted|on mute)\b)/i,
          "$1 ",
        )
      : text;
  // Keep command text out of both models. Only a complete app alias
  // can replace "command line" in the exact launcher grammar.
  const normalized =
    typeof input === "string"
      ? input.replace(
          /\bcommand (?:line|prompt)(?=(?: window)?(?: for me| please)?[.?!]?$)/i,
          "terminal",
        )
      : input;
  if (!single(normalized)) return;
  const q = normalized
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/ +/g, " ")
    .replace(/[.!?]$/, "")
    .replace(/^(?:hey,? )?(?:(?:can|could|would|will) you )?(?:please,? )?/, "")
    .replace(
      /^(?:would you |do you )?mind (bringing|opening|launching) /,
      (_, verb) => verb.slice(0, -3) + " ",
    )
    .replace(/\bi'd like\b/g, "i would like")
    .replace(
      /(?:,? please| for me| (?:right )?now| at the moment| on (?:this|my|the) (?:machine|laptop|computer|mac|desktop))$/,
      "",
    )
    .replace(/\bcurrently /, "")
    .replace(
      /\bon (?:my |the )?screen for (?:a moment|a minute|a second)$/,
      "on screen",
    );
  const action =
    /^(?:(?:i (?:want|need|would like) (?:you )?to )?(?:launch|open(?: up)?|pop open|bring up|start(?: up)?|pull up|fire up|get me|take me to) (.+)|(?:bring|put|get|pop|i (?:want|need|would like)) (.+?) (?:up|open|opened|launched|in front of me|on (?:my |the )?screen|up on (?:my |the )?screen|(?:back )?to the (?:front|foreground)))$/.exec(
      q,
    );
  if (action) {
    const name = (action[1] || action[2])
      .replace(/^(?:the|a|an|my) /, "")
      .replace(/ app$/, "");
    for (const [id, pattern] of launchNames) if (pattern.test(name)) return id;
    return;
  }
  const head =
    /^(?:show(?: me)?|tell(?: me)?|check|list|what is|what's|what are|report|can i (?:see|get)|give me (?:a rundown of )?|got a figure for)(?: (?:on|if))? (?:the |my |a )?/.exec(
      q,
    );
  const status = (head ? q.slice(head[0].length) : q).replace(/^current /, "");
  if (
    !head &&
    !normalized.endsWith("?") &&
    !/^(?:which|what|how|do i|did|have i|is|are) /.test(q) &&
    !/^default (?:web )?(?:browser|apps)$/.test(q)
  )
    return;
  for (const [id, pattern] of statusQuestions)
    if (pattern.test(status)) return id;
}
// Recognize a single task after a brief first-person description. No free
// text from a preamble or suffix enters a model through this path. Only
// named observations and a reviewed launcher from the fixed list can match.
function framed(text) {
  if (
    typeof text !== "string" ||
    text.length > 155 ||
    !/^[a-zA-Z][a-zA-Z, '’\-]*[.?!]?$/.test(text)
  )
    return;
  const s = text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/ +/g, " ")
    .replace(/[.!?]$/, "");
  if (indirect(s)) return;
  const parts =
    /^(before i (?:play|start|run|open|load|use|watch|join|go|leave|head|log|sign|shut|reboot|restart|close) [a-z '-]+), (.+)$/.exec(
      s,
    ) || /^([^,]+?),? (?:and|so) (.+)$/.exec(s);
  if (!parts) return;
  const [, background, question] = parts;
  // An explicit mail handler question describes the OS default. It never
  // provides access to a mailbox or asks us to click a link.
  if (
    /^i(?: have|'ve got) (?:two|several|multiple) (?:e?mail (?:apps|clients)|browsers)(?: installed)?$/.test(
      background,
    ) &&
    /^(?:i )?(?:need|want) to know which one opens when i click (?:an? (?:e-?mail (?:address|link)|web link)|a link)$/.test(
      question,
    )
  )
    return { id: "defaults" };
  const before = background.startsWith("before i ");
  const description = before
    ? background.slice("before i ".length)
    : background.replace(/ earlier$/, "");
  if (
    description.length > 74 ||
    (!before &&
      !/^(?:i(?:'m| am| was| have|'ve(?: got)?| (?:just|recently) [a-z]+ed| saw a (?:warning|notice|message)) |(?:my|the|this) (?:machine|mac|laptop|computer|display|screen|desktop|system)(?:'s| has| is| was| dimmed| got| feels| seems| keeps) )/.test(
        description,
      ))
  )
    return;
  const incidental = before
    ? description.replace(/^\w+ /, "")
    : description.replace(/^i saw a (?:warning|notice|message) /, "");
  if (
    excluded.test(incidental) ||
    /\b(?:cannot|decline|cancel|forget|avoid|unsure|wrong|refuse|prevent|forbid|deny|against|instead|nothing|doubt|nor|neither|either|unless|might|may|must|should|please|you|asked|told|said|says|asking|saying|saw|hear|heard|quote|quoted|example|drafting instructions|request|requested|promised|wish|suppose|wonder|wondering|considering|need|want|wanted|launch|open|run|start|check|bring|switch|list|show|get|tell|wait|do|go|set|use|so|if|whenever|when(?! i (?:unplugged|disconnected|connected|plugged in) ))\b/.test(
      incidental,
    ) ||
    /\b(?:or|then|and|so|after|before|unless|until|but|except|only|while)\b/.test(
      question,
    )
  )
    return;
  // For a future activity the one admissible operation is reading the
  // current state. A pending action or quoted instruction is never dropped.
  const ask = question
    .replace(
      /^(?:i )?(?:need|want) to know (?:if|whether) (any (?:system |systemd )?(?:services|units|daemons)) are (in a failed state|failing)$/,
      "are $1 $2",
    )
    .replace(/^(?:i )?(?:want|need) to know /, "")
    .replace(/^(?:(?:i'm|i am) )?(?:curious|wondering) (?:about )?/, "")
    .replace(
      /^(?:i )?(?:need|want) (?:the )?name of (?:the |my )?((?:omarchy |desktop )?theme) (?:i'm|i am) (?:using|running)(?: here)?$/,
      "check my $1",
    )
    .replace(
      /^(?:i'd like|i would like|(?:i )?could use|(?:i )?want) a list of (?:the )?/,
      "list ",
    )
    .replace(/^list all (?:of )?my open windows$/, "list all open windows");
  const metric =
    /^list (?:the )?(?:programs|apps|applications|processes) (?:using|consuming|taking up) the most (ram|memory|cpu)(?: right now)?$/.exec(
      ask,
    );
  if (metric)
    return { id: "processes", metric: metric[1] === "cpu" ? "cpu" : "ram" };
  if (
    /^(?:what (?:percentage|percent|level) (?:the |my )?(?:backlight|screen brightness|display brightness) (?:is at|is set to)|what (?:percent|percentage) brightness (?:my |the )?(?:screen|display) is at|how bright (?:my |the )?(?:screen|display) is)(?: (?:right )?now)?$/.test(
      ask,
    )
  )
    return { id: "brightness" };
  const id = literal(ask);
  if (id && statusQuestions.has(id)) return { id };
  // An offer to open an exact app is review-only. No pronoun resolution,
  // arbitrary commands, or actions on the contents of a window.
  if (before || !/^i(?:'m| am| was) [a-z]{2,}ing /.test(description)) return;
  const app =
    /^(?:i )?(?:could use|need|want) (?:the |a |my )?([a-z ]+?) (?:on (?:my |the )?screen|(?:back )?in front|(?:back )?in the foreground)$/.exec(
      question,
    );
  if (app) {
    const id = literal("bring up " + app[1]);
    if (launchNames.has(id)) return { id };
  }
}
function identify(text) {
  const id = literal(text) || running(text) || fresh(text);
  if (id) return { id };
  return (
    framed(text) || require("./current").identify(text, literal, launchNames)
  );
}
function quick(text) {
  return identify(text)?.id;
}

function resolve(id, task) {
  const option = list.find((v) => v.id === id);
  if (!option) return;
  const route = task.classify(option.command, {});
  if (!route) return;
  const signature =
    route.type === "app"
      ? "app:" + route.id
      : route.type === "check" &&
          Array.isArray(route.topics) &&
          route.topics.length === 1
        ? "check:" + route.topics[0]
        : route.type === "diagnose" && route.intent && !route.intent.value
          ? "diagnose:" + route.intent.kind
          : route.type === "gpu"
            ? "gpu"
            : "";
  if (signature === option.route) return { option, route };
}
// MiniLM reads at most this much. The end of a message is nearest the ask.
const clip = (s) =>
  s.length <= 155 ? s : s.slice(-155).replace(/^\S*\s+/, "");
async function propose(task, text, signal, status = () => {}) {
  const { decision: model, semantic } = task.brain.models || {};
  const question = phrase(text);
  const found = request(text);
  const id =
    quick(text) ||
    (question && question !== text && quick(question)) ||
    (found && found.core !== text && quick(found.core));
  if (!id && !found) return;
  signal.throwIfAborted();
  if (id) {
    task.brain.models.prepareDecision?.(false);
    const match = resolve(id, task)?.option;
    if (match) return { ...match, quick: true };
    return;
  }
  status("Checking local commands…");
  if (semantic?.embed) {
    let result;
    try {
      const budget = AbortSignal.any([signal, AbortSignal.timeout(650)]);
      const { core, whole } = found;
      const views =
        whole.replace(/[.!?]+$/, "") === core ? [whole] : [core, clip(whole)];
      const rows = await semantic.embed(views.map(clip), budget);
      if (!budget.aborted && rows?.length === views.length)
        // One classifier decides. An unclear request goes to ordinary
        // advice at once, without waking the larger d1 model for a guess.
        result = require("./desktop-match").rank(rows);
    } catch {
      // Missing weights or unhealthy worker. Use the existing local path.
    }
    signal.throwIfAborted();
    if (result) {
      task.brain.models.prepareDecision?.(false);
      if (result === "none") return;
      const match = resolve(result, task)?.option;
      if (match) return { ...match, semantic: true };
      return;
    }
  }
  // Without embeddings, only a plainly worded desktop request may use d1.
  if (!question || !model?.ask) return;
  let answer;
  try {
    answer = await model.ask(
      {
        site: "Omarchy desktop",
        goal: question,
        links: list.map((v) => v.label),
        desktop: true,
      },
      signal,
    );
  } catch {
    signal.throwIfAborted();
    return;
  }
  signal.throwIfAborted();
  if (
    typeof answer?.choice !== "string" ||
    !/^[A-S]$/.test(answer.choice) ||
    !Number.isFinite(answer.confidence) ||
    answer.confidence < 0.8 ||
    answer.confidence > 1
  )
    return;
  const candidate = list[answer.choice.charCodeAt(0) - 65];
  return resolve(candidate.id, task)?.option;
}
module.exports = { list, eligible, resolve, propose, quick, framed, identify };
