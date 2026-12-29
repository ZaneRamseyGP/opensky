"use strict";
const { execFile, spawn } = require("node:child_process");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const root = path.resolve(__dirname, "..");
function rectangle(str) {
  const m = /^(-?\d{1,6}),(-?\d{1,6}) ([1-9]\d{0,4})x([1-9]\d{0,4})$/.exec(str);
  if (!m || +m[3] < 4 || +m[4] < 4) throw Error("Drag across a larger area.");
  return m.slice(1).map(Number);
}
async function choose(signal, label) {
  signal.throwIfAborted();
  const task = exec(
    "/usr/bin/slurp",
    ["-c", "79e1cfff", "-b", "0a132355", "-s", "62c7c21c", "-w", "2"],
    { signal, timeout: 90000 },
  );
  task.child.stdin.end();
  let area;
  try {
    area = (await task).stdout.trim();
  } catch (e) {
    if (signal.aborted) signal.throwIfAborted();
    throw Error(
      e.code === "ENOENT" ? "Missing the area picker." : "Selection cancelled",
    );
  }
  rectangle(area);
  return area;
}
class Camera {
  constructor(
    { mode, region, target, current = false, latest = false, display = null },
    receive,
  ) {
    this.receive = receive;
    this.mode = mode;
    this.region = region;
    this.target = target;
    this.display = display;
    this.closed = false;
    rectangle(region);
    if (!["guide", "text", "track"].includes(mode))
      throw Error("Choose a viewing mode.");
    const args = [
      "-B",
      path.join(__dirname, "capture.py"),
      "--mode",
      mode,
      "--region=" + region,
    ];
    if (mode === "guide") {
      this.generation = 0;
      if (current) args.push(latest ? "--latest" : "--current");
    }
    if (display)
      args.push("--desktop-overlays=" + JSON.stringify(display.overlays));
    if (mode === "track") {
      rectangle(target);
      args.push("--target=" + target);
    }
    const child = (this.proc = spawn(
      path.join(root, "benchmarks/venv/bin/python"),
      args,
      { cwd: root, stdio: ["pipe", "pipe", "ignore"] },
    ));
    child.stdin.on("error", () => {});
    this.reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const fail = (text = "Screen stream closed. Select the area again.") => {
      if (this.closed) return;
      this.stop();
      receive({ type: "error", text });
    };
    this.reader.on("line", (line) => {
      if (this.closed) return;
      let item;
      try {
        item = JSON.parse(line);
      } catch {
        return fail("Invalid video data. Select the area again.");
      }
      if (item.type === "error") return fail(item.text);
      if (item.type === "ready") clearTimeout(this.startup);
      receive(item);
    });
    child.once("error", () => fail("Could not start the video reader."));
    child.once("close", () => fail());
    this.startup = setTimeout(
      () => fail("Timed out starting video. Select a single display."),
      12500,
    );
  }
  refresh(current, latest = false) {
    if (this.closed) return;
    let command = "refresh";
    if (this.mode === "guide") {
      if (typeof current === "boolean")
        command = current ? (latest ? "latest" : "current") : "timeline";
      command += " " + ++this.generation;
    }
    if (this.proc.stdin.writable) this.proc.stdin.write(command + "\n");
  }
  stop() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.startup);
    this.reader.close();
    this.proc.stdin.end();
    if (this.proc.exitCode == null) {
      this.proc.kill("SIGTERM");
      const timer = setTimeout(() => {
        if (this.proc.exitCode == null && this.proc.signalCode == null)
          this.proc.kill("SIGKILL");
      }, 1300);
      timer.unref();
      this.proc.once("exit", () => clearTimeout(timer));
    }
  }
}
module.exports = { Camera, choose, rectangle };
