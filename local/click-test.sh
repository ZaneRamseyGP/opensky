#!/bin/bash
cd "$(dirname "$0")"
exec ./headless-test.sh bash -c 'timeout 65 ../node_modules/electron/dist/electron --ozone-platform=x11 --user-data-dir="$XDG_RUNTIME_DIR/profile" click-test.cjs'
