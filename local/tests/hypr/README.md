# Private Hyprland checks

Run from the `local` folder. Use the wrapper for every command. Do not launch the mock scripts outside it.

```bash
timeout 20 tests/hypr/run.sh
timeout 20 tests/hypr/run.sh /usr/bin/python -B /check/absolute.py
timeout 20 tests/hypr/run.sh /electron/electron --disable-gpu --ozone-platform=x11 --user-data-dir=/sandbox/el /check/inactive.cjs
```

The first checks floating panel placement, then uses a one-pixel virtual motion and return before each mock click. The second runs actual local OCR over an inert GTK window and checks logical pointer coordinates. The third runs the absolute motion helper against an initially inactive Electron X11 window. The zero.cjs variant is a negative control for an ineffective zero-distance wlrctl movement.

For custom integration runs replace /check/inactive.cjs with your test under tests/. The working directory is /opt/opensky/local. Mounts include live, tests, app scripts, benchmarks/venv, /opt/opensky app dependencies and wlrctl. Use /usr/bin/python -B /check/target.py to spawn the inert GTK window. Write temporary files under /sandbox or /tmp and emit results to stdout.

The private bubblewrap namespace isolates network, processes, home, session sockets and devices. It shares the offscreen GPU render node and read-only application assets. No real display controllers, input nodes, user profiles, Omarchy shell or reserved desktop bar are mounted. Weston runs headless with a fake seat. The system Hyprland is nested at 3456×2234 with 2× scaling. A startup warning is dismissed before test windows appear so it cannot disappear mid-review. Private processes end when the foreground command exits.

The model fixtures opt in with OPENSKY_LAB_MODELS=1. They can read the offline models and run inference on isolated loopback. Use each wrapper on its own to get meaningful timing and avoid GPU contention.

The app tests run against the actual Electron interface in a disposable home. The Chrome fixtures mount the installed ARM64 browser with a fresh profile. The speech fixture supplies a synthetic utterance. `hypr-reasoning.sh` mounts only the MLX runtime, its import settings and the Qwen3.6 weights for text reasoning. It uses a simulated subscription response with a real local worker. The isolated controller has no access to account data and cannot call the real Codex service.

~~~bash
bash tests/hypr-ui.sh
OPENSKY_NATIVE_TASK=yes bash tests/hypr-native.sh
OPENSKY_NATIVE_TASK=yes OPENSKY_NATIVE_GTK=4 bash tests/hypr-native.sh
OPENSKY_UI_NATIVE=yes bash tests/hypr-live-browser.sh
bash tests/hypr-scan.sh
bash tests/hypr-video.sh
bash tests/hypr-desktop.sh
OPENSKY_LAB_DISPLAY=1 bash tests/hypr-video.sh
bash tests/hypr-voice.sh
bash tests/hypr-terminal.sh
bash tests/hypr-frame.sh
bash tests/hypr-profile.sh
bash tests/hypr-model.sh
bash tests/hypr-apps.sh
bash tests/hypr-apps.sh --corner
bash tests/hypr-planner.sh --meaning
bash tests/hypr-chrome.sh
OPENSKY_PANEL_CHROME=1 bash tests/hypr-chrome.sh
bash tests/hypr-speak-chrome.sh
bash tests/hypr-reasoning.sh
OPENSKY_LAB_MODELS=1 timeout 72 tests/hypr/run.sh /usr/bin/python -B /check/launch.py
~~~

Local dependencies are ARM Weston 15.0.1-3, colord 1.4.8-2 and libgusb 0.4.9-2 extracted from checksum-verified Arch packages. The private Aquamarine build uses upstream v0.16.0 with src/backend/Wayland.cpp binding wl_seat 7, xdg_wm_base 5 and wl_compositor 5 to match Weston. Only the nested Hyprland process uses that private library. Rebuild it with CMake and hyprwayland-scanner after ABI changes. Rebuild the absolute motion helper with live/pointer/build.sh on the host.
