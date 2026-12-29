#!/bin/bash
# Builds hand (pictures, pointer, guarded click) and words (the text reader, kept warm).
set -euo pipefail
cd "$(dirname "$0")"
build=$(mktemp -d)
trap 'rm -rf -- "$build"' EXIT
stage=/usr/share/wayland-protocols/staging
# The recorder's own build fetches this archive. It has the protocol for pictures.
(cd ../recorder && sha256sum -c SHA256SUMS)
tar -xOzf ../recorder/wf-recorder-0.6.0.tar.gz wf-recorder-0.6.0/proto/wlr-screencopy-unstable-v1.xml >"$build/screencopy.xml"
while read -r name xml; do
    wayland-scanner client-header "$xml" "$build/$name.h"
    wayland-scanner private-code "$xml" "$build/$name.c"
done <<P
screencopy $build/screencopy.xml
pointer ../../wlrctl/protocol/wlr-virtual-pointer-unstable-v1.xml
output /usr/share/wayland-protocols/unstable/xdg-output/xdg-output-unstable-v1.xml
list $stage/ext-foreign-toplevel-list/ext-foreign-toplevel-list-v1.xml
source $stage/ext-image-capture-source/ext-image-capture-source-v1.xml
capture $stage/ext-image-copy-capture/ext-image-copy-capture-v1.xml
P
cc -std=gnu11 -O3 -Wall -Wextra -Wno-unused-parameter -Wno-cast-function-type -I"$build" hand.c "$build"/*.c -lwayland-client -o "$build/hand"
install -m755 "$build/hand" hand
if [[ -f words.c ]]; then
    cc -std=gnu11 -O2 -Wall -Wextra words.c -ltesseract -lleptonica -o "$build/words"
    install -m755 "$build/words" words
fi
