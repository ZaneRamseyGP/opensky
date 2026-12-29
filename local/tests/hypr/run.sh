#!/usr/bin/env bash
# Boot only the isolated profile. Keep the command inside the namespace.
set -euo pipefail
cd "$(dirname "$0")"
here=$PWD
app=$(realpath ../..)
upstream=$(realpath "$app/..")
python=$(dirname "$(dirname "$(readlink -f "$app/benchmarks/venv/bin/python")")")
extra=()
if [[ ${OPENSKY_LAB_DECISION:-0} == 1 ]]; then
 if [[ ${OPENSKY_LAB_SEMANTIC:-0} == 1 ]]; then
  extra+=(--ro-bind "$app/decision-models/all-MiniLM-L6-v2-Q8_0.gguf" /opt/opensky/local/decision-models/all-MiniLM-L6-v2-Q8_0.gguf)
 fi
 extra+=(--ro-bind "$app/decision-models/d1-2B-Q8_0.gguf" /opt/opensky/local/decision-models/d1-2B-Q8_0.gguf)
 if [[ ${OPENSKY_LAB_MODELS:-0} != 1 ]]; then
  extra+=(--ro-bind "$HOME/.local/share/muse-glimmer/llama-b13520" /opt/llama-b13520)
 fi
fi
if [[ ${OPENSKY_LAB_CHROME:-0} == 1 ]]; then
 extra+=(--ro-bind /opt/google/chrome /opt/google/chrome)
fi
if [[ ${OPENSKY_LAB_REASON:-0} == 1 ]];then
 base="$HOME/.local/opt/omlx-fast"
 cache=".cache/huggingface/hub/models--mlx-community--Qwen3.6-35B-A3B-4bit"
 snapshot="$cache/snapshots/38740b847e4cb78f352aba30aa41c76e08e6eb46"
 for part in env.sh runtime lm-env/lib/python3.14/site-packages;do
  extra+=(--ro-bind "$base/$part" "/opt/omlx-fast/$part")
 done
 extra+=(--ro-bind "$HOME/$snapshot" "/sandbox/$snapshot"
         --ro-bind "$HOME/$cache/blobs" "/sandbox/$cache/blobs")
fi
for f in "$app"/*.js "$app"/*.html "$app"/*.css "$app"/package.json "$app"/*.cjs; do
  extra+=(--ro-bind "$f" "/opt/opensky/local/${f##*/}")
done
for f in app assets bin node_modules package.json; do
  extra+=(--ro-bind "$upstream/$f" "/opt/opensky/$f")
done
if [[ ${OPENSKY_LAB_VOICE:-0} == 1 ]];then
 extra+=(--ro-bind "$app/benchmarks/speech-test/usr" /opt/opensky/local/benchmarks/speech-test/usr)
fi
if [[ ${OPENSKY_LAB_MODELS:-0} == 1 ]];then
 extra+=(--ro-bind "$app/launcher" /opt/opensky/local/launcher --symlink /opt/opensky/local/launcher/opensky /tools/opensky
         --ro-bind-try "$HOME/.local/share/muse-glimmer/llama-b13520" /opt/llama-b13520
         --ro-bind-try "$HOME/.local/share/voxtype/models/ggml-base.en.bin" /opt/base.en.bin
         --ro-bind "$app/vision" /opt/opensky/local/vision
         --ro-bind-try "$app/stream-models/LFM3-Omni-2B-GGUF" /opt/opensky/local/stream-models/LFM3-Omni-2B-GGUF)
 if [[ -d "$app/speech/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8" ]];then
    extra+=(--ro-bind "$app/speech/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8" /opt/opensky/local/speech/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8)
 fi
 for f in server.py serve server-fast.py libspeech.so;do
    extra+=(--ro-bind "$app/speech/$f" "/opt/opensky/local/speech/$f")
 done
fi
exec bwrap --unshare-all --die-with-parent --new-session --clearenv --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib /lib64 \
 --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /sandbox --dir /etc --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/ld.so.cache /etc/ld.so.cache \
 --ro-bind "$here" /check --ro-bind "$app/live" /opt/opensky/local/live --ro-bind "$app/tests" /opt/opensky/local/tests \
 --ro-bind "$python" /py --ro-bind "$app/benchmarks/venv/lib" /opt/opensky/local/benchmarks/venv/lib --dir /opt/opensky/local/benchmarks/venv/bin \
 --dev-bind /dev/dri/renderD128 /dev/dri/renderD128 --ro-bind /sys /sys \
 --ro-bind "$upstream/node_modules/electron/dist" /electron --ro-bind "$HOME/.local/bin/wlrctl" /tools/wlrctl "${extra[@]}" \
 --setenv PATH /tools:/usr/bin:/check/local/usr/bin --setenv LD_LIBRARY_PATH /check/local/usr/lib:/check/local/usr/lib/weston \
 --setenv HOME /sandbox --setenv USER private --setenv LOGNAME private --setenv SHELL /bin/bash --setenv LANG C.UTF-8 \
 --setenv XDG_RUNTIME_DIR /run/w --setenv GDK_SCALE 2 --setenv GIO_USE_VFS local --setenv NO_AT_BRIDGE 1 --setenv XDG_SESSION_TYPE wayland --setenv AQ_DRM_DEVICES /dev/null \
 --setenv HYPRLAND_NO_SD_VARS 1 --setenv HYPRLAND_NO_SD_TARGET 1 --setenv HYPRLAND_NO_SD_NOTIFY 1 --setenv HYPRLAND_NO_CRASHREPORTER 1 \
 --chdir /sandbox /usr/bin/bash /check/inner.sh "$@" </dev/null
