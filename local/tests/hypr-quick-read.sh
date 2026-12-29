#!/usr/bin/bash
# Only a private Hyprland session, one generated GTK surface and a cover test.
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_VOICE=0
export OPENSKY_LAB_CHROME=0 OPENSKY_LAB_DECISION=0 OPENSKY_LAB_SEMANTIC=0
exec timeout 45 tests/hypr/run.sh /usr/bin/node tests/hypr-quick-read.cjs
