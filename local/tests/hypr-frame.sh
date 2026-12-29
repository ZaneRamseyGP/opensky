#!/usr/bin/bash
set -eu
cd "$(dirname "$0")/.."
timeout 45 tests/hypr/run.sh /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-frame.cjs
