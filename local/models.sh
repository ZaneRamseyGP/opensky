#!/usr/bin/env bash
# Fetches the models for working without internet, about 3.9 GB, and checks each file.
# What is there already is kept. Opensky Local runs without them too: see BUILD.md.
set -euo pipefail
cd -- "$(dirname -- "$0")"
[[ $(uname -m) == aarch64 ]] || { echo "These files are for ARM64." >&2; exit 1; }
runtime=$HOME/.local/share/muse-glimmer/llama-b13520
hf=https://huggingface.co

# fetch ADDRESS SHA256 FILE
fetch() {
    if [[ -e $3 ]]; then
        echo "$2  $3" | sha256sum -c -
        return
    fi
    mkdir -p "$(dirname "$3")"
    curl -fL --connect-timeout 12 --retry 2 -C - -o "$3.part" "$1"
    echo "$2  $3.part" | sha256sum -c - || { rm -f "$3.part"; exit 1; }
    mv -T "$3.part" "$3"
}

if [[ ! -x $runtime/llama-server ]]; then
    work=$(mktemp -d "$PWD/llama.XXXXXX")
    trap 'rm -rf -- "$work"' EXIT
    fetch https://github.com/ggml-org/llama.cpp/releases/download/b13520/llama-b13520-bin-ubuntu-vulkan-arm64.tar.gz \
        a89de30914300609e067bc68f34eb4dd4962b0446f70bb212c1ea1fc78780f7a "$work/llama.tar.gz"
    mkdir "$work/out"
    tar -xzf "$work/llama.tar.gz" -C "$work/out"
    server=$(find "$work/out" -name llama-server -type f)
    [[ -n $server ]]
    mkdir -p "$(dirname "$runtime")"
    mv -T "$(dirname "$server")" "$runtime"
fi
fetch $hf/unsloth/Qwen3-VL-2B-Instruct-GGUF/resolve/8dcb98e52a1d1d02dce9249e5ab15bae8121c666/Qwen3-VL-2B-Instruct-Q4_K_M.gguf \
    858fcf2a39dc73b26dd86592cb0a5f949b59d1edb365d1dea98e46b02e955e56 vision/Qwen3-VL-2B-Instruct-Q4_K_M.gguf
fetch $hf/unsloth/Qwen3-VL-2B-Instruct-GGUF/resolve/8dcb98e52a1d1d02dce9249e5ab15bae8121c666/mmproj-F16.gguf \
    cd5a851d3928697fa1bd76d459d2cc409b6cf40c9d9682b2f5c8e7c6a9f9630f vision/mmproj-F16.gguf
fetch $hf/second-state/All-MiniLM-L6-v2-Embedding-GGUF/resolve/544f204f2eaa2d71361ffc74d6df7170285b286a/all-MiniLM-L6-v2-Q8_0.gguf \
    263215c3cadd6e16740741a7624ab4cbb6c8e777688bd5331ecfbf5681c2f8ed decision-models/all-MiniLM-L6-v2-Q8_0.gguf
fetch $hf/LiquidAI/d1-2B-GGUF/resolve/929bede74eacc1f46df9785207e979717818c639/d1-2B-Q8_0.gguf \
    21ae6d9eb6cbb9f5817786b95f3b08f9ea307abef91acc7726ce852c4d7fa687 decision-models/d1-2B-Q8_0.gguf
echo "Everything is there. Quit Opensky Local and start it again to use it."
