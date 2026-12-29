#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
unset OPENSKY_LAB_{MODELS,CHROME,VOICE,REASON}
exec timeout 40 tests/hypr/run.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/sandbox/models-ui tests/hypr-models.cjs
