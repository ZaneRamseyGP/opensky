# Local vision lifecycle checks

Run these checks from this directory. If a staged `serve` and `vision_host.py` pair is present here, the checks use it. Otherwise they use the pair from `../../vision`. The installation needs the local model, projector, and llama.cpp b13520. The Electron checks use the upstream app and its installed Electron and ws dependencies.

`./run` uses a new Bubblewrap namespace, a private loopback interface, a temporary empty home, read-only model files, and synthetic two-colour PNGs. No desktop display, personal files, desktop controls, or live service sockets are shared. Only the explicit GPU test modes expose the render device. All model files and executables are local.

| Command | Scope |
| --- | --- |
| `./run mock` | Fake worker, short idle interval, concurrent requests, recovery, idle reset, shutdown during activity, and the app's existing synthetic test using Electron in Node mode |
| `./run host-cpu` | Real model without a render device, production launcher, full 90-second idle interval |
| `./run host-cpu 3 runtime` | CPU integration and the app's strict synthetic test in Electron Node mode with the same intent preload used by the main process |
| `./run host-gpu 3 synthetic` | Real GPU model with a three-second test interval, then the app's existing synthetic test with fake action callbacks |
| `./run gpu 3` | Original worker settings with native idle sleep enabled |
| `./run cpu 3` | Explicit CPU settings without a render device |
| `./run cpu_visible 3` | Explicit CPU settings with the GPU visible |

The host tests check HTTP readiness, model discovery, invalid request rejection, first and repeated identical image requests, worker exit, wake on a Watch-style request, and shutdown. Shortened intervals are injected only in the test process. The installed Python entry point uses 90 seconds. Electron requests use main-process fetch. The host rejects requests carrying Origin, Referer, Sec-Fetch-Site, or Sec-Fetch-Dest. No browser page receives access to the model. The two PNG fixtures are generated inside the sandbox from the dimensions and colours in `integration.py`.

The direct worker benchmark uses an identical image and prompt twice, so the warm number includes the benefit of prompt caching. The per-process DRM counter measures memory resident for the worker. The system-wide counter can include unrelated display or GPU activity. RSS on this machine can overlap GPU memory and should not be added to it.
