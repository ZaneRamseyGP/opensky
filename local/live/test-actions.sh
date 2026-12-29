#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
exec ./headless-test.sh bash -c 'export HOME="$XDG_RUNTIME_DIR/home"; mkdir "$HOME"; timeout 23 ../node_modules/electron/dist/electron --disable-gpu --ozone-platform=x11 --user-data-dir="$XDG_RUNTIME_DIR/profile" live/test-actions.cjs'
