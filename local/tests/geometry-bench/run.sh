#!/usr/bin/env bash
# A single fresh profile and private headless display per sample.
set -euo pipefail
cd "$(dirname "$0")/../.."
scale=${1:-2}
[[ $scale == 1 || $scale == 2 ]]
unset OPENSKY_LAB_CHROME OPENSKY_LAB_MODELS OPENSKY_LAB_DECISION OPENSKY_LAB_REASON OPENSKY_LAB_VOICE
exec timeout 60 tests/hypr/run.sh /usr/bin/bash tests/geometry-bench/inner.sh "$scale" "${2:-}"
