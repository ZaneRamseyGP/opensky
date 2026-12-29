#!/usr/bin/bash
# bash tests/track-press.sh --check | --run [seed] [--trials]
# There is no host display fallback, host input device or writable host mount.
set -euo pipefail
umask 077
mode=${1-}
seed=${2-20261219}
[[ ( $mode == --check && $# == 1 ) ||
   ( $mode == --run && $# -le 3 && $seed =~ ^[1-9][0-9]{0,8}$ && ( $# != 3 || $3 == --trials ) ) ]] ||
  { echo "Use --check or --run [seed] [--trials]" >&2; exit 2; }

if [[ ${BASH_SOURCE[0]} != /lab/tests/track-press.sh ]]; then
  root=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
  cd "$root"
  py=$(dirname "$(dirname "$(realpath benchmarks/venv/bin/python)")")
  mounts=()
  for f in tests/track-press.{sh,js,c,test.js} tests/track-response.js \
           live/{source.js,capture.py,dimensions.py,tracking.py,recorder/wf-recorder} \
           benchmarks/stream/pointer.c \
           wlrctl/build/wlr-virtual-pointer-unstable-v1-{client-protocol.h,protocol.c}; do
    [[ -f $f && ! -L $f ]]
    mounts+=(--ro-bind "$root/$f" "/lab/$f")
  done
  exec /usr/bin/timeout -k 4 105 /usr/bin/bwrap \
    --unshare-all --die-with-parent --new-session --clearenv \
    --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib /lib64 \
    --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /sandbox --dir /etc \
    --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/ld.so.cache /etc/ld.so.cache \
    --ro-bind "$py" /py --ro-bind "$root/benchmarks/venv/lib" /lab/benchmarks/venv/lib \
    --dir /lab/benchmarks/venv/bin "${mounts[@]}" \
    --setenv HOME /sandbox --setenv USER private --setenv LOGNAME private --setenv PATH /usr/bin \
    --setenv SHELL /bin/bash --setenv LANG C.UTF-8 --setenv PYTHONDONTWRITEBYTECODE 1 \
    --setenv OPENSKY_TEST_SCOPE track-press --setenv OUTER_PID "$(readlink /proc/self/ns/pid)" \
    --setenv OUTER_NET "$(readlink /proc/self/ns/net)" \
    --chdir /lab /usr/bin/bash /lab/tests/track-press.sh "$@" </dev/null
fi

[[ $PWD == /lab && $HOME == /sandbox && $OPENSKY_TEST_SCOPE == track-press ]]
[[ $OUTER_PID == pid:* && $OUTER_NET == net:* &&
   $(readlink /proc/self/ns/pid) != "$OUTER_PID" && $(readlink /proc/self/ns/net) != "$OUTER_NET" ]]
[[ -z ${DISPLAY-}${WAYLAND_DISPLAY-}${WAYLAND_SOCKET-}${SWAYSOCK-}${DBUS_SESSION_BUS_ADDRESS-}${XDG_RUNTIME_DIR-} ]]
for path in /home /run/user /dev/input /dev/uinput /dev/dri /sys /tmp/.X11-unix; do [[ ! -e $path ]]; done
printf 'private:x:%s:%s:private:/sandbox:/bin/bash\n' "$(id -u)" "$(id -g)" >/etc/passwd
printf 'private:x:%s:\n' "$(id -g)" >/etc/group
dbus-uuidgen >/etc/machine-id
ln -s /py/bin/python3.13 benchmarks/venv/bin/python
printf 'home = /py/bin\ninclude-system-site-packages = false\n' >benchmarks/venv/pyvenv.cfg
export OPENBLAS_NUM_THREADS=1 OPENCV_OPENCL_RUNTIME=disabled
benchmarks/venv/bin/python -B -c 'import socket, cv2, numpy; assert [name for _,name in socket.if_nameindex()] == ["lo"]'
for tool in sway swaymsg node wayland-scanner cc pkg-config; do command -v "$tool" >/dev/null; done
[[ -x live/recorder/wf-recorder ]]
xml=/usr/share/wayland-protocols/stable/presentation-time/presentation-time.xml
wayland-scanner client-header "$xml" /tmp/presentation.h
wayland-scanner private-code "$xml" /tmp/presentation.c
read -ra libs <<<"$(pkg-config --cflags --libs gtk+-3.0 wayland-client)"
cc -O2 -Wall -I/tmp tests/track-press.c /tmp/presentation.c -o /tmp/press-board "${libs[@]}"
cc -O2 -Iwlrctl/build benchmarks/stream/pointer.c \
  wlrctl/build/wlr-virtual-pointer-unstable-v1-protocol.c -lwayland-client -o /tmp/press-pointer
if [[ $mode == --check ]]; then
  node --test tests/track-press.test.js
  echo "Offline compile and checks passed. No display, recorder or pointer started."
  exit 0
fi

export WLR_BACKENDS=headless WLR_HEADLESS_OUTPUTS=1 WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1
export GDK_BACKEND=wayland GDK_GL=disable GIO_USE_VFS=local GTK_A11Y=none NO_AT_BRIDGE=1
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=sway
XDG_RUNTIME_DIR=$(mktemp -d /tmp/opensky-test.XXXXXXXX)
export XDG_RUNTIME_DIR
cat >"$XDG_RUNTIME_DIR/sway.conf" <<'CONF'
xwayland disable
output HEADLESS-1 mode 1280x800
seat seat0 fallback true
focus_follows_mouse no
exec "$XDG_RUNTIME_DIR/emit"
CONF
cat >"$XDG_RUNTIME_DIR/emit" <<'EMIT'
#!/usr/bin/sh
set -eu
cd "$XDG_RUNTIME_DIR"
printf '%s\n' "$WAYLAND_DISPLAY" "$SWAYSOCK" > vars
mv vars ready
EMIT
chmod 700 "$XDG_RUNTIME_DIR/emit"
sway -c "$XDG_RUNTIME_DIR/sway.conf" >"$XDG_RUNTIME_DIR/sway.log" 2>&1 &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null || :; wait "$pid" || :' EXIT
trap 'exit 130' INT TERM HUP
for i in {1..160}; do
  [[ ! -f $XDG_RUNTIME_DIR/ready ]] || break
  kill -0 "$pid" 2>/dev/null || break
  sleep .05
done
[[ -s $XDG_RUNTIME_DIR/ready ]] || { cat "$XDG_RUNTIME_DIR/sway.log" >&2; exit 1; }
mapfile -t vars < "$XDG_RUNTIME_DIR/ready"
export WAYLAND_DISPLAY="${vars[0]}" SWAYSOCK="${vars[1]}" PRIVATE_SWAY_PID="$pid"
node tests/track-press.js "$seed" "${3-}"
