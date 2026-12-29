"use strict";
// An e-mail address is never made up. Claude is told by its own program whose computer this is,
// and once wrote that address into "To" for somebody else. So: one that stands neither in the
// request nor in what was read is not typed, and the person's own only when they mean themselves.
// Said once for each address: when it comes again after that, it was meant.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const form = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const me = /\b(?:to|for|e-?mail|mail|send|cc|bcc|copy|remind|invite|forward (?:it |this )?to) (?:it to )?(?:me|myself)\b|\bmyself\b|\bmy (?:own )?(?:e-?mail(?: address)?|address|mail address|login|user ?name|details|contact (?:details|data))\b|\b(?:sign|log) (?:me )?(?:in|up|on)\b|\b(?:register|subscribe|sign[- ]?up|newsletter|create an account)\b/i;
let kept;
function mine() {
  if (kept !== undefined) return kept;
  try {
    kept = String(JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), ".claude.json"), "utf8")).oauthAccount?.emailAddress ?? "").toLowerCase();
  } catch {
    kept = "";
  }
  return kept;
}
// "words": the request with its corrections. "asked": the same with all else the person told. "seen": all that was read, or null where only
// pictures were looked at. "told": a Set that is kept for the task.
function stray(value, { words = "", asked = words, seen = null, told = new Set(), own = mine() } = {}) {
  const request = String(asked).toLowerCase(), read = seen === null ? null : String(seen).toLowerCase();
  for (const found of String(value ?? "").match(form) ?? []) {
    const at = found.toLowerCase();
    if (request.includes(at) || told.has(at)) continue;
    const self = !!own && at === own;
    if (self ? me.test(words) : read === null || read.includes(at)) continue;
    told.add(at);
    return self
      ? `${found} is the person's own address, and the request is about somebody else. Enter the other one's address if it stands in a window, else their name`
      : `the address ${found} stands neither in the request nor in what you read. Enter the address as it stands in a window, else the name of the person`;
  }
  return "";
}
const RULE = "An e-mail address comes from the request or from a window, never from memory. The one address that your own program may have told you is the person's own: never the recipient, unless they write to themselves. When the address isn't there, enter the name.";
module.exports = { stray, mine, RULE };
