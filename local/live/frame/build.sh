#!/usr/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
build=$(mktemp -d)
trap 'rm -rf -- "$build"' EXIT
# Uses the pinned Wayland protocol shipped in the recorder archive.
(cd ../recorder && sha256sum -c SHA256SUMS)
tar -xOzf ../recorder/wf-recorder-0.6.0.tar.gz wf-recorder-0.6.0/proto/wlr-screencopy-unstable-v1.xml >"$build/screencopy.xml"
wayland-scanner client-header "$build/screencopy.xml" "$build/screencopy.h"
wayland-scanner private-code "$build/screencopy.xml" "$build/screencopy.c"
cc -std=gnu11 -O3 -Wall -Wextra -Werror -Wno-unused-parameter -I"$build" grab.c "$build/screencopy.c" -lwayland-client -o "$build/grab"
install -m755 "$build/grab" grab
if [[ $(uname -m) == aarch64 ]]; then
  cc -std=gnu11 -O3 -Wall -Wextra -Werror -Wno-unused-parameter -pthread -DOPENSKY_VIEW -I"$build" grab.c "$build/screencopy.c" -lwayland-client -lm -o "$build/grab-view"
  install -m755 "$build/grab-view" grab-view
  cc -std=gnu11 -O3 -Wall -Wextra -Werror -Wno-unused-parameter -pthread -DOPENSKY_VIEW -DOPENSKY_POINT -I"$build" grab.c "$build/screencopy.c" -lwayland-client -lm -o "$build/grab-point"
  install -m755 "$build/grab-point" grab-point
fi
