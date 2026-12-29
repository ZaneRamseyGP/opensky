#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_DECISION=1 OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0
case "${1:-}" in
 --semantic) export OPENSKY_LAB_SEMANTIC=1 ;;
 "") export OPENSKY_LAB_SEMANTIC=0 ;;
 *) exit 2 ;;
esac
exec timeout 75 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_INTENT=1 OPENSKY_LAB_SEMANTIC="$OPENSKY_LAB_SEMANTIC" /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/profile tests/hypr-apps.cjs --bar-only
