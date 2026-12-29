#!/usr/bin/env bash
# Builds the helper programs of the local version and fetches its speech model. Everything stays
# in this folder, except wlrctl, which goes to ~/.local/bin if it isn't there yet. It can be run again.
#   local/build.sh             everything
#   local/build.sh --no-speech without the speech program and its model (about 700 MB)
set -euo pipefail
cd -- "$(dirname -- "$0")"
speech=1
case "${1:-}" in
    "") ;;
    --no-speech) speech= ;;
    *) echo "Usage: $0 [--no-speech]" >&2; exit 2 ;;
esac

missing=()
for tool in node git cc g++ make cmake curl patch tar pkg-config wayland-scanner uv; do
    command -v "$tool" >/dev/null || missing+=("$tool")
done
for lib in wayland-client wayland-protocols xkbcommon libdrm gbm libpulse libpipewire-0.3 libavcodec tesseract; do
    ! command -v pkg-config >/dev/null || pkg-config --exists "$lib" || missing+=("$lib")
done
if (( ${#missing[@]} )); then
    echo "Install these first: ${missing[*]}. See local/BUILD.md." >&2
    exit 1
fi

step() { printf '\n== %s\n' "$*"; }

step "Electron"
[[ -f ../node_modules/electron/install.js ]] || { echo "Run npm ci in the main folder first." >&2; exit 1; }
node ../node_modules/electron/install.js
[[ -x ../node_modules/electron/dist/electron ]]

step "Python packages for reading text and tracking"
[[ -x benchmarks/venv/bin/python ]] || uv venv --python 3.13 benchmarks/venv
uv pip install --python benchmarks/venv/bin/python av==19.1.0 numpy==2.5.5 \
    opencv-python-headless==5.1.0.95 pillow==13.0.0 sherpa-onnx==2.0.4

step "wlrctl, the pointer"
if [[ ! -d wlrctl/protocol ]]; then
    git clone --no-checkout https://git.sr.ht/~brocellous/wlrctl wlrctl
    git -C wlrctl checkout --detach afe60da062ea315b92f2a9857e50b77e0b3a4b7e
fi
(
    cd wlrctl
    mkdir -p build
    for xml in protocol/*.xml; do
        name=$(basename "$xml" .xml)
        wayland-scanner private-code "$xml" "build/$name-protocol.c"
        wayland-scanner client-header "$xml" "build/$name-client-protocol.h"
    done
    # shellcheck disable=SC2046
    cc -std=c11 -O2 -fsigned-char -DMEMFD_CREATE '-DWLRCTL_VERSION="0.2.2"' -Iinclude -Ibuild \
        main.c ascii_raw_keymap.c keyboard.c pointer.c toplevel.c output.c util.c build/*-protocol.c \
        $(pkg-config --cflags --libs wayland-client xkbcommon) -lm -o build/wlrctl
)
if [[ -e ~/.local/bin/wlrctl ]]; then
    echo "Kept the wlrctl that is in ~/.local/bin."
else
    install -Dm755 wlrctl/build/wlrctl ~/.local/bin/wlrctl
fi

# The recorder comes before frame and see-point, which use a file from its archive.
for helper in recorder pointer quiet scroll frame keys see-point clear; do
    step "live/$helper"
    bash "live/$helper/build.sh"
done

if [[ $speech ]]; then
    step "speech"
    bash speech/build-fast.sh
    bash speech/install-parakeet.sh
fi

step "Done"
echo "Start it with: npm run local"
