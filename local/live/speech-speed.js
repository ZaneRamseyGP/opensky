"use strict";
// Timing hints only. Never enqueue a task here. A transcript still goes
// through exactly the existing speech-only router, permission and review.
const {
  retry,
  retryKind,
  fragment,
  latin,
  mail,
  shortStop,
} = require("./second-listen");
const stop =
  /^(?:stop(?: now| all| listening| everything)?|cancel(?: that)?|never ?mind)$/;
function fixedRead(text) {
  const { query, readings } = require("./voice-cues");
  return !!(query(text) || readings(text));
}
// Only a final transcript may alter the turn. A correction is narrowed
// to a stop or a specific read. Never extract an executable suffix.
function revised(text) {
  const veto = require("./voice-revision").sequenceVeto(text);
  if (veto === "Stop") return veto;
  if (
    typeof text !== "string" ||
    text.length > 220 ||
    /[\p{C}\u2028\u2029]/u.test(text)
  )
    return veto || text;
  const plain = text
    .trim()
    .replace(/^(?:open ?sky)[ ,]+/i, "")
    .replace(/[.!?]+$/, "")
    .replace(/ +/g, " ");
  const change =
    /^(.{2,102}?)[,.!?]? +(?:no,? actually|actually|no|sorry|instead|wait|i mean)[,.!?]? +(.{2,100})$/i.exec(
      plain,
    );
  // A joined diagnosis can look like an action chain. Only two complete,
  // fixed local readings can replace one another across this veto.
  if (change && fixedRead(change[1]) && fixedRead(change[2])) return change[2];
  if (veto) return veto;
  // “Check phone drive space. No, check my workspace.” The replacement is
  // independently complete. Never infer which device the first part meant.
  if (
    change &&
    fixedRead(change[2]) &&
    /(?:^| )(?:no|actually|sorry|i mean)[,.!?]? /i.test(plain) &&
    require("./voice-cues").unresolvedReading(change[1])
  )
    return change[2];
  const polite = plain
    .toLowerCase()
    .replace(/^(?:(?:okay|ok),? |(?:can|could|would) you )?(?:please,? )?/, "")
    .replace(/,? please$/, "");
  // Only an explicit final stop after a command, never a quoted word
  // or a reference to a button named Stop.
  if (
    /^(?:press|open|check|focus|click|select|launch|show|scroll|tap|set|change|go|switch|read|move) [a-z0-9 %’-]{1,88}(?:[.!?,] +| +(?:no|actually|wait|sorry)[,.!?]? +)(?:(?:no|actually|wait|sorry)[,.!?]? +)?(?:stop(?: now| that| listening| everything)?|never ?mind|cancel(?: that)?)$/i.test(
      polite,
    )
  )
    return "Stop";
  if (
    stop.test(polite) ||
    /^stop(?: it| that|[, ]+stop(?:[, ]+stop)?)$/.test(polite)
  )
    return "Stop";
  if (polite === "pause") return "Pause";
  // With very short speech the local engine can lose the first or last
  // consonant of "stop". A bare fragment is never authority for work.
  // Pause preserves the task, mutes input and lets the user clarify it.
  if (fragment.test(plain.toLowerCase())) return "Pause";
  if (require("./voice-revision").waiting(plain)) return text;
  const cancel =
    /^(.{2,102}?)[,.!?]? +(?:(?:actually|wait|no|sorry)[,.!?]? +)?(?:no|never ?mind|stop(?: that| now| everything)?|cancel(?: that)?|wait|don['’]t(?: do that)?)$/i.exec(
      plain,
    );
  const { query } = require("./voice-cues");
  const leading =
    /^(?:no,? actually|actually|no|sorry|instead|wait|i mean)[,.!?]? +(.{2,100})$/i.exec(
      plain,
    );
  if (leading) {
    if (stop.test(leading[1].toLowerCase())) return "Stop";
    if (fixedRead(leading[1])) return leading[1];
  }
  const known = (x) =>
    query(x) || ["read", "review", "direction", "launch"].includes(policy(x));
  if (cancel && known(cancel[1])) return "Stop";
  if (
    change &&
    (require("./voice-revision").replacement(plain) ||
      require("./voice-revision").page(plain))
  )
    return text;
  if (change && known(change[1])) {
    if (query(change[2])) return change[2];
    if (stop.test(change[2].toLowerCase())) return "Stop";
    // An ambiguous correction must not try both sides of the phrase.
    return "Pause";
  }
  return text;
}
const facts =
  /^(?:(?:check|show|tell me|what's|what is|read)(?: me)? (?:the |my )?(?:current |remaining |available |free )?(?:battery(?: level| charge| percentage)?|charge level|(?:output |speaker )?volume|(?:screen |display )?(?:brightness|resolution|refresh rate)|gpu(?: usage| load| utilization)?|cpu usage|ram|memory|disk space|storage space|active workspace|theme|status line|status|color|colour|time|open windows|default browser)|how much (?:ram|memory|space|battery|charge|disk space) (?:is (?:left|free|available)|do i have left)|(?:what|which) (?:refresh rate|resolution) is (?:this|the|my) (?:display|monitor|screen) (?:using|set to)|(?:what|which) workspace am i on|what (?:color|colour) is (?:that|this|it|the (?:square|circle))(?: on (?:my |the )?screen)?|read (?:the |my )?(?:status line|status|selection|selected text) on (?:my |the )?screen|(?:and )?what about (?:now|this one|the colou?r)|list (?:open windows|failed services|controls))$/;
const namedApps =
  /^(?:open|launch|start|focus|switch to) (?:the |my )?(?:(?:google )?chrome(?: browser)?|(?:mozilla )?firefox|chromium|(?:default |web )?browser|terminal|calculator|file manager|files|text editor|settings|system settings|codex|claude|spotify)$/;
// A correction must name the replacement. “No”, “instead” or “actually”
// alone can be continuations. A voice correction cannot approve an action.
const adjustment =
  /^(?:(?:no|actually|instead),? )?(?:(?:set|change) (?:the |my )?(?:screen brightness|display brightness|brightness|volume|speaker volume) to (?:100|[1-9]?[0-9])(?: ?%| percent)|(?:turn (?:the )?(?:volume|brightness) (?:up|down)|(?:increase|decrease|raise|lower) (?:the )?(?:brightness|volume)) by (?:100|[1-9][0-9]?)(?: ?%| percent)|(?:click|select|choose|tap)(?: on)? (?:the )?(?:settings|privacy|preferences|general|advanced|help|about|home|back|next|previous|first|second|third|fourth|other|(?:red|yellow|blue|orange|green|purple|pink) (?:square|rectangle|circle|triangle))(?: button| link| tab| one)?)(?: instead)?$/;
const direction =
  /^(?:(?:no|actually),? )?(?:scroll (?:up|down|left|right)|go (?:back|forward)|page (?:up|down))(?: instead)?$/;
function policy(text) {
  if (
    typeof text !== "string" ||
    text.length > 118 ||
    /[\p{C}\u2028\u2029]/u.test(text)
  )
    return;
  const q = text
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[.!?]$/, "")
    .replace(/ +/g, " ")
    .replace(/^(?:please,? )/, "")
    .replace(/,? please$/, "");
  if (stop.test(q) || q === "pause") return "stop";
  const cues = require("./voice-cues");
  if (facts.test(q) || cues.query(q) || cues.readings(q)) return "read";
  if (cues.appAndRead(q)) return "launchRead";
  if (
    adjustment.test(q) ||
    require("./voice-revision").replacement(q) ||
    require("./voice-revision").page(q)
  )
    return "review";
  if (direction.test(q)) return "direction";
  if (namedApps.test(q)) return "launch";
  if (
    /^(?:open|launch|start|focus|switch to) [a-z]{5,10} (?:chrome|firefox)(?: browser)?$/.test(
      q,
    )
  ) {
    const corrected = require("./task").speechPreview(q);
    if (corrected !== q && namedApps.test(corrected.toLowerCase()))
      return "launch";
  }
}
// 260 ms mid-sentence retractions must arrive before a window or
// scroll can move. A local observation can finish as soon as it is known.
const timing = {
  stop: 6,
  read: 8,
  review: 15,
  launch: 18,
  direction: 18,
  launchRead: 21,
};
// The fast path is active only in the local bar with a foreground gate.
// Do not change the stock providers, microphone lifetime or input rate.
// 280 ms entirely below -54dBFS, including fricatives and the soft
// consonant at the end of "up". Noisy rooms need a fresh transcript too.
// The normal review paths never use this.
// The foreground detector can miss a very quiet "no" after a pause.
// Compare 20 ms blocks with the quietest stretch since the last vowel.
// This can only withhold a movement, never permit one. At most 45 blocks.
function renewedSound(parts, quiet) {
  const first = parts.length - quiet;
  if (first < 0 || quiet < 7 || quiet > 45) return true;
  let floor = Infinity;
  for (let n = first + 2; n < parts.length; n++) {
    const b = parts[n];
    if (b.length !== 640) return true;
    let power = 0;
    for (let i = 0; i < 640; i += 2) power += b.readInt16LE(i) ** 2;
    const rms = Math.sqrt(power / 320);
    if (n >= first + 6 && rms > Math.max(9, floor * 2 + 4)) return true;
    floor = Math.min(floor, rms);
  }
  return false;
}
function clearTail(parts) {
  if (parts.length < 14) return false;
  for (let n = parts.length - 1; n >= parts.length - 14; n--) {
    const b = parts[n];
    if (b.length !== 640) return false;
    for (let i = 638; i >= 0; i -= 2)
      if (Math.abs(b.readInt16LE(i)) > 64) return false;
  }
  return true;
}
const adapted = new WeakSet();
function install(speech) {
  if (adapted.has(speech)) return;
  adapted.add(speech);
  const Base = speech.Speech;
  class BarSpeech extends Base {
    useLocalTranscription(...args) {
      super.useLocalTranscription(...args);
      this.fast = !!(
        this.rate === 16000 &&
        this.gate instanceof require("./voice").ForegroundGate
      );
      if (!this.fast) return;
      const { warm, Cues, provisional } = require("./voice-cues");
      warm();
      this.cues?.clear();
      this.cues = new Cues();
      const recognize = this.recognize;
      const original = (this.hearClip = async (audio, signal) =>
        mail(latin(await recognize.call(this, audio, signal))));
      this.recognize = (audio, signal) => {
        if (!this.settling || this.gate?.scrollOnly?.())
          return original.call(this, audio, signal);
        return original.call(this, audio, signal).then((text) => {
          if (
            signal.aborted ||
            !retryKind(text, this.lastHint) ||
            policy(text) ||
            audio.length > 130000
          )
            return text;
          const pcm = Buffer.from(audio.split(",")[1], "base64").subarray(44);
          return retry(
            text,
            pcm,
            (alt, sig) => original.call(this, speech.wave(alt, this.rate), sig),
            signal,
            this.lastHint,
          );
        });
      };
      const show = this.onPartial;
      if (show)
        this.onPartial = (text) => {
          if (!this.active) return;
          if (!text) return show("");
          this.lastHint = text;
          const cue = provisional(text);
          if (cue) show(cue);
          void this.cues.read(text, (result) => {
            if (this.active && !this.pending?.stale)
              show(result + " · " + text);
          });
        };
    }
    push(bytes) {
      super.push(bytes);
      if (!this.fast) return;
      require("./see-show").listening();
      if (this.active) {
        this.short?.abort();
        this.short = null;
      } else if (this.gate.shortWord) void this.checkShortStop();
    }
    // A clipped "stop" can end before the foreground gate opens a turn. Any
    // other word is dropped. Nothing is shown, interrupted or submitted for it.
    async checkShortStop() {
      this.short?.abort();
      const job = (this.short = new AbortController());
      const parts = this.parts.slice();
      const heard = await shortStop(
        Buffer.concat(parts),
        (pcm, signal) => this.hearClip(speech.wave(pcm, this.rate), signal),
        job.signal,
      );
      if (this.short !== job) return;
      this.short = null;
      if (!heard || job.signal.aborted || this.active) return;
      this.cut = !!this.working?.();
      this.start();
      this.parts = parts;
      this.active = true;
      this.pending = {
        controller: new AbortController(),
        last: true,
        settled: true,
        text: "Stop",
        result: Promise.resolve("Stop"),
      };
      this.end(true);
    }
    hear(last) {
      // The stock recognizer starts synchronously inside hear(). Partial
      // hypotheses never start a second pass.
      this.settling = true;
      try {
        return super.hear(last);
      } finally {
        this.settling = false;
      }
    }
    async transcript(...args) {
      const text = await super.transcript(...args);
      if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.log("HEARD", text);
      if (this.fast && (await this.fromSpeakers(text, args[0], args[1]))) return "";
      // A scroll grant must match the exact local transcript. Never use a
      // correction, shortening, alternative decode or partial for movement.
      if (!this.fast) return text;
      if (!this.gate?.scrollOnly?.()) {
        const signal = args[1];
        const prompt = require("./voice-cues").repeatReading(text);
        if (
          prompt &&
          signal &&
          !signal.aborted &&
          this.gate.continuous?.(text) === true
        ) {
          // Let the local client's empty-transcript branch clear its partial
          // words. Only the same pending round can consume the fixed question.
          this.readingPrompt = { signal, prompt };
          return "";
        }
        return revised(text);
      }
      // The stock timeout may submit an old clip or a late second pass.
      // Only a settled direction explicitly released below may move.
      if (
        require("./scroll/session").direction(text) &&
        args[2]?.releasedScroll !== text
      )
        return "";
      return text;
    }
    // Words of a video on this computer are no request. "Stop" never waits.
    fromSpeakers(text, audio, signal) {
      if (!text || !audio || /^(?:stop|cancel|never ?mind)\b/i.test(text)) return false;
      const length = (audio.length * 0.75 - 44) / 32;
      return require("./clear").fromSpeakers(text, length + 2000, (pcm) =>
        this.hearClip(speech.wave(pcm, this.rate), signal),
      );
    }
    takeReadingPrompt(signal) {
      const pending = this.readingPrompt;
      this.readingPrompt = null;
      if (
        pending &&
        pending.signal === signal &&
        !signal.aborted &&
        !this.gate?.scrollOnly?.() &&
        this.gate?.continuous?.("") === true
      )
        return pending.prompt;
    }
    discardPartial() {
      // Tolerate a short gap between syllables. Yield the recognizer
      // before a full decode and discard any preview on reset.
      if (this.fast && this.active && this.quiet < 4) return;
      if (!this.pending?.progress) this.cues?.clear();
      super.discardPartial();
    }
    discardTranscript() {
      if (
        this.pending?.inspected &&
        this.quiet >= 10 &&
        this.gate?.scrollOnly?.()
      )
        this.scrollInterrupted = true;
      if (this.pending?.progress) {
        this.cues?.clear();
        this.onPartial?.("");
      }
      return super.discardTranscript();
    }
    reset() {
      this.short?.abort();
      this.short = null;
      this.cues?.clear();
      super.discardPartial();
      super.reset();
      this.readingPrompt = null;
      this.lastPartial = 0;
      this.lastHint = "";
      this.extraReads = 0;
      this.scrollInterrupted = false;
    }
    startPartial() {
      // Short requests reach a silence boundary quickly. A stream of obsolete
      // partial jobs can otherwise queue in front of the final local decode.
      if (this.fast) {
        if (this.gate?.scrollOnly?.()) return;
        if (this.parts.length < 25 || this.parts.length - this.lastPartial < 20)
          return;
        this.lastPartial = this.parts.length;
      }
      return super.startPartial();
    }
    decide() {
      if (this.fast && !this.loud) {
        // Two short pauses can spend the original recognition budget on
        // the first half of a long instruction. Allow at most two more
        // provisional passes on 3–6 s turns. Continued speech drops them
        // via the same cancelable pending request as the early passes.
        if (
          this.active &&
          this.quiet === 6 &&
          this.parts.length > 150 &&
          this.parts.length <= 300 &&
          !this.pending &&
          (this.extraReads || 0) < 2
        ) {
          this.extraReads = (this.extraReads || 0) + 1;
          return this.hear(false);
        }
        const p = this.pending;
        if (
          p?.settled &&
          !p.stale &&
          p.text &&
          !p.error &&
          !p.controller.signal.aborted
        ) {
          if (this.gate?.scrollOnly?.()) {
            // Quiet speech tails can escape the vowel detector. A clipped
            // command is unsafe if the speaker is about to retract it.
            const word = p.text.trim();
            const stop = /^(?:stop(?: listening)?|cancel|pause)[.!]?$/i.test(
              word,
            );
            const dir = require("./scroll/session").direction(word);
            if (!p.inspected && dir && !this.scrollInterrupted) {
              p.inspected = true;
              this.gate.prepareScroll?.(word, p.controller.signal);
            }
            if (
              stop ||
              /^(?:s|st)[.!]?$/i.test(word) ||
              fragment.test(word.toLowerCase().replace(/[.!?]$/, "")) ||
              (!dir && this.quiet >= 21)
            )
              return this.end(true);
            if (!dir || this.quiet < 14) return;
            if (
              this.scrollInterrupted ||
              renewedSound(this.parts, this.quiet)
            ) {
              if (this.quiet >= 21) return this.end(true);
              return;
            }
            if (p.checkDirection && dir !== p.checkDirection)
              return this.end(true);
            if (!p.checkDirection && !clearTail(this.parts)) {
              if (this.quiet < 21) return;
              // Steady background noise can mask a correction. Re-read the
              // whole clip once before releasing the same exact direction.
              p.controller.abort();
              this.hear(true);
              this.pending.checkDirection = dir;
              this.pending.inspected = true;
              return;
            }
            p.releasedScroll = p.text;
            return this.end(true);
          }
          if (
            require("./voice-cues").repeatReading(p.text) &&
            this.gate.continuous?.(p.text) === true
          ) {
            if (this.quiet >= 17) return this.end(true);
            return;
          }
          if (require("./voice-revision").waiting(p.text)) {
            if (this.quiet >= 32) return this.end(true);
            return;
          }
          const request = revised(p.text);
          const kind = policy(request);
          // A status can be useful now even if "and then" or "no" is about
          // to follow. Keep just this turn open. Read again on final dispatch.
          if (
            kind === "read" &&
            fixedRead(request) &&
            this.gate.continuous?.(request)
          ) {
            if (!p.progress) {
              p.progress = true;
              this.onPartial?.(request);
            }
            if (this.quiet >= 17) return this.end(true);
            return;
          }
          // Ask the active Talk gate once, after the short pause.
          // A reversal like "no, up" also needs a real pending direction.
          if (
            this.quiet >= 11 &&
            !p.checkedPage &&
            /^(?:scroll (?:down|up)[.!?]?$|(?:no|actually|sorry|wait|i mean|i meant|instead)[,.!?]? )/i.test(
              p.text.trim(),
            )
          ) {
            p.checkedPage = true;
            if (this.gate.canOfferPage?.(p.text) === true)
              return this.end(true);
          }
          if (kind) {
            if (this.quiet >= timing[kind]) return this.end(true);
            return;
          }
        }
      }
      return super.decide();
    }
  }
  speech.Speech = BarSpeech;
}
function quietBlocks(text, continuous) {
  if (continuous && require("./voice-cues").repeatReading(text)) return 17;
  if (require("./voice-revision").waiting(text)) return 32;
  const kind = policy(revised(text));
  if (kind === "review" && continuous) return 11;
  if (
    kind === "read" &&
    continuous &&
    (require("./voice-cues").query(revised(text)) ||
      require("./voice-cues").readings(revised(text)))
  )
    // Keep the result visible during the correction window. In the
    // replay, a soft consonant preceded a 180ms pause by another 100ms.
    return 17;
  return kind ? timing[kind] : 20;
}
module.exports = { install, policy, quietBlocks, revised };
