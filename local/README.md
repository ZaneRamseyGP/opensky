# Opensky Local

A version of Opensky for Omarchy on Hyprland. You say or type what you want, and it does it: in the windows you have open, on any workspace, also in the background. There are no approval cards. You watch it, and you can stop it.

- **[Everything it can do](FEATURES.md)**, with example sentences, files and limits
- **[Installing it](BUILD.md)**

```bash
git clone https://github.com/ZaneRamseyGP/opensky.git
cd opensky
npm ci
npm run local:build
npm run local
```

Then type `cloud all on` in the bar once. Without that, Claude receives nothing and most work inside windows isn't possible. [What leaves your computer](FEATURES.md#what-leaves-your-computer) says what it receives.

**Know this before you start it:**

- **Asking is the approval**, also for sending, buying, deleting and signing in. It can misread a request or a window. Watch it, and press Escape to stop. If you'd rather approve each step, type `ask every step on`.
- It was made and tried on **one computer**: Apple M1 Max, Omarchy, Hyprland 0.57.2. It only builds for ARM64 Linux.
- It's a personal version, mostly written by a coding assistant (Claude Code), and **not supported by the original project**. Problems with it don't belong in the original's issue tracker.

## What is where

| Folder | What it holds |
| --- | --- |
| `main.js`, `ui.js`, `watch.js`, `live.html`, `live.css` | The Live panel and the start of the app, which loads `../app` |
| `live/` | All features. Each file says at its top what it does |
| `speech/`, `vision/` | The two services on this computer: speech to text, and finding a named button |
| `launcher/opensky` | Starts the services and the app, and ends them together |
| `tools/` | Menu entry, Hyprland window rules, `opensky-models` |
| `tests/` | Unit tests, and tests on a private Hyprland desktop |
| `build.sh`, `models.sh` | Build the helper programs, fetch the offline models |

The changes to the regular app are in `../app` itself. [FEATURES.md](FEATURES.md#what-changed-inside-the-regular-app) lists them.

## Tests

```bash
npm run local:test   # about 2,000 tests of the local version, in a closed box

# The original's tests, with the changes in app/. In a Hyprland session, 22 of them
# fail in the original too, so they get a terminal that doesn't mention Hyprland.
env -u HYPRLAND_INSTANCE_SIGNATURE -u WAYLAND_DISPLAY -u XDG_CURRENT_DESKTOP npm test
```

The closed box has no home folder, no desktop, no network and no sound. For tests with real windows on a private desktop, see [tests/hypr/README.md](tests/hypr/README.md). Never start the scripts inside `tests/hypr*` on your own desktop.

## Licence

MIT, like Opensky: [LICENSE](LICENSE) for this folder, [../LICENSE](../LICENSE) for the rest. The recorder keeps [its own](live/recorder/LICENSE). Models are downloaded separately and have their own terms, among them [NVIDIA Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (CC BY 4.0), [Liquid d1](https://huggingface.co/LiquidAI/d1-2B/blob/main/LICENSE) and [Liquid LFM3](https://huggingface.co/LiquidAI/LFM3-Omni-2B-GGUF/blob/main/LICENSE).
