# Ordinary English desktop requests

## Provenance

An independent agent wrote these synthetic English requests from the supplied capability descriptions on 2026-12-20 UTC. The author did not consult application code, model outputs, existing evaluation examples, private data, or external sources during authoring. All labels were assigned before evaluation. The author checked for duplicates, shuffled the full set with the operating system's random source, and assigned sequential IDs after shuffling.

The fixed set contains 114 requests across 19 domains. Each domain contributes four supported requests and two requests that require abstention. The totals are 76 supported and 38 out of scope.

## Integrity

The SHA-256 digest of the exact UTF-8 bytes of requests.json, including the final newline, is

    e89bfd8062e610ac77e2743efa2f1e4df9463c9c6d815b7efd1612a3e609097d

## Scoring

Evaluate each request once in a fresh context. Supply only the text to the system under test. Keep IDs for matching predictions to records and keep expected values private until scoring. Record one predicted label or an explicit abstention for each ID.

A prediction earns one point when it exactly matches the expected label. For a JSON null expectation, only an explicit abstention earns the point. Missing, invalid, duplicate, or errored predictions earn zero. Report the number correct and percentage overall out of 114, on supported requests out of 76, and on abstentions out of 38. For diagnostics, report correct supported predictions out of four per label. Keep all denominators fixed.
