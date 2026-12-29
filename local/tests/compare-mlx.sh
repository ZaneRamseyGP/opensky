#!/usr/bin/bash
set -eu
ulimit -c 0
cd "$(dirname "$0")/.."
source "$HOME/.local/opt/omlx-fast/env.sh"
export MLX_OMARCHY_SDPA_FLASH_STEEL=1 MLX_OMARCHY_SDPA_CAUSAL_FLASH=1 MLX_OMARCHY_PREFILL_ALIGN=0
export HF_HUB_OFFLINE=1 PYTHONNOUSERSITE=1
exec nice -n 6 uclampset -m 1024 /usr/lib/omarchy-mlx/venv/bin/python -BP tests/compare-mlx.py
