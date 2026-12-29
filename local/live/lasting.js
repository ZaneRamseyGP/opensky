"use strict";
// What stayed on this computer because the person asked for it never goes along
// with a later question. Kept line by line, because a screen that is read again
// has mostly the same ones. A wish covers the request it is said in. For
// everything at once there is local-only mode, which is a setting.
//
// It is shared by the bar and by Live, and ends with the program.
const plain = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
class Holds {
  #stayed = new Set();
  keep(...texts) {
    for (const line of texts.flatMap((s) => String(s ?? "").split("\n")).map(plain)) if (line) this.#stayed.add(line);
    for (const line of this.#stayed) {
      if (this.#stayed.size <= 4000) break;
      this.#stayed.delete(line);
    }
  }
  without(text) {
    const stayed = [...this.#stayed];
    const same = (l) => this.#stayed.has(l) || (l.length > 11 && stayed.some((k) => k.length > 11 && (k.includes(l) || l.includes(k))));
    return String(text ?? "").split("\n").filter((line) => !same(plain(line))).join("\n");
  }
  // Nothing holds longer than its request. For task.js and session.js.
  list = [];
  open = [];
  find() {}
}
const all = new WeakMap();
// One for everything that asks through the same connection: the bar, Live and
// the reader of the screen. "way" is that connection or a client of it.
function holdsFor(way) {
  const key = way?.cloud && typeof way.cloud === "object" ? way.cloud : way;
  if (!all.has(key)) all.set(key, new Holds());
  return all.get(key);
}
module.exports = { holdsFor, Holds, lasting: () => undefined, ending: () => false };
