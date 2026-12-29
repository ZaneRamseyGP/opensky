# Private Wayland stream benchmark

Run commands from this directory. Each invocation starts a disposable, software-rendered Sway compositor with a single 1280×800 virtual screen and records only HEADLESS-1 using wf-recorder. The wrapper refuses a live desktop. All timing uses Python time.monotonic_ns(). Use a new log filename per run.

```bash
./run.sh terminal-1.jsonl --cycles 2 >/dev/null
python3 report.py terminal-1.jsonl
```

Terminal mode changes a mock build status, including 150, 80 and 40 ms transient failures. A 4×4 pixel marker in the upper-left corner encodes the event ID for measuring frame arrival. Actual GTK redraws can vary from the scheduled intervals.

```bash
./run.sh targets-1.jsonl --target --cycles 10 --clicks ./targets-1.fifo --seed 42 --timeout 120 | python3 your_reader.py
python3 report.py targets-1.jsonl
```

Target mode paints a 110 px blue disk on white. Read complete RGB24 frames from stdin with sys.stdin.buffer.read(3072000). The harness creates the FIFO before the first frame or accepts an existing private FIFO. Write ASCII x y followed by a newline and flush. Coordinates are pixels from the upper left. The persistent virtual pointer moves and presses the left button on the private display. Only hits advance to another random position. The mode stops after the requested hit count or timeout. Keep draining stdout while processing to avoid measuring reader backpressure. Do not use the answer key in the events file to choose clicks.

The JSONL file records change when the GTK draw handler paints, frame when a complete raw frame arrives before forwarding, send on FIFO consumption, click on GTK button press and end on exit. A frame ID of zero denotes no recognized event. Display presentation time may differ from drawing time. Reported capture latency includes compositor scheduling, conversion and pipe transport to the harness. The hit rate measures actual clicked coordinates, independent of model identity. Inspect timeout status and unfinished targets alongside hit rate. Use a different seed for unseen locations.

Add `--attempts` to advance after every click, counting misses toward `--cycles`. Add `--seconds 60` to stop successfully 60 seconds after drawing the first event. The cycle limit can still finish earlier. Use a large cycle count for a time-based run and keep `--timeout` longer than the requested duration.

Add `--grid` to target mode for a 16×16 board with a 50×50 bright blue cell on dark gray. The board spans x from 240 through 1039 and y from 0 through 799. Each change record gives the pixel center and zero-based row and col. The target occupies the full 50-pixel cell, including its top and left edges. Consecutive targets always differ. This reproduces the grid task from the screenshot at a fixed scale for local comparisons.
