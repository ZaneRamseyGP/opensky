#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=1 OPENSKY_LAB_CHROME=1
exec timeout 125 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_REASON=1 OPENSKY_LAB_CHROME=1 /usr/bin/node tests/hypr-planner.cjs "$@"
