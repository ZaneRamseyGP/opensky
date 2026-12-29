"use strict";
const child = require("node:child_process");

// One ephemeral read of a visible browser, no input or clipboard operations.
// The caller must treat all page text as untrusted, including control names.
function run(file, args, signal, input) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const job = child.execFile(
      "/usr/bin/" + file,
      args,
      {
        encoding: "buffer",
        signal,
        timeout: 1200,
        killSignal: "SIGKILL",
        maxBuffer: file === "grim" ? 8 * 1024 * 1024 : 2 * 1024 * 1024,
        ...(file === "tesseract"
          ? {
              env: {
                LANG: "C.UTF-8",
                OMP_THREAD_LIMIT: "1",
                HOME: "/nonexistent",
              },
            }
          : {}),
      },
      (err, out) => (err ? reject(err) : resolve(out)),
    );
    job.stdin?.on("error", () => {});
    job.stdin?.end(input);
  });
}
function check(ok) {
  if (!ok) throw Error("Unavailable");
}
const rect = (b) =>
  Array.isArray(b) &&
  b.length === 4 &&
  b.every((n) => Number.isSafeInteger(n) && Math.abs(n) < 100000) &&
  b[2] > 0 &&
  b[3] > 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const inside = ([x, y, w, h], [u, v, a, b]) =>
  x >= u && y >= v && x + w <= u + a && y + h <= v + b;
const area = ([, , w, h]) => w * h;

// Keep a single unobstructed rectangle. Exclude the entire footprint plus
// a margin, including same-process popups and pinned companion windows.
function avoid(box, other) {
  check(rect(other));
  const [x, y, w, h] = box,
    [u, v, a, b] = other,
    m = 12;
  if (u + a + m <= x || u - m >= x + w || v + b + m <= y || v - m >= y + h)
    return box;
  const choices = [
    [x, y, u - m - x, h],
    [x, y, w, v - m - y],
    [u + a + m, y, x + w - u - a - m, h],
    [x, v + b + m, w, y + h - v - b - m],
  ];
  const best = choices.filter(rect).sort((a, b) => area(b) - area(a))[0];
  check(best);
  return best;
}

async function view(t, signal) {
  const read = async (key) =>
    JSON.parse(await run("hyprctl", ["-j", key], signal));
  const [screens, clients, layers, active] = await Promise.all(
    ["monitors", "clients", "layers", "activewindow"].map(read),
  );
  check(screens.length > 0 && Array.isArray(clients));
  const m = screens.find((m) => m.focused) ?? screens[0];
  check(
    screens.filter((s) => s.id === m.id).length === 1 &&
      m.focused === true &&
      m.dpmsStatus === true &&
      Number.isSafeInteger(m.id) &&
      Number.isSafeInteger(m.activeWorkspace.id) &&
      m.transform === 0 &&
      Number.isInteger(m.scale) &&
      m.scale >= 1 &&
      m.specialWorkspace.name === "",
  );
  const bounds = [m.x, m.y, m.width / m.scale, m.height / m.scale];
  check(rect(bounds) && inside(t.rect, bounds));
  const matches = clients.filter((c) => c.address === t.address);
  check(matches.length === 1);
  for (const win of [active, matches[0]]) {
    check(
      win.visible === true &&
        win.mapped === true &&
        win.hidden === false &&
        win.pid === t.pid &&
        win.address === t.address &&
        win.class === t.class &&
        win.title === t.title &&
        win.monitor === m.id &&
        win.workspace.id === m.activeWorkspace.id &&
        same([...win.at, ...win.size], t.rect),
    );
  }
  check(active.stableId === matches[0].stableId);
  const [x, y, w, h] = t.rect;
  const top = t.app === true ? 48 : 146;
  let crop = [x + 12, y + top, w - 24, h - top - 16];
  check(rect(crop));
  for (const other of clients) {
    if (
      other.address === t.address ||
      other.mapped === false ||
      other.hidden === true
    )
      continue;
    if (
      other.visible === false &&
      !other.pinned &&
      other.workspace?.id !== m.activeWorkspace.id
    )
      continue;
    crop = avoid(crop, [...other.at, ...other.size]);
  }
  // Layer-shell 0 and 1 are behind windows. Top and overlay are above.
  const levels = layers[m.name].levels;
  check(same(Object.keys(levels).sort(), ["0", "1", "2", "3"]));
  for (const level of [levels[2], levels[3]]) {
    check(Array.isArray(level));
    for (const layer of level)
      crop = avoid(crop, [layer.x, layer.y, layer.w, layer.h]);
  }
  crop[2] = Math.min(crop[2], 1920);
  crop[3] = Math.min(crop[3], 1200);
  check(crop[2] >= 120 && crop[3] >= 60 && inside(crop, t.rect));
  return {
    crop,
    bounds,
    display: m.name,
    scale: m.scale,
    workspace: m.activeWorkspace.id,
    id: active.stableId,
  };
}

// Light browser pages often contain gray widget borders that Tesseract
// mistakes for extra letters. Stretch the dark text, leaving dark pages alone.
function contrast(ppm, offset, w, h) {
  let sum = 0;
  for (let i = offset; i < ppm.length; i += 48) sum += ppm[i + 1];
  if (sum * 16 < w * h * 224) return ppm;
  const head = Buffer.from("P5\n" + w + " " + h + "\n255\n");
  const gray = Buffer.allocUnsafe(head.length + w * h);
  head.copy(gray);
  for (let i = offset, j = head.length; i < ppm.length; i += 3, j++) {
    gray[j] = Math.min(255, (ppm[i] + 2 * ppm[i + 1] + ppm[i + 2]) * 0.55);
  }
  return gray;
}

function parse(tsv, crop) {
  const [x, y] = crop,
    lines = [];
  let last;
  for (const row of tsv.split("\n")) {
    const cols = row.split("\t");
    if (cols[0] !== "5" || cols.length !== 12) continue;
    const text = cols[11].trim();
    if (
      !text ||
      text.length > 160 ||
      /[\p{C}]/u.test(text) ||
      !(Number(cols[10]) >= 45)
    )
      continue;
    const key = cols.slice(1, 5).join(".");
    const [u, v, w, h] = cols.slice(6, 10).map(Number);
    const box = [x + u, y + v, w, h];
    check(rect(box) && inside(box, crop));
    if (
      last &&
      last.key === key &&
      u - last.right <= Math.max(last.height, h) * 1.7 &&
      last.name.length + 1 + text.length <= 200
    ) {
      last.name += " " + text;
      const [a, b, c, d] = last.box;
      const l = Math.min(a, x + u),
        top = Math.min(b, y + v);
      last.box = [
        l,
        top,
        Math.max(a + c, x + u + w) - l,
        Math.max(b + d, y + v + h) - top,
      ];
    } else {
      if (lines.length >= 64) break;
      lines.push((last = { key, name: text, box }));
    }
    last.right = u + w;
    last.height = h;
  }
  if (!lines.length) return null;
  const controls = lines.map(({ name, box }) => ({ name, role: "text", box }));
  const content = controls
    .map((c) => c.name)
    .join("\n")
    .slice(0, 3600);
  return { content, controls, source: "ocr" };
}
async function snapshot(target, signal) {
  signal?.throwIfAborted();
  try {
    check(process.env.HYPRLAND_INSTANCE_SIGNATURE && rect(target?.rect));
    const t = { ...target, rect: [...target.rect] };
    check(
      Number.isSafeInteger(t.pid) &&
        t.pid > 0 &&
        t.pid !== process.pid &&
        typeof t.address === "string" &&
        /^0x[0-9a-f]{1,16}$/i.test(t.address) &&
        typeof t.title === "string" &&
        t.title.trim() &&
        typeof t.class === "string",
    );
    const app =
      /^(?:gmail|chrome-mail\.google\.com__[a-z0-9_./-]*-[a-z0-9 _.-]+)$/i;
    const browser =
      /^(?:google-chrome(?:-stable)?|com\.google\.chrome|(?:org\.chromium\.)?chromium(?:-browser)?|(?:org\.mozilla\.)?firefox|brave(?:-browser)?|vivaldi-stable|microsoft-edge|opera|librewolf|zen-browser)$/i;
    check(t.app === true ? app.test(t.class) : browser.test(t.class));
    const deadline = AbortSignal.timeout(1600);
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const before = await view(t, stop),
      [x, y, w, h] = before.crop;
    const ppm = await run(
      "grim",
      ["-g", x + "," + y + " " + w + "x" + h, "-s", "1", "-t", "ppm", "-"],
      stop,
    );
    const head = Buffer.from("P6\n" + w + " " + h + "\n255\n");
    check(
      ppm.length === head.length + 3 * w * h &&
        ppm.subarray(0, head.length).equals(head),
    );
    check(same(before, await view(t, stop)));
    const out = await run(
      "tesseract",
      ["stdin", "stdout", "-l", "eng", "--psm", "11", "tsv"],
      stop,
      contrast(ppm, head.length, w, h),
    );
    const result = parse(out.toString(), before.crop);
    check(same(before, await view(t, stop)));
    stop.throwIfAborted();
    return result;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
module.exports = { snapshot };
