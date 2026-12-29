#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
build=$(mktemp -d)
trap 'rm -rf -- "$build"' EXIT
for p in pointer output; do
    case "$p" in
        pointer) xml=../../wlrctl/protocol/wlr-virtual-pointer-unstable-v1.xml ;;
        output) xml=/usr/share/wayland-protocols/unstable/xdg-output/xdg-output-unstable-v1.xml ;;
    esac
    wayland-scanner client-header "$xml" "$build/$p.h"
    wayland-scanner private-code "$xml" "$build/$p.c"
done
for name in ${1:-move drag}; do
    cc -std=gnu11 -O2 -Wall -Wextra -Werror -Wno-unused-parameter -I"$build" "$name.c" "$build"/{pointer,output}.c -lwayland-client -o "$build/$name"
    install -m755 "$build/$name" "$name"
done
