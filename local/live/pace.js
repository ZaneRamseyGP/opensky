"use strict";
// How fast it works in front of the person. As fast as it can, unless they said "go slower" or
// chose "Slower mouse" in the settings: then the pointer glides to each place and rests there for
// a moment, and there is a short pause before each step, so that one can follow along.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const file = () => path.join(os.homedir(), ".local/share/opensky-local/pace.json");
const polite = "^\\W*(?:(?:hey|ok(?:ay)?|please|pls|now|and|just|can you|could you|would you)\\b\\W*)*";
const end = "(?:[,\\s]+(?:please|so (?:that )?i can (?:follow|see|watch|keep up)(?: along| what you(?:['’]re| are)? do(?:ing)?)?|when you work|from now on|again|for me))*[\\s.!?]*$";
const whom = "(?: (?:the |your )?(?:mouse|pointer|cursor|clicks?|clicking|actions?|steps?))?";
const slower = new RegExp(`${polite}(?:(?:go|work|move|click|be|do (?:it|that|this|things))${whom} (?:a (?:bit|little|lot) |much |more )?(?:slower|slowly)|slow (?:it )?down${whom}(?: a (?:bit|little))?|(?:a (?:bit|little) )?slower|slower (?:mouse|pointer|cursor)|(?:you(?:['’]re| are) )?(?:going |working )?too fast(?: for me)?)${end}`, "iu");
const faster = new RegExp(`${polite}(?:(?:go|work|move|click|be|do (?:it|that|this|things))${whom} (?:a (?:bit|little|lot) |much |more )?(?:faster|quicker|quickly|at (?:normal|full) speed|as fast as (?:you can|possible))|speed (?:it )?up${whom}(?: a (?:bit|little))?|(?:a (?:bit|little) )?faster|(?:go back to |back to |use )?(?:normal|full|top) speed|(?:you(?:['’]re| are) )?(?:going |working )?too slow(?: for me)?)${end}`, "iu");
const wants = (text) => (typeof text !== "string" || text.length > 120 ? null : slower.test(text) ? "slower" : faster.test(text) ? "faster" : null);
let seen = { t: -Infinity, on: false };
function slow(now = performance.now()) {
  if (now - seen.t < 1000) return seen.on;
  seen = { t: now, on: read() };
  return seen.on;
}
function read() {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8")).slow === true;
  } catch {}
  try {
    return JSON.parse(fs.readFileSync(path.join(require("electron").app.getPath("userData"), "preferences.json"), "utf8")).slow === true;
  } catch {
    return false;
  }
}
function set(on) {
  fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(), JSON.stringify({ slow: on }) + "\n", { mode: 0o600 });
  seen = { t: performance.now(), on };
}
// The places on the way from one to the other: slow at both ends.
function way(from, to, n = 18) {
  return Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / n, k = t * t * (3 - 2 * t);
    return { x: Math.round(from.x + (to.x - from.x) * k), y: Math.round(from.y + (to.y - from.y) * k) };
  });
}
const REST = 420;
module.exports = { wants, slow, set, way, REST };
