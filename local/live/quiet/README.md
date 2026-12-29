# One-shot Wayland idle check

From the Opensky Local root, build for the local architecture with a C11 compiler, a POSIX shell, pkg-config, libwayland-client development headers, wayland-scanner and the wayland-protocols data files. The protocols package must include `staging/ext-idle-notify/ext-idle-notify-v1.xml`. No system installation or elevated privileges are needed to build. The scanner generates protocol bindings in a temporary directory, removed on exit.

```sh
./live/quiet/build.sh
# Alternatively select a different compiler
CC=clang ./live/quiet/build.sh
```

The output is `live/quiet/quiet`. Rebuild when moving to another OS image or CPU architecture. The default build uses the system Wayland library and pkg-config paths.

```js
const { available, waitQuiet } = require("./live/quiet");
if (!(await waitQuiet(240, signal))) return;
signal.throwIfAborted();
```

`available()` checks the local executable only. Use `waitQuiet(ms = 240, signal)` just before a reviewed interaction. The helper subscribes to one idle notification on the sole seat. Version 2 tracks input activity independently of idle inhibitors. Version 1 can time out while an inhibitor is active. No keyboard or pointer object is created. No input data is recorded. Each call starts a fresh interval and closes the observer on completion or cancellation.

A true result means the compositor reported inactivity for the requested interval. Activity may resume immediately afterward. Recheck cancellation, approval and target focus before acting. A false result includes continued activity, cancellation, missing protocol, ambiguous seats, display errors and invalid durations. The overall deadline is about 1.4 seconds, including setup. Choose a positive integer duration comfortably below that limit.

For a reviewed click on a regular Chrome page, `observeQuiet(180, signal)` allows the initial 180 ms idle interval to overlap the fresh page inspection. The helper remains subscribed until the first idle event and a one-byte request from the caller. Call `finish()` only after the fresh page, window and target pass validation. A compositor roundtrip processes intervening events. Any resumption after idle invalidates that observation permanently. The caller still checks the foreground, overlays, pointer and page again after hovering. Always await `close()` in a finally block, even when the page has changed.

An older helper without the version marker returns no observer, so the browser uses the original sequential idle check. Once an observation starts, a failed or uncertain result pauses the click. There is no second attempt. Other inputs keep their original idle checks.

## Isolated checks

Run the integration tests only in the supplied nested Hyprland harness. They skip outside its private filesystem and display namespace. The tests simulate movement on the nested compositor and never read pointer coordinates or key events.

```sh
tests/hypr/run.sh node --test tests/quiet.test.js
```
