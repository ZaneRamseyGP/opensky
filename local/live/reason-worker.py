"""One local Qwen worker. Only the parent has access to its message pipes."""
from collections import OrderedDict
import copy
import json
import os
import queue
import sys
import threading

import mlx.core as mx
from mlx_lm import load, stream_generate
from mlx_lm.models.cache import make_prompt_cache

# Qwen's recurrent layers cannot rewind, so a used cache cannot be trimmed
# back. Keep pristine snapshots taken right after the fixed instructions.
PREFIXES = 8
SHORTEST = 24


class Cancelled(Exception):
    pass


def send(**fields):
    print(json.dumps(fields, ensure_ascii=True, separators=(",", ":")), flush=True)


def read_requests(inbox, pending):
    """Signal cancellation while the main thread is inside stream_generate."""
    try:
        for raw in sys.stdin.buffer:
            if len(raw) > 131072:
                break
            message = json.loads(raw)
            if "cancel" in message:
                flag = pending.get(message["cancel"])
                if flag is not None:
                    flag.set()
                continue
            key = message["id"]
            if type(key) is not int or key in pending or len(pending) >= 8:
                break
            flag = pending[key] = threading.Event()
            inbox.put((key, flag, message))
            del raw, message
    except (OSError, KeyError, ValueError, TypeError):
        pass
    # The parent has closed the pipe or sent a malformed frame. Do not
    # finish any outstanding work or retain a detached model on the GPU.
    os._exit(0)


def encode(tokenizer, rows):
    prompt = tokenizer.apply_chat_template(
        rows, tokenize=False, enable_thinking=False, add_generation_prompt=True
    )
    return tokenizer.encode(prompt, add_special_tokens=False)


class Prefixes:
    """Model state after a system message. Never holds a user message."""

    def __init__(self, model, tokenizer):
        self.model, self.tokenizer = model, tokenizer
        self.lengths = OrderedDict()
        self.saved = OrderedDict()

    def length(self, system):
        """Leading tokens that do not depend on the message that follows."""
        if system not in self.lengths:
            one, two = (
                encode(
                    self.tokenizer,
                    [{"role": "system", "content": system},
                     {"role": "user", "content": text}],
                )
                for text in ("Alpha", "9")
            )
            count = 0
            for a, b in zip(one, two):
                if a != b:
                    break
                count += 1
            self.lengths[system] = one[:count]
            while len(self.lengths) > PREFIXES:
                self.lengths.popitem(last=False)
        return self.lengths[system]

    def take(self, rows, tokens, check):
        """Return a private cache and the tokens it still has to read."""
        if rows[0]["role"] != "system":
            return None, tokens
        prefix = self.length(rows[0]["content"])
        size = len(prefix)
        # The first word can merge with the token before it. Verify the
        # actual request instead of assuming the boundary holds.
        if size < SHORTEST or size >= len(tokens) or tokens[:size] != prefix:
            return None, tokens
        key = tuple(prefix)
        if key not in self.saved:
            cache = make_prompt_cache(self.model)
            self.model(mx.array(prefix)[None], cache=cache)
            mx.eval([c.state for c in cache])
            check()
            self.saved[key] = cache
            while len(self.saved) > PREFIXES:
                self.saved.popitem(last=False)
        self.saved.move_to_end(key)
        return copy.deepcopy(self.saved[key]), tokens[size:]


def generate(model, tokenizer, prefixes, key, cancelled, request):
    def check(*_):
        if cancelled.is_set():
            raise Cancelled()

    check()
    rows = request["messages"]
    limit = request["limit"]
    if type(limit) is not int or not 1 <= limit <= 512:
        raise ValueError()
    if not isinstance(rows, list) or not 1 <= len(rows) <= 12:
        raise ValueError()
    if any(
        set(row) != {"role", "content"}
        or row["role"] not in {"system", "user", "assistant"}
        or not isinstance(row["content"], str)
        for row in rows
    ):
        raise ValueError()
    tokens = encode(tokenizer, rows)
    if not tokens or len(tokens) > 8192:
        raise ValueError()
    check()
    # Each request gets its own copy of the fixed instructions' state. User
    # text, observations and answers are never kept for a later request.
    cache, rest = prefixes.take(rows, tokens, check)
    for item in stream_generate(
        model, tokenizer, prompt=rest, prompt_cache=cache, max_tokens=limit, prefill_step_size=1024,
        prompt_progress_callback=check,
    ):
        check()
        if item.text:
            send(id=key, delta=item.text)
    send(
        id=key, done=True, prompt_tokens=len(tokens), cached_tokens=len(tokens) - len(rest),
        completion_tokens=item.generation_tokens,
    )


def run():
    inbox = queue.Queue()
    pending = {}
    threading.Thread(target=read_requests, args=(inbox, pending), daemon=True).start()
    model, tokenizer = load(sys.argv[1])
    prefixes = Prefixes(model, tokenizer)
    send(ready=True)
    while True:
        key, flag, request = inbox.get()
        try:
            generate(model, tokenizer, prefixes, key, flag, request)
        except Cancelled:
            send(id=key, cancelled=True)
        except (ValueError, KeyError, TypeError):
            send(id=key, error=True)
        except Exception:
            # Do not try to reuse a worker with an unknown device error.
            send(id=key, error=True)
            return
        finally:
            pending.pop(key, None)
            del request


if __name__ == "__main__":
    run()
