#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
export OPENSKY_LAB_DECISION=1 OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=1 OPENSKY_LAB_CHROME=1
(cd tests/site-bench && sha256sum -c --quiet fixtures.sha256)
exec timeout 410 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/env OPENSKY_PRIVATE_LAB=yes OPENSKY_LAB_REASON=1 OPENSKY_LAB_CHROME=1 /usr/bin/node tests/site-bench/mixed.cjs "$@"
