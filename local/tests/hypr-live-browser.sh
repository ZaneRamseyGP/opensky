#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
exec timeout 40 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/env OPENSKY_UI_NATIVE="${OPENSKY_UI_NATIVE:-no}" /usr/bin/bash -e -c '
[[ "$HOME" == /sandbox && "$XDG_RUNTIME_DIR" == /run/w && ! -d /home && ! -d /run/user ]]
export OPENSKY_PRIVATE_LAB=yes
exec /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/tmp/el tests/hypr-live-browser.cjs --bar-only
'

