// Never run outside the isolated lab. No input devices, no user home, no network.
const { app, nativeImage } = require("electron");
const { spawn, execFile, execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { promisify } = require("node:util");
const fs = require("node:fs");
const run = promisify(execFile);
const wait = require("node:timers/promises").setTimeout;
assert.equal(process.env.HOME, "/sandbox");
assert.equal(process.env.XDG_RUNTIME_DIR, "/run/w");
assert.ok(!fs.existsSync("/home") && !fs.existsSync("/dev/input"));
const ctl = (key) => JSON.parse(execFileSync("/usr/bin/hyprctl", ["-j", key]));
assert.deepEqual(
  ctl("monitors").map((m) => m.name),
  ["WAYLAND-1"],
);
assert.deepEqual(ctl("clients"), []);
const frames = { 1: [], 0: [], raw: [], stream: [] };
const opts = { encoding: "buffer", timeout: 3000, maxBuffer: 67108890 };
const { decode, fresh } = require("../live/frame");
app
  .whenReady()
  .then(async () => {
    const t = spawn("/usr/bin/python", ["-B", "/check/frame.py"], {
      env: { ...process.env, GDK_BACKEND: "wayland" },
    });
    try {
      await wait(1400);
      const win = ctl("clients");
      assert.deepEqual(
        win.map((w) => w.pid),
        [t.pid],
      );
      assert.deepEqual(win[0].size, [1728, 1117]);
      let reference;
      for (let i = 0; i < 6; i++)
        for (const variant of [
          "1",
          "0",
          ...(i % 2 ? ["stream", "raw"] : ["raw", "stream"]),
        ]) {
          const start = performance.now();
          const raw = variant === "raw";
          const received =
            variant === "stream" ? await fresh("WAYLAND-1") : null;
          const { stdout } = received
            ? { stdout: received.image }
            : raw
              ? await run("live/frame/grab", ["WAYLAND-1"], opts)
              : await run(
                  "/usr/bin/grim",
                  ["-o", "WAYLAND-1", "-t", "png", "-l", variant, "-"],
                  opts,
                );
          const taken = performance.now();
          const data = received || (raw ? decode(stdout) : null);
          const img = data
            ? nativeImage.createFromBitmap(data.image, {
                width: data.width,
                height: data.height,
              })
            : nativeImage.createFromBuffer(stdout);
          const elapsed = performance.now() - start;
          assert.deepEqual(img.getSize(), { width: 3456, height: 2234 });
          const pixels = img.toBitmap();
          assert.equal(pixels.length, 3456 * 2234 * 4);
          reference ??= pixels;
          const same = reference.equals(pixels);
          frames[variant].push(Math.round(elapsed));
          console.log(
            "FRAME",
            variant,
            Math.round(taken - start),
            Math.round(elapsed),
            "ms",
            stdout.length,
            "bytes",
            "same",
            same,
          );
          if (!same) {
            let differences = 0;
            for (let i = 0; i < pixels.length; i++)
              if (pixels[i] !== reference[i]) differences++;
            throw Error("Mismatched bytes " + differences);
          }
        }
      await assert.rejects(
        run("live/frame/grab", ["a-different-monitor"], opts),
      );
      await assert.rejects(fresh("a-different-monitor"));
      // Compare the native ARM64 preview with the same surface delivered
      // losslessly and then resized in Electron. Keep the order balanced.
      const physical = {
        name: "WAYLAND-1",
        pixelWidth: 3456,
        pixelHeight: 2234,
        transform: 0,
      };
      const base = nativeImage
        .createFromBitmap(reference, { width: 3456, height: 2234 })
        .resize({ width: 1440 });
      const refBytes = base.toBitmap();
      const jpeg = base.toJPEG(78);
      const elapsed = { raw: [], view: [] };
      for (let i = 0; i < 6; i++)
        for (const native of i % 2 ? [true, false] : [false, true]) {
          const start = performance.now();
          const raw = await fresh(
            "WAYLAND-1",
            undefined,
            native ? physical : undefined,
          );
          let image = nativeImage.createFromBitmap(raw.image, {
            width: raw.width,
            height: raw.height,
          });
          if (!native) image = image.resize({ width: 1440 });
          const encoded = image.toJPEG(78);
          const cost = performance.now() - start;
          elapsed[native ? "view" : "raw"].push(+cost.toFixed(2));
          assert.deepEqual(image.getSize(), { width: 1440, height: 931 });
          assert.ok(
            refBytes.equals(image.toBitmap()),
            "Native preview changed pixels",
          );
          assert.ok(jpeg.equals(encoded), "Native preview changed JPEG");
        }
      await assert.rejects(
        fresh("WAYLAND-1", undefined, {
          ...physical,
          pixelWidth: 2560,
          pixelHeight: 1600,
        }),
      );
      // The actual guided reader transports the original lossless rectangle
      // alongside a preview from this same frame. Check all four borders,
      // channel order, row pitch, oversized fallback and odd dimensions.
      const original = nativeImage.createFromBitmap(reference, {
        width: 3456,
        height: 2234,
      });
      const paired = [];
      for (const [x, y, width, height] of [
        [0, 0, 160, 93],
        [3456 - 117, 0, 117, 101],
        [0, 2234 - 73, 113, 73],
        [3456 - 79, 2234 - 47, 79, 47],
        [273, 306, 600, 300],
        [1447, 958, 151, 52],
      ]) {
        const rect = { x, y, width, height };
        const start = performance.now();
        const raw = await fresh("WAYLAND-1", undefined, physical, rect);
        const view = nativeImage.createFromBitmap(raw.image, {
          width: raw.width,
          height: raw.height,
        });
        const encoded = view.toJPEG(78);
        paired.push(+(performance.now() - start).toFixed(2));
        assert.deepEqual(view.getSize(), { width: 1440, height: 931 });
        assert.ok(refBytes.equals(view.toBitmap()) && jpeg.equals(encoded));
        assert.ok(raw.region);
        const { image, ...got } = raw.region;
        assert.deepEqual(got, rect);
        assert.ok(image.equals(original.crop(rect).toBitmap()));
      }
      const large = await fresh("WAYLAND-1", undefined, physical, {
        x: 0,
        y: 0,
        width: 3456,
        height: 2234,
      });
      assert.equal(large.region, undefined);
      assert.equal(large.width, 3456);
      assert.ok(large.image.equals(reference));
      await assert.rejects(
        fresh(
          "WAYLAND-1",
          undefined,
          { ...physical, pixelWidth: 2560, pixelHeight: 1600 },
          { x: 0, y: 0, width: 40, height: 50 },
        ),
      );
      console.log("NATIVE_FRAME", JSON.stringify({ ...elapsed, paired }));
      console.log("PASS", JSON.stringify(frames));
    } finally {
      t.kill();
    }
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
