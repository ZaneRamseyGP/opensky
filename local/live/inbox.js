"use strict";

// Interpret one foreground snapshot. The caller must establish the window
// identity. Nothing here reads the mailbox, activates controls or caches data.
const notices = {
  login:
    "Gmail is asking you to sign in or choose an account. Continue in Gmail.",
  waiting: "Gmail hasn’t shown the requested results yet.",
  empty: "Gmail shows no conversations matching this search.",
  unknown: "I couldn’t verify the requested Gmail results in this view.",
  results:
    "Gmail shows search results, but I couldn’t identify individual conversations.",
};
const status = (state) => ({ state, rows: [], text: notices[state] });
const safe = (s) =>
  typeof s === "string" &&
  s.length <= 512 &&
  !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s);
const clean = (s) => (safe(s) ? s.trim().replace(/\s+/g, " ") : "");
const key = (s) =>
  clean(s)
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/\s*:\s*/g, ":");
const navigation =
  /^(?:compose|inbox(?: \d+)?|sent|drafts?(?: \d+)?|snoozed|more|chat|spam|trash|all mail|starred|important|categories|primary|social|promotions|updates|forums|search mail|recent searches|contacts|labels?|settings|advanced search|search results|filter|has attachment|any time|to me|unread|from|to|all results|mail|meet|refresh|not starred|select all|show search options|sort by relevance|most relevant|most recent|conversations?)$/i;
const count =
  /\b(\d{1,5})\s*[-–—]\s*(\d{1,5})\s+of\s+(?:about )?(?:[\d,]+|many)\b/i;
const stamp =
  /(?:^|[ ,|·])(?:\d{1,2}:\d{2}(?:\s*[ap]m)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}(?:,? \d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|yesterday|today|(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?)(?=$|[,|·])/i;
const rowRoles = new Set([
  "row",
  "table-row",
  "listitem",
  "list-item",
  "link",
  "checkbox",
]);
const validBox = (box) =>
  Array.isArray(box) &&
  box.length === 4 &&
  box.every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 100000) &&
  box[2] > 0 &&
  box[3] > 0;

function thread(raw, role) {
  if (!safe(raw)) return;
  const line = raw
    .trim()
    .replace(/^[☆★☐☑□▢●•\s]+/u, "")
    .replace(/^(?:select )?(?:conversation|thread|message) (?:from )?/i, "");
  if (
    !line ||
    navigation.test(line) ||
    count.test(line) ||
    /^(?:search|show|select|sign in|loading|back to|open|no (?:messages|conversations)|gmail|more actions|skip to|recent |suggested |next page|previous page)\b/i.test(
      line,
    )
  )
    return;
  const time = stamp.exec(line);
  const row =
    role === "row" ||
    role === "table-row" ||
    role === "listitem" ||
    role === "list-item";
  // Require a dated line unless the accessibility tree labels a whole row.
  if (!time && !row) return;
  const head = (time ? line.slice(0, time.index) : line)
    .replace(
      /^(?:(?:unread|read|not starred|starred|important|not important|has attachment|inbox)[\s,:|·-]+)+/i,
      "",
    )
    .replace(/[,\s|·-]+$/, "")
    .replace(/\s+-\s+.*/, "");
  const parts = head
    .split(/\s*[,|·]\s*|\s{2,}|\s+[–—-]\s+/)
    .map(clean)
    .filter((a) => a && !navigation.test(a));
  let text;
  if (parts.length >= 2) {
    const [sender, subject] = parts;
    if (
      sender.length > 72 ||
      !/\p{L}/u.test(sender) ||
      !/[\p{L}\d]/u.test(subject)
    )
      return;
    text = sender + " — " + subject;
  } else if (
    parts.length === 1 &&
    time &&
    !role &&
    /\s+-\s+/.test(line) &&
    /\p{L}.*\s+\p{L}/u.test(head)
  ) {
    // OCR can flatten the sender and subject into one column. Keep the
    // visible header together without guessing where a person's name ends.
    return { text: clean(head).slice(0, 160), sender: "", subject: "" };
  } else return;
  return { text: text.slice(0, 160), sender: parts[0], subject: parts[1] };
}

function matches(row, query) {
  // Without the search term in the heading, only allow a direct visible
  // match of every simple term. Never infer state, hidden body text or dates.
  if (
    /[{}()]/.test(query) ||
    /\b(?:and|or)\b/i.test(query) ||
    /(?:^| )-/.test(query)
  )
    return false;
  const terms = query.match(/(?:[^\s"]+|"[^"]*")+/g);
  if (!terms?.length) return false;
  return terms.every((term) => {
    const parsed = /^(?:(from|subject):)?([^:]+)$/.exec(term);
    if (!parsed) return false;
    const value = parsed[2].replace(/^"|"$/g, "");
    if (!value || value === "me") return false;
    const field = key(
      parsed[1] === "from"
        ? row.sender
        : parsed[1] === "subject"
          ? row.subject
          : row.text,
    );
    const index = field.indexOf(value);
    return (
      index >= 0 &&
      !/[\p{L}\d]/u.test(field[index - 1] || "") &&
      !/[\p{L}\d]/u.test(field[index + value.length] || "")
    );
  });
}

function analyse(snapshot, query) {
  const q = key(query);
  if (
    !q ||
    !["ocr", "atspi"].includes(snapshot?.source) ||
    typeof snapshot.content !== "string" ||
    snapshot.content.length > 32000
  )
    return status("unknown");
  const title = clean(snapshot.title);
  const controls = Array.isArray(snapshot.controls)
    ? snapshot.controls.slice(0, 160).filter((c) => safe(c?.name))
    : [];
  const lines = snapshot.content
    .split(/\r?\n/)
    .slice(0, 350)
    .filter(safe)
    .map((s) => s.trim())
    .filter(Boolean);
  const labels = [...lines, ...controls.map((c) => c.name)].map(clean);
  const header = lines
    .slice(0, 24)
    .concat(
      controls
        .filter((c) => ["button", "textbox"].includes(c.role))
        .map((c) => clean(c.name)),
    );
  if (
    /^(?:sign in|choose an account|verify it.s you)\s*[-–—]\s*google accounts\b/i.test(
      title,
    ) ||
    header.some((s) =>
      /^(?:to )?continue to Gmail$|^sign in to (?:continue to )?Gmail$/i.test(
        s,
      ),
    ) ||
    (header.some((s) => /^(?:sign in|choose an account)$/i.test(s)) &&
      header.some((s) =>
        /^(?:email or phone|forgot email\?|use your google account)$/i.test(s),
      ))
  )
    return status("login");

  const brand =
    /(?:^| [-–—] )gmail(?:$| [-–—] (?:google chrome|chromium|firefox)$)/i.test(
      title,
    ) || header.some((s) => /^gmail(?:$|\s+search mail\b)/i.test(s));
  const toolbar = labels.some((s) => /^search mail\b/i.test(s));
  const hasInbox = labels.some((s) =>
    /^(?:inbox|compose)(?: [\d,]+)?$/i.test(s),
  );
  if (!brand && !(toolbar && hasInbox)) return status("unknown");
  const inboxTitle =
    /^(?:inbox|drafts|sent mail|starred|all mail|spam|trash|snoozed)(?: \([\d,]+\))?(?:$| [-–—])/i.test(
      title,
    );
  if (
    inboxTitle ||
    header.some((s) =>
      /^(?:loading(?: gmail)?|searching(?: mail)?|working|still loading|reconnecting|recent searches|search suggestions)(?:…|\.*)?$/i.test(
        s,
      ),
    )
  )
    return status("waiting");
  if (
    header.some((s) =>
      /^(?:back to (?:inbox|search results)|reply all|show trimmed content)$/i.test(
        s,
      ),
    )
  )
    return status("unknown");

  const resultsTitle =
    /^(?:gmail [-–—] )?search results?(?:$| for |: | [-–—] )/i.test(title);
  const resultsHeading = lines
    .slice(0, 24)
    .some((s) => /^search results?(?:$| for |:)/i.test(s));
  const empty = header.some((s) =>
    /^(?:no (?:messages|conversations|emails) (?:matched|match) your search|no (?:results|messages) found|we couldn.t find (?:anything|any results) matching your search)(?:[.! ]|$)/i.test(
      s,
    ),
  );
  const pager = labels.find((s) => count.test(s));
  const filters = labels.filter((s) =>
    /^(?:has attachment|any time|advanced search|to me|most relevant|most recent)$/i.test(
      s,
    ),
  );
  // Exclude links, thread labels and body excerpts as query evidence.
  const start = lines.findIndex((s) => count.test(s));
  const candidates = lines
    .slice(0, start < 0 ? 16 : Math.min(16, start))
    .filter((s) => !stamp.test(s))
    .concat(controls.filter((c) => c.role === "textbox").map((c) => c.name));
  const titled = /^search results? for (.+?) [-–—] /i.exec(title);
  if (titled && key(titled[1]) !== q && key(titled[1]) !== '"' + q + '"')
    return status("waiting");
  const headingQuery = /^search results?(?: for |: )(.+)$/i;
  const heading = candidates.find((s) => headingQuery.test(s));
  const asked = heading && key(heading.match(headingQuery)[1]);
  if (asked && asked !== q && asked !== '"' + q + '"') return status("waiting");
  const displayed = candidates.find((s) =>
    /^(?:gmail )?(?:search mail|search in mail):\s*\S/i.test(s),
  );
  if (displayed && key(displayed.replace(/^[^:]+:\s*/, "")) !== q)
    return status("waiting");
  const visible =
    !!asked ||
    candidates.some((s) => {
      const value = key(
        s.replace(
          /^(?:gmail\s+)?(?:search mail|search in mail|search results? for|search)[ :]+/i,
          "",
        ),
      );
      return value === q || value === '"' + q + '"';
    }) ||
    key(title).startsWith(q + " - ") ||
    key(title).startsWith("search results for " + q + " - ");
  if (empty) return status(visible ? "empty" : "unknown");
  if (
    !resultsTitle &&
    !resultsHeading &&
    !(visible && pager && new Set(filters).size >= 2)
  )
    return status("unknown");

  const rows = [],
    seen = new Set();
  function add(raw, control) {
    const item = thread(raw, control?.role);
    if (!item || (!visible && !matches(item, q)) || seen.has(key(item.text)))
      return;
    const row = { text: item.text };
    // A checkbox hit area is not a thread-open target.
    if (control && control.role !== "checkbox" && validBox(control.box))
      row.box = control.box.slice();
    rows.push(row);
    seen.add(key(item.text));
  }
  for (const c of controls) if (rowRoles.has(c.role)) add(c.name, c);
  const body = lines.slice(start + 1);
  for (let i = 0; i < body.length; i++) {
    const line = body[i];
    add(line);
    // A flattened AT-SPI row sometimes has an explicit state or label,
    // sender, subject, snippet separator, optional snippet and timestamp.
    if (
      snapshot.source !== "atspi" ||
      !/^(?:Unread|Inbox|Starred)$/i.test(line)
    )
      continue;
    const [sender, subject, dash] = body.slice(i + 1, i + 4);
    if (
      !sender ||
      !subject ||
      !/^[-–—]$/.test(dash || "") ||
      navigation.test(sender) ||
      navigation.test(subject)
    )
      continue;
    const date = body.slice(i + 4, i + 6).find((s) => stamp.exec(s)?.[0] === s);
    if (date) add(sender + " | " + subject + " | " + date);
  }
  if (!rows.length) return status(visible ? "results" : "unknown");
  const max = pager
    ? Math.min(
        5,
        Number(pager.match(count)[2]) - Number(pager.match(count)[1]) + 1,
      )
    : 5;
  if (max < 1) return status("unknown");
  const found = rows.slice(0, max);
  return {
    state: "results",
    rows: found,
    text:
      "Visible Gmail results\n" + found.map((r) => "• " + r.text).join("\n"),
  };
}
// Confirm that Gmail actually navigated to the selected conversation. A
// changed title alone may be a login screen, another search or a different
// thread. Send only the visible, filtered thread portion to the local reader.
function opened(snapshot, reviewed) {
  if (
    snapshot?.source !== "atspi" ||
    !safe(reviewed) ||
    typeof snapshot.content !== "string" ||
    snapshot.content.length > 32000
  )
    return null;
  const title = clean(snapshot.title);
  const [sender, subject, ...extra] = reviewed.split(" — ");
  if (
    !subject ||
    extra.length ||
    !/ [-–—] gmail(?:$| [-–—] (?:google chrome|chromium)$)/i.test(title) ||
    /^(?:search results?|inbox|sign in|choose an account|google accounts)(?:$|\b)/i.test(
      title,
    )
  )
    return null;
  const text = snapshot.content
    .split(/\r?\n/)
    .filter(safe)
    .map(clean)
    .filter(Boolean);
  const at = text.findIndex((s) => key(s) === key(subject));
  const heading = key(title).startsWith(key(subject) + " - ");
  const back = snapshot.controls?.some(
    (c) =>
      ["button", "link"].includes(c.role) &&
      /^back to (?:search results|inbox|conversations)$/i.test(clean(c.name)),
  );
  if (!heading && (!back || at < 0)) return null;
  const content = text
    .slice(Math.max(0, at + 1))
    .filter(
      (t) =>
        !navigation.test(t) &&
        !/^(?:back to |reply\b|reply all\b|forward\b|delete\b|archive\b|report spam|show details|show trimmed content|print\b|more options|add reaction|unread\b|to me\b|skip to content)/i.test(
          t,
        ) &&
        !/@|(?:^|\s)(?:https?:|www\.)/i.test(t),
    );
  const verified = content.some(
    (t) => key(t) === key(sender) || key(t).startsWith(key(sender) + " "),
  );
  if (!verified || !content.some((t) => key(t) !== key(sender) && t.length > 6))
    return null;
  return {
    title: "Gmail message",
    controls: [],
    source: "atspi",
    content: [subject, ...content].join("\n").slice(0, 3500),
  };
}
module.exports = { analyse, opened };
