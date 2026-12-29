#!/usr/bin/bash
# Install only the reviewed local speech model. Do not replace an existing copy.
# The files come from one revision, because the archive on GitHub is replaced from time to time.
set -euo pipefail
cd -- "$(dirname -- "$0")"
name=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
from=https://huggingface.co/csukuangfj/$name/resolve/47ae16ffe8296c615b38407145d645adf5f9e8c0
mkdir -p models
if [[ -d "models/$name" ]];then
  (cd "models/$name" && sha256sum -c ../../parakeet.sha256)
  exit 0
fi
work=$(mktemp -d "$PWD/models/prepare.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/$name"
for file in README.md tokens.txt joiner.int8.onnx decoder.int8.onnx encoder.int8.onnx; do
  curl -fLsS --connect-timeout 12 --max-time 1800 --retry 2 "$from/$file" -o "$work/$name/$file"
done
(cd "$work/$name" && sha256sum -c ../../../parakeet.sha256)
mv -T --no-clobber "$work/$name" "models/$name"
(cd "models/$name" && sha256sum -c ../../parakeet.sha256)
