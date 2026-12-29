// A word in a text that is pressed twice to be written over. Its place is what the model
// read off a picture, so right before anything goes over it the app is asked what is selected.
// Only for a document or a plain text that tells it. Fields, sheets and lists stay as they are.

const bare = (s) => String(s ?? "").normalize("NFC").toLowerCase().replace(/[‘’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const words = (s) => String(s ?? "").split(/\s+/).map(bare).filter(Boolean);
const plain = new Set("the a an this that word words first second third fourth fifth last next only single one other old wrong".split(" "));
// "Letter body" is where a text goes, no word of it.
const place = /\b(?:area|body|field|box|entry|input|document|editor|page|window|canvas|cell|row|column|button|icon|title|name|file|folder|line|paragraph|sentence|space|end|start|gap)\b/i;
const quoted = /["“”'‘]([^"“”]+?)["“”'’](?=\W|$)/;

// The word that these words of the model name, or "" when that isn't sure.
function named(what) {
  const text = String(what ?? "").trim(), inside = quoted.exec(text)?.[1];
  if (inside) return words(inside).join(" ");
  const first = text.split(/\s+(?:in|of|on|at|from|inside|within|after|before|near|under|above|below)\s+|\s*[(,:;]/i)[0];
  if (place.test(first)) return "";
  const left = words(first).filter((w) => !plain.has(w));
  return left.length === 1 ? left[0] : "";
}
const count = (lines, word) => (lines ?? []).flatMap(words).filter((w) => w === word).length;
const cut = (s, n = 90) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// Why nothing may be typed now, or null. "got" is what the app says, "at" turns a place on
// the screen into one of the model's picture.
function wrong(got, what, at) {
  const word = named(what);
  // A word that the text doesn't hold is the model's own name for something.
  if (!word || word.includes(" ") || !got?.found || !got.told) return null;
  const stands = count(got.lines, word);
  const chosen = words(got.chosen);
  if (!stands || (chosen.length && chosen.every((w) => w === word))) return null;
  const spot = got.spots?.length === 1 && stands === 1 ? at?.(got.spots[0]) : null;
  const line = (got.lines ?? []).filter((l) => words(l).includes(word));
  const where = spot ? `“${word}” stands at ${spot.join(",")}: double-press it there` : line.length === 1 ? `“${word}” stands in “${cut(line[0])}”: look where it is there and double-press right on it` : `“${word}” stands there ${stands} times: double-press right on the one you mean`;
  return `${chosen.length ? `the double press selected “${cut(got.chosen.trim(), 60)}”, not “${word}”` : `the double press selected nothing, so it would have gone into the middle of the text`}. Nothing was typed over it. ${where}, then go on`;
}

// For an app that shows its text but not what is selected: whether the typing went over another word.
function lost(before, after, what, text) {
  const word = named(what);
  if (!word || !before || !after || words(text).includes(word)) return null;
  const had = count(before, word);
  if (!had || count(after, word) < had) return null;
  const rest = after.flatMap(words);
  for (const w of before.flatMap(words)) {
    const i = rest.indexOf(w);
    if (i < 0) return w;
    rest.splice(i, 1);
  }
  return null;
}

// A "fill" replaces all that a field holds. In a letter or a note that is the whole text. Which
// lines of it the new text would leave out, when the request asks for nothing like that.
const text = "(?:the |my |this |that )?(?:whole |entire )?(?:text|notes?|letter|list|page|document|file|contents?|it|all|everything)";
// With its name: "my garden letter".
const its = `(?:${text}|(?:the|my|this|that) (?:(?!(?:from|in|on|of|to|off|out|at|for|and|line|entry)\\b)[^\\s.,;!?]+ ){1,3}(?:text|notes?|letter|list|page|document|file))`;
const anew = new RegExp(
  [
    "\\b(?:rewrit|rewrote|reword|rephras|redo\\b|translat|summar|shorten)",
    `\\b(?:write|type|do) ${its},? (?:all )?(?:over )?(?:again|anew|afresh|from scratch)\\b`,
    "\\b(?:start|begin) (?:over|again|anew|afresh|from scratch)\\b",
    `\\b(?:(?:clear|empty|erase|wipe) (?:out )?${its}|(?:delete|remove|replace) ${text})(?= *(?:$|[.,;!?]|\\b(?:and|then|with|by|out|completely|first)\\b))`,
    "\\b(?:delete|remove|take|throw|cross|drop|clear|get rid|replace)\\b[^.;!?]*\\b(?:all|every\\w*|whole|entire|rest|others?|else)\\b",
    "\\b(?:write|keep|say|leave|contain|have)\\w* only\\b|\\bonly (?:write|keep|say|leave)|\\bnothing (?:but|else)\\b",
    "\\bmake\\b[^.;!?]*\\b(?:shorter|nicer|friendlier|politer|simpler|tidier|more \\w+|less \\w+)\\b",
  ].join("|"),
  "i",
);
const away = /\b(?:delet\w*|remov\w*|tak(?:e|en|ing)|took|drop\w*|cross\w*|str(?:ike|uck)|cut|eras\w*|wip(?:e|ed|ing)|clear\w*|off|out|go|goes|gone|rid|cancel\w*|skip|bought|got|done|have|had|already|no longer|no more|not? need\w*|n['’]t need|without|replac\w*|instead|swap\w*)\b/i;
const stays = /\b(?:stays?|keeps?|remains?|leave(?! out)|untouched|as (?:it|they) (?:is|are))\b/i;
const small = new Set("the and for that this now not but with from are was were has have had will can you your our his her its their them they she him who out off all any new one two too also about into onto then than there here change please note list letter text line write put make save add".split(" "));
const telling = (s) => words(s).filter((w) => w.length > 2 && !small.has(w));
function wiped(got, typed, request) {
  if (!got?.found || anew.test(request)) return null;
  const full = (ls) => ls.filter((l) => words(l).length), old = full(got.lines ?? []), now = full(String(typed ?? "").split("\n"));
  if (now.length >= old.length) return null;
  const held = new Set(now.flatMap(words)), said = new Set(telling(request));
  const kept = new Set(String(request ?? "").split(/[.;,!?]|\b(?:and|but)\b/i).filter((s) => stays.test(s)).flatMap(telling));
  const has = (l, set) => telling(l).some((w) => set.has(w));
  // Only a line that the request speaks of may go, and only when it speaks of taking something away.
  const gone = old.filter((l) => {
    const of = telling(l).length ? telling(l) : words(l);
    return of.filter((w) => held.has(w)).length * 2 < of.length && !(away.test(request) && has(l, said) && !has(l, kept));
  });
  return gone.length ? `“fill” replaces the whole text of this window, and yours leaves out ${gone.slice(0, 3).map((l) => `“${cut(l.trim(), 40)}”`).join(", ")}. Nothing was changed. To change one word, double-press it and type the new one. To change a line that takes up one row, press in it, key Home, then shift+End, and type the new one. To add something, press where it belongs, or key ctrl+End, and type only that. Only when the person wants the rest gone: key ctrl+a, then type the whole text` : null;
}

module.exports = { wiped, named, wrong, lost };
