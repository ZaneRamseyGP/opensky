#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_WHISPER_PORT=$(python -B -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
[[ $OPENSKY_WHISPER_PORT != 8178 ]]
speech/serve >/dev/null 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..100}; do
  kill -0 "$pid"
  if curl -sf --noproxy '*' "http://127.0.0.1:$OPENSKY_WHISPER_PORT/health" >/dev/null; then break; fi
  sleep .05
done
kill -0 "$pid"
export OPENSKY_E2E_SPEECH=1 OPENSKY_TEST_SCREEN=1 OPENSKY_VIDEO_TEST=1 OPENSKY_DEEP_TEST=1
bash smoke.sh
