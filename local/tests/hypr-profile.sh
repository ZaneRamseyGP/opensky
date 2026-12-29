#!/usr/bin/bash
set -eu
cd "$(dirname "$0")/.."
timeout 45 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes OPENSKY_COMPARE_CAPTURE="${OPENSKY_COMPARE_CAPTURE:-0}" /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-profile.cjs
