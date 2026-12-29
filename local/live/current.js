"use strict";
// Split task descriptions from instructions without passing discarded text
// to an embedding model. Both sides must parse in full. This module produces
// a *name*, never an argument, a program, or a fragment of executable input.
const observations = [
  [
    "memory",
    /^(?:(?:show |report )?(?:(?:how much|what's|what is) )?(?:(?:free|available|remaining|unused) )?(?:system |unified |physical )?(?:ram|memory) (?:usage|available|free|remaining|left|in use|in (?:gigs|gigabytes|gb|gib)|do i have (?:free|left|available)|is (?:still )?(?:free|available|left))|(?:free|available|remaining) (?:system |physical |unified )?(?:ram|memory))(?: (?:in|as) (?:gigs|gigabytes|gb|gib))?$/,
  ],
  [
    "volume",
    /^(?:(?:the|my|current) )?(?:system |speaker |output |playback |audio )?(?:vol|volume)(?: level| setting| percentage)?$/,
  ],
  [
    "brightness",
    /^(?:(?:the|my|current) )?(?:built[ -]in |laptop )?(?:display |panel |screen )?(?:backlight|brightness)(?: level| percentage| percent| setting)?$/,
  ],
  [
    "theme",
    /^(?:(?:which|what) (?:desktop |omarchy |system )?(?:theme|color scheme) (?:is (?:this|active|set|applied|in use)|am i (?:on|using)|do i have)|(?:the |my )?(?:current |active |selected )?(?:desktop |omarchy |system )?theme(?: name)?)$/,
  ],
  [
    "disk",
    /^(?:how much )?(?:(?:free|available|remaining) )?(?:(?:internal|local|home|hard) )?(?:(?:storage|disk|disk storage|drive|ssd) (?:space|storage)|storage)(?: is (?:free|available|left|remaining)| do i (?:still )?have(?: left| available| free)?| (?:left|free|available))?(?: here| on (?:this|my|the) (?:mac|macbook|laptop|computer|machine))?$/,
  ],
  [
    "services",
    /^(?:for )?(?:any )?(?:failed|failing) (?:system |user |systemd )?(?:services|units|service units)(?: on (?:my|this|the) (?:computer|machine|system|laptop|mac|omarchy install))?$/,
  ],
  [
    "defaults",
    /^(?:which (?:one|browser|app) (?:this (?:machine|computer)|the system|omarchy) (?:considers|uses as) (?:the |my )?default(?: browser)?|(?:what(?:'s| is)|which (?:one|browser) is) (?:the|my) default (?:web )?browser)$/,
  ],
  [
    "volume",
    /^(?:am i on mute for (?:playback|audio output)|(?:where's|where is|what is|what's) (?:my |the )?(?:speaker |system |playback |output )?volume (?:set(?: at| to)?|at)|how loud (?:is|are) (?:my |the )?(?:laptop|speakers?|computer|mac) (?:set|playing)|(?:my |the )?(?:playback |speaker |system )?volume (?:level|setting|percentage))$/,
  ],
  [
    "battery",
    /^(?:(?:my |the )?(?:remaining )?battery (?:percent|percentage|level|charge)|how much (?:of a |of my )?(?:battery |battery's )?charge (?:have i got|do i have|is there)(?: left| remaining)?)$/,
  ],
  [
    "workspace",
    /^(?:(?:the )?(?:number|name|index) of (?:my |the )?(?:current |active )?(?:virtual desktop|workspace)|(?:which|what) (?:virtual desktop|workspace)(?: number)? (?:am i (?:in|on)|is active))$/,
  ],
  [
    "gpu",
    /^(?:(?:the |my )?(?:current |overall )?(?:gpu|graphics card) (?:usage|load|utili[sz]ation|activity|busy percentage)|(?:is|how busy is) (?:the |my )?(?:gpu|graphics card) (?:maxed out|at full (?:load|capacity)|running flat out))(?: while (?:this|the|my) (?:render|export|game|model|video|build) (?:runs|is running|finishes|is playing))?$/,
  ],
  [
    "theme",
    /^(?:(?:find out |look up )?(?:the )?name of (?:my |the )?(?:current |active |desktop |omarchy )?theme(?: (?:i've got|i have|i'm using|i am using)(?: on (?:my|this|the) (?:desktop|mac|computer|laptop))?)?|(?:what|which) (?:desktop |omarchy )?theme (?:do i have|have i got)(?: active| set)?)$/,
  ],
  [
    "disk",
    /^(?:(?:how (?:many (?:gigs|gigabytes|gb|gib)|much (?:storage|room|space)) )?(?:(?:do i (?:have|got)|have i got|are there|are|is there|is) )?(?:still )?(?:left|free|available|remaining)(?: space| storage)? on (?:(?:my|the|this) )?(?:(?:laptop|mac|computer)'s )?(?:internal |local |hard )?(?:disk|drive|ssd)|(?:how much )?(?:room|space) (?:is )?(?:left|available|free) on (?:the |my |this )?(?:hard )?(?:disk|drive|ssd))$/,
  ],
  [
    "services",
    /^(?:(?:has|did) (?:systemd|the system) (?:report|flag|record)(?:ed)? (?:any )?(?:service|unit) failures|(?:did|have) any (?:systemd |system )?(?:units|services) fail(?:ed)?(?: to start)?|(?:for )?(?:any )?(?:systemd |system )?(?:services|units) that failed to start)$/,
  ],
  [
    "defaults",
    /^(?:when i (?:follow|click|open) a (?:web |https? )?link(?: in a document)?, (?:which|what) browser (?:opens|does (?:this|my|the) (?:laptop|machine|mac|computer|desktop) use)|(?:which|what) browser (?:handles|opens) (?:web |https? )?links by default)$/,
  ],
];
// Activity clauses are finite on purpose. In particular, quoted prompts,
// requests for help, conditions, explicit permissions and instructions to
// change a setting are never treated as preambles.
const activity = [
  /^(?:i'd like to|i need to|i want to) (?:look up (?:a |the )?(?:train |bus |flight )?(?:schedule|timetable|route|address)|(?:change|tweak|adjust) a few things on (?:this|my) (?:laptop|mac|computer))$/,

  /^(?:i'm|i am|i was) (?:adding up|checking|working on|sorting|organizing|reviewing|editing|reading|looking at|going through|preparing|organising|finishing|writing) (?:a |an |my |the |some |these )?(?:bills?|expenses|totals?|invoices?|receipts?|numbers|budget|sums?|notes?|paragraphs?|texts?|drafts?|reports?|documents?|photos?|images?|pictures?|files?|folders?|project|spreadsheet|presentation|video|clips?|list)$/,
  /^(?:i have|i've got) (?:a couple of |some |a few |a |one )?(?:(?:shell |terminal )?commands?|scripts?|tests?) to (?:run|test|try|try out)$/,
  /^(?:i |i just )(?:want to|wanna|need to|would like to) (?:jot (?:something|a note|a few things) down|take (?:some |a few )?notes|do (?:a little |some )?(?:math|arithmetic|calculations)|check (?:my |the )?(?:math|numbers)|edit (?:a |some )?(?:file|text)|(?:change|tweak|adjust) a few things on (?:this|my) (?:laptop|mac|computer))$/,
  /^(?:i'm|i am) (?:about|getting ready) to (?:play|watch|render|export|start|show|load) (?:my |the |this |a |an )?(?:clip|movie|game|recording|video|presentation|virtual machine|model|project)(?: in class| at work)?$/,
];
const context = [
  /^i (?:have|have got|'ve got) (?:a few|a couple of|some|multiple|several|two) (?:web )?browsers(?: installed)?$/,
  /^i (?:like|love) (?:the (?:look|theme|color scheme) of (?:this|my) desktop|how (?:the |this |my )?(?:whole )?(?:desktop|computer|system|screen) looks(?: today)?)$/,
  /^(?:my|the|this) (?:fans?|laptop|mac|computer|system|machine) (?:is loud|is slow|is noisy|is sluggish|is getting warm|won't quit|keeps whirring|came back up after (?:a reboot|an update)|just restarted)$/,
  /^i (?:like|love) (?:this|these|the) (?:colors|colours|look|style|background|wallpaper)$/,
  /^(?:i'm|i am) (?:leaving|heading out|taking (?:my |the )?laptop)(?: my charger here| for work| for the day)?$/,
];
// If the final purpose can be recognized, it must agree with the app.
// A purpose never supplies a path, initial text, a URL or a second action.
const reasons = new Map([
  [
    "calculator",
    /^(?:do|check) (?:my |the |some )?(?:math|arithmetic|calculations|sums|numbers)$/,
  ],
  [
    "editor",
    /^(?:take (?:some |a few )?notes|jot (?:something|a note) down|write a note)$/,
  ],
  ["files", /^(?:browse|see|look at) (?:my |the )?(?:files|folders|photos)$/],
]);
function normalize(input) {
  if (
    typeof input !== "string" ||
    input.length > 155 ||
    !/^[A-Za-z][A-Za-z0-9'’ ,.-]*[!?.]?$/.test(input) ||
    /[\r\n]/.test(input)
  )
    return;
  return input
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/ +/g, " ")
    .replace(/[?!.]$/, "")
    .replace(/,? (?:pls|plz)$/, "");
}
function split(s) {
  const parts = s.split(/\. |, (?:so |and )?/);
  // A comma can be part of an anchored status question.
  const sentences = s.split(". ");
  if (
    sentences.length > 2 ||
    (sentences.length === 2 && sentences.some((v) => !v))
  )
    return;
  if (
    sentences.length === 1 &&
    parts.length === 2 &&
    [...activity, ...context].some((r) => r.test(parts[0]))
  )
    return { background: parts[0], ask: parts[1] };
  return {
    background: sentences.length > 1 ? sentences[0] : null,
    ask: sentences.at(-1),
  };
}
function identify(input, literal, launchNames) {
  const s = normalize(input);
  if (!s) return;
  const pair = split(s);
  if (!pair) return;
  const { background, ask } = pair;
  const work = background && activity.some((r) => r.test(background));
  if (background && !work && !context.some((r) => r.test(background))) return;
  const request = ask
    .replace(/^(?:hey,? )?(?:(?:can|could|would|will) you )?(?:please,? )?/, "")
    .replace(/(?:,? please| for me)$/, "");
  const q = request
    .replace(/^(?:check|show(?: me)?|read me|tell me|report|give me) /, "")
    .replace(/(?: currently| (?:right )?now| at the moment)$/, "");
  for (const [id, match] of observations) if (match.test(q)) return { id };
  const metric =
    /^(?:what(?: is|'s)|which (?:app|program|process) is) (?:using|taking up|eating|consuming) (?:the )?most (cpu|memory|ram)(?: time)?$/.exec(
      q,
    );
  if (metric)
    return { id: "processes", metric: metric[1] === "cpu" ? "cpu" : "ram" };
  if (background) {
    const direct = literal(ask);
    if (direct && !launchNames.has(direct)) return { id: direct };
    if (!work) return;
    if (direct) return { id: direct };
  }
  const purpose = /^([a-z ']+?) (?:so (?:that )?i can|to) ([a-z ]+)$/.exec(
    request,
  );
  if (purpose) {
    const id = literal(purpose[1]);
    if (reasons.get(id)?.test(purpose[2])) return { id };
  }
  // Only a complete, unambiguous alias is offered for approval.
  const named =
    /^(?:(?:bring up|open|launch|show me|take me to|pull up) (?:the |my )?((?:(?:desktop|system|main) )?(?:control panel|settings (?:screen|panel|window)))|pull (?:the |my )?([a-z ]+) up)$/.exec(
      request,
    );
  if (named?.[1]) return { id: "settings" };
  const name = named?.[2] || /^([a-z ]+), please$/.exec(ask)?.[1];
  if (name)
    for (const [id, re] of launchNames) if (re.test(name)) return { id };
}
// ---- One ask inside ordinary English
// The strict grammar above reads whole sentences it knows. This part only
// decides *which words are the request* so that a local model can label it.
// It cannot select a task. Everything around the request is still checked
// for retractions, conditions, private details and a second instruction.
const changes =
  "mute|unmute|turn|raise|lower|increase|decrease|dim|brighten|set|change|make|adjust|bump|reduce|boost|switch|move|go to|jump|rename|close|quit|kill|stop|end|exit|terminate|suspend|restart|reboot|reset|reload|shut|lock|hide|minimi[sz]e|maximi[sz]e|resize|tile|arrange|rearrange|swap|pin|unpin|delete|remove|erase|empty|free up|clear|clean|uninstall|install|update|upgrade|download|upload|copy|paste|cut|send|email|mail|text|post|share|publish|broadcast|forward|message|reply|announce|write|type|enter|draft|compose|edit|save|print|create|add|search|google|look up|find|play|pause|record|click|press|tap|scroll|drag|select|enable|disable|connect|disconnect|pair|fix|repair|troubleshoot|remind|schedule|book|buy|order|call|translate|summari[sz]e|explain|describe|define|compare|recommend|suggest|teach|help|calculate|compute|solve|convert|unplug|plug|pick|choose|apply|try|use|build|put|take (?!me\\b)|hand|pass|zoom|sort|organi[sz]e|rate|name|run|walk";
const polite =
  "(?:please |just |then |and |also |let's |(?:can|could|will|would) you )*";
const instruction = new RegExp("^" + polite + "(?:" + changes + ")\\b", "i");
const wish = new RegExp(
  "^" +
    polite +
    "(?:(?:can|could|may) i |let me |i (?:want|need|have|would like) (?:you )?to |i'd like (?:you )?to )(?!(?:write|type|add|calculate|work out|find|sort|organi[sz]e|edit|use|take|look up|search|record)\\b)(?:" +
    changes +
    ")\\b",
  "i",
);
const opening =
  /^(?:please|can|could|would|will|what|which|who|where|how|is|are|am|do|does|did|has|have (?:i|any|my|the)|any|check|show|tell|list|give|get|let|open|launch|start|bring|pull|fire|pop|report|read|see|find|take me|i(?:'ll| will)? (?:just )?(?:need|want)|i(?:'d| would) like|i could use|need|want|mind|current|new|another|fresh|blank)\b/i;
const soft =
  /^i(?:'ll| will|'d| would)? (?:just )?(?:need|want|like|could use)\b(?!.*\?$)/i;
const clause =
  /(?:, (?:so |and |but |then )?|; ?| - | (?:so|and|but) )(?=(?:please|can (?:you|i)|could (?:you|i)|would you|will you|what(?:'s)?|which|where(?:'s)?|how|is (?:my|the|it|there|any)|are (?:my|the|there|any)|am i|do i|did (?:any|i|my|the)|have i|has any|any|check|show|tell|list|give|get|let(?:'s| me)|open|launch|start|bring|pull|fire|pop|i(?:'ll| will)? (?:just )?(?:need|want)|i(?:'d| would) like|i could use)\b(?!\W*$))/i;
const before =
  /^((?:before|while|since|now that) (?:i|we|my|the|this) .+?) (?=(?:i'd like to know|i (?:want|need) to know|can you|could you|tell me|check|show me|what(?:'s)?|which|how (?:much|many|loud|bright|busy|full))\b)/i;
const filler =
  /^(?:(?:hey|hi|hello|ok|okay|so|um+|uh+|well|wait|hang on|sorry|quick question|silly question|quickly|just|now|anyway|oh|right|alright|thanks|but|and|remind me(?=,? (?:which|what|how|who)))\b(?:,|\s)+)+/i;
// A purpose or a courtesy after the request does not change its subject.
const trailing =
  /(?:,? (?:so (?:that )?(?:i|we) (?:can|could|know|don't)|because|since i|before (?:i|we|my|the)|while (?:i|we|my|the|this)|as i|(?:just )?in case|for (?:a|the) (?:moment|minute|second|bit|while)) ?.*|,? (?:please|thanks|thank you|for me|would you|will you|could you|if you can|real quick|quickly|again|here|right now|now|at the moment|or (?:something|what|not)))[.!?]*$/i;
const followUp =
  /^(?:if so,? )?(?:which|what|how)(?: ones?| much| many)?(?: (?:is|are|was) (?:it|that|they|those))?\?*$/i;
const retracted =
  /\b(?:(?:do not|don't|never|didn't|wouldn't|won't|not to|refuse to) (?:\w+ )?(?:open|launch|start|show|check|bring|pull|bother|close|use|tell|list|worry|touch|switch|do it)\b|never ?mind|no need|not (?:yet|now|ready|anymore)|just yet|cancel|forget (?:it|that|about|the|my|opening|to)|changed my mind|hold off|hold on|wait (?:on|until|for)|you should wait|leave .{1,40} (?:closed|alone)|skip|ignore|decline|i (?:was|were) told|told (?:me|you|my)|maybe|perhaps|possibly|i doubt)|[,.;?!] no\b/i;
const settled =
  /\b(?:i(?:'ve)? already|already (?:open(?:ed)?|checked|closed|told|did|done)|(?:don't|do not|didn't|no longer) (?:need|want)|not|never|might|i (?:opened|checked|closed|launched|started|looked at|figured out|wish)|permanent(?:ly)?|always|all the time|keep showing)\b/i;
const secret =
  /\b(?:passwords?|passcodes?|passphrase|credentials?|private|secrets?|tokens?|login|log in|sign in|incognito|guest|billing|tax return|sudo|admin|inbox|gmail|script)\b/i;
const elsewhere =
  /\b(?:usb|sd card|thumb drive|flash drive|external|network drive|servers?|cloud|phone|iphone|ipad|tablet|watch|mouse|keyboard|headsets?|headphones?|earbuds?|airpods?|controller|remote|tv|car|kitchen|(?:living|dining|bath|bed) ?room|house|apartment|airport|lamp|desk drawer|pocket|my bank)\b/i;
const others =
  /\b(?:someone else|somebody else|(?:his|her|their|someone's|somebody's|another) (?:\w+ )?(?:laptop|computer|pc|mac|machine|screen|battery|drive|ram|memory|cpu|gpu|theme)|(?:mom|mum|dad|mother|father|brother|sister|friend|wife|husband|son|daughter|kid|boss|coworker|colleague|neighbou?r|roommate|partner)'s (?:\w+ )?(?:laptop|computer|desktop|pc|mac|machine|screen|battery|drive|phone))\b/i;
// An app with a place, a file or a page inside it is a different request.
const inside =
  /\b(?:folder|directory|inside|incognito|\w+\.(?:com|org|net|io|txt|md|pdf|html?)|(?:chrome|browser|app|editor|terminal|calculator)(?:'s)? (?:settings|preferences|history)|(?:open|launch|start|bring up|pull up) .{2,40} (?:to|at|on|with) (?:the|a|my) (?!screen|desktop|laptop|computer|machine|front|side|moment|foreground)\w+|\d (?:percent|%) of|\d+% of|divided by|multiplied)\b/i;
const condition =
  /\b(?:if|unless|whether|whenever|once|until|as soon as|in case|otherwise|when(?! i (?:click|follow|open|tap|boot(?:ed)?|started|turned|logged)\b)|after|before|later|tomorrow|yesterday|tonight|last (?:time|week|night|month)|earlier|this morning|next (?:time|week)|(?:every|each) (?:time|day|hour|minute|morning|evening|night|week|month))\b/i;
const deferred =
  /^(?:if|unless|whenever|once|until|after|as soon as|every|each|at (?:noon|midnight|\w+ (?:am|pm))|tomorrow|tonight|later|next|when(?! i (?:click|follow|open|tap) ))\b/i;
const advice =
  /\b(?:how (?:do|can|could|would|should|to|does|did|come)|why|should|explain|describe|define|teach|instructions?|tutorial|shortcuts?|keybind\w*|tips?|advice|recommend\w*|suggest\w*|best|better|good|bad|ideal|normal|healthy|difference|compare|versus|vs|means?|works?|worth|costs?|price|history|supposed to|walk (?:me|us) through|(?:show|teach|tell) me how (?!many|much|bright|loud|full|busy|high|hard|low|far|dim|close|long))\b/i;
const second = new RegExp(
  "\\b(?:and|then|also|plus|or|but|after that)(?: then| also| please)? (?:" +
    changes +
    "|open|launch|start|show|list|check|tell|bring|see|get|read|the|my|a|how|what|which)\\b",
  "i",
);
const another =
  /\b(?:temperatures?|temps?|hot|warm|heat|overheating|degrees|thermal|versions?|updates?|up to date|drivers?|firmware|total|installed|maximum ram|vram|video memory|cores?|threads|swap|health|cycles?|capacity|logs?|journal|status code|bluetooth|wi-?fi|network|internet speed|microphone|mic|camera|webcam|fonts?|wallpaper|icons?|tabs?|bookmarks?|extensions?|profile|cookies|folders? (?:is|are|takes?|using|taking)|(?:big|large) (?:is|are)|biggest folder|largest|per (?:file|folder|app)|how many (?:processes|workspaces|files|programs|services|windows|cores)|which (?:folder|file)|startup|automatically|at login|focused|title of|services? (?:is|are) (?:currently )?running|running services?|output device|playing through|kernel|uptime|charging|plugged in|backups?|automatic|adaptive|auto[ -]?(?:brightness|dimming)|cylinder|sphere|cube)\b/i;
const compound = /\b(?:or|and(?! running\b))\b/i;
// The rest of a message may not hold an instruction or a second request.
const chained = new RegExp(
  "(?:, (?:so |and |then )?|; ?|\\bso |\\band then |\\bthen )(?:please |just )*(?:" +
    changes +
    ")\\b",
  "i",
);
const competing =
  /\b(?:could use|(?:need|want) you to|(?:need|want|going) to (?:open|launch|share|close|quit))\b/i;
const launching =
  /^(?:(?:can|could|will|would) you |please )*(?:open|launch|start|bring up|pull up|fire up|pop open)\b/i;
const bare = (s) => s.replace(/[.!?]+$/, "").trim();

// Returns { core, whole, prior } or nothing. `core` is the request itself,
// `whole` the full message and `prior` an earlier question it builds on.
function request(text) {
  if (
    typeof text !== "string" ||
    text.length < 4 ||
    text.length > 300 ||
    text !== text.normalize("NFKC") ||
    !/^[\p{L}\p{N}][\p{L}\p{N} ,'’.;:!?%()\-]*$/u.test(text) ||
    /(?<!\p{L})['’]|['’](?!\p{L})/u.test(text)
  )
    return;
  const whole = text.replace(/’/g, "'").replace(/ +/g, " ").trim();
  if (retracted.test(whole) || secret.test(whole) || others.test(whole)) return;
  const context = [],
    asks = [];
  for (const part of whole.split(/(?<=[.!?])\s+/)) {
    const s = part.replace(filler, "");
    if (!bare(s)) continue;
    if (instruction.test(s)) return;
    (s.endsWith("?") || opening.test(s) ? asks : context).push(s);
  }
  if (context.length + asks.length > 4) return;
  // "I need to look something up. Open a browser." states a need first.
  const direct = asks.filter((s) => !soft.test(s));
  const list = direct.length ? direct : asks.slice(-1);
  context.push(...asks.filter((s) => !list.includes(s)));
  let core,
    prior = null;
  if (!list.length) core = context.pop();
  else if (list.length === 1) core = list[0];
  else if (list.length > 2) return;
  else if (followUp.test(list[1])) core = list[0];
  else if (list[0].endsWith("?") && !/\b(?:also|too|then)\b/i.test(list[1])) {
    prior = bare(list[0]);
    core = list[1];
  } else return;

  const early = before.exec(core);
  if (early) {
    context.push(early[1]);
    core = core.slice(early[0].length);
  } else {
    // "Open X and show Y" is two requests. "I'm lost, show Y" is one.
    for (let i = 0; i < 3; i++) {
      const cut = clause.exec(core);
      if (!cut) break;
      const head = core.slice(0, cut.index);
      if (opening.test(head) && !/^(?:i|when)\b/i.test(head)) break;
      context.push(head);
      core = core.slice(cut.index + cut[0].length);
    }
  }
  core = core.replace(filler, "");
  const full = core;
  for (let i = 0; i < 4; i++) {
    const s = core.replace(trailing, "");
    if (s === core || !s.includes(" ")) break;
    core = s;
  }
  core = bare(core);
  const plain = core.replace(
    /^(?:(?:can|could|would) you )?(?:please )?(?:i(?:'d like| want| need) to know|tell(?: me)?|check|see|let me know|find out|know) (?:if|whether) /i,
    "",
  );
  if (
    !core ||
    instruction.test(core) ||
    wish.test(core) ||
    settled.test(core) ||
    condition.test(plain) ||
    advice.test(core) ||
    second.test(core) ||
    chained.test(full) ||
    /\b(?:need|want)\b.* and (?:need|want|could use)\b/i.test(core) ||
    (launching.test(core) && compound.test(core)) ||
    another.test(core) ||
    elsewhere.test(core) ||
    inside.test(core) ||
    (prior && (advice.test(prior) || another.test(prior))) ||
    context.some(
      (s) =>
        deferred.test(s) ||
        instruction.test(s) ||
        chained.test(s) ||
        competing.test(s) ||
        (/^before\b/i.test(s) && launching.test(core)),
    )
  )
    return;
  return { core, whole, prior };
}
module.exports = { identify, request };
