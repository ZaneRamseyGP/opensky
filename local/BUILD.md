# Installing Opensky Local

For ARM64 Linux with Omarchy and Hyprland, such as an Apple Silicon Mac. Everything stays in the folder you clone, except three things: `wlrctl` in `~/.local/bin`, your settings in `~/.local/share/opensky-local`, and llama.cpp if you fetch the offline models.

## 1. What you need

Node 22.13 or later with npm, and these packages. The graphics driver (Mesa) is already part of Omarchy.

```bash
sudo pacman -S --needed git base-devel cmake curl uv \
    wayland wayland-protocols libxkbcommon libdrm libpulse libpipewire ffmpeg \
    tesseract tesseract-data-eng python python-gobject at-spi2-core \
    wtype wl-clipboard slurp grim brightnessctl libnotify bubblewrap desktop-file-utils
```

For work in windows: [Claude Code](https://code.claude.com/docs) (the `claude` program), signed in. For OpenAI as its backup and for advice: the `codex` program, signed in with ChatGPT. No API key is needed.

## 2. Build and start

```bash
git clone https://github.com/ZaneRamseyGP/opensky.git
cd opensky
npm ci
npm run local:build
npm run local
```

`npm run local:build` fetches Electron, compiles the helper programs and fetches the speech model, about 700 MB. It can be run again. `local/build.sh --no-speech` leaves speech out, and you type instead.

Opensky Local keeps using this folder, so leave it where it is. To start it from anywhere, link the launcher. Don't copy it: it finds its folder through the link.

```bash
mkdir -p ~/.local/bin
ln -s "$PWD/local/launcher/opensky" ~/.local/bin/opensky
ln -s "$PWD/local/tools/opensky-models" ~/.local/bin/opensky-models
```

Then type `cloud all on` in the bar, once. [What that allows](FEATURES.md#what-leaves-your-computer).

| Command | What it does |
| --- | --- |
| `opensky` | Shows the bar |
| `opensky --corner` | Starts as a small round button |
| `opensky --live` | With the larger panel |
| `opensky --stop` | Hides it |
| `opensky --quit` | Ends it and the local models |

## 3. Let it read web pages

Chrome only says what is on a page if you ask it to. Without this, Opensky needs pictures more often and can't find tabs by name.

```bash
gsettings set org.gnome.desktop.interface toolkit-accessibility true
```

Add the line `--force-renderer-accessibility` to `~/.config/chrome-flags.conf`, keep the other lines, and quit and reopen Chrome.

## 4. Look, key and menu

**Window rules.** `tools/opensky.lua` keeps the bar floating, readable and without a frame. Copy it to `~/.config/hypr/opensky.lua`, add `require("hypr.opensky")` at the end of `~/.config/hypr/hyprland.lua`, and check with `hyprctl configerrors`.

**A key.** In the same file, for example:

```lua
o.bind("CTRL + SHIFT + SPACE", "Opensky", os.getenv("HOME") .. "/.local/bin/opensky")
```

**A menu entry.** From the root of the repository:

```bash
sed -e "s|@HOME@|$HOME|g" -e "s|@REPO@|$PWD|g" local/tools/opensky.desktop.in \
    > ~/.local/share/applications/opensky.desktop
desktop-file-validate ~/.local/share/applications/opensky.desktop
```

## 5. Models for working offline (optional)

Without them, everything that needs no AI still works offline: windows, workspaces, apps, files, players and system settings.

```bash
npm run local:models   # about 3.9 GB, each file is checked
```

| Model | For | Runs on |
| --- | --- | --- |
| Qwen3-VL 2B | Finding a button you name, without internet | Graphics, ends after 90 idle seconds |
| MiniLM, Liquid d1 | Matching a phrase to a known command | Processor |

Two larger ones are set up by hand:

- **Qwen3.6 35B** for answers in local-only mode. Needs [Omarchy MLX](https://github.com/joshuaswarren/omarchy-mlx), the [4-bit weights](https://huggingface.co/mlx-community/Qwen3.6-35B-A3B-4bit/tree/38740b847e4cb78f352aba30aa41c76e08e6eb46), 24 GB of free memory, and `~/.local/opt/omlx-fast/env.sh`, which sets `VK_DRIVER_FILES`, `PYTHONPATH`, `MLX_DISABLE_COMPILE=1` and `MLX_OMARCHY_DEFER_TOKENS=0` for your installation. `live/reason.sh` shows how it's used.
- **Liquid LFM3** for **Video** in the Live panel. Put `LFM3-Omni-2B-Q4_K_M.gguf` and `mmproj-LFM3-Omni-2B-F16.gguf` from [LiquidAI/LFM3-Omni-2B-GGUF](https://huggingface.co/LiquidAI/LFM3-Omni-2B-GGUF/tree/d508b88f08a5b4286f2d2805a6a8d69a0ff44c72) in `stream-models/LFM3-Omni-2B-GGUF/`.

If Parakeet isn't there, speech uses Whisper with `~/.local/share/voxtype/models/ggml-base.en.bin`.

## Other models for advice

`opensky-models` adds further ones for typed questions: Codex models, local servers, HTTPS addresses, or Anthropic with a key. Run it without arguments to see how. `opensky-models key ID` puts a key into the Linux keyring. **Models** in the Live panel chooses one and sets a daily limit.

## Together with another Opensky

- **The regular app** (`npm start`) has its own settings.
- **An older copy of Opensky Local** shares `~/.local/share/opensky-local` with this one. Only one of them runs at a time. Quit the other one first with `opensky --quit`.

## If something doesn't work

| What you see | What to do |
| --- | --- |
| `Local port 8086 is busy` or `8178` | Another program uses it. Close that one |
| Voice doesn't start | Run `local/build.sh` again without `--no-speech` |
| “I can't find the claude command” | Install Claude Code, sign in, and start Opensky Local again |
| The bar has a frame or is hard to read | Step 4, window rules |
| It takes pictures of web pages instead of reading them | Step 3, and restart Chrome |

## Uninstalling

```bash
opensky --quit
rm ~/.local/bin/opensky ~/.local/bin/opensky-models ~/.local/share/applications/opensky.desktop
```

Then delete the cloned folder, and `~/.local/share/opensky-local` if you don't need your settings and notes any more. `~/.local/share/muse-glimmer/llama-b13520` holds llama.cpp from step 5, `~/.local/bin/wlrctl` the pointer program.

## For developers

- `live/recorder/build.sh` verifies the archive of wf-recorder 0.6.0 and two patches. `live/frame` and `live/see-point` take a protocol file from it, so it's built before them.
- On ARM64, `live/frame` also builds helpers that shrink pictures of 3456 × 2234 and 2560 × 1600 screens. Other sizes take the slower way.
- The examples behind MiniLM's matching are in `tools/desktop-examples.cjs`. After a change, `live/desktop-vectors.json` has to be built anew, and its checksum in `live/desktop-match.js` changed with it.
- `npm run local:test -- tests/draw.test.js` runs a single file.
- The tests with real windows need Weston 15, colord, libgusb and a matching Aquamarine under `tests/hypr/local`. See [tests/hypr/README.md](tests/hypr/README.md).
