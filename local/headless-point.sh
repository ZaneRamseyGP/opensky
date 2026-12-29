#!/usr/bin/env bash
set -euo pipefail
[[ ${XDG_RUNTIME_DIR:-} == /tmp/opensky-test.???????? && ${SWAYSOCK:-} == "$XDG_RUNTIME_DIR"/sway-ipc.* && ${WAYLAND_DISPLAY:-} =~ ^wayland-[0-9]+$ && -S $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY && -z ${WAYLAND_SOCKET:-} ]] || exit 2
swaymsg -t get_outputs -r | jq -e 'length == 1 and .[0].name=="HEADLESS-1" and .[0].active' >/dev/null
cd -- "$(dirname -- "$0")/wlrctl"
sed '/pointer_press(cmd->device, cmd->button);/i\
        wl_display_roundtrip(state->display); usleep(200000);\
        zwlr_virtual_pointer_v1_motion_absolute(cmd->device,timestamp(),TESTX,TESTY,1280,800);\
        zwlr_virtual_pointer_v1_frame(cmd->device); wl_display_roundtrip(state->display); usleep(150000);
 /pointer_release(cmd->device, cmd->button);/i\
        wl_display_roundtrip(state->display); usleep(100000);\
        zwlr_virtual_pointer_v1_motion_absolute(cmd->device,timestamp(),TESTX,TESTY,1280,800);\
        zwlr_virtual_pointer_v1_frame(cmd->device); wl_display_roundtrip(state->display); usleep(150000);
' pointer.c > "$XDG_RUNTIME_DIR/ptr.c"
sed -i "1i#include <unistd.h>" "$XDG_RUNTIME_DIR/ptr.c"
[[ $1 =~ ^[0-9]+$ && $2 =~ ^[0-9]+$ ]] || exit 1
cc -DTESTX="$1" -DTESTY="$2" -std=gnu11 -fsigned-char -DMEMFD_CREATE '-DWLRCTL_VERSION="test"' -Iinclude -Ibuild main.c ascii_raw_keymap.c keyboard.c "$XDG_RUNTIME_DIR/ptr.c" toplevel.c output.c util.c build/*-protocol.c -o "$XDG_RUNTIME_DIR/ptr" -lwayland-client -lxkbcommon -lm
"$XDG_RUNTIME_DIR/ptr" pointer click
