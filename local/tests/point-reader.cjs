"use strict";
// End-to-end CPU-only check. The fixture links no capture, display or input
// libraries and synthesizes the same chart with swapped, inverted pixels.
const { fresh } = require("../live/frame");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const path = require("node:path");
const figure = process.argv[2];
assert.ok(
  figure && path.isAbsolute(figure) && path.basename(figure) === "point-pixels",
  "Run tests/point-pixels.sh",
);
const display = {
  name: "Synthetic",
  pixelWidth: 3456,
  pixelHeight: 2234,
  transform: 0,
};
const roi = { x: 3379, y: 2197, width: 77, height: 37 };
let attempts = 0;
function fixture(file, argv) {
  assert.match(file, /\/frame\/grab-point$/);
  assert.deepEqual(argv, [
    "Synthetic",
    "3456",
    "2234",
    "3379",
    "2197",
    "77",
    "37",
  ]);
  assert.equal(++attempts, 1);
  return spawn(figure, ["--emit-synthetic"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ASAN_OPTIONS: "halt_on_error=1:detect_leaks=1" },
    shell: false,
  });
}
fresh(display.name, fixture, display, roi)
  .then((frame) => {
    assert.equal(attempts, 1);
    assert.equal(frame.width, 1440);
    assert.equal(frame.height, 931);
    assert.equal(frame.image.length, 1440 * 931 * 4);
    const { image, ...bounds } = frame.region;
    assert.deepEqual(bounds, roi);
    assert.equal(image.length, roi.width * roi.height * 4);
    for (let i = 0; i < roi.height; i++)
      for (let j = 0; j < roi.width; j++) {
        const x = roi.x + j,
          y = roi.y + i,
          offset = 4 * (i * roi.width + j);
        assert.equal(image[offset], (13 * x + 19 * y + 17) & 255);
        assert.equal(image[offset + 1], (9 * x + 23 * y + 3) & 255);
        assert.equal(image[offset + 2], (21 * x + 7 * y + 11) & 255);
        assert.equal(image[offset + 3], 255);
      }
    const bytes = frame.image.length + image.length + 36;
    const full = 3456 * 2234 * 4 + 12;
    console.log(
      "POINT_PIPE",
      JSON.stringify({
        bytes,
        full,
        percentSaved: +((1 - bytes / full) * 100).toFixed(3),
      }),
    );
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
