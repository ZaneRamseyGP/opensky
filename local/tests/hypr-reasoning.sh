#!/usr/bin/bash
# A private bar with the real MLX worker. No network or login directory.
set -euo pipefail
cd "$(dirname "$0")/.."
OPENSKY_LAB_REASON=1 timeout 140 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_REASON=1 /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-apps.cjs --bar-only
