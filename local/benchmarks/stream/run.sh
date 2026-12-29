#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
exec "$here/../../headless-test.sh" env GIO_USE_VFS=local GDK_BACKEND=wayland GTK_A11Y=none NO_AT_BRIDGE=1 /usr/bin/python3 -B "$here/stream.py" "$@"
