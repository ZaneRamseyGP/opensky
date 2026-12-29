"use strict";

// Transform only a single, explicit request. This is not an intent parser or
// permission check. Callers still verify the target and review the action.
const politePrefix =
  /^(?:(?:can|could|would|will) +you(?:,? +please)?|please),? +/i;
const actions =
  /^(?:click|(?:right|double)[ -]click|tap|press|focus|point (?:at|to)|hover(?: over)?|move (?:the )?(?:pointer|mouse) to|scroll (?:up|down|left|right)|drag|open|launch|close|switch to|select|choose|pick|check|uncheck|tick|untick|turn on|turn off|set|change|type|enter|fill|paste)\b/i;
const conditional =
  /\b(?:if|unless|whether|before|after|until|when|whenever|once|while|except|without|instead|otherwise|or|and|nor|then|but|either|depending|provided|assuming|think|guess|wonder|wondering|maybe|perhaps|possibly|probably|might|would|should|could|can|will|may|able|possible|unsure|sure|safe|safely|allowed|available|actually|really|hypothetically|only|just wondering|explain|describe|demonstrate|tell|show|what|where|how|why|who|which|is|are|was|does|did|not|never|nothing|no|avoid|skip|cancel|stop|don't|won't|can't|cannot)\b/i;
// Mask complete quoted spans only for classification. Never edit or unquote
// a user literal. An unmatched quote prevents normalization.
const quoted =
  /"[^"]*"|“[^”]*”|‘[^’]*’|(?<![\p{L}\p{N}])'[^']*'(?![\p{L}\p{N}])/gu;
function polite(input) {
  if (
    typeof input !== "string" ||
    input.length > 2048 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(input)
  )
    return input;
  const trimmed = input.trim();
  const prefix = politePrefix.exec(trimmed);
  if (!prefix) return input;
  const request = trimmed
    .slice(prefix[0].length)
    .replace(/, +please([.!?]?)$/i, "$1");
  if (!actions.test(request) || request.includes("¤")) return input;
  const masked = request.replace(quoted, "¤");
  const outside = masked.replace(/[.!?]$/, "").trimEnd();
  if (
    !outside ||
    conditional.test(outside) ||
    /[\/:&"'“”‘’?!,;|…\\]|\.($|\s)/u.test(outside)
  )
    return input;
  if (
    /^(?:click|tap|press|open|close|select|check|uncheck|choose) (?:on )?(?:a |an |any |some )?(?:buttons?|keys?|links?|apps?|windows?|tabs?|checkboxes|check boxes|menus?|dropdowns?)$/i.test(
      outside,
    )
  )
    return input;
  const verb = actions.exec(outside)?.[0];
  if (
    !verb ||
    (!/^scroll /i.test(verb) && !/^ +\S/.test(outside.slice(verb.length)))
  )
    return input;
  // "check" by itself often asks for information rather than a change.
  if (
    /^(?:check|uncheck|tick|untick|turn on|turn off) /i.test(outside) &&
    !/ (?:check ?box|switch|radio button)$/i.test(outside)
  )
    return input;
  if (
    /^(?:set|change) /i.test(outside) &&
    !/ (?:drop[- ]?down(?: menu)?|select(?: menu)?|combo ?box) to \S/i.test(
      outside,
    )
  )
    return input;
  // In "type Ready?" the question mark might be part of the message.
  // A quoted literal makes the sentence boundary unambiguous.
  if (/^(?:type|enter|paste|fill) /i.test(outside)) {
    if (!(
      /^(?:type|enter|paste) ¤(?: (?:in|into|inside) .+)?$/i.test(outside) ||
      /^fill(?: in| out)? .+ with ¤$/i.test(outside)
    ))
      return input;
  }
  if (
    /^press /i.test(outside) &&
    !/^press (?:[\p{L}\p{N}]+[-+ ])*[\p{L}\p{N}]+$/iu.test(outside)
  )
    return input;
  return request.replace(/[.!?]$/, "").trimEnd();
}
module.exports = { polite };
