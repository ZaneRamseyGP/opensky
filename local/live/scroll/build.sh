#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
build=$(mktemp -d "$PWD/.build.XXXXXXXX")
trap 'rm -rf -- "$build"' EXIT
export TMPDIR="$build"
xml=$(pkg-config --variable=pkgdatadir wayland-protocols)/staging/ext-idle-notify/ext-idle-notify-v1.xml
wayland-scanner client-header "$xml" "$build/idle.h"
wayland-scanner private-code "$xml" "$build/idle.c"
cc -std=c11 -O2 -Wall -Wextra -Werror -I"$build" \
   $(pkg-config --cflags wayland-client) scroll-idle.c "$build/idle.c" \
   $(pkg-config --libs wayland-client) -o "$build/scroll-idle"
chmod 700 "$build/scroll-idle"
mv -f -- "$build/scroll-idle" ./scroll-idle
