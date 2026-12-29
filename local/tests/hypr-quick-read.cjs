"use strict";
// Only inside tests/hypr/run.sh. There are no user windows, input devices,
// model workers or remote providers. Time from Select/Redirect to Session.emit.
// The GTK draw clock is separate from compositor presentation.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const { createInterface } = require("node:readline");
const { setTimeout: wait } = require("node:timers/promises");
assert.equal(process.env.HOME, "/sandbox");
assert.equal(process.env.XDG_RUNTIME_DIR, "/run/w");
assert.ok(fs.existsSync("/check/inner.sh") && fs.existsSync("/run/w/session"));
for (const path of [
  "/home",
  "/dev/input",
  "/run/user",
  "/dev/dri/card0",
  "/tools/opensky",
])
  assert.ok(!fs.existsSync(path));
const ctl = (key) =>
  JSON.parse(execFileSync("/usr/bin/hyprctl", ["-j", key], { timeout: 1200 }));
assert.deepEqual(
  ctl("monitors").map((m) => [m.name, m.width, m.height, m.scale]),
  [["WAYLAND-1", 3456, 2234, 2]],
);
assert.deepEqual(ctl("clients"), []);
const { Session } = require("../live/session");
const clock = () => Number(process.hrtime.bigint()) / 1e6;

// The selected rectangle and all labels belong to this inert fixture.
// Queue one repaint at a time. Its acknowledgement is emitted only after
// another compositor tick so a redirect need not race the previous frame.
const gtk = String.raw`
import os,sys,json,gi,time,math
from pathlib import Path
assert os.environ["HOME"]=="/sandbox" and os.environ["XDG_RUNTIME_DIR"]=="/run/w"
assert not Path("/dev/input").exists() and not Path("/home").exists()
gi.require_version("Gtk","3.0")
from gi.repository import Gtk,GLib
overlay=sys.argv[1]=="cover"
window=Gtk.Window(title="Opensky Overlay" if overlay else "Private target")
window.set_decorated(False)
if not overlay:
    window.set_size_request(440,160)
    window.set_resizable(False)
else:
    window.set_accept_focus(False)
current=None
pending=False
def draw(widget,cr):
    global pending
    cr.set_source_rgb(.97,.97,.97)
    cr.paint()
    if overlay:
        cr.set_source_rgb(.91,.11,.06)
        cr.paint()
    elif current:
        rgb,number,shape=current
        cr.set_source_rgb(*[n/255 for n in rgb])
        if shape=="circle":
            cr.arc(71,80,32,0,math.tau)
        else:
            cr.rectangle(39,48,64,64)
        cr.fill()
        if shape=="double":
            cr.rectangle(355,58,44,44)
            cr.fill()
        cr.set_source_rgb(.10,.10,.10)
        cr.select_font_face("DejaVu Sans")
        cr.set_font_size(27)
        cr.move_to(130,90)
        cr.show_text("Status: "+str(number))
    if pending:
        pending=False
        stamp=time.monotonic_ns()/1e6
        def tick(widget,frame_clock):
            print(stamp,flush=True)
            return False
        widget.add_tick_callback(tick)
    return True
def change(fd,event):
    global current,pending
    line=sys.stdin.readline()
    if not line:
        Gtk.main_quit()
        return False
    current=json.loads(line)
    pending=True
    window.queue_draw()
    return True
GLib.io_add_watch(sys.stdin,GLib.IO_IN|GLib.IO_HUP,change)
window.connect("draw",draw)
window.show_all()
Gtk.main()
`;
const launch = (kind) =>
  spawn("/usr/bin/python", ["-B", "-c", gtk, kind], {
    env: { ...process.env, GDK_BACKEND: "wayland" },
    stdio: ["pipe", "pipe", "inherit"],
  });

async function until(fn, reason, ms = 3000) {
  const end = clock() + ms;
  do {
    const value = fn();
    if (value) return value;
    await wait(5);
  } while (clock() < end);
  const windows = ctl("clients").map((w) => ({
    size: w.size,
    title: w.title,
    mapped: w.mapped,
  }));
  throw Error(
    "Timed out waiting for " + reason + " " + JSON.stringify(windows),
  );
}

async function run() {
  const target = launch("target");
  const ticks = createInterface({ input: target.stdout });
  const stamps = [];
  ticks.on("line", (line) => stamps.push(Number(line)));
  const draw = async (color, number, shape) => {
    assert.equal(target.exitCode, null);
    target.stdin.write(JSON.stringify([color, number, shape]) + "\n");
    return await until(() => stamps.shift(), "fresh GTK draw");
  };
  let cover, session;
  try {
    const win = await until(() => {
      const clients = ctl("clients");
      assert.ok(
        clients.every(
          (w) => w.pid === target.pid && w.title === "Private target",
        ),
      );
      return clients.find(
        (w) => w.mapped && !w.hidden && w.size[0] === 440 && w.size[1] === 160,
      );
    }, "the single inert window");
    // Allow the compositor's initial window animation to settle.
    await wait(600);
    const [owner] = ctl("clients");
    assert.equal(owner.address, win.address);
    const [x, y] = owner.at;
    const area = x + 10 + "," + (y + 10) + " 420x140";
    const replies = [],
      clips = [],
      samples = [];
    let fallback = 0,
      selected = 0;
    session = new Session({
      chooseArea: async () => {
        selected++;
        return area;
      },
      emit: (state) => {
        if (
          state.result ||
          (state.stage === "idle" && state.status !== "Ready")
        )
          replies.push({
            at: clock(),
            goal: state.goal,
            result: state.result,
            source: state.detail,
            status: state.status,
          });
      },
      actions: {
        onState() {
          return () => {};
        },
        busy: () => false,
        run() {
          assert.fail("no actions in this fixture");
        },
      },
      models: {
        stop() {},
        guide: async (clip) => {
          assert.ok(clip?.length > 100);
          fallback++;
          return "fallback";
        },
      },
    });
    const frame = session.frame.bind(session);
    session.frame = (item) => {
      if (item.type === "video")
        clips.push({
          generation: item.generation,
          ocr: item.ocr,
          proof: item.evidence || null,
        });
      return frame(item);
    };
    const palette = [
      ["Blue", [28, 77, 226]],
      ["Green", [13, 182, 37]],
      ["Orange", [246, 133, 23]],
      ["Purple", [150, 32, 221]],
      ["Red", [232, 21, 25]],
      ["Yellow", [248, 226, 18]],
    ];
    async function measure(index, kind) {
      const [name, rgb] = palette[index % palette.length];
      const number = 16 + index * 7;
      const shape = index % 2 ? "circle" : "square";
      const goal =
        kind === "select"
          ? "What color is the " + shape + " and what number is shown?"
          : "What is the color of the " + shape + " and the status number?";
      const at = await draw(rgb, number, shape);
      const before = replies.length;
      const begin = clock();
      if (kind === "select") await session.select("guide", false, goal);
      else session.redirect(goal);
      const result = await until(
        () => replies.slice(before).find((s) => s.goal === goal),
        kind + " reply",
      );
      const row = {
        kind,
        expected: name + " · " + number,
        result: result.result,
        source: result.source,
        requestMs: +(result.at - begin).toFixed(1),
        drawMs: +(result.at - at).toFixed(1),
      };
      if (result.result !== row.expected) row.clip = clips.at(-1);
      samples.push(row);
      console.log("READ", JSON.stringify(row));
    }
    for (let i = 0; i < 6; i++) {
      // Start a fresh production camera before each pair. The second target
      // changes while streaming, with a different prompt and generation.
      await measure(2 * i, "select");
      await measure(2 * i + 1, "redirect");
      if (i !== 5) session.stop();
    }
    assert.equal(selected, 6);
    const refuse = async (goal) => {
      const prev = replies.length;
      session.redirect(goal);
      const next = await until(
        () => replies.slice(prev).find((s) => s.goal === goal),
        "fallback",
      );
      assert.equal(next.result, "fallback");
      assert.equal(clips.at(-1).proof, null);
    };
    await draw([19, 195, 40], 65, "double");
    await refuse("What color is this square?");
    cover = launch("cover");
    await until(
      () =>
        ctl("clients").find(
          (c) => c.pid === cover.pid && c.mapped && c.size[0] >= 1200,
        ),
      "cover",
    );
    await wait(475);
    // Freshly authorize a smaller selection while two windows overlap it.
    // The cover is uniform red and would be eligible by visual evidence alone.
    session.stop();
    const prev = replies.length;
    await session.select("guide", false, "What color is this area?");
    const next = await until(() => replies[prev], "covered selection fallback");
    assert.equal(next.result, "fallback");
    assert.equal(clips.at(-1).proof, null);
    session.redirect("What color is this region?");
    const camera = session.camera;
    session.stop();
    const count = replies.length;
    await wait(200);
    assert.ok(camera.closed);
    assert.equal(replies.length, count);
    assert.equal(session.state.result, "");
    function stats(kind, key) {
      const rows = samples.filter(
        (r) =>
          r.kind === kind &&
          r.result === r.expected &&
          r.source === "Local color + text",
      );
      const ms = rows.map((r) => r[key]).sort((a, b) => a - b);
      const i = Math.floor(ms.length / 2);
      return {
        correct: ms.length,
        attempted: 6,
        medianMs: ms.length
          ? +((ms[i] + ms[Math.floor((ms.length - 1) / 2)]) / 2).toFixed(1)
          : null,
        maxMs: ms.at(-1) ?? null,
      };
    }
    const summary = {
      select: stats("select", "requestMs"),
      redirect: stats("redirect", "requestMs"),
      updateFromGtkDraw: stats("redirect", "drawMs"),
      ambiguous: "fallback",
      covered: "fallback",
      stop: "passed",
      modelCalls: 0,
      fallbackAttempts: fallback,
    };
    console.log("QUICK_READ", JSON.stringify(summary));
    assert.equal(summary.select.correct, 6);
    assert.equal(summary.redirect.correct, 6);
  } finally {
    session?.dispose();
    ticks.close();
    cover?.kill();
    target.kill();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
