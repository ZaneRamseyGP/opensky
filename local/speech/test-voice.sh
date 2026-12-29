#!/usr/bin/bash
set -eu
cd "$(dirname "$0")"
export OPENSKY_WHISPER_PORT=28178
./serve >/dev/null 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..60}; do
  kill -0 "$pid"
  if curl -sf --noproxy '*' http://127.0.0.1:28178/health >/dev/null; then break; fi
  sleep .05
done
kill -0 "$pid"
TEST_SPEECH=1 node --test ../live/voice.test.js
if [[ ${1:-} == --timed ]]; then node ../live/voice.bench.js; fi
