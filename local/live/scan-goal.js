"use strict";
const { safeText } = require("./browser");
const { permitted } = require("./browser-goal");

const page =
  "(?:(?:this|the|the current|current) (?:web ?page|page|website|site|tab)|page)";
const scan = new RegExp(
  "^scan (?:through )?(?:(up|down) )?" + page + " (?:for|to find) (.+)$",
  "i",
);
const further = new RegExp(
  "^(?:look|search) (?:further|farther) (up|down)(?: (?:on |in )?" +
    page +
    ")? for (.+)$",
  "i",
);
const scroll = new RegExp(
  "^scroll(?: (?:further|farther))?(?: (up|down))?(?: (?:on |in )?" +
    page +
    ")? (?:until|till) (?:you (?:can )?)?(?:see|find|reach|locate|spot) (.+)$",
  "i",
);
const click = new RegExp(
  "^scroll (up|down)(?: (?:on |in )?" +
    page +
    ")?,? (?:and(?: then)?|then) click (?:on )?(.+)$",
  "i",
);
const attempt = new RegExp(
  "^(?:scan (?:through )?(?:(?:up|down|left|right) )?" +
    page +
    "\\b|(?:look|search) (?:further|farther) (?:up|down)\\b|scroll (?:until|till)\\b|scroll (?:further |farther )?(?:up|down|left|right)\\b.*\\b(?:until|till|(?:and |then )click)\\b)",
  "i",
);
const native =
  /\b(?:desktop|terminal|native|window|application|app|file manager|taskbar|dock|sidebar of|in (?:my |the )?files|gmail|mailbox|inbox|outlook)\b/i;
const unsafe =
  /\b(?:and|or|but|also|then|after|before|until|instead|ignore|without|never|instructions?|click|tap|press|move|drag|scroll|launch|open|visit|close|find|search|type|paste|copy|enter|read|show|tell|look|select|choose|check|fill|change|enable|disable|turn|toggle|allow|deny|accept|agree|cancel|continue|next step|save|apply|reset|download|print|export|register|join|start|delete|unsubscribe|checkout|payment|billing|bank|wallet|cards?|accounts?|login|logout|credentials?|token|pin|passphrase|recovery|email|e-mail|mail|message|compose|draft|attachment|script|command|code|write|subscribe|log on|sign up|sign out|auth|private|personal|sudo|shell|url|https?|www|button|link|field|checkbox|textbox|switch|dropdown|it|that|here|there)\b/i;
function parse(input) {
  if (typeof input !== "string") return;
  const q = input
    .trim()
    .replace(
      /^(?:(?:hey,? )?open ?sky[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i,
      "",
    )
    .replace(/[.!?]$/, "")
    .replace(/,? please$/i, "");
  if (!attempt.test(q) || native.test(q)) return;
  const clarify = { kind: "scanClarify" };
  if (!safeText(input) || input.length > 240) return clarify;
  const direct = click.exec(q);
  const match = direct || scroll.exec(q) || scan.exec(q) || further.exec(q);
  if (!match) return clarify;
  const [, direction, raw] = match;
  const tail = /,? (?:and(?: then)?|then) click (?:on )?it$/i;
  const subject = (direct ? raw : raw.replace(tail, "")).replace(/^the /i, "");
  const parts = /^(.+?)(?: (button|link))?$/i.exec(subject);
  if (!parts) return clarify;
  const label = parts[1].replace(
    /^"([^"]+)"$|^“([^”]+)”$/u,
    (_, a, b) => a || b,
  );
  const role = parts[2]?.toLowerCase();
  if (
    !safeText(label) ||
    label.length > 80 ||
    !/^[a-z][a-z0-9]*(?:[ -][a-z0-9]+){0,7}$/i.test(label) ||
    /\d{4}|^(?:the|a|an|button|link|any|something|anything|one|text|page|result|first|second|last)$/i.test(
      label,
    ) ||
    (unsafe.test(label) &&
      !/^(?:start here|get started|continue reading|read more|show more|learn more)$/i.test(
        label,
      )) ||
    !permitted({ name: label, role: role || "link" }, "click")
  )
    return clarify;
  return {
    kind: "scan",
    label,
    action: direct || tail.test(raw) ? "click" : "find",
    ...(role && { role }),
    direction: direction?.toLowerCase() === "up" ? "pageUp" : "pageDown",
  };
}
module.exports = { parse };
