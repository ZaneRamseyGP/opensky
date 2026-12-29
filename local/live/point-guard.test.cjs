// Pure simulation only. No compositor, image capture, approval window or input driver.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { guided, preloadVerifier } = require("./point-guard");
const candidate = {
  label: "Save",
  region: "100,50 120x40",
  box: [130, 64, 40, 12],
};
function fixture(point = candidate, run) {
  const state = {
    capture: 0,
    match: candidate.box,
    shade: 14,
    window: "target",
    scale: 2,
  };
  const readDesktop = async () => ({
    window: state.window,
    name: "virtual",
    bounds: [0, 0, 1728, 1117],
    scale: state.scale,
  });
  const ocr = async (region, label, png) => {
    assert.equal(region, candidate.region);
    assert.equal(label, "Save");
    assert.equal(png, "synthetic label crop");
    return state.match;
  };
  const job = guided(
    "Click Save",
    point,
    readDesktop,
    run ? undefined : ocr,
    run,
  );
  const capture = async (preview, request) =>
    request && state.pair
      ? state.pair(request)
      : {
          getSize: () => ({ width: 3456, height: 2234 }),
          crop: (rect) => {
            state.capture++;
            assert.deepEqual(rect, { x: 200, y: 100, width: 240, height: 80 });
            return {
              toBitmap: () => Buffer.alloc(240 * 80 * 4, state.shade),
              toPNG: () => "synthetic label crop",
            };
          },
        };
  const controller = new AbortController();
  const prepare = () => job.prepare(capture, "target", controller.signal);
  const position = { x: 150, y: 70 };
  const consume = (step) =>
    job.consume(step, position, async () => state.pointer || position);
  return { state, job, controller, prepare, consume };
}
test("reject a mismatched command or missing, invalid or out-of-region proposal", () => {
  for (const bad of [
    null,
    undefined,
    { ...candidate, box: [125, 47, 20, 7] },
    { ...candidate, label: "SAVE" },
    { ...candidate, region: "100,50 120x40;bad" },
  ])
    assert.throws(() => guided("Click Save", bad));
  assert.throws(() => guided("Click save", candidate));
});
test("scale-two physical OCR crop and exact logical monitor normalization", async () => {
  const { state, job, prepare, consume } = fixture();
  state.match = [131, 64, 39, 12];
  const step = await prepare();
  assert.equal(Math.round((step.x * 1728) / 1000), 150);
  assert.equal(Math.round((step.y * 1117) / 1000), 70);
  await job.beforeReview(step);
  await assert.rejects(consume(step));
});
test("the selected app must match the original display reading before any action", async () => {
  const owner = [225, "0x100", 1, 50, 20, 400, 300];
  const { state, prepare } = fixture({ ...candidate, owner });
  state.window = [226, ...owner.slice(1)];
  await assert.rejects(prepare());
  assert.equal(state.capture, 0);
  const next = fixture({ ...candidate, owner });
  next.state.window = [...owner];
  const action = await next.prepare();
  assert.equal(action.action, "click");
});
test("ambiguous, moved or duplicated text cannot qualify for review", async () => {
  for (const match of [null, [132, 64, 40, 12], [130, 64, 42, 12]]) {
    const { state, prepare } = fixture();
    state.match = match;
    await assert.rejects(prepare());
  }
});
test("pixels, geometry and window identity are locked before approval", async () => {
  for (const change of [{ shade: 15 }, { window: "other" }, { scale: 1 }]) {
    const { state, job, prepare } = fixture();
    const step = await prepare();
    Object.assign(state, change);
    await assert.rejects(job.beforeReview(step));
  }
});
test("changed pixels, moved cursor, wrong app or Stop prevent final dispatch", async () => {
  for (const change of [
    { shade: 15 },
    { pointer: { x: 151, y: 70 } },
    { window: "other" },
    { cancel: true },
  ]) {
    const { state, job, prepare, consume, controller } = fixture();
    const step = await prepare();
    await job.beforeReview(step);
    job.allow(step);
    Object.assign(state, change);
    if (state.cancel) controller.abort();
    await assert.rejects(consume(step));
    await assert.rejects(consume(step));
  }
});
test("simulated authorization applies to the identical proposal once only", async () => {
  const { job, prepare, consume } = fixture();
  const step = await prepare();
  await job.beforeReview(step);
  assert.throws(() => job.allow({ ...step }));
  job.allow(step);
  await consume(step);
  await assert.rejects(consume(step));
});

// Model execFile's promise, stdin and premature exit. This fixture never
// invokes Python or reads a real window.
function verifier(point = candidate) {
  const calls = [],
    writes = [];
  const worker = Promise.withResolvers();
  const received = Promise.withResolvers();
  const stdin = Object.assign(new EventEmitter(), {
    writable: true,
    write: (line) => writes.push(line),
    end(png) {
      writes.push(png);
      this.writable = false;
      received.resolve();
    },
  });
  const child = (worker.promise.child = {
    stdin,
    exitCode: null,
    signalCode: null,
  });
  const run = (file, args, options) => {
    calls.push({ file, args, ...options });
    options.signal.addEventListener("abort", () => {
      if (child.exitCode != null) return;
      child.signalCode = "SIGKILL";
      worker.reject(Error("worker stopped"));
    });
    return worker.promise;
  };
  return {
    ...fixture(point, run),
    preload: () => preloadVerifier(run),
    calls,
    writes,
    child,
    received: received.promise,
    finish(box) {
      child.exitCode = 0;
      worker.resolve({ stdout: JSON.stringify({ box }) });
    },
    fail() {
      child.exitCode = 1;
      stdin.emit("error", Error("broken pipe"));
      worker.reject(Error("worker exited"));
    },
  };
}

test("the preview loads libraries only and a valid handoff claims the worker once", async () => {
  const f = verifier();
  const ticket = f.preload();
  assert.ok(Object.isFrozen(ticket));
  assert.deepEqual(Object.keys(ticket), ["dispose"]);
  assert.equal(f.calls.length, 1);
  const [call] = f.calls;
  assert.deepEqual(call.args, [
    "-B",
    require.resolve("./verify-label.py"),
    "--stdin",
  ]);
  assert.equal(call.timeout, 7000);
  assert.equal(call.killSignal, "SIGKILL");
  assert.deepEqual(call.env, { PATH: "/usr/bin", LANG: "C.UTF-8" });
  assert.equal(f.state.capture, 0);
  assert.deepEqual(f.writes, []);
  const handoff = new AbortController();
  f.job.warm(handoff.signal, ticket);
  const duplicate = verifier();
  assert.throws(() => duplicate.job.warm(handoff.signal, ticket), /Paused/);
  assert.equal(duplicate.calls.length, 0);
  assert.deepEqual(f.writes, []);
  const result = f.prepare();
  await f.received;
  assert.equal(f.calls.length, 1);
  assert.equal(f.state.capture, 1);
  assert.deepEqual(f.writes, [
    JSON.stringify([candidate.region, candidate.label]) + "\n",
    "synthetic label crop",
  ]);
  f.finish(candidate.box);
  const click = await result;
  assert.ok(call.signal.aborted);
  await f.job.beforeReview(click);
  await assert.rejects(f.consume(click));
  f.job.allow(click);
  await f.consume(click);
  await assert.rejects(f.consume(click));
  ticket.dispose();
});
test("cancelled, forged, failed and mismatched preloads cannot supply a proposal", async () => {
  const handoff = new AbortController();
  for (const reason of ["cancel", "forged", "fail", "owner", "handoff"]) {
    const f = verifier(
      reason === "owner"
        ? { ...candidate, owner: [123, "0xab", 1, 0, 0, 400, 300] }
        : candidate,
    );
    const ticket = f.preload();
    if (reason === "cancel" || reason === "forged") {
      ticket.dispose();
      assert.throws(
        () => f.job.warm(handoff.signal, reason === "forged" ? {} : ticket),
        /Paused/,
      );
    } else {
      if (reason === "fail") f.fail();
      f.job.warm(handoff.signal, ticket);
      if (reason === "handoff") f.job.dispose();
      await assert.rejects(f.prepare());
    }
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].signal.aborted, true);
    assert.deepEqual(f.writes, []);
    ticket.dispose();
  }
});
test("an unused preview expires after two seconds with a cold path for slow reviews", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const old = verifier(),
    ticket = old.preload();
  t.mock.timers.tick(1999);
  assert.equal(old.child.signalCode, null);
  t.mock.timers.tick(1);
  assert.equal(old.child.signalCode, "SIGKILL");
  assert.deepEqual(old.writes, []);
  const f = verifier();
  f.job.warm(new AbortController().signal, ticket);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].timeout, 5000);
  const result = f.prepare();
  await f.received;
  f.finish(candidate.box);
  assert.equal((await result).action, "click");
  assert.deepEqual(old.writes, []);
});
test("a claimed verifier keeps the original five-second budget and both abort paths", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const reason of ["timeout", "guard", "handoff", "dispose"]) {
    const f = verifier(),
      handoff = new AbortController(),
      ticket = f.preload();
    t.mock.timers.tick(1999);
    f.job.warm(handoff.signal, ticket);
    const result = f.prepare();
    await f.received;
    t.mock.timers.tick(4999);
    assert.equal(f.child.signalCode, null);
    if (reason === "timeout") t.mock.timers.tick(1);
    if (reason === "guard") f.controller.abort();
    if (reason === "handoff") handoff.abort();
    if (reason === "dispose") ticket.dispose();
    await assert.rejects(result, { name: "AbortError" });
    assert.equal(f.child.signalCode, "SIGKILL");
    assert.equal(f.calls.length, 1);
  }
});

test("handoff warms one empty worker and sends only the confirmed crop after verification", async () => {
  const f = verifier(),
    handoff = new AbortController();
  assert.equal(f.calls.length, 0);
  f.job.warm(handoff.signal);
  assert.equal(f.calls.length, 1);
  const [call] = f.calls;
  assert.deepEqual(call.args, [
    "-B",
    require.resolve("./verify-label.py"),
    "--stdin",
  ]);
  assert.equal(call.timeout, 5000);
  assert.equal(call.killSignal, "SIGKILL");
  assert.equal(f.state.capture, 0);
  assert.deepEqual(f.writes, []);
  assert.throws(() => f.job.warm(handoff.signal));
  const result = f.prepare();
  await f.received;
  assert.equal(f.state.capture, 1);
  assert.deepEqual(f.writes, [
    JSON.stringify([candidate.region, candidate.label]) + "\n",
    "synthetic label crop",
  ]);
  f.finish(candidate.box);
  const step = await result;
  await assert.rejects(f.prepare());
  assert.equal(f.calls.length, 1);
  await f.job.beforeReview(step);
  f.job.allow(step);
  await f.consume(step);
  assert.equal(f.state.capture, 3);
});

test("a rejected handoff, Stop or changed owner tears down the empty verifier", async () => {
  for (const reason of ["handoff", "stop", "owner"]) {
    const f = verifier({
      ...candidate,
      owner: [123, "0xabc", 1, 0, 0, 500, 500],
    });
    const handoff = new AbortController();
    f.job.warm(handoff.signal);
    if (reason === "handoff") f.job.dispose();
    if (reason === "stop") handoff.abort();
    await assert.rejects(f.prepare());
    assert.equal(f.child.signalCode, "SIGKILL");
    assert.deepEqual(f.writes, []);
    assert.equal(f.state.capture, 0);
    f.job.dispose();
  }
});

test("Stop from either controller cancels OCR and cannot issue a proposal", async () => {
  for (const source of ["guard", "handoff"]) {
    const f = verifier(),
      handoff = new AbortController();
    f.job.warm(handoff.signal);
    const result = f.prepare();
    await f.received;
    (source === "guard" ? f.controller : handoff).abort();
    await assert.rejects(result, { name: "AbortError" });
    assert.equal(f.child.signalCode, "SIGKILL");
    assert.equal(f.calls.length, 1);
  }
});

test("a worker that exits before handoff is observed and never reused or retried", async () => {
  for (const success of [false, true]) {
    const f = verifier();
    f.job.warm(new AbortController().signal);
    if (success) f.finish(candidate.box);
    else f.fail();
    await new Promise(setImmediate);
    await assert.rejects(f.prepare());
    assert.deepEqual(f.writes, []);
    assert.equal(f.calls.length, 1);
  }
});

test("guided previews still compare every physical pixel from the same capture", async () => {
  const { state, prepare, job } = fixture();
  let calls = 0;
  const good = (request) => {
    calls++;
    assert.deepEqual(request, {
      name: "virtual",
      pixelWidth: 3456,
      pixelHeight: 2234,
      rect: { x: 200, y: 100, width: 240, height: 80 },
    });
    return {
      preview: {
        getSize: () => ({ width: 1440, height: 931 }),
        toJPEG: () => Buffer.from("preview"),
      },
      region: {
        ...request.rect,
        image: Buffer.alloc(240 * 80 * 4, state.shade),
      },
    };
  };
  state.pair = good;
  await prepare();
  assert.equal(
    await job.read(),
    "data:image/jpeg;base64," + Buffer.from("preview").toString("base64"),
  );
  for (const change of [
    (p) => {
      p.region.image[240 * 80 * 4 - 2]++;
    },
    (p) => {
      p.region.image = p.region.image.subarray(0, 20);
    },
    (p) => {
      p.region.width = 239;
    },
    (p) => {
      p.region.x++;
    },
    (p) => {
      p.preview.getSize = () => ({ width: 1440, height: 930 });
    },
    (p) => {
      delete p.region;
    },
    (p) => {
      delete p.preview;
    },
    (p) => {
      state.window = "changed";
    },
  ]) {
    state.pair = (request) => {
      const p = good(request);
      change(p);
      return p;
    };
    await assert.rejects(job.read(), /Paused/);
  }
  assert.equal(calls, 9);
});
test("raw fallback still needs a full frame and the original region", async () => {
  const { state, prepare, job } = fixture();
  await prepare();
  state.pair = () => ({ getSize: () => ({ width: 1440, height: 931 }) });
  await assert.rejects(job.read(), /Paused/);
  state.pair = () => ({
    getSize: () => ({ width: 3456, height: 2234 }),
    crop: () => ({ toBitmap: () => Buffer.alloc(240 * 80 * 4, 0) }),
  });
  await assert.rejects(job.read(), /Paused/);
});
