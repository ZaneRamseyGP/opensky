#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
mode=run
if [[ ${OPENSKY_SCAN_PREFLIGHT:-} == yes ]]; then mode=preflight; fi
exec timeout 40 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/bash -ec '
[[ "$HOME" == /sandbox && "$XDG_RUNTIME_DIR" == /run/w && ! -d /home && ! -d /run/user ]]
export OPENSKY_PRIVATE_LAB=yes
exec node tests/hypr-scan.cjs "$1"
' _ "$mode"
