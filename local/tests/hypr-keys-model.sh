#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
OPENSKY_LAB_MODELS=1 timeout 105 tests/hypr/run.sh /usr/bin/bash -c '
set -eu
export OPENSKY_STUDIO_PORT=8086 OPENSKY_PRIVATE_LAB=yes
vision/serve > /tmp/vision.log 2>&1 &
pid=$!
trap "kill $pid 2>/dev/null || true;wait $pid || true;tail -9 /tmp/vision.log" EXIT
for _ in {1..150};do
 kill -0 $pid
 if curl -sf http://127.0.0.1:8086/health >/dev/null;then break;fi
 sleep .1
done
/electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-keys-model.cjs'
