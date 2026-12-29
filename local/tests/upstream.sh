#!/usr/bin/bash
# Exercise the installed source with no access to the user's desktop or profiles.
set -euo pipefail
cd "$(dirname "$0")/.."
app="$PWD"
(
cd ..
node scripts/check-lockfile.js
bwrap --die-with-parent --new-session --unshare-all --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --ro-bind /etc /etc --dev /dev --proc /proc --tmpfs /tmp --dir /work --ro-bind "$PWD" /work --chdir /work --clearenv --setenv LANG C.UTF-8 --setenv HOME /tmp/home --setenv PATH /usr/bin:/bin --setenv CI true --setenv npm_config_offline true /usr/bin/bash -c 'mkdir -p /tmp/home; npm run check'
) >tests/upstream-check.log 2>&1 || { tail -18 tests/upstream-check.log |cut -c1-210; exit 1; }
tail -10 tests/upstream-check.log
bash tests/upstream-x.sh >tests/upstream-x.log 2>&1 || { tail -16 tests/upstream-x.log | cut -c1-195;exit 1; }
tail -6 tests/upstream-x.log | cut -c1-195
