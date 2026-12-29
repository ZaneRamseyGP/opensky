"use strict";
// Intermediate words can select a small *local read*, never an operation.
// Neither the transcript nor the result is saved or passed to a planner.
const status = new Set(["availableRam", "homeSpace", "localTime"]);
const fixed = [
  [
    "availableRam",
    /^(?:(?:my |the )?(?:available|free|remaining) (?:ram|memory)|how much (?:ram|memory) (?:is (?:available|left|free)|do i have left)|how much (?:available|free) (?:ram|memory) do i have)$/,
  ],
  [
    "homeSpace",
    /^(?:(?:my |the )?(?:(?:available|free|remaining) )?home (?:storage|disk space|drive space)|(?:how much |the )?(?:(?:free|available) )?(?:disk space|storage|space)(?: is (?:left|available|free)| do i have left)? on (?:my |the )?home drive)$/,
  ],
  ["localTime", /^(?:what time is it|(?:the )?(?:current |local )?time)$/],
  [
    "battery",
    /^(?:(?:the |my )?(?:battery|charge)(?: level| charge| percent| percentage| status)?|how much (?:battery|charge) (?:is left|do i have left))$/,
  ],
  [
    "audio",
    /^(?:(?:the |my )?(?:speaker |output |audio )?volume(?: level)?|are (?:the|my) speakers muted|am i on mute for playback)$/,
  ],
  [
    "display",
    /^(?:(?:the |my )?(?:current )?(?:(?:screen|display|monitor) )?(?:resolution|brightness|refresh rate)|what (?:refresh rate|resolution) is (?:my|the|this) (?:display|monitor|screen) (?:using|set to)|(?:the )?(?:resolution|refresh rate|brightness) of (?:my|this|the) (?:display|screen|monitor)|how bright is (?:my|the) (?:screen|display))$/,
  ],
  [
    "workspaces",
    /^(?:(?:my |the )?(?:current |active )?(?:workspace|virtual desktop)(?: number)?|(?:which|what) workspace am i on)$/,
  ],
];
function query(input) {
  if (
    typeof input !== "string" ||
    input.length > 100 ||
    !/^[a-zA-Z ,’']+[.?!]?$/.test(input)
  )
    return;
  const text = input
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.?!]$/, "")
    .replace(/ +/g, " ")
    .replace(/^(?:(?:can|would|could) you )?(?:please )?/, "");
  const q = text
    .replace(/^(?:show|check|read|tell|what is|what's)(?: me)? /, "")
    .replace(/ (?:right )?now$/, "");
  if (q === text && !/^(?:which|how|what|are|am i) /.test(q)) return;
  // Do not treat a definition ("what is time?") as a clock request.
  if (/^what(?: is|'s) time$/.test(text)) return;
  for (const [topic, re] of fixed) if (re.test(q)) return topic;
}

// An already-specified diagnostic can be read while someone adds a
// second clause. As soon as a correction begins, drop the original cue.
const join = /[,.!?]? +(?:and(?: then)?|then|also)(?: +|$)/i;
const retract =
  /\b(?:no|not|actually|instead|never|cancel|stop|wait|unless|if|don’t|don't|do not|sorry|hold on|i mean|i meant|skip|except|without|scratch that|forget (?:it|that)|nevermind|pause|until|only when)\b/i;
// This accepts only a complete pair of independent fixed diagnostics.
// No general command splitting, planning or partial action is involved.
function readings(input) {
  if (
    typeof input !== "string" ||
    input.length > 180 ||
    /[\p{C}\u2028\u2029]/u.test(input) ||
    retract.test(input)
  )
    return;
  const parts = input.split(join);
  if (parts.length !== 2) return;
  const first = query(parts[0]),
    second = query(parts[1]) || query("Check " + parts[1]);
  if (first && second) return [...new Set([first, second])];
}

// A correction can name a device we cannot identify. Ask for new words only
// in an existing conversation. No guessing, automatic rewriting, continuation
// of a previous task, or reuse of this text as a command.
const forbiddenRepeat =
  /\b(?:stop|stopped|stopping|quit|end|done|mute|unmute|cancel|pause|wait|hold|never|nevermind|forget|skip|scratch|instead|not|no|without|except|unless|when|until|if|but|only|avoid|open|close|launch|focus|click|type|enter|press|scroll|switch|copy|search|send|paste|delete|remove|run|change|set|turn|install|save|share|compose|mail|message|post|password|private|secret|account|microphone|mic|record|recording|audio input|listen|listening|quiet|disable|off|top|shop|so|stap|stahp|stope|stopp|sto|stow|sup|s|st)\b/i;
// A complete read verb and a short noun phrase with an unresolved
// qualifier. Never use this to guess a value, launch or approve anything.
function unresolvedReading(input) {
  if (
    typeof input !== "string" ||
    input.length > 100 ||
    /[^a-zA-Z ,.!?]/.test(input) ||
    forbiddenRepeat.test(input)
  )
    return;
  const text = input.toLowerCase();
  if (!/^(?:check|show|read) /.test(text) || query(text) || readings(text))
    return;
  const parts = text.split(join);
  if (parts.length > 2) return;
  let missed, known;
  for (const part of parts) {
    const topic = query(part) || query("Check " + part);
    if (topic) {
      known = topic;
      continue;
    }
    const noun = part
      .replace(/^(?:check|show|read)(?: me)? /, "")
      .replace(/^(?:my |the )?/, "");
    if (
      missed ||
      !/^(?:(?:free |remaining |available )?(?:[a-z]{2,18} (?:storage|drive space|disk space|battery|volume|memory|resolution|workspace)|(?:space|storage|disk space) on (?:the |my )?[a-z]{2,18}(?: drive)?))$/.test(
        noun,
      )
    )
      return;
    missed = noun;
  }
  if (!missed) return;
  return { known, missed };
}
function repeatReading(input) {
  if (
    typeof input !== "string" ||
    input.length > 220 ||
    /[^a-zA-Z ,.!?]/.test(input)
  )
    return;
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/ +/g, " ")
    .replace(/^open ?sky[ ,]+/, "");
  const m =
    /^(?:(.{2,102}?)[,.!?]? )?(?:no,? actually|actually|sorry|i mean|i meant|no)[,.!?]? (.{2,100})$/.exec(
      text,
    );
  if (!m || forbiddenRepeat.test(m[1] || "")) return;
  // One clipped noun in the abandoned question can be misheard too.
  if (
    m[1] &&
    !query(m[1]) &&
    !readings(m[1]) &&
    !unresolvedReading(m[1]) &&
    !/^(?:check|show) (?:the |my )?[a-z]{3,18}$/.test(m[1])
  )
    return;
  const unresolved = unresolvedReading(m[2]);
  if (!unresolved) return;
  const { known, missed } = unresolved;
  if (/\b(?:storage|space)\b/.test(missed))
    return known === "availableRam"
      ? "Say the checks again. For this Mac, try “Check available memory and the free space on my home drive.”"
      : "Say the checks again. For this Mac, try “Check the free space on my home drive.”";
  return "Say the checks again, one at a time.";
}
// An exact application followed by a conjunction is enough to check
// its static launcher while the next clause is still being spoken.
// Never focus, start, inspect windows or reuse this as launch authority.
function appPrefix(input) {
  if (
    typeof input !== "string" ||
    input.length > 180 ||
    /[\p{C}\u2028\u2029]/u.test(input) ||
    retract.test(input)
  )
    return;
  const parts = input.split(join);
  if (parts.length !== 2) return;
  return /^(?:(?:could|can|would) you )?(?:please )?(?:open|launch|start|switch to|focus) (?:the |my )?((?:google )?chrome|chromium|(?:mozilla )?firefox|calculator|terminal|file manager|files|settings|text editor|spotify|codex|claude)$/i.exec(
    parts[0],
  )?.[1];
}
function appAndRead(input) {
  if (!appPrefix(input)) return false;
  const topic = query(input.split(join)[1]);
  return !!topic && !status.has(topic);
}
// A new timing hint must not make a previously held effect chain executable.
// Preserve the old whole-command memory and time vocabulary for mixed
// requests. Never attach new readings or pairs to an app or setting.
function standaloneOnly(input) {
  const q = input
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.!?]$/, "")
    .replace(/ +/g, " ")
    .replace(/^please,? /, "")
    .replace(/,? please$/, "");
  if (readings(q)?.some((topic) => status.has(topic))) return true;
  if (!status.has(query(q))) return false;
  return !/^(?:(?:check|show|tell me|what's|what is|read)(?: me)? (?:the |my )?(?:(?:remaining|available|free) (?:ram|memory)|(?:current )?time)|how much (?:ram|memory) (?:is (?:left|free|available)|do i have left))$/.test(
    q,
  );
}
function progressTopic(input) {
  if (
    typeof input !== "string" ||
    input.length > 180 ||
    /[\p{C}\u2028\u2029]/u.test(input)
  )
    return;
  const split = input.split(join);
  if (split.length === 1) return query(input);
  if (split.length !== 2 || retract.test(input)) return;
  const second = query(split[1]);
  if (appPrefix(input)) {
    if (second === "battery" || second === "display") return second;
    return;
  }
  const first = query(split[0]);
  if (first) return second || query("Check " + split[1]) || first;
}
// A partial clip often contains a fabricated last word. Withhold it
// until the next pass. Only a fixed read can add a machine value.
function provisional(text) {
  if (
    typeof text !== "string" ||
    text.length > 180 ||
    /[\p{C}\u2028\u2029]/u.test(text)
  )
    return;
  const words = text
    .trim()
    .replace(/[.!?,]+$/, "")
    .split(/ +/);
  if (words.length < 2) return;
  words.pop();
  return words.join(" ") + "…";
}
function preview(topic, text) {
  if (typeof text !== "string" || text.length > 600) return;
  if (topic === "localTime")
    return /^Local time (?:[01]\d|2[0-3]):[0-5]\d$/.test(text)
      ? text
      : undefined;
  if (topic === "availableRam" || topic === "homeSpace") {
    const label =
      topic === "availableRam" ? "Available RAM " : "Home drive available ";
    return text.startsWith(label) &&
      /^\d{1,10}\.\d GiB$/.test(text.slice(label.length))
      ? text
      : undefined;
  }
  if (topic === "audio")
    return /^Output volume (\d{1,3}% \((?:muted|unmuted)\))\./.exec(text)?.[1];
  if (topic === "battery") return /^Battery \d{1,3}%/.exec(text)?.[0];
  if (topic === "workspaces")
    return /^Active workspace \d{1,6}/.exec(text)?.[0];
  if (topic === "display") {
    const b = /Built-in brightness (\d{1,3}%)/.exec(text)?.[1];
    const displays = [...text.matchAll(/(\d{2,5}×\d{2,5} at \d{1,4} Hz)/g)];
    if (displays.length !== 1) return;
    return displays[0][1] + (b ? " · " + b + " brightness" : "");
  }
}
function inspectReading(machine, topic, signal) {
  return status.has(topic)
    ? machine.voiceStatus(topic, signal)
    : machine.inspect(topic, signal);
}
// Normal diagnostics still go through Brain.facts. Keep the three scalar
// values outside its planner vocabulary, and return them in speech order.
async function finalReadings(brain, topics, signal) {
  if (
    topics.length > 2 ||
    !topics.every((t) => fixed.some(([key]) => key === t))
  )
    return brain.facts(topics, signal);
  const ordinary = topics.filter((topic) => !status.has(topic));
  const facts = ordinary.length ? await brain.facts(ordinary, signal) : {};
  const ordered = {};
  for (const topic of topics) {
    signal.throwIfAborted();
    if (!status.has(topic)) {
      if (Object.hasOwn(facts, topic)) ordered[topic] = facts[topic];
      continue;
    }
    try {
      const text = brain.machine.voiceStatus(topic, signal);
      ordered[topic] = preview(topic, text) || "Check unavailable here.";
    } catch {
      ordered[topic] = "Check unavailable here.";
    }
  }
  signal.throwIfAborted();
  return ordered;
}
function voiceRead(input) {
  const pair = readings(input);
  if (pair) return pair;
  const topic = query(input);
  if (status.has(topic)) return [topic];
}
// The caller owns the lifetime of this one turn. Never return a late read
// for a newer hypothesis, including the same words in another session.
class Cues {
  constructor(
    inspect = (topic, signal) =>
      inspectReading(require("./machine"), topic, signal),
    inventory = () => require("./launch").inventory(),
  ) {
    this.inspect = inspect;
    this.inventory = inventory;
  }
  clear() {
    this.job?.abort();
    this.job = null;
  }
  async read(text, notify) {
    this.clear();
    const topic = progressTopic(text);
    if (!topic) {
      const name = appPrefix(text);
      if (name) {
        try {
          const app = require("./task").findApp(name, this.inventory());
          if (app?.installed && /^[a-z0-9 ()-]{1,36}$/i.test(app.name))
            notify("Found " + app.name);
        } catch {}
      }
      return;
    }
    const job = (this.job = new AbortController());
    try {
      const signal = AbortSignal.any([job.signal, AbortSignal.timeout(300)]);
      const topics = readings(text) || [topic];
      const values = [];
      let last = "";
      await Promise.all(
        topics.map(async (key, i) => {
          try {
            values[i] = preview(key, await this.inspect(key, signal));
          } catch {
            values[i] = undefined;
          }
          if (this.job !== job || signal.aborted || !(0 in values)) return;
          const result = values.filter(Boolean).join(" · ");
          if (result && result !== last) {
            last = result;
            notify(appPrefix(text) ? "Current · " + result : result);
          }
        }),
      );
    } catch {
    } finally {
      if (this.job === job) this.job = null;
    }
  }
}
// Pay the first regex/module compilation cost at microphone startup. A
// throwaway parser has no launcher, real task state, history or model.
let prepared = false;
function warm() {
  if (prepared) return;
  prepared = true;
  setImmediate(() => {
    try {
      const { Task } = require("./task");
      const parser = new Task({
        brain: {
          models: {},
          launcher: {
            inventory: () => [{ id: "chrome", name: "Google Chrome" }],
          },
          machine: require("./machine"),
        },
        programs: { lookup() {} },
      });
      for (const text of [
        "Show the display resolution",
        "Open Google Chrome",
        "Check battery",
      ]) {
        parser.route(text, { voice: true });
      }
    } catch {}
  });
}
module.exports = {
  warm,
  query,
  preview,
  provisional,
  progressTopic,
  readings,
  appAndRead,
  voiceRead,
  repeatReading,
  unresolvedReading,
  finalReadings,
  standaloneOnly,
  Cues,
};
