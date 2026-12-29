"use strict";
// Standalone CPU test. Stub every process before loading the capture binding.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const children = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const screen = {
  name: "lab",
  pixelWidth: 2560,
  pixelHeight: 1600,
  transform: 0,
};
const roi = { x: 230, y: 450, width: 1, height: 2 };
const header = (...words) => {
  const data = Buffer.alloc(4 * words.length);
  words.forEach((word, i) => data.writeUInt32LE(word, 4 * i));
  return data;
};
test("the driver chooses one executable and never accepts a preview alone for a region", async (t) => {
  if (process.arch !== "arm64") return t.skip("ARM64 helpers only");
  const calls = [];
  const box = Buffer.from("123456ffabcdefFF", "hex");
  const small = Buffer.alloc(1440 * 900 * 4, 255);
  const full = Buffer.alloc(2560 * 1600 * 4, 255);
  const raw = header(0x31474f42, 2560, 1600);
  const preview = header(0x31564f42, 2560, 1600, 1440, 900);
  const pair = header(0x31504f42, 2560, 1600, 1440, 900, 230, 450, 1, 2);
  let answer,
    available = true;
  const realExists = fs.existsSync,
    realStat = fs.statSync;
  const point = (name) =>
    typeof name === "string" && name.endsWith("/frame/grab-point");
  t.mock.method(fs, "existsSync", (name) =>
    typeof name === "string" && name.endsWith("/frame/grab-view")
      ? true
      : realExists(name),
  );
  t.mock.method(fs, "statSync", (name, ...args) =>
    point(name) ? { isFile: () => true } : realStat(name, ...args),
  );
  const realAccess = fs.accessSync;
  t.mock.method(fs, "accessSync", (name, ...args) => {
    if (
      typeof name === "string" &&
      name.endsWith("/frame/grab-point") &&
      !available
    )
      throw Error("missing optional helper");
    if (!point(name)) return realAccess(name, ...args);
  });
  t.mock.method(children, "spawn", (name, args, opts) => {
    assert.ok(!opts.shell);
    const kind = path.basename(name);
    calls.push(kind);
    assert.deepEqual(
      args,
      kind === "grab-point"
        ? ["lab", "2560", "1600", "230", "450", "1", "2"]
        : ["lab"],
    );
    const proc = new EventEmitter();
    proc.stdout = new PassThrough();
    process.nextTick(() => {
      proc.stdout.once("end", () => proc.emit("close", 0, null));
      for (const data of answer) proc.stdout.write(data);
      proc.stdout.end();
    });
    return proc;
  });
  const driver = { screenshot: () => assert.fail("unnecessary fallback") };
  const capture = require("../live/frame");
  capture.install(driver);
  answer = [pair, small, box];
  const result = await driver.screenshot("lab", screen, roi);
  assert.deepEqual(result.region, { ...roi, image: box });
  assert.deepEqual(calls, ["grab-point"]);
  answer = [preview, small];
  await assert.rejects(driver.screenshot("lab", screen, roi), /Paused/);
  assert.deepEqual(calls, ["grab-point", "grab-point"]);
  const view = await driver.screenshot("lab", screen);
  assert.equal(view.width, 1440);
  assert.equal(view.region, undefined);
  answer = [raw, full];
  assert.equal((await driver.screenshot("lab")).width, 2560);
  available = false;
  const unscaled = await driver.screenshot("lab", screen, roi);
  assert.equal(unscaled.width, 2560);
  assert.equal(unscaled.region, undefined);
  assert.deepEqual(calls, [
    "grab-point",
    "grab-point",
    "grab-view",
    "grab",
    "grab",
  ]);
  await assert.rejects(driver.screenshot("lab", screen, { ...roi, x: -1 }));
  await assert.rejects(driver.screenshot("other", screen, roi));
  assert.equal(calls.length, 5);
});
