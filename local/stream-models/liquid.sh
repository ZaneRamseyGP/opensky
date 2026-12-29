#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/LFM3-Omni-2B-GGUF"
exec nice -n 5 "$HOME/.local/share/muse-glimmer/llama-b13520/llama-server" --offline --host 127.0.0.1 --port 18089 --alias lfm3-omni-2b --model LFM3-Omni-2B-Q4_K_M.gguf --mmproj mmproj-LFM3-Omni-2B-F16.gguf --parallel 1 -c 8192 -ngl 99 -fa on -t 6 --poll 0 --poll-batch 0 --cors-origins localhost --temp 0 --reasoning off
