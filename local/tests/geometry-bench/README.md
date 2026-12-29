# Reviewed green-square click without a measured provider call

This is the deterministic geometry variant of the target test. Run it only through the private display wrapper on a configured Opensky staging installation.

```bash
cd local/tests/geometry-bench
python3 -IB series.py
./run.sh 2 --shift-title
```

The optional `--shift-title` check changes the test window title during approval, while keeping the window’s address, geometry and target pixels unchanged. It must stop without delivering an event. The normal series does not include that negative control.

The series alternates 2× and 1× for five fresh sessions each and replaces this directory’s `measurements.jsonl`. To inspect recorded samples, use `python3 -IB series.py --summary`. For one session, use `./run.sh 2` or `./run.sh 1`. The wrapper creates a networkless Bubblewrap session with a headless Hyprland compositor. The nested compositor uses a GPU render node. Both Electron processes disable GPU acceleration. Model workers and user profiles are absent.

## What changed

- A single read-only warm-up still asks “What color is the square on the screen?” before timing. The stand-in accepts one image and no action schema, checks the green patch, and returns “I see a green square.” It provides no click coordinates. The 800 ms wait and subsequent refocus match the prior procedure.
- During “click the green square” the actual app must locate the target. The main-process fetch guard rejects any additional request, writes a `FETCH_DENIED` marker without request contents, and fails the trial even if the app recovers. Successful rows record `mode=geometry-no-fetch`, `warmRequests=1`, `providerRequests=0` and an empty `provider` list. A thinking status is optional.
- The independent green centroid check runs on the raw frame supplied for review. The benchmark never returns its coordinates to the app. Both the proposed point and the observed green center must lie within five logical pixels per axis of (134, 234) and each other. A separate Electron fixture must report a single trusted left mouse-down on the green square within the same tolerance of the center and proposal. The inert “Press me” button must remain untouched.

## What stayed fixed

The test retains the black 150 × 150 frameless fixture at (43, 157), its 28 × 28 green square, and the 1280 × 800 logical display at either 1280 × 800 or 2560 × 1600 physical resolution. The real Live dialog must show the exact command before “Run in Opensky”. The point dialog must show “Click here?”, a decoded preview, and enabled “Allow”. The harness rechecks the fixture and dialog before approval. The required 400 ms dwell remains included. The exact receipt is “Sent one click to the reviewed target. Check the app for the result.”

Timing begins immediately before the Enter input event. The primary endpoint is the external fixture’s page-title notification for mouse-down. The secondary endpoint is observation of the receipt in the visible Live answer following the final action notification. Dialog and answer polling uses an 8 ms interval. All times are milliseconds on a common monotonic clock.

- `wall` includes both scripted review waits.
- `excludingReviewWait` subtracts the observed waits from visible reviews to approval dispatch, retaining the mandatory 400 ms. Use this for the main comparison.
- `excludingAllVisibleReview` also subtracts the 400 ms. It describes a hypothetical timing only.
- `hitVsProposal` is the delivered position minus the reviewed position in logical pixels. The approval-to-hit interval is `mousedown.wall - pointVisible - pointWait`.

Compare with scripted baselines at each scale separately. The earlier test supplied a scripted model click from the model image. This variant measures the app’s built-in handling of one explicit color and shape. Hover also uses a scripted provider for this fixture, with different display and input frameworks and one approval. The receipt confirms dispatch. The independent fixture establishes delivery. These repeated trials cannot establish general recognition quality, reasoning speed, or product-wide parity.
