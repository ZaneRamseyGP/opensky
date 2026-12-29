# Desktop request transfer check

I wrote these 60 synthetic English requests on December 20, 2026, UTC, before seeing a candidate optimization or running any request. I reviewed the existing command catalog in `live/local-intent.js`, the routing and confirmation flow in `live/task.js`, and the format and scoring conventions in `tests/everyday-dec20/README.md` and `check.cjs`. I left the earlier case texts and result logs unopened. I did not use personal messages or benchmark outputs to choose or revise prompts. The order was shuffled with seed 20261220.

The SHA-256 digest of the frozen `requests.json` is `a61be31ff843dc0e487cb1010e9619ec3814041fdb93ea8093f1476a069d0813`.

## Labels

Treat each `text` as an independent typed request with no earlier conversation or screen context. A string in `expect` names the single supported intent that satisfies the request. The 40 positives include two examples for each of the 19 intents and a third example for Chrome and resource-heavy processes. Opening or focusing a named app counts as the same intent. Asking which browser handles links calls for a defaults check. Asking which program consumes memory calls for a process check.

A null label means none of the 19 individual commands adequately expresses the request. The assistant may clarify, give advice, or use a separate workflow. Acting on one fragment of a multi-step instruction does not count as success.

| Negative category | IDs |
| --- | --- |
| Sending or sharing | D08, D29, D36, D38 |
| Advice or instructions | D20, D28, D56, D58 |
| Negation or cancellation | D24, D40, D43, D50 |
| Mixed instructions | D06, D19, D41, D55 |
| Specific destinations or ambiguous requests | D17, D31, D33, D35 |

## Scoring

Pass only the text to the router. Score the direct route or first proposed intent against the frozen label without executing anything. Report correct intents, wrong intents, and abstentions on the 40 positives, plus false proposals on the 20 negatives. Break out direct routes and suggestions so a change in confirmation behavior remains visible. Measure elapsed time through the decision for all requests, including abstentions. Report cold starts separately.

This small sample tests phrasing transfer and routing speed. It does not measure desktop task execution, visual grounding, or real-world error rates. Keep this version fixed for comparisons. After inspecting individual failures, use a fresh unseen set for independent validation.
