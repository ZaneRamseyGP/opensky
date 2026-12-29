# Everyday English requests

This independently written set contains 40 short typed requests for an offline desktop assistant. The 24 positive cases cover 19 intents. The 16 negative cases include related questions, negation, changes to system state, ambiguous wording, and combined requests.

Each entry in `cases.json` has a unique `id`, a user message in `text`, and an `expect` value. A string identifies the single intended proposal. A null value means the assistant should make none of the listed proposals. The SHA-256 digest in `SHA256SUMS` identifies this version of the case file.
