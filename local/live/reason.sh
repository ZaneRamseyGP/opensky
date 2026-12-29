#!/usr/bin/bash
set -eu
ulimit -c 0
[[ "$1" == --pipe || "$1" =~ ^[1-9][0-9]{3,4}$ ]] || exit 2
base="$HOME/.local/opt/omlx-fast"
source "$base/env.sh"
model="$HOME/.cache/huggingface/hub/models--mlx-community--Qwen3.6-35B-A3B-4bit/snapshots/38740b847e4cb78f352aba30aa41c76e08e6eb46"
test -r "$model/config.json"
export MLX_OMARCHY_SDPA_FLASH_STEEL=1 MLX_OMARCHY_SDPA_CAUSAL_FLASH=1 MLX_OMARCHY_PREFILL_ALIGN=0
export HF_HUB_OFFLINE=1 PYTHONNOUSERSITE=1
if [[ "$1" == --pipe ]]; then
    exec nice -n 6 uclampset -m 1024 /usr/lib/omarchy-mlx/venv/bin/python -BP "$(dirname "$0")/reason-worker.py" "$model"
fi
exec nice -n 6 uclampset -m 1024 /usr/lib/omarchy-mlx/venv/bin/python -P "$base/single.py" --model "$model" --host 127.0.0.1 --port "$1" --allowed-origins "http://127.0.0.1:$1" --chat-template-args '{"enable_thinking":false}' --prompt-cache-size 1 --prefill-step-size 128 --decode-concurrency 1 --prompt-concurrency 1 --max-tokens 500
