"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Reader, decode, fresh } = require("../live/frame");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const pixels = Buffer.from(
  "424f47310300000001000000112233445566778899aabbcc",
  "hex",
);

test("lossless capture in any chunk sizes, without retaining transfer buffers", () => {
  const reference = decode(pixels);
  for (let split = 0; split <= pixels.length; split++) {
    const reader = new Reader();
    reader.add(pixels.subarray(0, split));
    reader.add(pixels.subarray(split));
    assert.deepEqual(reader.finish(), reference);
  }
  const reader = new Reader();
  for (const x of pixels) reader.add(Buffer.from([x]));
  assert.deepEqual(reader.finish(), reference);
});
test("an incomplete, malformed, oversized or extended image cannot be approved", () => {
  for (let stop = 0; stop < pixels.length; stop++) {
    const reader = new Reader();
    assert.throws(() => decode(pixels.subarray(0, stop)));
    reader.add(pixels.subarray(0, stop));
    assert.throws(() => reader.finish());
  }
  const invalid = [Buffer.concat([pixels, pixels])];
  for (const [offset, n] of [
    [4, 0],
    [4, 8193],
    [8, 8193],
    [8, 0],
    [0, 1],
  ]) {
    const altered = Buffer.from(pixels);
    altered.writeUInt32LE(n, offset);
    invalid.push(altered);
  }
  const huge = Buffer.from(pixels);
  huge.writeUInt32LE(8192, 4);
  huge.writeUInt32LE(8192, 8);
  invalid.push(huge);
  for (const image of invalid) {
    assert.throws(() => decode(image));
    assert.throws(() => new Reader().add(image));
  }
});
test("only clean exit and full EOF produce pixels. Fallback is limited to unknown formats before any pixels", async () => {
  const run = (bytes, code, term = null) =>
    fresh("display", () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      process.nextTick(() => {
        child.stdout.end(bytes);
        child.stdout.once("end", () => child.emit("close", code, term));
      });
      return child;
    });
  assert.deepEqual(await run(pixels, 0), decode(pixels));
  for (const code of [4, 5, 6, 8, 9])
    await assert.rejects(run(pixels, code), (e) => !e.code);
  for (const code of [5, 6])
    await assert.rejects(run(Buffer.alloc(0), code), (e) => e.code === code);
  await assert.rejects(run(pixels, null, "SIGTERM"));
  await assert.rejects(run(Buffer.alloc(0), 0));
});

test("native previews verify source size, destination size and payload length independently", () => {
  const { viewSize, ViewReader, supportedView } = require("../live/frame");
  const physical = {
    name: "primary",
    pixelWidth: 3456,
    pixelHeight: 2234,
    transform: 0,
  };
  assert.equal(supportedView("primary", physical), true);
  assert.equal(supportedView("secondary", physical), false);
  assert.equal(supportedView("primary", { ...physical, transform: 1 }), false);
  assert.equal(
    supportedView("primary", { ...physical, pixelWidth: 3200 }),
    false,
  );
  function prefix(...words) {
    const p = Buffer.alloc(words.length * 4);
    words.forEach((w, i) => p.writeUInt32LE(w, 4 * i));
    return p;
  }
  const raw = 0x31474f42,
    view = 0x31564f42;
  for (const [w, h, dw, dh] of [
    [3456, 2234, 1440, 931],
    [2234, 3456, 931, 1440],
    [3024, 1964, 1440, 935],
    [2304, 1292, 1440, 808],
    [1800, 1002, 1440, 802],
  ]) {
    assert.deepEqual(viewSize(w, h), { width: dw, height: dh });
    const p = prefix(view, w, h, dw, dh);
    const reader = new ViewReader(w, h);
    const image = Buffer.alloc(dw * dh * 4, 43);
    reader.add(p);
    reader.add(image);
    assert.deepEqual(reader.finish(), { width: dw, height: dh, image });
    assert.throws(() => new Reader().add(p));
  }
  for (const [w, h] of [
    [0, 1000],
    [1440, 820],
    [4000, 2200],
    [3000, 3],
    [1441, 67],
    [2000.3, 1024],
    [Infinity, 10000],
    [NaN, 10000],
  ]) {
    assert.equal(viewSize(w, h), null);
    assert.throws(() => new ViewReader(w, h));
  }
  const w = 1600,
    h = 100,
    sw = 1440,
    sh = 90;
  for (const [header, n] of [
    [prefix(raw, w, h), w * h * 4],
    [prefix(view, w, h, sw, sh), sw * sh * 4],
  ]) {
    const image = Buffer.alloc(n, 71);
    const packet = Buffer.concat([header, image]);
    for (let split = 0; split <= 25; split++) {
      const reader = new ViewReader(w, h);
      reader.add(packet.subarray(0, split));
      reader.add(packet.subarray(split));
      assert.equal(reader.n, packet.length);
      assert.deepEqual(reader.finish().image, image);
    }
    for (const n of [0, 4, 8, 12, 13, 17, 19, 20, 21, 134, packet.length - 1]) {
      const reader = new ViewReader(w, h);
      reader.add(packet.subarray(0, n));
      assert.throws(() => reader.finish());
    }
    assert.throws(() =>
      new ViewReader(w, h).add(Buffer.concat([packet, Buffer.from("X")])),
    );
  }
  for (const p of [
    prefix(view, w, h, sw, sh - 1),
    prefix(view, w, h, sw + 1, sh),
    prefix(view, w, h + 1, sw, sh),
    prefix(view, w + 1, h, sw, sh),
    prefix(raw, w - 1, h, 0, 0),
    prefix(4, w, h, sw, sh),
  ]) {
    assert.throws(() => new ViewReader(w, h).add(p));
  }
});

const { PointReader, ViewReader } = require("../live/frame");
const pointScreen = {
  name: "primary",
  pixelWidth: 2560,
  pixelHeight: 1600,
  transform: 0,
};
const selection = { x: 2557, y: 1598, width: 3, height: 2 };
function packetHeader(...words) {
  const p = Buffer.alloc(words.length * 4);
  words.forEach((value, index) => p.writeUInt32LE(value, 4 * index));
  return p;
}
const pointHeader = packetHeader(
  0x31504f42,
  2560,
  1600,
  1440,
  900,
  2557,
  1598,
  3,
  2,
);
const sampleRegion = Buffer.from(
  "050709ff173659ff000000ff010101ff183333ffcccceeff",
  "hex",
);
function syntheticPoint(chunks, code = 0, signal = null, onLaunch = () => {}) {
  return (file, args, opts) => {
    onLaunch(file, args, opts);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    process.nextTick(() => {
      child.stdout.once("end", () => child.emit("close", code, signal));
      for (const c of chunks) child.stdout.write(c);
      child.stdout.end();
    });
    return child;
  };
}

test("point capture sends only physical coordinates and verifies each payload even across chunk boundaries", async () => {
  const image = Buffer.alloc(1440 * 900 * 4, 255);
  image[3 * 1440 * 4] = 37;
  const parts = [
    ...Array.from(pointHeader, (n) => Buffer.of(n)),
    image.subarray(0, -7),
    Buffer.concat([image.subarray(-7), sampleRegion.subarray(0, 3)]),
    sampleRegion.subarray(3, 11),
    sampleRegion.subarray(11),
  ];
  let launches = 0;
  const original = { ...selection };
  const received = await fresh(
    "primary",
    syntheticPoint(parts, 0, null, (file, args, opts) => {
      assert.match(file, /\/frame\/grab-point$/);
      assert.equal(opts.shell, false);
      assert.deepEqual(args, [
        "primary",
        "2560",
        "1600",
        "2557",
        "1598",
        "3",
        "2",
      ]);
      launches++;
      original.x = 0;
    }),
    pointScreen,
    original,
  );
  assert.equal(launches, 1);
  assert.deepEqual(received, {
    width: 1440,
    height: 900,
    image,
    region: { ...selection, image: sampleRegion },
  });
  assert.throws(() => new Reader().add(pointHeader));
  assert.throws(() => new ViewReader(2560, 1600).add(pointHeader));
});

test("an ROI is never satisfied by a plain preview, invalid source or changed header", async () => {
  const read = () => new PointReader(2560, 1600, selection);
  for (let offset = 0; offset < 36; offset += 4) {
    const changed = Buffer.from(pointHeader);
    changed.writeUInt32LE(changed.readUInt32LE(offset) + 1, offset);
    assert.throws(() => read().add(changed));
  }
  for (const p of [
    packetHeader(0x31564f42, 2560, 1600, 1440, 900),
    packetHeader(0x31474f42, 2560, 1601),
    packetHeader(0x31474f42, 2559, 1600),
    packetHeader(0x31504f42, 2560, 1600, 1440, 900, 2557, 1598, 2, 3),
  ])
    assert.throws(() => read().add(p));
  for (const incomplete of [0, 1, 4, 11, 12, 13, 20, 30, 35, 36]) {
    const reader = read();
    reader.add(pointHeader.subarray(0, incomplete));
    assert.throws(() => reader.finish());
  }
  const image = Buffer.alloc(1440 * 900 * 4, 255);
  for (const pieces of [
    [pointHeader, image.subarray(1)],
    [pointHeader, image],
    [pointHeader, image, sampleRegion.subarray(0, -1)],
    [pointHeader, image, sampleRegion, Buffer.of(1)],
    [pointHeader, image, Buffer.alloc(24)],
    [pointHeader, Buffer.alloc(image.length), sampleRegion],
  ])
    await assert.rejects(
      fresh("primary", syntheticPoint(pieces), pointScreen, selection),
    );
  for (const [code, sig] of [
    [5, null],
    [6, null],
    [8, null],
    [0, "SIGTERM"],
  ])
    await assert.rejects(
      fresh(
        "primary",
        syntheticPoint([pointHeader, image, sampleRegion], code, sig),
        pointScreen,
        selection,
      ),
      (err) => !err.code,
    );
});

test("invalid physical selections are denied before launching any reader", async () => {
  let launches = 0;
  const launch = () => {
    launches++;
    throw Error("not reached");
  };
  for (const invalid of [
    null,
    [],
    {},
    { ...selection, x: -1 },
    { ...selection, y: -1 },
    { ...selection, x: 2558 },
    { ...selection, y: 1599 },
    { ...selection, width: 0 },
    { ...selection, height: 0 },
    { ...selection, width: 4 },
    { ...selection, height: 3 },
    { ...selection, x: 0.5 },
    { ...selection, y: "0" },
    { ...selection, width: Infinity },
    { ...selection, height: NaN },
    { ...selection, x: Number.MAX_SAFE_INTEGER },
    { ...selection, y: 2 ** 32 },
  ])
    await assert.rejects(fresh("primary", launch, pointScreen, invalid));
  for (const display of [
    null,
    {},
    { ...pointScreen, name: "wrong" },
    { ...pointScreen, pixelWidth: 8193 },
    { ...pointScreen, pixelHeight: 0 },
    { ...pointScreen, pixelWidth: 8192, pixelHeight: 8192 },
    { ...pointScreen, pixelWidth: 2560.1 },
    { ...pointScreen, pixelHeight: NaN },
  ])
    await assert.rejects(fresh("primary", launch, display, selection));
  assert.equal(launches, 0);
});

test("a valid but unsupported mode, large selection or native fallback returns the original unscaled frame only", async () => {
  const tiny = { ...pointScreen, pixelWidth: 3, pixelHeight: 1 };
  const roi = { x: 0, y: 0, width: 1, height: 1 };
  const rawOnly = (file, args) => {
    assert.match(file, /\/frame\/grab$/);
    assert.deepEqual(args, ["primary"]);
  };
  assert.deepEqual(
    await fresh(
      "primary",
      syntheticPoint([pixels], 0, null, rawOnly),
      tiny,
      roi,
    ),
    decode(pixels),
  );
  const header = packetHeader(0x31474f42, 2560, 1600);
  const data = Buffer.alloc(2560 * 1600 * 4, 255);
  const frame = await fresh(
    "primary",
    syntheticPoint([header, data]),
    pointScreen,
    selection,
  );
  assert.deepEqual(frame, { width: 2560, height: 1600, image: data });
  for (const [display, box] of [
    [{ ...pointScreen, transform: 1 }, selection],
    [pointScreen, { x: 0, y: 0, width: 2560, height: 1600 }],
  ]) {
    let launches = 0;
    const reader = syntheticPoint([pointHeader], 0, null, (...args) => {
      rawOnly(...args);
      launches++;
    });
    await assert.rejects(fresh("primary", reader, display, box));
    assert.equal(launches, 1);
  }
  assert.throws(() =>
    new PointReader(2560, 1600, selection, false).add(pointHeader),
  );
});
