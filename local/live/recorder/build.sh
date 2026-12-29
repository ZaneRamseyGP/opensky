#!/usr/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
archive=wf-recorder-0.6.0.tar.gz
[[ -f $archive ]] || curl -fsSL https://codeload.github.com/ammen99/wf-recorder/tar.gz/refs/tags/v0.6.0 -o "$archive"
[[ -f ffmpeg-9.patch ]] || curl -fsSL https://gitlab.archlinux.org/archlinux/packaging/packages/wf-recorder/-/raw/main/ffmpeg-9.patch -o ffmpeg-9.patch
sha256sum -c SHA256SUMS
build=$(mktemp -d "$PWD/compile.XXXXXX")
trap 'rm -rf -- "$build"' EXIT
export TMPDIR=$build
tar xzf "$archive" --strip-components=1 -C "$build"
patch --fuzz=0 -p1 -d "$build" < ffmpeg-9.patch
patch --fuzz=0 -p1 -d "$build" < no-cursor.patch
cd "$build"
# Match the local Arch Linux ARM package (PulseAudio only), without installing Meson.
cat >config.h <<'EOF'
#pragma once
#define DEFAULT_CODEC "libx264"
#define DEFAULT_PIX_FMT ""
#define DEFAULT_AUDIO_BACKEND "pulse"
#define DEFAULT_AUDIO_CODEC "aac"
#define DEFAULT_AUDIO_SAMPLE_RATE 48000
#define DEFAULT_CONTAINER_FORMAT "mkv"
#define FALLBACK_AUDIO_SAMPLE_FMT "s16"
#define HAVE_AUDIO 1
#define HAVE_PULSE 1
#define HAVE_LIBAVDEVICE 1
EOF
protos=$(pkg-config --variable=pkgdatadir wayland-protocols)
for xml in "$protos/unstable/xdg-output/xdg-output-unstable-v1.xml" "$protos/unstable/linux-dmabuf/linux-dmabuf-unstable-v1.xml" proto/wlr-screencopy-unstable-v1.xml; do
  base=$(basename "$xml" .xml)
  wayland-scanner private-code "$xml" "$base-protocol.c"
  wayland-scanner client-header "$xml" "$base-client-protocol.h"
done
deps=(libpulse-simple gbm libdrm libavcodec libavdevice libavfilter libavformat libavutil libswresample wayland-client)
read -ra cflags <<<"$(pkg-config --cflags "${deps[@]}")"
read -ra libs <<<"$(pkg-config --libs "${deps[@]}")"
gcc -std=c11 -O2 -I. "${cflags[@]}" -c src/averr.c *-protocol.c
g++ -std=c++17 -O2 -I. "${cflags[@]}" -Wno-deprecated-declarations '-DWFRECORDER_VERSION="0.6.0"' src/{frame-writer,main,audio,pulse}.cpp *.o "${libs[@]}" -o wf-recorder
strip wf-recorder
mv wf-recorder ../wf-recorder
