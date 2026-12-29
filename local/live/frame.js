"use strict";
// One fresh, cursor-free frame per existing guard request. A format we
// don't handle can use the original lossless screenshot path. A changed
// output, partial frame or timeout is never retried as an approved read.
const { spawn } = require("node:child_process");
const { arch } = require("node:process");
const fs = require("node:fs");
const path = require("node:path");
const cap = 64 * 1024 * 1024;
const helper = path.join(__dirname, "frame/grab");
function incomplete() {
  return Error("Incomplete desktop image. Paused.");
}
function dimensions(header) {
  if (
    !Buffer.isBuffer(header) ||
    header.length < 12 ||
    header.readUInt32LE(0) !== 0x31474f42
  )
    throw incomplete();
  const width = header.readUInt32LE(4),
    height = header.readUInt32LE(8),
    bytes = width * height * 4;
  if (!width || width > 8192 || !height || height > 8192 || bytes > cap)
    throw incomplete();
  return { width, height, bytes };
}
function decode(frame) {
  const { width, height, bytes } = dimensions(frame);
  if (frame.length !== 12 + bytes) throw incomplete();
  return { width, height, image: frame.subarray(12) };
}
// Decoding the header before allocating avoids keeping a second full set
// of chunks around and copying a high-DPI frame on the main thread at EOF.
class Reader {
  constructor() {
    this.header = Buffer.allocUnsafe(12);
    this.n = 0;
    this.frame = null;
  }
  add(chunk) {
    if (!Buffer.isBuffer(chunk)) throw incomplete();
    if (this.n < 12) {
      const taken = Math.min(chunk.length, 12 - this.n);
      chunk.copy(this.header, this.n, 0, taken);
      this.n += taken;
      if (this.n < 12) return;
      const { width, height, bytes } = dimensions(this.header);
      this.frame = { width, height, image: Buffer.allocUnsafe(bytes) };
      chunk = chunk.subarray(taken);
    }
    if (this.n + chunk.length > 12 + this.frame.image.length)
      throw incomplete();
    chunk.copy(this.frame.image, this.n - 12);
    this.n += chunk.length;
  }
  finish() {
    if (!this.frame || this.n !== 12 + this.frame.image.length)
      throw incomplete();
    return this.frame;
  }
}
const previewHelper = path.join(__dirname, "frame/grab-view");
const pointHelper = path.join(__dirname, "frame/grab-point");
const RAW_MAGIC = 0x31474f42,
  VIEW_MAGIC = 0x31564f42,
  POINT_MAGIC = 0x31504f42;

function viewSize(pixelWidth, pixelHeight) {
  const edge = Math.max(pixelWidth, pixelHeight);
  if (
    ![pixelWidth, pixelHeight].every(Number.isSafeInteger) ||
    Math.min(pixelWidth, pixelHeight) < 64 ||
    edge <= 1440 ||
    edge > 3600
  )
    return null;
  const dimension = (n) => Math.floor((n * 1440 + Math.floor(edge / 2)) / edge);
  const width = dimension(pixelWidth),
    height = dimension(pixelHeight);
  return width < pixelWidth && height < pixelHeight ? { width, height } : null;
}

// Bind the original pixel dimensions to the monitor already selected by
// the caller. The normal raw reader must never accept a preview header.
class ViewReader {
  constructor(pixelWidth, pixelHeight) {
    this.want = viewSize(pixelWidth, pixelHeight);
    if (!this.want) throw incomplete();
    this.width = pixelWidth;
    this.height = pixelHeight;
    this.prefix = Buffer.allocUnsafe(20);
    this.n = 0;
    this.reader = null;
  }
  add(chunk) {
    if (!Buffer.isBuffer(chunk)) throw incomplete();
    if (!this.reader) {
      const count = Math.min(chunk.length, 20 - this.n);
      chunk.copy(this.prefix, this.n, 0, count);
      this.n += count;
      if (this.n < 20) return;
      chunk = chunk.subarray(count);
      const p = this.prefix;
      if (p.readUInt32LE(4) !== this.width || p.readUInt32LE(8) !== this.height)
        throw incomplete();
      const magic = p.readUInt32LE(0);
      this.reader = new Reader();
      if (magic === RAW_MAGIC) {
        // The helper could not downscale. This is still the same fresh
        // capture, sent at full size including its first eight pixel bytes.
        this.reader.add(p);
      } else if (
        magic === VIEW_MAGIC &&
        p.readUInt32LE(12) === this.want.width &&
        p.readUInt32LE(16) === this.want.height
      ) {
        // Use exactly the existing payload length and allocation checks.
        const header = Buffer.allocUnsafe(12);
        header.writeUInt32LE(RAW_MAGIC, 0);
        header.writeUInt32LE(this.want.width, 4);
        header.writeUInt32LE(this.want.height, 8);
        this.reader.add(header);
      } else throw incomplete();
    }
    this.reader.add(chunk);
    this.n += chunk.length;
  }
  finish() {
    if (!this.reader) throw incomplete();
    return this.reader.finish();
  }
}
// Limit native previews to the verified ARM64 screen and lab modes. Only a
// caller requesting a scaled frame can use this path. Crops stay full-size.
function verifiedSize(width, height) {
  return (
    (width === 3456 && height === 2234) || (width === 2560 && height === 1600)
  );
}
function supportedView(output, display) {
  return (
    !!display &&
    display.name === output &&
    display.transform === 0 &&
    verifiedSize(display.pixelWidth, display.pixelHeight)
  );
}
// An ROI is relative to the original output, in physical pixels. Copy the
// request before launching the helper so later object changes cannot alter
// the expected header. Large regions use raw mode from the outset.
class PointReader {
  constructor(pixelWidth, pixelHeight, roi, enabled = true) {
    if (!roi || typeof roi !== "object" || Array.isArray(roi))
      throw incomplete();
    const { x, y, width, height } = roi;
    if (
      ![pixelWidth, pixelHeight, x, y, width, height].every(
        Number.isSafeInteger,
      ) ||
      pixelWidth < 1 ||
      pixelWidth > 8192 ||
      pixelHeight < 1 ||
      pixelHeight > 8192 ||
      pixelWidth * pixelHeight * 4 > cap ||
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      width > pixelWidth ||
      height > pixelHeight ||
      x > pixelWidth - width ||
      y > pixelHeight - height
    )
      throw incomplete();
    this.fields = [pixelWidth, pixelHeight, x, y, width, height];
    const view = viewSize(pixelWidth, pixelHeight);
    const supported = verifiedSize(pixelWidth, pixelHeight);
    this.want =
      enabled &&
      supported &&
      view &&
      view.width * view.height + width * height + 6 < pixelWidth * pixelHeight
        ? view
        : null;
    this.prefix = Buffer.allocUnsafe(36);
    this.n = 0;
    this.raw = this.frame = null;
  }
  add(chunk) {
    if (!Buffer.isBuffer(chunk)) throw incomplete();
    if (!this.raw && !this.frame) {
      const take = (end) => {
        if (this.n >= end) return true;
        const count = Math.min(chunk.length, end - this.n);
        chunk.copy(this.prefix, this.n, 0, count);
        this.n += count;
        chunk = chunk.subarray(count);
        return this.n === end;
      };
      if (!take(12)) return;
      const p = this.prefix,
        magic = p.readUInt32LE(0);
      const [w, h, x, y, width, height] = this.fields;
      if (p.readUInt32LE(4) !== w || p.readUInt32LE(8) !== h)
        throw incomplete();
      if (magic === RAW_MAGIC) {
        // A single full frame from the same read. No second screenshot.
        this.raw = new Reader();
        this.raw.add(p.subarray(0, 12));
      } else {
        if (magic !== POINT_MAGIC || !this.want) throw incomplete();
        if (!take(36)) return;
        const expected = [
          this.want.width,
          this.want.height,
          x,
          y,
          width,
          height,
        ];
        if (!expected.every((v, i) => p.readUInt32LE(12 + 4 * i) === v))
          throw incomplete();
        this.frame = {
          ...this.want,
          image: Buffer.allocUnsafe(this.want.width * this.want.height * 4),
          region: {
            x,
            y,
            width,
            height,
            image: Buffer.allocUnsafe(width * height * 4),
          },
        };
      }
    }
    if (this.raw) this.raw.add(chunk);
    else {
      const { image, region } = this.frame;
      const offset = this.n - 36;
      if (offset + chunk.length > image.length + region.image.length)
        throw incomplete();
      const first = Math.min(chunk.length, Math.max(0, image.length - offset));
      if (first) chunk.copy(image, offset, 0, first);
      if (first < chunk.length)
        chunk.copy(region.image, Math.max(0, offset - image.length), first);
    }
    this.n += chunk.length;
  }
  finish() {
    if (this.raw) return this.raw.finish();
    if (
      !this.frame ||
      this.n !== 36 + this.frame.image.length + this.frame.region.image.length
    )
      throw incomplete();
    for (const pixels of [this.frame.image, this.frame.region.image])
      for (let i = 3; i < pixels.length; i += 4)
        if (pixels[i] !== 255) throw incomplete();
    return this.frame;
  }
}
function pointAvailable() {
  if (arch !== "arm64") return false;
  try {
    fs.accessSync(pointHelper, fs.constants.X_OK);
    return fs.statSync(pointHelper).isFile();
  } catch {
    return false;
  }
}
function fresh(output, launch = spawn, view, roi) {
  return new Promise((resolve, reject) => {
    const args = [output];
    let reader,
      binary = helper;
    if (roi !== undefined) {
      if (
        !output ||
        typeof output !== "string" ||
        !view ||
        view.name !== output
      )
        throw incomplete();
      const enabled =
        supportedView(output, view) && (launch !== spawn || pointAvailable());
      reader = new PointReader(view.pixelWidth, view.pixelHeight, roi, enabled);
      if (reader.want) {
        binary = pointHelper;
        args.push(...reader.fields.map(String));
      }
    } else {
      if (view && !supportedView(output, view)) throw incomplete();
      reader = view
        ? new ViewReader(view.pixelWidth, view.pixelHeight)
        : new Reader();
      if (view) binary = previewHelper;
    }
    const process = launch(binary, args, {
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let done = false,
      ended = false;
    const timer = setTimeout(fail, 1500);
    function fail(err = incomplete()) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (
        process.exitCode === null &&
        process.signalCode === null &&
        process.pid
      )
        process.kill("SIGKILL");
      reject(err);
    }
    process.on(
      "error",
      roi === undefined ? fail : (err) => fail(reader.n ? incomplete() : err),
    );
    process.stdout.on("error", () => fail());
    process.stdout.on("data", (chunk) => {
      if (done) return;
      try {
        reader.add(chunk);
      } catch {
        fail();
      }
    });
    process.stdout.on("end", () => {
      ended = true;
    });
    process.once("close", (code, signal) => {
      if (done) return;
      if (!signal && (code === 5 || code === 6) && !reader.n)
        return fail(Object.assign(incomplete(), { code }));
      if (signal || code !== 0 || !ended) return fail();
      try {
        const frame = reader.finish();
        done = true;
        clearTimeout(timer);
        resolve(frame);
      } catch {
        fail();
      }
    });
  });
}
function install(driver) {
  const previous = driver.screenshot.bind(driver);
  const previews =
    process.arch === "arm64" && require("node:fs").existsSync(previewHelper);
  driver.screenshot = async (output, display, roi) => {
    if (!output || typeof output !== "string")
      throw Error("Cannot identify the active display.");
    const view =
      roi !== undefined || (previews && supportedView(output, display))
        ? display
        : undefined;
    try {
      return await fresh(output, spawn, view, roi);
    } catch (err) {
      if (
        ((!view || roi !== undefined) && err.code === "ENOENT") ||
        err.code === 5 ||
        err.code === 6
      )
        return previous(output);
      throw Error("Could not confirm the current display. Paused.");
    }
  };
}
module.exports = {
  decode,
  install,
  fresh,
  Reader,
  ViewReader,
  PointReader,
  viewSize,
  supportedView,
};
