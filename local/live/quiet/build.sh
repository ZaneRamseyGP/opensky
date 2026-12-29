#!/bin/sh
set -eu
cd "$(dirname "$0")"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
xml=$(pkg-config --variable=pkgdatadir wayland-protocols)/staging/ext-idle-notify/ext-idle-notify-v1.xml
wayland-scanner client-header "$xml" "$build/idle.h"
wayland-scanner private-code "$xml" "$build/idle.c"
"${CC:-cc}" -std=c11 -O2 -Wall -Wextra -Werror -I"$build" \
  $(pkg-config --cflags wayland-client) quiet.c "$build/idle.c" \
  $(pkg-config --libs wayland-client) -o "$build/quiet"
install -m 755 "$build/quiet" ./quiet
