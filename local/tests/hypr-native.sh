#!/usr/bin/bash
# Default checks GTK accessibility and pointer delivery. Enable the Task
# branch explicitly with OPENSKY_NATIVE_TASK=yes tests/hypr-native.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=0
exec timeout 32 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/env \
  OPENSKY_PRIVATE_LAB=yes OPENSKY_NATIVE_TASK="${OPENSKY_NATIVE_TASK:-no}" \
  OPENSKY_NATIVE_GTK="${OPENSKY_NATIVE_GTK:-3}" GDK_BACKEND=wayland GDK_SCALE=2 node tests/hypr-native.cjs
