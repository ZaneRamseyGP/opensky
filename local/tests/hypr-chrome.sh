#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_CHROME=1
exec timeout 48 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_CHROME=1 OPENSKY_PANEL_CHROME="${OPENSKY_PANEL_CHROME:-0}" /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-apps.cjs --bar-only
