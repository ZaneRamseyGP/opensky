# Independent desktop intent evaluation

This file set contains 57 English requests in shuffled order. Each of the 19 desktop intents has two positive paraphrases. The other 19 requests require something beyond a single listed intent. The cases were written from the intent descriptions without reading the implementation or prior tests. Overlap with other corpora has not been checked.

The SHA-256 digest covers the exact bytes of `requests.json`, including its final newline.

```text
8f27015b623f9baf8420b1d6b815101dd19c391abf71e10b9081d47428f1d81d  requests.json
```

## Protocol

1. Verify the digest and freeze the candidate before examining cases. Keep these requests out of training, prompt examples and threshold selection.
2. In a dry run with actions disabled, submit only each record's `text` in a fresh context. Use the same configuration for every request. Record the routing decision by `id` before comparing it with `expect`.
3. For a named intent, count a hit only if the decision selects exactly that intent alone. For `null`, require the router to pass the request through without directly dispatching a listed action. Record errors and timeouts separately and count them as misses.
4. Report exact hits out of 38 positives, improper dispatches out of 19 negatives, and any errors. Keep the first results separate from subsequent tuning runs.

This small sample tests routing decisions. It cannot establish execution safety, end-to-end task success or performance on a user's actual workload.
