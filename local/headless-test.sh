#!/usr/bin/env bash
# Run a foreground command under a throwaway virtual output. This isolates
# display and D-Bus state for trusted tests, not filesystem or network access.
set -euo pipefail
if (( !$# )); then echo "Usage: $0 command [args ...]" >&2; exit 2; fi
old_display=${DISPLAY-}
unset DISPLAY WAYLAND_DISPLAY WAYLAND_SOCKET SWAYSOCK I3SOCK HYPRLAND_INSTANCE_SIGNATURE XAUTHORITY XDG_SESSION_ID XDG_SEAT XDG_VTNR DBUS_SESSION_BUS_ADDRESS DBUS_SESSION_BUS_PID NOTIFY_SOCKET
umask 077
run=$(mktemp -d /tmp/opensky-test.XXXXXXXX)
pid=
cleanup() {
    trap - EXIT INT TERM HUP
    if [[ -n $pid ]]; then
        kill -TERM "$pid" 2>/dev/null || :
        wait "$pid" 2>/dev/null || :
    fi
    [[ $run == /tmp/opensky-test.???????? && -O $run && ! -L $run ]] || return 1
    # The private portal can outlive dbus-run-session briefly. Wait for its
    # document mount to vanish before touching the temporary profile.
    for _ in {1..60}; do
        if ! grep -Fq " $run/doc " /proc/self/mountinfo; then
            rm -rf --one-file-system -- "$run"
            return
        fi
        sleep 0.05
    done
    echo "The test portal is still mounted. Kept $run for cleanup." >&2
    return 1
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
export XDG_RUNTIME_DIR="$run" XDG_CONFIG_HOME="$run/config" XDG_CACHE_HOME="$run/cache"
export XDG_DATA_HOME="$run/data" XDG_STATE_HOME="$run/state" TMPDIR="$run/tmp"
mkdir "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$TMPDIR"
export XDG_CURRENT_DESKTOP=sway XDG_SESSION_DESKTOP=sway XDG_SESSION_TYPE=wayland
cat > "$run/sway.conf" <<'CONF'
xwayland force
output HEADLESS-1 mode 1280x800
seat seat0 fallback true
exec "$XDG_RUNTIME_DIR/emit"
CONF
cat > "$run/emit" <<'EMIT'
#!/bin/sh
cd "$XDG_RUNTIME_DIR" || exit 1
printf '%s\n' "$DISPLAY" "$WAYLAND_DISPLAY" "$SWAYSOCK" > vars
mv vars ready
EMIT
chmod 700 "$run/emit"
WLR_BACKENDS=headless WLR_HEADLESS_OUTPUTS=1 WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 sway -c "$run/sway.conf" >"$run/log" 2>&1 &
pid=$!
for i in {1..160}; do
    [[ ! -f $run/ready ]] || break
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.05
done
if [[ ! -s $run/ready ]]; then cat "$run/log" >&2; exit 1; fi
mapfile -t vars < "$run/ready"
export DISPLAY="${vars[0]}" WAYLAND_DISPLAY="${vars[1]}" SWAYSOCK="${vars[2]}"
if [[ ! $DISPLAY =~ ^:[0-9]+$ || $DISPLAY == "$old_display" || ! $WAYLAND_DISPLAY =~ ^wayland-[0-9]+$ || ! -S $run/$WAYLAND_DISPLAY || $SWAYSOCK != "$run/"* || ! -S $SWAYSOCK ]]; then
    echo "Isolated displays unavailable" >&2
    cat "$run/log" >&2
    exit 1
fi
swaymsg -t get_outputs -r | jq -e 'length == 1 and .[0].name == "HEADLESS-1" and .[0].active' >/dev/null
for i in {1..80}; do
    if xprop -root _NET_SUPPORTING_WM_CHECK >/dev/null 2>&1; then
        dbus-run-session -- "$@"
        exit $?
    fi
    sleep 0.05
done
echo "Private Xwayland did not become ready" >&2
cat "$run/log" >&2
exit 1
