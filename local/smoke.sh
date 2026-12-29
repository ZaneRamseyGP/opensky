#!/bin/bash
cd "$(dirname "$0")"
exec ./headless-test.sh bash -c 'timeout 160 ../node_modules/electron/dist/electron --ozone-platform=x11 --force-device-scale-factor=1 --user-data-dir="$XDG_RUNTIME_DIR/profile" smoke.cjs'
