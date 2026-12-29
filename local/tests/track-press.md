# Closed-loop GTK tracking benchmark

This isolated test measures a continuously tracked, preselected object from the compositor's presentation timestamp to the GTK left-button handler. It includes recognition, a foreground identity check, pointer movement and delivery. It excludes model reasoning, command interpretation, speech, approvals and physical display scan-out. Keep the result separate from reviewed desktop tasks and commercial product comparisons.

Run the offline preflight first. It compiles both helpers in a throwaway namespace and runs scoring and fixture tests. It starts no compositor, camera or input process.

```bash
bash tests/track-press.sh --check
```

Each of the following commands starts a fresh private Sway and runs for one timed minute. Add `--trials` after a seed for individual synthetic observations and press timestamps in the JSON output.

```bash
bash tests/track-press.sh --run 20261219
bash tests/track-press.sh --run 20261220
bash tests/track-press.sh --run 20261221
```

## Measurement

* A native GTK window paints one blue 50 × 50 square on a 16 × 16 board centered on a 1280 × 800 software output. Camera tracks the whole output. The initial 640,400 50 × 50 selection is fixed. Initialization and calibration happen before timing and receive no click credit.
* The renderer draws the next random cell with a seeded GLib generator, excluding immediate repeats. The controller receives no target coordinates or direction from the renderer. Equal seed values here and in the separate Python video benchmark produce different cell sequences.
* A successful GTK press draws the next target. There is one dispatch per presented target. An incorrect press leaves the current target up for the remainder of the run. A silent tracker can also stall, and the clock continues running. There is no retry hint, automatic skip or grid snapping.
* The one-minute budget starts at the first random target's `wp_presentation` timestamp. Only GTK handler timestamps strictly before the deadline count. All times are milliseconds on `CLOCK_MONOTONIC`. Capture can see a committed frame before presentation feedback arrives. Dispatch waits for that feedback, and `earlyObservations` counts callbacks that preceded the presentation timestamp. A discarded presentation or incompatible clock invalidates the run.
* Report all seeds. Use `hits` per minute and `budgetMsPerHit` to include stalls, together with `misses`, `noPressInBudget`, `unresolvedTailMs` and `latePresses`. A final target can be unresolved simply because the minute expired. `presentationToHitMs` gives conditional successful response latency. `hitIntervalsMs` includes the next draw and compositor delay and uses the start time for the first hit. Percentiles use nearest rank. With no hits, latency and budget per hit are null.

## Isolation

The wrapper uses Bubblewrap with private PID, network, runtime, home, display and temporary directories. It provides read-only software and fixture sources, no host display sockets, no physical input or GPU devices, and no writable host mounts. Only standard output and errors return to the caller. The existing benchmark virtual pointer is compiled into the private temporary directory. The controller checks the private compositor, single headless output, and unique focused full-screen GTK surface. Each dispatch checks the fixture's random title, PID, executable, position, dimensions and focus plus the private pointer's executable.

Sway supplies the focus check because this isolated seat has no keyboard. For each press, GTK checks that a mouse event was delivered directly to the mapped 1280 × 800 fixture window. An application-injected GTK event, an unexpected window or device, or a duplicate press invalidates the run. Never invoke inner helpers directly. Nothing in the live application calls this benchmark.
