#!/usr/bin/bash
# No production profile, mailbox, network or mail credentials. Optional local model.
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
if [[ ${1:-} == "--qwen" ]]; then export OPENSKY_LAB_REASON=1;fi
exec timeout 98 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/env OPENSKY_LAB_REASON="$OPENSKY_LAB_REASON" OPENSKY_INBOX_LAB_QWEN="$OPENSKY_LAB_REASON" OPENSKY_INBOX_REVIEW="${2:-}" /usr/bin/bash -ec '
[[ "$HOME" == /sandbox && "$XDG_RUNTIME_DIR" == /run/w && ! -d /home && ! -d /run/user ]]
export OPENSKY_PRIVATE_LAB=yes
exec node tests/hypr-inbox.cjs
'
