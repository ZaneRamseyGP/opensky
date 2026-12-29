"use strict";
const { parse, normalize } = require("./browser-goal");
const { safeText } = require("./browser");

// Only short, named controls and simple replacement values. Never interpret
// text copied from a page, old literals, a result index or an approval token.
function simple(value) {
  if (
    !safeText(value) ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ’'_-]{0,79}$/u.test(value)
  )
    return false;
  const s = normalize(value);
  return (
    !/\b(?:and|or|then|instead|also|but|not|rather|unless|if|otherwise|maybe|perhaps|apply|allow|accept|approve|before|after|without|sorry|meant|mean|yes|okay|ok|proceed|continue|cancel|stop|ignore|paste|clipboard|previous|same|mail|gmail|emails?|inbox|web|search|website|url|token|pin|credentials?|login|code|script|shell|terminal|command|click|type|download|open|visit|navigate)\b/i.test(
      s,
    ) &&
    !/^(?:no|it|that|this|here|there|other|the other one|go ahead|do it|use|change|make|select|choose|check|uncheck|pick|fill|read|show|set|turn|tell|what|how|why|where|when|please|actually|thanks|thank|wait|hold|pause|not|neither|either|which|who|do|does|don’t|never mind|nevermind|leave|keep|let|i|we|you|my|they|try|tap|tick|untick|enter|switch|help|can|could|would|should|don't|never|forget|cancel|go|move|press|hover|scroll|look|find|research)\b/i.test(
      s,
    ) &&
    !/^\d{4,}$/.test(s)
  );
}
function valid(step, previous = false) {
  if (step?.kind !== "interact") return false;
  // Common toggle labels begin with "Show". Only a previously named toggle
  // may use this form, never a freestanding action or replacement value.
  if (
    !simple(step.label) &&
    !(
      previous &&
      step.action === "toggle" &&
      safeText(step.label) &&
      step.label.length <= 80 &&
      /^show /i.test(step.label) &&
      simple(step.label.slice(5))
    )
  )
    return false;
  switch (step.action) {
    case "click":
      return (
        !step.role ||
        [
          "button",
          "link",
          "checkbox",
          "radio",
          "switch",
          "tab",
          "textbox",
        ].includes(step.role)
      );
    case "choose":
      return step.role === "combobox";
    case "toggle":
      return ["checkbox", "radio", "switch"].includes(step.role);
    case "type":
      return step.role === "textbox";
    default:
      return false;
  }
}
function direct(text) {
  if (
    !/^(?:click|tap|select|choose|pick|check|uncheck|tick|untick|turn on|turn off|type|enter|fill|set|change) /i.test(
      text,
    )
  )
    return null;
  const step = parse(text, { browser: true, part: true });
  if (!valid(step)) return null;
  if (step.action === "type") {
    const literal =
      /^(?:type|enter) "([^"]+)" (?:in|into|inside) [^"]+$/i.exec(text)?.[1] ||
      /^(?:fill|set) [^"]+ (?:with|to) "([^"]+)"$/i.exec(text)?.[1];
    if (!simple(literal) || step.literal !== literal) return null;
  }
  if (step.action === "choose" && !simple(step.value)) return null;
  return step;
}
function replacement(text, previous) {
  const { action, label, role } = previous;
  const field =
    /^(?:make (?:that|it)|(?:change|set|switch) (?:that|it) to|use) (.+)$/i.exec(
      text,
    );
  const value = field?.[1] || text;
  if (action === "type" && field && /^"[^"]+"$/.test(value)) {
    const literal = value.slice(1, -1);
    if (simple(literal))
      return { kind: "interact", action, label, role, literal };
  }
  if (action === "toggle" && /^(on|off)$/i.test(value)) {
    const checked = /^on$/i.test(value);
    if (!checked && role === "radio") return null;
    return { kind: "interact", action, label, role, checked };
  }
  if (action === "choose") {
    const option = value
      .replace(/^(?:select|choose|pick) /i, "")
      .replace(/^"([^"]+)"$/, "$1");
    if (
      simple(option) &&
      option.split(/ +/).length <= 3 &&
      !/\b(?:in|from|into|dropdown|checkbox|button|switch|field|link|tab|radio)\b/i.test(
        option,
      )
    )
      return { kind: "interact", action, label, role, value: option };
  }
  return direct(text);
}

const unquote = (s) => s.replace(/^"([^"]+)"$/, "$1");
const revision =
  /^(?:(?:sorry|no|actually|instead(?! +of\b)),? +)?(?:i (?:meant|mean),? +)?(?:please +)?/i;
const clarification = /^(?:(?:sorry|actually|no),? +)?i (?:meant|mean),? +/i;
const contrast = /\b(?:not|instead of|rather than)\b/i;
const toggleForm =
  /^(?:leave|keep|turn|set|make|switch) (.+?) (?:to )?(on|off|checked|unchecked)$/i;
const switchState = (s) =>
  /^(?:on|checked)$/i.test(s)
    ? true
    : /^(?:off|unchecked)$/i.test(s)
      ? false
      : null;

// A contrast names the proposed value being replaced. Never compare with a
// textbox's contents, and never let a mismatch fall through to direct().
function revise(body, previous) {
  const { action, label, role } = previous;
  const reverse = /^(?:not|instead of|rather than) (.+?), (.+)$/i.exec(body);
  const forward = /^(.+?),? (?:not|instead of|rather than) (.+)$/i.exec(body);
  if (reverse && forward) return null;
  const prior = reverse?.[1] || forward?.[2];
  if (contrast.test(body) && !prior) return null;
  if (prior) {
    body = reverse?.[2] || forward[1];
    if (contrast.test(body) || contrast.test(prior)) return null;
  }
  const old = prior && unquote(prior);
  if (action === "toggle") {
    if (typeof previous.checked !== "boolean") return null;
    if (prior && switchState(old) !== previous.checked) return null;
    const named = toggleForm.exec(body);
    if (named) {
      const name = named[1].replace(/^the /i, "");
      const suffix = /^(.+?) (check ?box|switch|radio button)$/i.exec(name);
      if (
        suffix &&
        normalize(suffix[2])
          .replace("radio button", "radio")
          .replace(" ", "") !== role
      )
        return null;
      const target = unquote(suffix?.[1] || name);
      if (
        !/^(?:it|that)$/i.test(name) &&
        (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ’'_-]{0,79}$/u.test(target) ||
          normalize(target) !== normalize(label))
      )
        return null;
      body = named[2];
    } else body = body.replace(/^(?:make (?:that|it)|use) /i, "");
    const checked = switchState(body);
    if (
      checked === null ||
      checked === previous.checked ||
      (!checked && role === "radio")
    )
      return null;
    return { kind: "interact", action, label, role, checked };
  }
  if (action === "choose") {
    if (
      !simple(previous.value) ||
      (prior && (!simple(old) || normalize(old) !== normalize(previous.value)))
    )
      return null;
    const next = replacement(body, previous);
    if (
      next?.action !== "choose" ||
      normalize(next.label) !== normalize(label) ||
      normalize(next.value) === normalize(previous.value)
    )
      return null;
    return { kind: "interact", action, label, role, value: next.value };
  }
  if (
    action === "click" &&
    (!role || ["link", "tab", "button"].includes(role)) &&
    prior &&
    simple(old) &&
    normalize(old) === normalize(label)
  ) {
    const name = unquote(body.replace(/^(?:click|tap) (?:on )?/i, ""));
    if (
      simple(name) &&
      !/^(?:item |number )?\d+$/i.test(name) &&
      normalize(name) !== normalize(label) &&
      name.split(/ +/).length <= 3
    )
      return { kind: "interact", action, label: name, ...(role && { role }) };
  }
  return null;
}

// This only proposes a replacement. The operator must re-match it on the
// original target and obtain a fresh review, including each explicit tail.
function correction(input, previous, state = {}) {
  if (
    !safeText(input) ||
    !valid(previous, true) ||
    previous.mailRow ||
    state?.browser === false
  )
    return null;
  const text = input
    .trim()
    .replace(/[.!]$/, "")
    .replace(/“([^“”]+)”/g, '"$1"');
  // Quoted content cannot introduce another step.
  const outside = text.replace(/"[^"]*"/g, "");
  if (/["“”]/.test(outside)) return null;
  const revisionBody = text
    .replace(revision, "")
    .replace(/,? please$/i, "")
    .replace(/ instead$/i, "");
  if (
    contrast.test(text) ||
    (previous.action === "toggle" && toggleForm.test(revisionBody)) ||
    (previous.action === "choose" && clarification.test(text))
  )
    return revise(revisionBody, previous);
  const parts = text.split(/,? (?:and )?then /i);
  if (parts.some((p) => (p.match(/"/g) || []).length % 2)) return null;
  if (parts.length > 6) return null;
  const first = parts.shift();
  const keep = /^keep (.+?),? but (.+)$/i.exec(first);
  if (keep && !simple(keep[1])) return null;
  const body = (keep ? keep[2] : first)
    .replace(/^(?:no|actually|instead|i meant),? (?:please )?/i, "")
    .replace(/ instead$/i, "");
  if (
    body === first &&
    !/^(?:make (?:that|it)|(?:change|set|switch) (?:that|it) to) /i.test(body)
  )
    return null;
  const next = keep ? direct(body) : replacement(body, previous);
  if (!next) return null;
  if (!parts.length) return next;
  const tail = parts.map(direct);
  return tail.every(Boolean) ? { kind: "chain", items: [next, ...tail] } : null;
}
// Without an active review only an explicit, independently actionable
// correction may replace a paused goal. Never infer a value from page text.
function redirected(input, previous, state) {
  if (!safeText(input) || !previous || previous.mailRow || !state.browser)
    return null;
  if (
    contrast.test(input) ||
    clarification.test(input.trim()) ||
    /^(?:leave|keep) /i.test(input.trim())
  )
    return correction(input, previous, state);
  const match = /^(?:no|actually|instead|i meant),? (?:please )?(.+)$/i.exec(
    input.trim().replace(/[.!]$/, ""),
  );
  if (!match) return null;
  const body = match[1].replace(/ instead$/i, "");
  return direct(body) || correction(input, previous, state);
}
module.exports = { correction, redirected };
