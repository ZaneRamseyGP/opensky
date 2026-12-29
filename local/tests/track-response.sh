#!/usr/bin/env bash
# bash tests/track-response.sh [--seed 42] [--cycles 4] [--dwell-ms 300] [--trials]
# Use --draw-time only as a separate diagnostic without compositor feedback.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
exec "$here/../headless-test.sh" env GDK_BACKEND=wayland GDK_GL=disable \
    GIO_USE_VFS=local GTK_A11Y=none NO_AT_BRIDGE=1 OPENCV_OPENCL_RUNTIME=disabled \
    /usr/bin/node "$here/track-response.js" "$@"
