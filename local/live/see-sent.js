"use strict";
// What went out: an order, a message, a booking. A form that is put right afterwards and
// sent once more makes a second one, and leaves the wrong first one as it is. Here the
// form at the first press is held against the form now, and both against the request:
// a further one that the request asks for differs in something the request names.

const plainly = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const counts = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", twelve: "12" };
const small = new Set("the a an of to for in on at and or as is it by be with from that this i me my you your we our please button icon field box link tab menu item entry row list size colour color option choice radio checkbox tick switch".split(" "));
const tokens = (s) => [...new Set((plainly(s).match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => counts[t] ?? t).filter((t) => !small.has(t) && (t.length > 1 || /\d/.test(t))))];
// "Tue" and "Tuesday", "shirt" and "shirts". Figures only as a whole.
const like = (a, b) => a === b || (!/\d/.test(a + b) && Math.min(a.length, b.length) > 2 && (a.startsWith(b) || b.startsWith(a)) && (Math.min(a.length, b.length) > 3 ? Math.abs(a.length - b.length) < 4 : /^(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.test(a)));
const among = (list, t) => list.some((o) => like(o, t));
// What is said to be wanted. "Large instead of small" doesn't want small.
const asked = (request) => tokens(plainly(request).replace(/\b(?:instead of|rather than|not (?:the|in|a))\b[^.,;]*/g, " "));
// Several of something, and exactly so many of the same.
const several = (request) => /\b(?:both|each|every|everyone|everybody|all|several|others?|rest|twice|(?:two|three|four|five|six|seven|eight|nine|ten|[2-9]|\d\d+) \p{L}+s|one (?:for|to|in) .* one (?:for|to|in))\b/iu.test(request);
function same(request) {
  const text = String(request).replace(/\b(?:n['’]t|not|never|without)\b[^.,;]*|n['’]t\b[^.,;]*/gi, " ");
  const m = /\btwice\b|\b(two|three|four|five|six|[2-9]) (?:times|separate)\b/i.exec(text);
  return !m ? 1 : m[1] ? Number(counts[m[1].toLowerCase()] ?? m[1]) : 2;
}

// Only what sends, orders or makes one more. A file that is exported again hurts nobody.
const outward = (what) => (/\b(?:send|submit|post|publish|pay|purchase|buy|check ?out|order|donate|transfer|book|register|reserve|request|report|hand in|place|confirm)\b/i.test(what) || /\bcreate\b/i.test(what)) && !/\b(?:next|continue|another|more|new|print|export|download|save|cancel|undo|delete|remove|change|edit|recall|withdraw)\b/i.test(what);
// A way back that an app offers for what went out.
const mending = (what) => /\b(?:undo|unsend|recall|withdraw|revoke|amend|edit|modify)\b/i.test(what) || (/\b(?:cancel|delete|remove|change)\b/i.test(what) && /\b(?:order|message|request|booking|reservation|report|post|payment|transfer|registration|parcel|event|appointment|sent)\b/i.test(what));
const undone = /\b(?:cancell?ed|withdrawn|recalled|unsent|undone|revoked|deleted|removed)\b/i;
// What a window says when it did not take the form.
const lacking = /\b(?:please (?:choose|select|enter|pick|fill|add|check|correct|give|sign|log)|must (?:be|have|choose|select|enter|give|fill)|has to be|(?:is|are|field) (?:empty|blank|required|missing|invalid)|not valid|too (?:long|short|many|few|large|small)|at least|fill (?:in|out)|sold out|not available|error|fail\w*|try again|invalid|required|missing|problem|could(?: not|n['’]t)|cannot|can['’]t|unable|not (?:sent|submitted|placed|booked|created|saved))\b/i;
const taken = /\b(?:thank(?:s| you)|success\w*|received|confirmed|(?:is|was|been|request|order|form|message|booking|report) (?:placed|submitted|sent|booked|ordered|created|recorded|registered))\b/i;
const refused = (lines) => lines.some((l) => lacking.test(l) && !taken.test(l));

const naming = (c) => [c.role, c.name, c.row, ...(c.path ?? [])].map(plainly).join("|");
const fields = ["combobox", "radio", "checkbox", "switch", "textbox"];
// What the app says about one window: its choices, its words.
function form(state, address) {
  const win = state?.windows?.find((w) => w.address === address) ?? (state?.windows?.length === 1 ? state.windows[0] : null);
  const all = [...(state?.controls ?? []), ...(state?.unnamed ?? [])].filter((c) => !c.address || c.address === address);
  const values = new Map(), known = new Set();
  for (const c of all) {
    if (!fields.includes(c.role) && typeof c.pressed !== "boolean") continue;
    const key = naming(c);
    known.add(key);
    const value = c.role === "combobox" ? c.selection : c.role === "textbox" ? c.now : typeof (c.checked ?? c.pressed) === "boolean" ? ((c.checked ?? c.pressed) ? "on" : "off") : undefined;
    if (value === undefined || !c.name) continue;
    // Two of one name can't be told apart.
    if (values.has(key)) values.set(key, null);
    else values.set(key, { name: c.name, value: String(value), kind: c.role === "combobox" || c.role === "textbox" ? "value" : c.role === "radio" ? "one" : "tick" });
  }
  for (const [k, v] of values) if (!v) values.delete(k);
  return { values, known, text: [...(win?.text ?? []), ...(win?.notices ?? [])], told: !!state };
}
// What differs between the two. Of a group in which one is chosen: from which to which.
function changes(old, now) {
  const out = [];
  const off = [], on = [];
  for (const [key, b] of now.values) {
    const a = old.values.get(key);
    if (!a || a.value === b.value) continue;
    if (b.kind === "one") (b.value === "on" ? on : off).push(b.name);
    else if (b.kind === "tick") out.push({ label: b.name, was: b.value === "on" ? "" : b.name, is: b.value === "on" ? b.name : "", tick: true, before: a.value, after: b.value });
    else out.push({ label: b.name, was: a.value, is: b.value });
  }
  on.forEach((name, i) => out.push({ label: "", was: off[i] ?? "", is: name }));
  return out;
}
// What it takes for another one: something the request names went, and something else it names came.
function kind(was, is, wanted) {
  const [a, b] = [tokens(was), tokens(is)];
  const lost = a.filter((t) => !among(b, t) && among(wanted, t)), gained = b.filter((t) => !among(a, t) && among(wanted, t));
  if (lost.length && gained.length) return "other";
  if (gained.length) return "mend";
  const both = a.filter((t) => among(b, t)).length;
  // A name or an address: one word makes it another one.
  if (a.length < 4 && b.length < 4 && both < a.length && both < b.length) return "apart";
  return a.length && b.length && both < 0.4 * Math.min(a.length, b.length) ? "apart" : "close";
}
// Lines of the window, by how often each word of the request stands in them.
function words(old, now, wanted) {
  const count = (lines) => {
    const n = new Map();
    for (const l of lines) for (const t of (plainly(l).match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => counts[t] ?? t)) if (wanted.includes(t)) n.set(t, (n.get(t) ?? 0) + 1);
    return n;
  };
  const [a, b] = [count(old), count(now)];
  return wanted.some((t) => (a.get(t) ?? 0) > (b.get(t) ?? 0)) && wanted.some((t) => (a.get(t) ?? 0) < (b.get(t) ?? 0));
}

// "one" is what went out, "two" what would go out now: { form, did } each, where "did" is
// what was typed, pressed and picked for it: [{ kind, what, text }].
// "other": the request asks for this one too. "same": it is the first one again, or
// that one put right. "unclear": neither shows.
function verdict(request, one, two) {
  const wanted = asked(request), many = several(request);
  const list = one.form?.told && two.form?.told ? changes(one.form, two.form) : [];
  const typed = (did) => new Map(did.filter((d) => d.text !== undefined).map((d) => [tokens(d.what).join(" "), d]));
  const [was, is] = [typed(one.did), typed(two.did)];
  for (const [key, d] of is) {
    const a = was.get(key);
    if (plainly(a?.text) !== plainly(d.text)) list.push({ label: d.what, was: a?.text ?? "", is: d.text, typed: true });
  }
  for (const c of list) c.how = c.tick ? "close" : kind(c.was, c.is, wanted);
  const wrong = list.filter((c) => c.was || c.tick);
  const say = (how) => ({ how, changes: wrong });
  if (list.some((c) => c.how === "other")) return say("other");
  // Another page of the same app, such as the next question, has other fields.
  if (one.form?.known.size && two.form?.told) {
    const kept = [...one.form.known].filter((k) => two.form.known.has(k)).length;
    if (kept < 0.5 * one.form.known.size && two.form.known.size) return say("other");
  }
  // Fields that weren't there at the first press: that one only opened the form.
  if (one.form?.told && two.form?.told && [...two.form.known].some((k) => !one.form.known.has(k))) return say("other");
  if (one.form?.told && two.form?.told && words(one.form.text, two.form.text, wanted)) return say("other");
  if (many && list.some((c) => c.how === "apart" || (c.typed && !c.was && c.how !== "mend"))) return say("other");
  // Pressed or picked where the app tells nothing about it: "Assign for Ines", "Assign for Bram".
  const chosen = (did) => did.filter((d) => d.text === undefined && d.what).map((d) => d.what);
    // What the app told of above says nothing more.
  const seen = (w) => list.some((c) => [c.was, c.is].some((v) => v && tokens(v).length && tokens(v).every((t) => among(tokens(w), t))));
  const [before, since] = [chosen(one.did), chosen(two.did)].map((all) => all.filter((w) => !seen(w)));
  const gone = before.filter((w) => !since.some((v) => plainly(v) === plainly(w))), come = since.filter((w) => !before.some((v) => plainly(v) === plainly(w)));
  if (come.some((w) => gone.some((v) => tokens(v).some((t) => tokens(w).includes(t)) && kind(v, w, wanted) === "other"))) return say("other");
  if (many && gone.length && come.length) return say("other");
  if (list.some((c) => c.how === "mend" && c.was) && !list.some((c) => c.how === "apart" && c.typed)) return say("same");
  // Another entry, another text, a field that was left alone before, or another page.
  if (list.some((c) => c.how === "apart" || (c.typed && !c.was && !one.form?.known.size)) || (gone.length && come.length) || turned(one.form, two.form)) return say("unclear");
  return say("same");
}
// Whether the window has mostly other words by now.
function turned(one, two) {
  const [a, b] = [one, two].map((f) => [...new Set((f?.text ?? []).map(plainly))]);
  return Math.min(a.length, b.length) > 2 && a.filter((l) => b.includes(l)).length < 0.5 * Math.min(a.length, b.length);
}
// Lists and round buttons of which the request names one: that one, and the others.
function choices(state, request) {
  const all = [...(state?.controls ?? []), ...(state?.unnamed ?? [])], text = plainly(request), out = [];
  const add = (name, list, now) => {
    const named = [...new Set(list.map(plainly))].filter((t) => t.length > 2 && !/^\d+$/.test(t));
    const said = named.filter((t) => word(t, text)).filter((t, _, a) => !a.some((o) => o !== t && word(t, o)));
    if (said.length === 1) out.push({ name, wanted: said[0], others: named.filter((t) => !word(t, said[0]) && !word(said[0], t) && !/^(?:choose|select|please|none|any|all|other|default)\b/.test(t)), now: plainly(now) });
  };
  for (const c of all) if (c.role === "combobox" && c.choices?.length > 1) add(c.name ?? "", c.choices, c.selection);
  for (let i = 0; i < all.length; i++) {
    const from = i;
    while (all[i]?.role === "radio") i++;
    if (i - from > 1) add("", all.slice(from, i).map((c) => c.name ?? ""), all.slice(from, i).find((c) => c.checked)?.name);
  }
  return out;
}
const word = (part, all) => !!part && new RegExp(`(?<![\\p{L}\\p{N}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(all);
// A new line of the window that names another choice than the wanted one, "Last order: Small",
// and none that names the wanted one.
function against(lines, list) {
  const all = lines.map((line) => ({ line, text: plainly(line) }));
  for (const { wanted, others } of list) {
    if (all.some(({ text }) => word(wanted, text))) continue;
    const got = all.map(({ line, text }) => ({ line, text, is: others.filter((o) => word(o, text)) })).find(({ text, is }) => is.length === 1 && text !== is[0]);
    if (got) return { line: got.line, is: got.is[0], wanted };
  }
  return null;
}
// What the model itself wrote of another choice, "shows Small, not Large", and leaves out at the end.
function hidden(note, end, list) {
  const [n, e] = [plainly(note), plainly(end)];
  for (const { wanted, others } of list) for (const is of others) if (word(is, n) && !word(is, e)) return { is, wanted };
  return null;
}
// The ways back that the window offers since, by their names.
function offers(was, now) {
  const old = new Set([...(was?.controls ?? [])].map(naming));
  return [...new Set((now?.controls ?? []).filter((c) => c.name && !c.disabled && !fields.includes(c.role) && c.name.length < 50 && (mending(c.name) || /^\W*cancel\W*$/i.test(c.name)) && !old.has(naming(c))).map((c) => c.name))].slice(0, 3);
}
// The field that the model speaks of, among those that tell whether they are empty.
function place(field, state) {
  const all = [...(state?.controls ?? []), ...(state?.unnamed ?? [])].filter((c) => c.role === "textbox" && typeof c.empty === "boolean");
  const same = all.filter((c) => c.name && String(tokens(c.name)) === String(tokens(field)));
  const near = same.length ? same : all.filter((c) => c.name && tokens(c.name).some((t) => tokens(field).includes(t)));
  return near.length === 1 ? near[0] : (near.length ? near : all).find((c) => c.focused);
}
// Whether a message that was sent with Return went out: its field held it right before that
// ("full") and is empty then, or the message stands in the window. False when it still stands in
// the field and nowhere else, and nothing when that can't be told.
function arrived({ mail, full, form: was }, state) {
  if (!state) return undefined;
  const field = place(mail.field, state);
  if (field?.empty && full) return true;
  const text = plainly(mail.text).slice(0, 60), old = was.text.map(plainly);
  return (state.windows ?? []).some((w) => (w.text ?? []).some((l) => plainly(l).includes(text) && !old.includes(plainly(l)))) || (field && !field.empty ? false : undefined);
}
const told = (list) => list.slice(0, 4).map((c) => (c.tick ? `“${c.label}” ${c.before}` : c.label ? `“${c.label}” “${c.was.slice(0, 60)}”` : `“${c.was.slice(0, 60)}”`)).join(", ");

module.exports = { arrived, place, choices, against, hidden, offers, outward, mending, undone, refused, form, changes, verdict, told, same, several, asked, tokens, naming };
