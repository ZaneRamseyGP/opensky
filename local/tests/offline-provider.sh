#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")"/..
exec timeout 20 /usr/bin/bwrap --unshare-all --die-with-parent --new-session --clearenv \
 --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/bin /bin --symlink usr/lib /lib64 \
 --ro-bind /etc/ld.so.cache /etc/ld.so.cache --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run --tmpfs /sandbox \
 --ro-bind "$PWD/live" /app/live --ro-bind "$PWD/tools/opensky-models" /app/tools/opensky-models \
 --ro-bind "$PWD/tests/offline-provider.cjs" /app/tests/offline-provider.cjs \
 --setenv HOME /sandbox --setenv LANG C.UTF-8 --setenv PATH /usr/bin --chdir /app /usr/bin/node tests/offline-provider.cjs
