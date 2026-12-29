#!/usr/bin/env bash
# Builds the program that index.js starts. Needs PipeWire's headers, which come with it on Arch.
set -euo pipefail
cd "$(dirname "$0")"
cc -std=gnu11 -O3 -ffast-math -Wall -Wextra -Werror -Wno-unused-parameter -Wno-missing-field-initializers \
    $(pkg-config --cflags libpipewire-0.3) clear.c echo.c -o clear $(pkg-config --libs libpipewire-0.3) -lm
