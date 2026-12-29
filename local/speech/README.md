# Local English speech

Run `./serve` for Opensky's local speech endpoint on loopback. When the Parakeet weights are installed, the launcher uses [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) with the [Sherpa-ONNX int8 export](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models), four CPU threads, and 200 ms of virtual silence appended to each recording. It transcribes each turn without contacting a hosted service. English commands remain the supported interface. NVIDIA publishes the model under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The locally installed model README includes the upstream conversion details.

Run `./install-parakeet.sh` to download and verify the pinned int8 release. The Python environment needs sherpa-onnx 2.0.4 and NumPy. If there is no Parakeet model directory, `./serve` starts the local Whisper base.en fallback with `./server-fast.py`. That program reuses existing Voxtype weights without changing the dictation settings. The port comes from `OPENSKY_WHISPER_PORT` and defaults to 8178. The older `server.py` command-line adapter also remains available. None of these servers opens the microphone.

- `GET /health` returns JSON with status "ok" after the model loads.
- `POST /inference` accepts multipart WAV field `file` with language `en` or `auto` and returns JSON field `text`. Auto still means English. Mono 16 kHz PCM16 is read directly. Other WAV formats go through local FFmpeg.
- `./build-fast.sh` rebuilds the native library from pinned whisper.cpp source. It fetches the source only when missing.
- `./test-fast.py` checks HTTP rejection cases and times 25 prerecorded requests on an ephemeral port. `./test-voice.sh --timed` tests the continuous listener on port 28178 and replays four fixtures at normal speed. Neither uses a microphone.

In Electron's main process, use `const {Voice} = require('./live/voice')` and `const voice = new Voice(event => handle(event))`. Call `voice.start()` only on an explicit user request. It captures the default PulseAudio source using parec until stopped. `voice.active` reports capture state. `voice.stop()` discards buffered audio, aborts HTTP requests and ignores late responses. An already running CPU decode may finish. `await voice.finish()` stops capture and delivers the current phrase. Events use `type` values listening, speech-start, transcribing, transcript and error. The latter two provide `text`.

The listener uses amplitude thresholds. It can miss quiet speech or hear speakers and background noise. It speculatively decodes after 160 ms of silence, then waits until 400 ms before emitting a transcript. Continued speech cancels the provisional result. Long pauses may split commands. Uninterrupted sound for 30 seconds stops capture and discards the turn. No audio or transcripts are saved by this listener.

## Hands-free mode

**Talk** is an explicit local microphone session in either window. The foreground gate expects changing, voiced sound. The 16 kHz mono stream stays in memory. At most one provisional job runs per input path at a time. Short silence starts a fresh final pass, and speech resuming before commitment cancels that pass. A stop has priority over an unfinished read. Whole phrases still pass through the desktop permission and review rules.

The local recognizer can retry a short unclear clip once with a different sample rate conversion. A retry is accepted only for a stop or a matching diagnostic question. It cannot construct a click, typed string, application launch or setting change. If “Stop” is unclear, use the visible Stop control. Background speech can be mistaken for an instruction.

A clipped “Stop” can be too short to open a turn. The gate notices an initial S, a short vowel and 120 ms of quiet, and the recognizer checks that clip once. Only a literal Stop counts, and it can only end listening. Any other word is dropped without starting a turn or extending the inactivity deadline.

Run the device-free checks with `node --test tests/speech-speed.test.js tests/speech-startup.test.js live/voice.test.js`. See the private compositor checks for synthetic microphone and screen exercises.
