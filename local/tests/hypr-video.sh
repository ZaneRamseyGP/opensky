#!/usr/bin/bash
set -eu
cd "$(dirname "$0")/.."
OPENSKY_LAB_MODELS=1 timeout 65 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_VIDEO=1 OPENSKY_LAB_DISPLAY="${OPENSKY_LAB_DISPLAY:-0}" /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-ui.cjs
