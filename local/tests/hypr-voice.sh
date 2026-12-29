#!/usr/bin/bash
set -eu
cd "$(dirname "$0")/.."
OPENSKY_LAB_MODELS=1 OPENSKY_LAB_VOICE=1 timeout 95 tests/hypr/run.sh /usr/bin/bash -c '
set -eu
export OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_VOICE=1 OPENSKY_LAB_VIDEO=1 OPENSKY_LAB_DISPLAY=1 OPENSKY_WHISPER_PORT=18178
speech/serve > /tmp/speech.log 2>&1 &
pid=$!
trap "kill $pid 2>/dev/null || true; wait $pid || true" EXIT
for i in {1..100};do
 kill -0 $pid
 if curl -sf --noproxy 127.0.0.1 http://127.0.0.1:18178/health >/dev/null;then break;fi
 sleep .05
done
/electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-ui.cjs'
