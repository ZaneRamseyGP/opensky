#!/usr/bin/bash
# Private Chrome profile, no physical microphone or user session, no external network.
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=1 OPENSKY_LAB_VOICE=1 OPENSKY_LAB_CHROME=1
exec timeout 48 tests/hypr/run.sh /usr/bin/bash -c '
set -euo pipefail
[[ "$HOME" == /sandbox && "$XDG_RUNTIME_DIR" == /run/w && ! -d /home && ! -d /run/user ]]
export OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_CHROME=1 OPENSKY_SPEAK_CHROME=1 OPENSKY_WHISPER_PORT=18178
speech/serve >/tmp/speech.log 2>&1 &
pid=$!
trap "kill $pid 2>/dev/null || true; wait $pid || true" EXIT
root=benchmarks/speech-test/usr
LD_LIBRARY_PATH="$root/lib" ESPEAK_DATA_PATH="$root/share/espeak-ng-data" \
"$root/bin/espeak-ng" -v en-us -s 155 --stdout "Open Google Chrome." |
  ffmpeg -v error -i pipe:0 -af "adelay=850:all=1,apad=pad_dur=12" -ac 1 -ar 48000 -c:a pcm_s16le /tmp/chrome.wav
for i in {1..100};do
 kill -0 "$pid"
 if curl -sf --noproxy 127.0.0.1 http://127.0.0.1:18178/health >/dev/null;then break;fi
 sleep .05
done
/electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile \
 --use-fake-device-for-media-stream --use-fake-ui-for-media-stream \
 --use-file-for-fake-audio-capture=/tmp/chrome.wav%noloop tests/hypr-apps.cjs --bar-only'
