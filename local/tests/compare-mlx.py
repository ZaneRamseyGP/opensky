"""Check the same fixed, artificial workload with MLX's direct generation API."""
import json
import os
from pathlib import Path
from time import perf_counter as now
import mlx.core as mx
from mlx_lm import load, stream_generate


def refused():
    return int(dict(line.split() for line in Path("/sys/class/drm/card0/device/gpu_memory").read_text().splitlines())["refused"])


def run(n, step, defer):
    os.environ["MLX_OMARCHY_DEFER_TOKENS"] = str(defer)
    messages = [{"role":"user", "content": "Design teal and charcoal palettes for a terminal application. "*n+"Give a numbered list of 35 design checks, at least 400 words."}]
    start = now()
    prompt = tokenizer.apply_chat_template(messages, tokenize=False, enable_thinking=False, add_generation_prompt=True)
    answer = ""
    first = None
    for r in stream_generate(model,tokenizer,prompt=prompt,max_tokens=192,prefill_step_size=step):
        if r.text and first is None:
            first = now()
        answer += r.text
    end = now()
    assert first and r.generation_tokens == 192
    print(json.dumps(dict(n=n,step=step,defer=defer,tokens=r.prompt_tokens,first=round(first-start,3),total=round(end-start,3),
                          tps=round((r.generation_tokens-1)/(end-first),2),peak_gb=round(mx.get_peak_memory()/1e9,2),
                          refusals=refused(),same=answer==seen.setdefault(n,answer),start=answer[:40])),flush=True)
    assert refused() == before


if __name__ == "__main__":
    before=refused()
    start=now()
    model,tokenizer=load(str(Path.home()/".cache/huggingface/hub/models--mlx-community--Qwen3.6-35B-A3B-4bit/snapshots/38740b847e4cb78f352aba30aa41c76e08e6eb46"))
    print("Load",round(now()-start,3),flush=True)
    seen={}
    for n,step,defer in [(1,128,0),(48,128,0),(48,1024,0),(48,1024,4),(48,1024,8),(48,1024,0),(49,1024,0),(50,1024,0),(1,1024,0)]:
        run(n,step,defer)
