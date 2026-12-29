#!/usr/bin/env bash
# Runs the unit tests in a closed box: no home folder, no desktop, no network, no sound.
#   local/tests/unit.sh                          everything
#   local/tests/unit.sh tests/draw.test.js       one file, named from local/
#   local/tests/unit.sh --test-name-pattern=mic tests/voice-*.test.js
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
local=$PWD
repo=$(realpath ..)
root=/opt/opensky
modules=$(realpath "$repo/node_modules")
command -v bwrap >/dev/null || { echo "Install bubblewrap first." >&2; exit 1; }
[[ -x benchmarks/venv/bin/python && -x live/see-point/hand ]] || { echo "Run local/build.sh first." >&2; exit 1; }
python=$(dirname "$(dirname "$(readlink -f benchmarks/venv/bin/python)")")
binds=()
for f in "$local"/*.{js,html,css,cjs,md} "$local/package.json"; do
    binds+=(--ro-bind "$f" "$root/local/${f##*/}")
done
for d in launcher live tools tests speech vision; do
    binds+=(--ro-bind "$local/$d" "$root/local/$d")
done
if (( ! $# )); then
    set -- tests/*.test.js live/*.test.cjs live/voice.test.js
fi
exec bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib /lib64 \
    --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /sandbox --dir /etc \
    --ro-bind /etc/ld.so.cache /etc/ld.so.cache --ro-bind /etc/fonts /etc/fonts \
    --ro-bind "$repo/app" "$root/app" --ro-bind "$modules" "$root/node_modules" "${binds[@]}" \
    --ro-bind "$python" /py --ro-bind "$local/benchmarks/venv/lib" "$root/local/benchmarks/venv/lib" \
    --dir "$root/local/benchmarks/venv/bin" \
    --setenv PATH /usr/bin --setenv HOME /sandbox --setenv LANG C.UTF-8 --setenv USER private \
    --setenv SHELL /bin/bash --chdir "$root/local" /usr/bin/bash -c '
set -eu
echo "private:x:1000:1000:private:/sandbox:/bin/bash" >/etc/passwd
[[ ! -d /home && ! -d /dev/snd && ! -d /run/user ]]
ln -s /py/bin/python3.13 benchmarks/venv/bin/python
printf "home = /py/bin\ninclude-system-site-packages = false\n" >benchmarks/venv/pyvenv.cfg
exec node --test --test-concurrency=4 "$@"' unit "$@" </dev/null
