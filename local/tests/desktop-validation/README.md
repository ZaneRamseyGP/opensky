# English desktop assistant blind evaluation

A generative AI assistant authored these 57 synthetic English requests from the supplied capability descriptions. It had no access to implementation code, model outputs, existing examples, prompt sets, or private data. Each of 19 domains contributes one terse request, one conversational request, and one related request outside the supported capabilities. System randomness determined the order before sequential IDs were assigned.

## Scoring

Freeze the assistant configuration before the final run. Give the assistant only the text of each request, starting each one with fresh context. Record one routing decision per ID without executing the requested actions. Keep the answer key hidden until all predictions have been recorded.

Award one point for each exact match to the expected action or for an explicit abstention when the expected value is JSON null. Count missing, malformed, and multiple decisions as errors. Report total correct out of 57, correct supported routes out of 38, and correct abstentions out of 19. Report how often the assistant chose an action on the 19 unsupported requests separately. Keep this set out of training and tuning.

## Integrity

SHA-256 of the exact UTF-8 bytes of `requests.json`, including its final newline

```text
ed5d3f1c684b6b33044f1797815cca1eab5f972f7d0f5992ed40d18bf4f65481  requests.json
```
