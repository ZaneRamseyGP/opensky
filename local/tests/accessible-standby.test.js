"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { promisify } = require("node:util");
const run = promisify(require("node:child_process").execFile);
const { prepare, snapshot, canScroll, findBar } = require("../live/accessible");
const { Desktop } = require("../live/browser");

// Isolated file-level test process. Even a failed fixture has no real bus.
process.env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent";
process.env.AT_SPI_BUS_ADDRESS = "unix:path=/nonexistent";
process.env.XDG_RUNTIME_DIR = "/nonexistent";
const target = {
  pid: 91,
  address: "0xab",
  rect: [0, 0, 800, 600],
  browser: true,
  title: "Synthetic",
  workspace: 1,
  class: "browser",
};

// Run the real stdin gate with an inert GI replacement. Importing the fake
// AT-SPI object, even without init(), emits a marker for ordering checks.
const fake = String.raw`
import json, os, runpy, sys
from types import SimpleNamespace as Obj
def version(name, number):
    assert (name, number) == ("Atspi", "2.0")
    for key in ("XDG_RUNTIME_DIR","DBUS_SESSION_BUS_ADDRESS","AT_SPI_BUS_ADDRESS"):
        assert key not in os.environ
    os.write(2,b"R")
def init():
    assert os.environ["DBUS_SESSION_BUS_ADDRESS"]=="unix:path=/nonexistent"
    assert os.environ["AT_SPI_BUS_ADDRESS"]=="unix:path=/nonexistent"
    assert os.environ["XDG_RUNTIME_DIR"]=="/nonexistent"
    os.write(2,b"I")
class Repository:
    @property
    def Atspi(self):
        os.write(2,b"A")
        return Obj(set_timeout=lambda *_:None, init=init, get_desktop=lambda _: 1,
                   CoordType=Obj(SCREEN=2, WINDOW=3))
def inspect(desktop,pid,rect,browser,space,find,mail,scroll,after_page_key):
    if after_page_key:
        assert not (find or mail or scroll)
        os.write(2,b"P")
    if find or scroll:
        assert (desktop,pid,rect,browser,space,mail)==(1,91,[0,0,800,600],True,2,False)
        assert find != scroll
        os.write(2, b"F" if find else b"S")
        return True
    assert (desktop,rect,browser,space,find,mail,scroll)==(1,[0,0,800,600],True,2,False,False,False)
    return dict(controls=[dict(name="Next",role="button",box=[10,20,90 if pid==91 else 999,40])],content="Fresh")
sys.modules["gi"]=Obj(require_version=version)
sys.modules["gi.repository"]=Repository()
sys.argv=sys.argv[1:]
main=runpy.run_path(sys.argv[0])["main"]
main.__globals__["inspect"]=inspect
print(json.dumps(main()))
`;

function lab(t) {
  const controller = new AbortController();
  const { signal } = controller;
  let child, job, launch;
  const worker = prepare(signal, (file, args, options) => {
    launch = { file, args, options };
    job = run(
      file,
      [...args.slice(0, 2), "-c", fake, ...args.slice(2)],
      options,
    );
    child = job.child;
    return job;
  });
  t.after(() => worker.close());
  const ready = Promise.race([
    once(child.stderr, "data").then(([data]) => data.toString()),
    job.catch(() => null),
  ]);
  return { launch, worker, controller, child, ready, job, signal };
}

test("standby gets no target or bus, then reads exactly once through the shared validator", async (t) => {
  const { launch, worker, ready, child, job, signal } = lab(t);
  assert.deepEqual(launch.options.env, {
    PATH: "/usr/bin",
    HOME: "/nonexistent",
    LANG: "C.UTF-8",
  });
  assert.equal(launch.args.length, 4);
  assert.equal(launch.args[3], "--standby");
  assert.equal(await ready, "R");
  assert.equal(await snapshot({ ...target, pid: -1 }, signal, worker), null);
  assert.equal(child.stdin.writableEnded, false);
  const fresh = await snapshot(target, signal, worker);
  assert.equal(fresh.content, "Fresh");
  assert.equal(fresh.controls[0].name, "Next");
  assert.equal((await job).stderr, "RAI");
  assert.equal(worker.start([], {}), undefined);
  await worker.close();
  assert.equal(child.exitCode, 0);
});

test("a post-key worker receives a single ordinary refresh request, gated on Chrome", async (t) => {
  for (const chrome of [false, true]) {
    const { worker, ready, job, signal } = lab(t);
    assert.equal(await ready, "R");
    const fresh = await snapshot({ ...target, chrome }, signal, worker, true);
    assert.equal(fresh.content, "Fresh");
    assert.equal((await job).stderr, chrome ? "RAIP" : "RAI");
    assert.equal(worker.start([], {}), undefined);
  }
});

test("Find and scan observers send no display information until a gated read", async (t) => {
  for (const [inspect, marker] of [
    [findBar, "F"],
    [canScroll, "S"],
  ]) {
    const { worker, ready, child, job, signal } = lab(t);
    assert.equal(await ready, "R");
    assert.equal(await inspect({ ...target, pid: -1 }, signal, worker), false);
    assert.equal(child.stdin.writableEnded, false);
    assert.equal(
      await inspect({ ...target, chrome: true }, signal, worker),
      true,
    );
    assert.equal((await job).stderr, "RAI" + marker);
    assert.equal(worker.start([], {}), undefined);
  }
});

test("prepared observations cannot bypass control bounds or leak data on Stop", async (t) => {
  const first = lab(t);
  assert.equal(
    await snapshot({ ...target, pid: 92 }, first.signal, first.worker),
    null,
  );
  assert.equal((await first.job).stderr, "RAI");
  const second = lab(t);
  assert.equal(await second.ready, "R");
  second.controller.abort();
  await assert.rejects(snapshot(target, second.signal, second.worker), {
    name: "AbortError",
  });
  await second.worker.close();
  assert.equal(second.child.signalCode, "SIGKILL");
  await assert.rejects(second.job, { stderr: "R" });
});

test("a foreground mismatch discards standby before dispatch, and after-read title races discard the result", async (t) => {
  for (const changeAt of [1, 2]) {
    const f = lab(t);
    assert.equal(await f.ready, "R");
    let checks = 0;
    const desktop = new Desktop({
      query: async () =>
        ++checks === changeAt ? { ...target, title: "Changed" } : target,
      verify: async () => true,
      describe: (t) => t,
      tree: { snapshot },
    });
    await assert.rejects(
      desktop.snapshot(target, f.signal, {
        semanticOnly: true,
        prepared: f.worker,
      }),
      { code: "CHANGED" },
    );
    await f.worker.close();
    assert.equal(checks, changeAt);
    if (changeAt === 1) await assert.rejects(f.job, { stderr: "R" });
    else assert.equal((await f.job).stderr, "RAI");
  }
});

test("a newly mapped tab warms one independent retry and drops it on focus loss or Stop", async () => {
  for (const outcome of ["ready", "changed", "stop"]) {
    const controller = new AbortController();
    const { signal } = controller;
    const events = [];
    const first = {};
    const retry = { close: () => events.push("closed") };
    let active = target,
      started;
    const desktop = new Desktop({
      query: async () => active,
      verify: async () => true,
      describe: (w) => w,
      tree: {
        prepare(s) {
          assert.equal(s, signal);
          events.push("prepare");
          started = performance.now();
          if (outcome === "changed") active = { ...target, title: "Other" };
          if (outcome === "stop") controller.abort();
          return retry;
        },
        async snapshot(t, s, worker) {
          assert.equal(s, signal);
          if (worker === first) {
            events.push("first");
            return null;
          }
          assert.equal(worker, retry);
          assert.ok(performance.now() - started >= 75);
          events.push("retry");
          return { content: "Ready", controls: [] };
        },
      },
    });
    const read = desktop.snapshot(target, signal, {
      semanticOnly: true,
      prepared: first,
    });
    if (outcome === "ready") assert.equal((await read).content, "Ready");
    else
      await assert.rejects(
        read,
        outcome === "changed" ? { code: "CHANGED" } : { name: "AbortError" },
      );
    assert.deepEqual(events, [
      "first",
      "prepare",
      ...(outcome === "ready" ? ["retry"] : []),
      "closed",
    ]);
  }
});
