#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
build=$(mktemp -d)
trap 'rm -rf -- "$build"' EXIT
xml=../../wlrctl/protocol/virtual-keyboard-unstable-v1.xml
wayland-scanner client-header "$xml" "$build/keyboard.h"
wayland-scanner private-code "$xml" "$build/keyboard.c"
cc -std=gnu11 -O2 -Wall -Wextra -Werror -Wno-unused-parameter -I"$build" wtype.c "$build/keyboard.c" -lwayland-client -lxkbcommon -o "$build/wtype"
install -m755 "$build/wtype" wtype
