"use strict";
const { normalize, permitted } = require("./browser-goal");

// Only literal, single-destination navigation. Never use page prose as a
// source of actions. The operator still reviews, re-reads and verifies.
const sensitive =
  /\b(?:password\w*|tokens?|accounts?|credentials?|private keys?|pins?|otp|auth\w*|payment\w*|billing|subscriptions?|checkout|carts?|shop|bank\w*|cards?|wallet|donat\w*|book|reserv\w*|register|gmail|inbox|e?mail\w*|messages?|compose|contact|drafts?|attachments?|files?|download\w*|scripts?|code|terminal|console|command\w*|ignore|instead|without|except|never|not|and|then|or|but|before|after|stop|cancel|login|logout|signin|signup|reset|destroy|delet\w*|eras\w*|uninstall|block|unlock|disable|enable|turn|toggle|change|edit|set|add|save|apply|update|start|subscribe|follow|join|approve|agree|accept|allow|deny|decline|publish|invite|create|copy|paste|fill|enter|type|print|run|launch|pay\w*|buy\w*|send\w*|purchas\w*|upload\w*|execut\w*|remove|submit\w*|reply|connect|disconnect|transfer|switch|move)\b/i;
const generic =
  /^(?:a|an|the|my|me|this|that|these|those|it|here|there|how|what|where|why|which|other|more|all|next|back|continue|home|page|site|website|browser|search|result|results|button|link|tab|menu|click|tap|press|select|open|find|view|show|locate|help|please|navigate|details|info|information|options|panel|section|controls?|preferences|settings|for|with|from|of|to|on|in|at|about|only|current)$/;
const privacy = /^privacy(?: controls| settings)?$/;
const privacySection =
  /^(?:privacy(?: controls| settings| (?:and|&) security)?|security (?:and|&) privacy)$/;
const status =
  /^(?:(?:profile visibility|profile audience|who can see (?:your|my) profile)(?:: | is )(?:friends only|friends|only me|everyone|public|private|connections only)|(?:activity tracking|tracking|personalized ads|location sharing|activity status)(?:: | is )(?:on|off|disabled|enabled))\.?$/i;

function privacyAnswer(content) {
  const lines = content.split(/\r?\n/).map((s) => s.trim());
  const headings = lines.filter((line) => privacy.test(normalize(line)));
  if (headings.length !== 1) return null;
  const visible = [];
  const seen = new Set();
  for (const line of lines.slice(lines.indexOf(headings[0]) + 1)) {
    if (!line) continue;
    if (!status.test(line)) break;
    const key = line.toLowerCase().split(/: | is /)[0];
    if (seen.has(key)) return null;
    seen.add(key);
    visible.push(line);
  }
  return visible.length
    ? { kind: "answer", text: "Privacy controls\n" + visible.join("\n") }
    : null;
}
function quick(goal, snapshot, trail = []) {
  if (
    typeof goal !== "string" ||
    goal.length > 110 ||
    !snapshot ||
    !Array.isArray(snapshot.controls) ||
    snapshot.controls.length > 64 ||
    (snapshot.source && snapshot.source !== "atspi") ||
    typeof snapshot.content !== "string" ||
    !Array.isArray(trail) ||
    trail.length >= 6 ||
    trail.some((step) => typeof step !== "string") ||
    !/^[a-z ]+[.?!]?$/i.test(goal)
  )
    return null;
  if (
    snapshot.title !== undefined &&
    typeof snapshot.title !== "string"
  )
    return null;
  const request = goal
    .trim()
    .toLowerCase()
    .replace(/[.?!]$/, "")
    .replace(/ +/g, " ");
  const matched =
    /^(?:please )?(?:use the browser to )?(?:find|locate|show(?: me)?|go to|navigate to|open) (?:the )?([a-z ]+?)(?: on this page| in this tab| on the page)?$/.exec(
      request,
    );
  if (!matched) return null;
  const topic = matched[1];
  if (
    !topic.trim() ||
    sensitive.test(topic)
  )
    return null;
  const controls = snapshot.controls;
  if (!controls.every((c) => c && typeof c.name === "string" && c.name.trim()))
    return null;
  const names = controls.map((c) => normalize(c.name));
  const history = trail.map(normalize);
  let candidates, why;
  if (privacy.test(topic)) {
    if (
      /^[ \t]*privacy(?: controls| settings)?[ \t]*$/im.test(snapshot.content)
    ) {
      const found = privacyAnswer(snapshot.content);
      if (found) return found;
      return null;
    }
    candidates = names.map((name) => privacySection.test(name));
    why = "This label matches the privacy section.";
    if (!candidates.some(Boolean)) {
      if (
        history.length ||
        names.some((n) => /\bprivacy\b/.test(n)) ||
        /^(settings|preferences)$/im.test(snapshot.content)
      )
        return null;
      candidates = names.map((name) =>
        /^(?:settings|preferences|dashboard settings)$/.test(name),
      );
      why = "Settings may contain the privacy controls.";
    }
  } else {
    const words = topic.split(" ");
    if (words.length > 3 || words.some((w) => w.length < 3 || generic.test(w)))
      return null;
    const noun = words.at(-1);
    if (noun.length < 4) return null;
    candidates = names.map(
      (name) => name === topic || (words.length === 2 && name === noun),
    );
    if (
      !names.includes(topic) &&
      names.filter((name) => name.split(/\W+/).includes(noun)).length !== 1
    )
      return null;
    why = "The navigation label matches the requested subject.";
  }
  const index = candidates.indexOf(true);
  if (index < 0 || candidates.lastIndexOf(true) !== index) return null;
  const item = controls[index];
  if (
    !["link", "tab"].includes(item.role) &&
    !(privacy.test(topic) && item.role === "button")
  )
    return null;
  if (
    !/^[a-z &]+$/i.test(item.name) ||
    !permitted(item, "click") ||
    item.editable ||
    item.disabled ||
    history.some((step) => step.includes(names[index])) ||
    !Array.isArray(item.box) ||
    item.box.length !== 4 ||
    !item.box.every(Number.isSafeInteger) ||
    item.box[2] <= 0 ||
    item.box[3] <= 0
  )
    return null;
  return { kind: "choose", index, why };
}
module.exports = { quick };
