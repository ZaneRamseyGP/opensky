#!/usr/bin/bash
set -eu
cd "$(dirname "$0")/.."
OPENSKY_LAB_MODELS=1 timeout 85 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-desktop.cjs
