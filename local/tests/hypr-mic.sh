#!/usr/bin/bash
# Disposable Electron profiles, no physical microphone or user session, no external network.
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=1 OPENSKY_LAB_VOICE=1 OPENSKY_LAB_CHROME=0
exec timeout 62 tests/hypr/run.sh /usr/bin/bash -c '
set -euo pipefail
[[ "$HOME" == /sandbox && "$XDG_RUNTIME_DIR" == /run/w && ! -d /home && ! -d /run/user ]]
[[ ! -d /dev/snd && ! -d /dev/input && ! -e /run/w/pulse/native ]]
export OPENSKY_PRIVATE_LAB=yes OPENSKY_WHISPER_PORT=18178
speech/serve >/tmp/speech.log 2>&1 &
pid=$!
trap "kill $pid 2>/dev/null || true; wait $pid || true" EXIT
root=benchmarks/speech-test/usr
speak(){
 LD_LIBRARY_PATH="$root/lib" ESPEAK_DATA_PATH="$root/share/espeak-ng-data" \
 "$root/bin/espeak-ng" -v en-us -s 155 -w "$1" "$2"
}
speak /tmp/first.wav "Show the installed skills."
speak /tmp/second.wav "Show the display resolution."
ffmpeg -v error -i /tmp/first.wav -i /tmp/second.wav \
 -filter_complex "[0:a]adelay=850:all=1[a];[1:a]adelay=6000:all=1[b];[a][b]amix=inputs=2:normalize=0,apad=pad_dur=9" \
 -ac 1 -ar 48000 -c:a pcm_s16le /tmp/speech.wav
ffmpeg -v error -f lavfi -i anullsrc=r=48000:cl=mono -t 19 -c:a pcm_s16le /tmp/silent.wav
for i in {1..100};do
 kill -0 "$pid"
 if curl -sf --noproxy 127.0.0.1 http://127.0.0.1:18178/health >/dev/null;then break;fi
 sleep .05
done

for mode in speech silent;do
 export TEST_MIC="$mode"
 /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir="/tmp/profile-$mode" \
 --use-fake-device-for-media-stream --use-fake-ui-for-media-stream \
 --use-file-for-fake-audio-capture="/tmp/$mode.wav%noloop" tests/hypr-mic.cjs --bar-only
done'

