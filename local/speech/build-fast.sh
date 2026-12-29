#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export TMPDIR=$PWD
# Pinned to Opensky scripts/whisper.js.
if [[ ! -f whisper/CMakeLists.txt ]]; then
  mkdir -p whisper
  curl -fsSL https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/96ec4d9823e9d0211944172da35f9f29134af990 | tar xz -C whisper --strip-components=1
fi
cmake -S whisper -B build -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=OFF -DGGML_NATIVE=ON -DGGML_VULKAN=OFF -DGGML_OPENMP=OFF -DBUILD_SHARED_LIBS=OFF -DCMAKE_POSITION_INDEPENDENT_CODE=ON
cmake --build build -j6 --target whisper
g++ -std=c++17 -O3 -fPIC -shared -Wl,-z,defs fast.cpp -Iwhisper/include -Iwhisper/ggml/include -Wl,--start-group build/src/libwhisper.a build/ggml/src/libggml*.a -Wl,--end-group -lpthread -ldl -o libspeech.so
