#!/usr/bin/bash
# Generate known pixels entirely in memory. No Wayland connection or input.
set -euo pipefail
cd -- "$(dirname -- "$0")"
build=$(mktemp -d)
trap 'rm -rf -- "$build"' EXIT
cc -std=gnu11 -O2 -Wall -Wextra -Werror -fno-omit-frame-pointer -fsanitize=address,undefined -fno-sanitize-recover=all -pthread point-pixels.c -lm -o "$build/point-pixels"
ASAN_OPTIONS=halt_on_error=1:detect_leaks=1 "$build/point-pixels"
node point-reader.cjs "$build/point-pixels"
