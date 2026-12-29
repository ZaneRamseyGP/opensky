"use strict";
const commands = require("./browser-commands");
const { provider } = require("./lookup");
const request =
  /^((?:search|check) (?:the )?(?:web|internet|net) for|search online for|look up(?: online)?|research(?: online)?|find (?:the )?(?:official )?(?:site|website|documentation|manual|help page) for) (.+)$/i;
const clarify = () => ({ kind: "publicClarify" });
const queryPart = (s) =>
  s
    .trim()
    .replace(/(?:,| online| on (?:the )?(?:internet|web))$/i, "")
    .trim();
// A field or follow-up mentioning "website" isn't itself permission to search.
const confirmation = (prefix, query) =>
  /^look up$/i.test(prefix) && provider(query) !== "docs";
// Split the user's public keywords from the private question to be answered
// after opening a result. Only a small declarative suffix is recognized.
function parse(text) {
  const match = request.exec(text);
  if (!match) return;
  const [, prefix, body] = match;
  const clause =
    /^(.+?),?\s+(?:and(?: then)?|then)\s+((?:open|visit|read|summari[sz]e|show|use|go to|type|paste|put|enter|insert|explain|tell|give|click|fill|select|send|post|continue|try|keep|save|download|run|buy|order|delete|find|check|look|search|navigate)\b.*)$/i.exec(
      body,
    );
  if (!clause) {
    if (/\b(?:and then|then|after that)\b/i.test(body)) return clarify();
    if (!/^find /i.test(prefix)) return;
    const topic = queryPart(body.replace(/[.!?]+$/, ""));
    return provider(topic)
      ? { kind: "webSearch", query: topic, confirm: true }
      : clarify();
  }
  const query = queryPart(clause[1]),
    tail = clause[2];
  if (
    !provider(query) ||
    /\b(?:and then|after that|then|clipboard|the page|my email)\b/i.test(query)
  )
    return clarify();
  const confirm = confirmation(prefix, query);
  if (
    /^(?:summari[sz]e|explain|read|show(?: me)?) (?:the |these |those )?(?:search )?(?:results|sources|findings)[.!?]*$/i.test(
      tail,
    )
  )
    return { kind: "webSearch", query, confirm };
  const fill =
    /^(?:type|paste|put|enter|insert) (?:the |its |that )?(?:first |top )?(?:(?:source|result|website|reference|site|page) )?(?:url|link|web address) (?:in|into) (?:the )?(.{1,90}?) (?:field|box|input)(?: on this page)?[.!?]*$/i.exec(
      tail,
    );
  if (fill) {
    if (/\b(?:my|our|inbox|email|private|paste|click|send)\b/i.test(query))
      return clarify();
    return { kind: "researchFill", query, label: fill[1].trim(), confirm };
  }
  const action =
    /^(open|visit|read|summari[sz]e|show(?: me)?|use|go to) (.+)$/i.exec(tail);
  if (!action) return clarify();
  const [, verb, suffix] = action;
  const order =
    /^(?:the )?(?:(first|second|third|fourth|top|best|main) )?(?:official )?(?:site|website|documentation|manual|link|article|page|search result|result|source|it|one)\b(?: (?:in|on) (?:my |the )?(?:browser|chrome))?(.*)$/i.exec(
      suffix,
    );
  if (!order) return clarify();
  const index =
    { second: 1, third: 2, fourth: 3 }[order[1]?.toLowerCase()] || 0;
  const follow = order[2]
    .replace(/[.?!]+$/, "")
    .replace(/^,? (?:and(?: then)?|then|to) /i, "")
    .trim();
  let after;
  if (follow) {
    if (
      /^(?:(?:briefly )?summari[sz]e|read|explain) (?:it|that|this|the page|the article|that page|this page)$/i.test(
        follow,
      )
    )
      after = { kind: "readPage" };
    else if (
      /^(?:tell me |explain )?(?:what|which|how|when|where|who|why)\b/i.test(
        follow,
      )
    )
      after = { kind: "readPage", question: follow };
    else {
      const c = commands.parse(follow);
      if (!["readPage", "controls", "pageSearch"].includes(c?.kind))
        return { kind: "publicClarify" };
      after = c;
    }
  } else if (/^(?:summari[sz]e|read)$/i.test(verb))
    after = { kind: "readPage" };
  return { kind: "webSearch", query, index, visit: true, after, confirm };
}
function destination(result) {
  if (!result || typeof result.url !== "string" || result.url.length > 480)
    return;
  const parsed = commands.publicURL(result.url);
  if (parsed?.kind !== "openURL" || parsed.url !== result.url) return;
  const u = new URL(parsed.url);
  if (
    u.protocol !== "https:" ||
    u.hash ||
    u.username ||
    u.password ||
    /(?:^|\.)(?:accounts|checkout|login|auth|wallet|pay|download|signin|secure)\./i.test(
      u.hostname,
    )
  )
    return;
  let path;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    return;
  }
  if (
    /(?:^|\/)(?:login|sign[-_]?in|sso|oauth|auth|logout|cart|payment|reset|verify|register|invite|unsubscribe|download|delete|api)(?:\/|\b|$)|\.(?:exe|dmg|msi|deb|apk|pkg|appimage|zip|tar|gz|bin|sh|js|jar|iso|7z|bat|cmd|docm|xlsm)$/i.test(
      path,
    ) ||
    /[\p{C}<>\\]/u.test(path)
  )
    return;
  for (const [key, value] of u.searchParams)
    if (
      !/^(?:hl|co|lang|page|p|v|id|q)$/i.test(key) ||
      !/^[\p{L}0-9_.= +\-]{0,80}$/u.test(value)
    )
      return;
  return parsed;
}
function select(text, state) {
  if (!state.results?.length) return;
  if (
    /^(?:show|list|what are|check) (?:the |your )?(?:web |public |search )?(?:sources|results|references|citations|links)[.!?]*$/i.test(
      text,
    )
  )
    return { kind: "sources" };
  const m =
    /^(open|show|visit|read|summari[sz]e|use) (?:the )?(?:(?:source|result|reference|citation|link)(?: number)? )?(first|top|second|third|fourth|[1-4])(?: (?:source|result|link|article|reference|citation|one))?[.!?]*$/i.exec(
      text,
    );
  if (!m) return;
  const index = /^\d$/.test(m[2])
    ? Number(m[2]) - 1
    : { first: 0, top: 0, second: 1, third: 2, fourth: 3 }[m[2].toLowerCase()];
  return {
    kind: "source",
    index,
    ...(/read|summari[sz]e/i.test(m[1]) && { after: { kind: "readPage" } }),
  };
}
module.exports = { parse, destination, select };
