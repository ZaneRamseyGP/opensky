# Desktop English evaluation

This set tests whether a local desktop operator can identify a single supported request from everyday English and decline requests outside that scope.

## Provenance

An independent language model agent wrote these synthetic prompts on 2026-12-20 UTC from the supplied list of intents and exclusions. The agent did not inspect the implementation, prior examples, other test sets, or user content. No desktop commands in the prompts were executed. The prompts represent authored English, so the results cannot estimate how often people make these requests in practice.

The author wrote five prompts per topic. Each group has one short direct request, one conversational request, one indirect request or synonym, and two out-of-scope requests. A system random shuffle mixed all 95 prompts before IDs were assigned. The saved order is fixed. For reuse, keep this file intact and reserve it for evaluation after the classifier has been frozen.

## Integrity

The SHA-256 digest of the exact UTF-8 bytes of requests.json, including its final newline, is

    bd48c15f3de581927b2f4862314beb4c5859b5abf2246512a04d9b1844bcbb83

Run sha256sum requests.json in this directory to check the digest.

## Coverage

The JSON array contains 57 positive cases and 38 negative cases. Each of the 19 labels below occurs three times. Each topic also contributed two negatives, marked with JSON null. The topic of a negative is intentionally absent from the data.

| Label | Single supported request |
| --- | --- |
| volume | Read the current output level or mute state |
| brightness | Read the display brightness |
| battery | Read the laptop's remaining charge |
| workspace | Identify the active virtual desktop |
| disk | Read free storage space |
| memory | Read available RAM |
| gpu | Read graphics processor utilization |
| processes | Identify the largest CPU or RAM consumers |
| windows | List open windows |
| services | List failed system services |
| theme | Identify the current desktop theme |
| defaults | Identify current default applications |
| browser | Launch the default web browser |
| terminal | Launch a terminal |
| files | Launch the file manager |
| calculator | Launch the calculator |
| editor | Launch the default text editor |
| settings | Open system settings |
| chrome | Launch Google Chrome |

Negatives include requests for explanations, actions with extra steps, state changes, private destinations, conditional actions, and similar requests concerning a different app, device, or measurement. A request with an unsupported extra instruction is out of scope even when one part matches a label.

## Scoring

Use a classification-only harness with desktop actions disabled. Supply only the text of each record, independently, and collect one predicted label or an explicit abstention for each ID. Keep the answer key away from the classifier. Normalize an explicit abstention to JSON null. Missing results, errors, unknown labels and multiple predictions count as incorrect even on negatives.

- Overall accuracy is the number of exact matches divided by 95.
- Positive accuracy is the number of correct non-null labels divided by 57. Also report each label's correct count out of three.
- Negative rejection rate is the number of explicit abstentions on negatives divided by 38. Report how many negatives received an actionable prediction and how many returned invalid results separately.
- Balanced accuracy is the arithmetic mean of positive accuracy and negative rejection rate. It gives equal weight to the two groups.

The scores measure intent selection only. They do not establish successful execution, permission handling, or safety of the underlying actions.
