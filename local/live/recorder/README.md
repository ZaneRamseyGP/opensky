# Cursor-free recorder for Opensky

The executable here uses wf-recorder 0.6.0 with both Wayland screencopy requests setting `overlay_cursor` to zero. This keeps the compositor's pointer out of captured text. The pointer stays visible to the user. Cursors drawn inside application content can still appear. Upstream 0.6.0 has no cursor toggle.

## Rebuild

Run `./build.sh` from this directory. It verifies the source archive and FFmpeg 9 patch against the hashes in `SHA256SUMS`, unpacks into a fresh local temporary directory, applies both patches, compiles with GCC and replaces only the adjacent binary. No package installation is needed on this host. The direct compiler commands mirror the upstream Meson defaults with the local ARM package's PulseAudio backend. Keep the source archive and patch for offline builds.

- [Upstream v0.6.0](https://github.com/ammen99/wf-recorder/tree/ca103be2473db0983baf74e17b291385c3c79d79) is fetched by build.sh. Its MIT license is included here.
- The [Arch packaging recipe](https://gitlab.archlinux.org/archlinux/packaging/packages/wf-recorder/-/blob/main/PKGBUILD) for 0.6.0-3 supplied the two SHA-256 values and the [FFmpeg 9 compatibility patch](https://gitlab.archlinux.org/archlinux/packaging/packages/wf-recorder/-/blob/main/ffmpeg-9.patch).
- The local change in `no-cursor.patch` changes two arguments in src/main.cpp.

## Isolated verification

From the opensky-local directory, run `tests/hypr/run.sh python -B live/recorder/test-private.py`. The test refuses to run outside the private compositor. It compares raw RGB frames from both recorders with the pointer outside and over a disposable text target. It also verifies the selected-region message consumed by the capture client. The test uses continuous frames for deterministic reads on a static surface. It saves no images and captures no audio.
