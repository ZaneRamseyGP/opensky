"use strict";
const { spawn } = require("node:child_process");

// The supervised launcher owns both loopback sockets before Electron
// starts. Hold only voice requests during the first model load. The stock
// bar normally uses a three-second health check, then begins capture.
let starting = null;
function startup(services) {
  const reserved = process.env.OPENSKY_STARTING_SPEECH === "1";
  delete process.env.OPENSKY_STARTING_SPEECH;
  if (!reserved || process.env.OPENSKY_WHISPER_PORT !== "8178") return;
  starting = services;
  services.usePackagedWhisper({ start: () => waitForSpeech(globalThis.fetch) });
}
async function waitForSpeech(request, ...signals) {
  const base = "http://127.0.0.1:8178";
  const signal = AbortSignal.any([
    ...signals.filter(Boolean),
    AbortSignal.timeout(120000),
  ]);
  const res = await request(base + "/health", { signal, redirect: "error" });
  if (!res.ok || (await res.json())?.status !== "ok")
    throw new Error("Local voice did not become ready.");
  signal.throwIfAborted();
  // Restore normal per-session checks after the first healthy response.
  starting?.usePackagedWhisper(null);
  starting = null;
  return base;
}

// 20 ms of mono 16 kHz signed PCM. No recording or transcript is written to disk.
const FRAME = 640;
const IDLE_MS = 12000;
// Difference power over signal power. An S at 16 kHz is above this, a vowel
// far below it.
const HISS = 0.9;

// One mono PCM16 block per 20 ms. Require a changing, periodic voiced
// component before interrupting anything. This is not speaker identification.
class ForegroundGate {
  constructor(rate = 16000) {
    this.rate = rate;
    this.samples = new Float32Array(rate / 50);
    this.reset();
  }
  reset() {
    this.noise = 90;
    this.levels = [];
    this.recent = [];
    this.quiet = 0;
    this.shortWord = false;
  }
  measure(frame) {
    const x = this.samples;
    let mean = 0;
    for (let i = 0; i < x.length; i++) mean += x[i] = frame.readInt16LE(2 * i);
    mean /= x.length;
    let power = 0,
      peak = 0,
      delta = 0;
    for (let i = 0; i < x.length; i++) {
      x[i] -= mean;
      power += x[i] ** 2;
      peak = Math.max(peak, Math.abs(x[i]));
      if (i) delta += (x[i] - x[i - 1]) ** 2;
    }
    const rms = Math.sqrt(power / x.length);
    // Ignore DC, rumble, pure tones, single spikes and broadband hiss.
    const shape =
      peak > rms * 1.65 &&
      peak < rms * 6 &&
      delta > power * ((2 * Math.PI * 100) / this.rate) ** 2 &&
      delta < power * (16000 / this.rate) ** 2;
    return { rms, shape, hiss: delta > power * HISS };
  }
  periodic() {
    // Normalized correlation at possible voice pitch periods (75–400 Hz).
    const x = this.samples;
    for (let lag = Math.ceil(this.rate / 400); lag <= this.rate / 75; lag++) {
      let cross = 0,
        left = 0,
        right = 0;
      for (let i = lag; i < x.length; i += 2) {
        cross += x[i] * x[i - lag];
        left += x[i] ** 2;
        right += x[i - lag] ** 2;
      }
      if (cross > 0.5 * Math.sqrt(left * right)) return true;
    }
    return false;
  }
  push(frame) {
    this.shortWord = false;
    if (frame.length !== this.samples.length * 2) return false;
    const { rms, shape, hiss } = this.measure(frame);
    const voiced =
      shape && rms >= Math.max(350, this.noise * 2.5) && this.periodic();
    // Clip outliers so clicks and initial consonants cannot deafen the gate.
    if (!voiced)
      this.noise +=
        (Math.min(rms, Math.max(350, this.noise * 2)) - this.noise) * 0.06;
    this.levels.push(voiced ? rms : 0);
    if (this.levels.length > 10) this.levels.shift();
    this.shortWord = this.ended(rms, shape, hiss, voiced);
    if (!voiced) return false;
    const levels = this.levels.filter(Boolean).sort((a, b) => a - b);
    // At least 120 ms of vowels in 200 ms. Ignore the two extreme
    // measurements so the edges of a steady noise cannot mimic syllables.
    return (
      levels.length >= 6 &&
      levels.at(-2) >= Math.max(760, this.noise * 3.5, levels[1] * 1.3)
    );
  }
  // A brisk "stop" often holds 40 to 100 ms of vowel, or a very even one,
  // and never passes the test above. Notice an initial S, a short vowel and
  // then 120 ms of quiet. This is only a hint to look for the word Stop. It
  // is not an onset and must not interrupt, route or approve anything.
  ended(rms, shape, hiss, voiced) {
    const recent = this.recent;
    recent.push({
      vowel: voiced && !hiss ? rms : 0,
      s: hiss && rms > Math.max(70, this.noise * 1.2),
    });
    if (recent.length > 30) recent.shift();
    this.quiet =
      shape && rms > Math.max(225, this.noise * 1.8) ? 0 : this.quiet + 1;
    if (this.quiet !== 6) return false;
    const vowels = recent.slice(-21, -5).filter((f) => f.vowel);
    if (vowels.length < 2 || !vowels.some((f) => f.vowel >= 450)) return false;
    const first = recent.indexOf(vowels[0]);
    return (
      recent.slice(Math.max(0, first - 15), first).filter((f) => f.s).length >=
      2
    );
  }
  continuing(frame) {
    const { rms, shape } = this.measure(frame);
    return shape && rms > Math.max(225, this.noise * 1.8);
  }
}

function wav(pcm) {
  const head = Buffer.alloc(44);
  head.write("RIFF");
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16000, 24);
  head.writeUInt32LE(32000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return new Blob([head, pcm], { type: "audio/wav" });
}

class Voice {
  constructor(
    emit,
    {
      spawnProcess = spawn,
      request = globalThis.fetch,
      clear = require("./clear").device,
    } = {},
  ) {
    this.clear = clear;
    this.emit = emit;
    this.spawnProcess = spawnProcess;
    this.request = request;
    this.session = null;
  }

  get active() {
    return !!this.session?.mic;
  }

  start({ continuous = true, stream = false } = {}) {
    if (this.active) return;
    this.stop();
    const port = process.env.OPENSKY_WHISPER_PORT || "8178";
    if (!/^[1-9]\d{0,4}$/.test(port) || +port > 65535)
      return this.emit({ type: "error", text: "Invalid local speech port." });
    const s = (this.session = {
      url: "http://127.0.0.1:" + port + "/inference",
      abort: new AbortController(),
      tail: Buffer.alloc(0),
      pending: 0,
      queue: Promise.resolve(),
      revision: 0,
      gate: new ForegroundGate(),
      continuous,
      // Intermediate text is opt-in. Every turn still needs a fresh
      // foreground voice onset and a fresh final transcript.
      cues: continuous && stream ? new (require("./voice-cues").Cues)() : null,
      frames: [],
      quiet: 0,
      speaking: false,
    });
    const failed = () =>
      this.fail(s, "Microphone stopped. Check the default audio input.");
    try {
      const mic = (s.mic = this.spawnProcess(
        "/usr/bin/parec",
        [
          "--raw",
          "--format=s16le",
          "--rate=16000",
          "--channels=1",
          "--latency-msec=40",
          "--process-time-msec=20",
          "--client-name=Opensky",
          // Without what the speakers play, if there is one.
          ...(this.clear() ? [`--device=${this.clear()}`] : []),
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      ));
      const lost = () => {
        if (s.mic === mic) failed();
      };
      mic.on("error", lost);
      mic.on("close", lost);
      mic.stdout.on("error", lost);
      mic.stdout.on("data", (chunk) => {
        if (s.mic !== mic) return;
        const bytes = s.tail.length ? Buffer.concat([s.tail, chunk]) : chunk;
        let offset = 0;
        while (s.mic === mic && offset + FRAME <= bytes.length) {
          this.frame(s, bytes.subarray(offset, offset + FRAME));
          offset += FRAME;
        }
        if (s.mic === mic) s.tail = bytes.subarray(offset);
      });
      this.armIdle(s);
      if (s.cues) require("./voice-cues").warm();
      this.emit({ type: "listening" });
    } catch {
      failed();
    }
  }

  armIdle(s) {
    clearTimeout(s.idle);
    // A conversation goes on until the person ends it.
    if (s.continuous) return;
    s.idle = setTimeout(() => {
      if (this.session !== s || !s.mic) return;
      this.stop();
      this.emit({
        type: "idle",
        text: "Microphone off after 12 seconds of inactivity.",
      });
    }, IDLE_MS);
    s.idle.unref();
  }

  frame(s, frame) {
    s.frames.push(frame);
    if (!s.speaking) {
      // Retain initial unvoiced consonants (in particular the S in Stop).
      if (s.frames.length > 30) s.frames.shift();
      if (s.gate.push(frame)) {
        this.armIdle(s);
        s.revision++;
        s.speaking = true;
        s.nextHint = s.frames.length + 18;
        s.lastHint = "";
        s.short?.abort();
        s.short = null;
        this.emit({ type: "speech-start" });
      } else if (s.gate.shortWord) void this.shortStop(s);
      return;
    }
    const loud = s.gate.continuing(frame);
    if (loud) {
      this.armIdle(s);
      if (s.preview) {
        s.preview.abort.abort();
        s.preview = null;
        s.cues?.clear();
        if (s.cues && s.showingRead) {
          s.showingRead = false;
          this.emit({ type: "speech-progress", text: "" });
        }
      }
    }
    s.quiet = loud ? 0 : s.quiet + 1;
    // One small, disposable local decode at a time. Never queue these
    // behind final recognition, or keep decoding a long dictation.
    if (
      s.cues &&
      loud &&
      !s.pending &&
      !s.hint &&
      s.frames.length >= s.nextHint &&
      s.frames.length <= 210
    ) {
      s.nextHint = s.frames.length + 22;
      void this.hint(s);
    }
    // Decode locally during silence. A resumed phrase invalidates the
    // guess, even after the decoder returned. The longest window and
    // normal queue remain intact for open-ended dictation.
    if (s.quiet === 6 && !s.pending) {
      this.dropHint(s);
      const abort = new AbortController();
      const p = (s.preview = {
        abort,
        blocks: 20,
        result: this.settle(s, Buffer.concat(s.frames), abort.signal),
      });
      p.result
        .then((text) => {
          if (
            this.session !== s ||
            s.preview !== p ||
            abort.signal.aborted ||
            !s.mic
          )
            return;
          const speed = require("./speech-speed");
          p.blocks = speed.quietBlocks(text, s.continuous);
          if (s.quiet >= p.blocks) return this.flush(s);
          // Start a read as soon as the first complete phrase is clear,
          // leaving time to revise it before a final route is committed.
          if (s.cues && text && speed.policy(speed.revised(text)) === "read") {
            const request = speed.revised(text);
            void s.cues.read(request, (reading) => {
              if (
                this.session === s &&
                s.mic &&
                s.preview === p &&
                !abort.signal.aborted
              ) {
                s.showingRead = true;
                this.emit({ type: "speech-progress", text: request, reading });
              }
            });
          }
        })
        .catch(() => {});
    }
    if (s.quiet >= (s.preview?.blocks ?? 20)) this.flush(s);
    else if (s.frames.length >= 1500)
      this.fail(
        s,
        "Speech lasted 30 seconds without a pause. Try a shorter command.",
      );
  }

  // The one thing a sound below the normal onset can do is end the task.
  // Every other word is dropped without an event, a longer deadline or a turn.
  async shortStop(s) {
    s.short?.abort();
    const job = (s.short = new AbortController());
    const heard = await require("./second-listen").shortStop(
      Buffer.concat(s.frames),
      (pcm, signal) => this.decode(s, pcm, signal),
      job.signal,
    );
    if (s.short !== job) return;
    s.short = null;
    if (!heard || job.signal.aborted || this.session !== s || !s.mic) return;
    this.stop();
    this.emit({ type: "transcript", text: "Stop" });
  }

  dropHint(s) {
    s.hint?.abort();
    s.hint = null;
    s.cues?.clear();
  }
  async hint(s) {
    const job = (s.hint = new AbortController());
    const rev = s.revision;
    const current = () =>
      this.session === s &&
      s.revision === rev &&
      s.hint === job &&
      s.mic &&
      s.speaking &&
      !job.signal.aborted;
    try {
      const text = await this.decode(s, Buffer.concat(s.frames), job.signal);
      if (
        !current() ||
        !text ||
        text === s.lastHint ||
        text.length > 180 ||
        /[\p{C}\u2028\u2029]/u.test(text)
      )
        return;
      s.lastHint = text;
      const short = require("./voice-cues").provisional(text);
      if (short) this.emit({ type: "speech-progress", text: short });
      if (!current()) return;
      await s.cues.read(text, (reading) => {
        if (current()) {
          s.showingRead = true;
          this.emit({ type: "speech-progress", text, reading });
        }
      });
    } finally {
      if (s.hint === job) s.hint = null;
    }
  }

  async settle(s, pcm, signal) {
    const text = await this.decode(s, pcm, signal);
    if (
      !text ||
      signal.aborted ||
      this.session !== s ||
      !s.cues ||
      require("./speech-speed").policy(text)
    )
      return text;
    return require("./second-listen").retry(
      text,
      pcm,
      (alt, sig) => this.decode(s, alt, sig),
      signal,
      s.lastHint,
    );
  }

  async decode(s, pcm, cancel) {
    try {
      if (starting) {
        await waitForSpeech(this.request, s.abort.signal, cancel);
        s.abort.signal.throwIfAborted();
        cancel?.throwIfAborted();
      }
      const form = new FormData();
      form.append("file", wav(pcm), "command.wav");
      form.append("response_format", "json");
      form.append("language", "en");
      const res = await this.request(s.url, {
        method: "POST",
        body: form,
        redirect: "error",
        signal: AbortSignal.any([
          s.abort.signal,
          AbortSignal.timeout(25000),
          ...(cancel ? [cancel] : []),
        ]),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data.text !== "string") return null;
      const heard = require("./second-listen");
      return heard.mail(
        heard.latin(
          data.text
            .trim()
            .replace(/[.!?]+$/u, "")
            .trim(),
        ),
      );
    } catch {
      return null;
    }
  }

  flush(s) {
    this.dropHint(s);
    const revision = s.revision;
    const preview = s.preview;
    const pcm = !preview && s.speaking ? Buffer.concat(s.frames) : null;
    const lasted = s.frames.length * 20;
    s.preview = null;
    s.frames = [];
    s.gate.reset();
    s.quiet = 0;
    s.speaking = false;
    s.showingRead = false;
    if (!preview && !pcm) {
      if (s.mic) this.emit({ type: "listening" });
      return;
    }
    if (!s.continuous && s.mic) this.release(s);
    if (s.pending >= 3)
      return this.fail(
        s,
        "Speech recognition is behind. Please restart listening.",
      );
    s.pending++;
    s.queue = s.queue.then(async () => {
      if (this.session !== s) return;
      if (revision === s.revision) this.emit({ type: "transcribing" });
      if (this.session !== s) return;
      const raw = await (preview ? preview.result : this.decode(s, pcm));
      const text =
        revision === s.revision ? require("./speech-speed").revised(raw) : raw;
      s.pending--;
      if (this.session !== s) return;
      if (
        revision === s.revision &&
        s.continuous &&
        s.cues &&
        s.mic &&
        !s.speaking
      ) {
        const prompt = require("./voice-cues").repeatReading(raw);
        if (prompt) {
          this.emit({ type: "repeat-reading", text: prompt });
          return;
        }
      }
      // Decode older utterances only to honor a stop. A superseded answer,
      // error or empty result must never overwrite the current hearing state.
      const command = text?.replace(/^open\s*sky[\s,.:;!?–—-]+/i, "");
      if (
        command &&
        /^(?:(?:stop|cancel)\b|(?:never ?mind|pause)$)/i.test(command)
      ) {
        this.stop();
        this.emit({ type: "transcript", text: command });
        return;
      }
      if (revision !== s.revision) return;
      if (text === null)
        return this.fail(
          s,
          "Local speech recognition failed. Listening stopped.",
        );
      const video =
        text &&
        (await require("./clear").fromSpeakers(
          text,
          lasted + 2000,
          (played) => this.decode(s, played),
        ));
      if (this.session !== s || revision !== s.revision) return;
      if (!s.mic && !s.continuous) this.session = null;
      if (
        text &&
        !video &&
        ((s.continuous && /^thank you$/i.test(text)) ||
          !/^(?:\[.*\]|\(.*\)|♪.*|you|thank you|thanks for watching)$/i.test(text))
      )
        this.emit({ type: "transcript", text });
      else if (s.mic && !s.speaking) this.emit({ type: "listening" });
      else if (!s.continuous)
        this.emit({
          type: "idle",
          text: "No speech recognized. Tap the mic to try again.",
        });
    });
  }

  fail(s, text) {
    if (this.session !== s) return;
    this.stop();
    this.emit({ type: "error", text });
  }

  release(s) {
    this.dropHint(s);
    clearTimeout(s.idle);
    const mic = s.mic;
    s.mic = null;
    s.tail = Buffer.alloc(0);
    mic?.kill("SIGTERM");
  }

  // End capture and deliver the current utterance, even without trailing silence.
  async finish() {
    const s = this.session;
    if (!s) return;
    this.release(s);
    this.flush(s);
    await s.queue;
    if (this.session === s) this.session = null;
  }

  // Immediately discard all buffered and in-flight speech, including stale replies.
  stop() {
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.release(s);
    s.short?.abort();
    s.short = null;
    s.abort.abort();
    s.frames = [];
  }
}

module.exports = { Voice, ForegroundGate, startup };
