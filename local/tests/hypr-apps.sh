#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0
args=()
if [[ ${1:-} == --corner ]]; then
  args+=(--test-corner --corner)
fi
exec timeout 75 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-apps.cjs "${args[@]}" --bar-only
