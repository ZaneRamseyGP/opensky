# Offline speech comparisons

Three eSpeak NG voices say the same 26 short English directions. The regular Voice segmenter sees the synthetic samples through an in-memory stream. No microphone is opened. Exact matches ignore punctuation and capitalization, but retain differences such as color and colour. These samples are a small diagnostic for the local desktop assistant and may differ substantially from human speech.

After installing the dependencies in [BUILD.md](../../BUILD.md) and preparing the synthetic speech tools, run these commands from the `local` folder.

```bash
cd tests/asr
mkdir -p models
ln -sfn "$PWD/../../speech/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8" models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
node phrases.cjs > synthetic.jsonl
../../benchmarks/venv/bin/python -B compare.py parakeet-v3 <synthetic.jsonl >parakeet-v3.ext.jsonl
../../benchmarks/venv/bin/python -B padding.py parakeet-v3 <synthetic.jsonl
../../benchmarks/venv/bin/python -B compare.py base.en <synthetic.jsonl >base.en.ext.jsonl
```

The 200 ms trailing silence variant corresponds to the installed Parakeet configuration. The raw comparison uses the unpadded segmented audio. For optional variants, place the matching files in models/. The Whisper Small and Q5_1 files came from ggerganov/whisper.cpp revision 5359861c739e955e79d9a303bcbc70fb988958b1. The int8 Parakeet v2 and v3 exports came from the sherpa-onnx asr-models release. The benchmark models and generated audio are excluded from the archive.
