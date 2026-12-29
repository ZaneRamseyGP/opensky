# Offline browser task checks

Run one command at a time from the installed source root. The [private Hyprland dependencies](../hypr/README.md), Chrome, the CPU decision model and the Qwen MLX worker must be available. No network, saved profiles, physical input devices or hosted model calls are needed.

```sh
bash tests/site-bench/mixed.sh stock first
bash tests/site-bench/mixed.sh stock holdout
bash tests/site-bench/mixed.sh stock blind
bash tests/site-bench/mixed.sh stock challenge
bash tests/site-bench/mixed.sh stock independent
bash tests/site-bench/mixed.sh stock transfer
bash tests/site-bench/mixed.sh paths first
bash tests/site-bench/mixed.sh assisted blind
bash tests/site-bench/steering.sh
```

The first four groups contain 60 development cases. The 24 cases in `independent` and later 20 cases in `transfer` were each kept separate through their first run. Any replay after tuning counts as regression coverage. Run `sha256sum -c fixtures.sha256` from this folder to verify all frozen cases and the original methodology. Its reference to `SHA256SUMS` describes the initial submission. The harness calls the real task interpreter, isolated Chrome, accessibility service and local models. The page accepts trusted input only. The driver authorizes an offered click only if the proposed link matches the expected answer path. It never tells the model the right answer or corrects a mistake. Wrong proposals count as failures. The driver checks the resulting browser state, one exact visible sentence, or a clear pause if the requested fact is missing.

Timing adds task routing and handling calls. It excludes launching the fixture, human review time, outside assertions and renderer overhead. Cold starts of the models during the task count. These are scripted local pages, so results say nothing about page downloads, sign-in, live sites or other tasks. A group returns a nonzero exit code if any case fails.

The `paths` group trains on 12 examples and repeats them with reversed menus and changed facts. It alternates whether temporary path hints can be used on the two repeats. The `assisted` check simulates a person choosing a withheld link on an offline fixture, then pressing Continue. Its score is separate from ordinary completion.

`steering.sh` uses a private Chrome profile and simulated model responses. It deliberately chooses an unhelpful menu entry. One run checks a correction before a click. The other checks a manual Back after a dead end, interrupts the new choices and injects a spoken “continue” transcript before picking a new link. Both require a fresh review and verify trusted input and the original answer. The app is forbidden from pressing Back in this exercise. This checks interaction behavior and does not measure model accuracy.
