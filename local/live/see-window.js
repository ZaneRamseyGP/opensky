"use strict";
// The picture of the windows a request is about, for the cloud model.
//
// Only the chosen windows and their own menus: the compositor draws each window
// alone, so nothing beside, behind or over it is in the picture. A field that the
// app itself marks as a password field is covered. Nothing is searched for or read
// before a picture is given out. The same picture is never given out twice.
//
// It decides nothing about pressing, and it sends nothing itself.
const { spawn } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");
const path = require("node:path");
const { stayLocal } = require("./cloud-text");

const QUALITY = 82;
const WAIT = 4000; // For the whole look. Later than this there is no picture.
// How long the app may take to say where its menus are. One that was late twice
// in a row gets the short time from then on.
const TELL = [450, 200];
const CALM = 60; // How long nothing may have changed after an input, in ms.
const FADES = 350; // How long what is still fading in is waited for, in ms. Tips take up to 300.
const SLOW = 380; // How long an app has to show anything at all after one.
const PAD = 3; // Around a covered place, in points of the screen.
const COVER = [104, 110, 122]; // One plain colour, so nothing shines through.
const NOTHING = [28, 30, 34]; // Between two windows, and around a menu.
// Not the same colour to a person.
const differ = (a, b) =>
  a !== b &&
  Math.abs((a & 255) - (b & 255)) +
    Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) +
    Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)) >
    14;
const pack = ([r, g, b]) => (r | (g << 8) | (b << 16)) >>> 0;
const whole = Number.isSafeInteger;
const rect = (b) => Array.isArray(b) && b.length === 4 && b.every(whole) && b[2] > 0 && b[3] > 0;
const right = (b) => b[0] + b[2];
const low = (b) => b[1] + b[3];
const over = (a, b) => a[0] < right(b) && b[0] < right(a) && a[1] < low(b) && b[1] < low(a);
const grown = ([x, y, w, h], d) => [x - d, y - d, w + 2 * d, h + 2 * d];
const inside = (a, b) => a[0] >= b[0] && a[1] >= b[1] && right(a) <= right(b) && low(a) <= low(b);

class NoPicture extends Error {
  constructor(why) {
    super(why);
    this.why = why;
  }
}
// What the person hears, or the model if it can go on without.
const said = {
  local: "You asked me to keep this on this computer, so I didn't make a picture.",
  off: "Sharing pictures with Claude is off.",
  gone: "That window is gone.",
  moved: "The window kept changing, so I didn't make a picture.",
  failed: "I couldn't make a picture of the window.",
};

function run(file, args, { signal, ms = 1500, most = 80 * 1024 * 1024 } = {}) {
  return new Promise((done, fail) => {
    signal?.throwIfAborted();
    const job = spawn(file, args, { stdio: ["ignore", "pipe", "ignore"] });
    const parts = [];
    let size = 0;
    const stop = () => job.kill("SIGKILL");
    const timer = setTimeout(stop, ms);
    signal?.addEventListener("abort", stop, { once: true });
    job.stdout.on("data", (d) => {
      parts.push(d);
      if ((size += d.length) > most) stop();
    });
    job.once("error", fail);
    job.once("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) fail(signal.reason);
      else if (code !== 0) fail(new NoPicture("failed"));
      else done(Buffer.concat(parts, size));
    });
  });
}
function image(ppm) {
  const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 40).toString("latin1"));
  const width = Number(m?.[1]),
    height = Number(m?.[2]);
  if (!(width > 0 && width <= 16384 && height > 0 && height <= 16384) || ppm.length !== m[0].length + 3 * width * height) throw new NoPicture("failed");
  const px = new Uint32Array(width * height);
  for (let i = 0, j = m[0].length; i < px.length; i++, j += 3) px[i] = ppm[j] | (ppm[j + 1] << 8) | (ppm[j + 2] << 16);
  return { px, width, height, raw: ppm };
}
// The one window, drawn alone by the compositor, with its menus as far as they lie
// over it. It is the same if another window hides it. "full": every pixel of it.
async function single(client, signal, full = false) {
  if (!/^[0-9a-f]{1,16}$/i.test(client.stableId || "")) throw new NoPicture("failed");
  const quick = await require("./see-point-hand").shared("eyes").window(client.stableId, signal, full ? undefined : client.size);
  if (quick) return quick;
  return image(await run("/usr/bin/grim", ["-T", client.stableId, "-t", "ppm", "-"], { signal }));
}
// A part of the screen. Only for the part of a menu outside its window, and never
// handed on: menuPart() keeps what is certainly the menu.
async function area([x, y, w, h], signal) {
  return image(await run("/usr/bin/grim", ["-g", `${x},${y} ${w}x${h}`, "-t", "ppm", "-"], { signal }));
}

// Password fields and menus, as the app itself tells.
class Places {
  #child = null;
  #waiting = null;
  #count = 0;
  #line = Promise.resolve();
  constructor({ launch = spawn, env = process.env } = {}) {
    Object.assign(this, { launch, env });
  }
  start() {
    if (this.#child) return;
    const bus = {};
    for (const key of ["DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS"])
      if (/^unix:(?:path=\/|abstract=)[^;\r\n]+$/.test(this.env[key] || "")) bus[key] = this.env[key];
    if (!Object.keys(bus).length) return;
    const child = this.launch("/usr/bin/python3", ["-I", "-B", path.join(__dirname, "see-mask.py")], {
      env: { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.#child = child;
    const gone = () => {
      if (this.#child === child) this.#child = null;
      if (this.#waiting?.child === child) this.#waiting.done(null);
    };
    child.once("error", gone);
    child.once("close", gone);
    child.stdin.on("error", () => {});
    let rest = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (part) => {
      rest += part;
      if (rest.length > 8e6) return child.kill("SIGKILL");
      for (let end; (end = rest.indexOf("\n")) >= 0; ) {
        let reply = null;
        try {
          reply = JSON.parse(rest.slice(0, end));
        } catch {}
        rest = rest.slice(end + 1);
        if (this.#waiting?.child === child && reply?.id === this.#waiting.id) this.#waiting.done(reply);
      }
    });
    child.stdin.write(JSON.stringify(bus) + "\n");
  }
  close() {
    this.#child?.kill("SIGKILL");
    this.#child = null;
  }
  // One entry a window, or null when nothing could be asked.
  read(windows, options) {
    // One after the other: a question that was given up may still be under way.
    const turn = this.#line.then(() => this.#ask(windows, options));
    this.#line = turn.catch(() => {});
    return turn;
  }
  async #ask(windows, { signal, ms = 1500 } = {}) {
    signal?.throwIfAborted();
    this.start();
    const child = this.#child;
    if (!child) return null;
    const id = ++this.#count;
    const reply = await new Promise((done) => {
      this.#waiting = { child, id, done };
      const stop = () => {
        child.kill("SIGKILL");
        done(null);
      };
      const timer = setTimeout(stop, ms);
      signal?.addEventListener("abort", stop, { once: true });
      this.#waiting.end = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
      };
      child.stdin.write(JSON.stringify({ id, windows }) + "\n");
    });
    this.#waiting.end();
    this.#waiting = null;
    signal?.throwIfAborted();
    return Array.isArray(reply?.windows) && reply.windows.length === windows.length ? reply.windows : null;
  }
}

// The part of a menu that lies outside its window. What the app says about its place
// can be some points off, and its round corners and shadow show what lies behind. So
// only what lies between points of the menu's own plain colour is taken: a menu has
// no holes and no inward corners, so all of that is the menu.
// shot: the screen around it. at: where that is. Answers a mask, or null in doubt.
function menuPart({ px, width: W, height: H }, at, box, scale) {
  const [x0, y0, x1, y1] = [box[0] - at[0], box[1] - at[1], right(box) - at[0], low(box) - at[1]].map((v) => Math.round(v * scale));
  const clamp = (v, m) => Math.max(0, Math.min(m, v));
  const [a, b, c, d] = [clamp(x0, W), clamp(y0, H), clamp(x1, W), clamp(y1, H)];
  if (c - a < 12 * scale || d - b < 8 * scale) return null;
  const count = new Map();
  for (let y = b; y < d; y += 2) for (let x = a; x < c; x += 2) count.set(px[y * W + x], (count.get(px[y * W + x]) || 0) + 1);
  let colour = 0,
    most = 0;
  for (const [p, n] of count) if (n > most) ((most = n), (colour = p));
  // Pieces of that colour that hang together.
  const seen = new Uint8Array(W * H);
  const mask = new Uint8Array(W * H);
  const slack = Math.round(26 * scale);
  const box4 = [W, H, -1, -1];
  const stack = [];
  const parts = [];
  let spill = false;
  for (let sy = b; sy < d; sy++)
    for (let sx = a; sx < c; sx++) {
      const s = sy * W + sx;
      if (seen[s] || px[s] !== colour) continue;
      const list = [];
      let e = [W, H, -1, -1];
      seen[s] = 1;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop(),
          x = i % W,
          y = (i - x) / W;
        list.push(i);
        if (x < e[0]) e[0] = x;
        if (y < e[1]) e[1] = y;
        if (x > e[2]) e[2] = x;
        if (y > e[3]) e[3] = y;
        if (x > 0 && !seen[i - 1] && px[i - 1] === colour) ((seen[i - 1] = 1), stack.push(i - 1));
        if (x < W - 1 && !seen[i + 1] && px[i + 1] === colour) ((seen[i + 1] = 1), stack.push(i + 1));
        if (y > 0 && !seen[i - W] && px[i - W] === colour) ((seen[i - W] = 1), stack.push(i - W));
        if (y < H - 1 && !seen[i + W] && px[i + W] === colour) ((seen[i + W] = 1), stack.push(i + W));
      }
      if (list.length < 0.04 * (c - a) * (d - b)) continue;
      // It runs on beyond the menu: this is something behind it, of the same colour.
      if (e[0] < x0 - slack || e[1] < y0 - slack || e[2] > x1 + slack || e[3] > y1 + slack || (e[0] === 0 && at[0] > 0) || (e[1] === 0 && at[1] > 0) || e[2] === W - 1 || e[3] === H - 1) spill = true;
      else parts.push({ list, e });
    }
  parts.sort((p, q) => q.list.length - p.list.length);
  // Then only a piece that fills the menu by itself is the menu, with what lies between its edges.
  if (!parts.length || (spill && parts[0].list.length < 0.4 * (c - a) * (d - b))) return null;
  const main = parts[0].e;
  for (const { list, e } of parts) {
    if (spill && (e[0] < main[0] || e[1] < main[1] || e[2] > main[2] || e[3] > main[3])) continue;
    for (const i of list) mask[i] = 1;
    box4[0] = Math.min(box4[0], e[0]);
    box4[1] = Math.min(box4[1], e[1]);
    box4[2] = Math.max(box4[2], e[2]);
    box4[3] = Math.max(box4[3], e[3]);
  }
  if (box4[2] < 0) return null;
  const [l, t, r, u] = box4;
  // Between two of its points in a row or a column.
  for (let again = 0; again < 3; again++) {
    for (let y = t; y <= u; y++) {
      let f = -1,
        g = -1;
      for (let x = l; x <= r; x++) if (mask[y * W + x]) ((f = f < 0 ? x : f), (g = x));
      if (f >= 0) mask.fill(1, y * W + f, y * W + g + 1);
    }
    for (let x = l; x <= r; x++) {
      let f = -1,
        g = -1;
      for (let y = t; y <= u; y++) if (mask[y * W + x]) ((f = f < 0 ? y : f), (g = y));
      if (f >= 0) for (let y = f; y <= g; y++) mask[y * W + x] = 1;
    }
  }
  let n = 0;
  for (let y = t; y <= u; y++) for (let x = l; x <= r; x++) n += mask[y * W + x];
  // Nearly a full rectangle, and about as large as it was said to be.
  if (n < 0.9 * (r - l + 1) * (u - t + 1) || r - l + 1 < 0.6 * (x1 - x0) || u - t + 1 < 0.6 * (y1 - y0)) return null;
  return { mask, box: [l, t, r - l + 1, u - t + 1] };
}

function fill({ px, width: W, height: H }, [x, y, w, h], colour, pad = 0) {
  const a = Math.max(0, Math.floor(x - pad)),
    b = Math.max(0, Math.floor(y - pad)),
    c = Math.min(W, Math.ceil(x + w + pad)),
    d = Math.min(H, Math.ceil(y + h + pad));
  for (let r = b; r < d; r++) if (c > a) px.fill(colour, r * W + a, r * W + c);
}
// Averages whole blocks of pixels, so nothing of the full size is left.
function scaled({ px, width: W, height: H }, w, h) {
  if (w === W && h === H) return px;
  const out = new Uint32Array(w * h);
  const fx = W / w,
    fy = H / h;
  const xs = Array.from({ length: w }, (_, i) => [Math.floor(i * fx), Math.max(Math.floor(i * fx) + 1, Math.min(W, Math.round((i + 1) * fx)))]);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * fy),
      y1 = Math.max(y0 + 1, Math.min(H, Math.round((y + 1) * fy)));
    for (let x = 0; x < w; x++) {
      const [x0, x1] = xs[x];
      let r = 0,
        g = 0,
        b = 0;
      for (let j = y0; j < y1; j++)
        for (let i = j * W + x0, e = j * W + x1; i < e; i++) {
          const p = px[i];
          r += p & 255;
          g += (p >> 8) & 255;
          b += (p >> 16) & 255;
        }
      const n = (x1 - x0) * (y1 - y0);
      out[y * w + x] = (((r / n + 0.5) | 0) | (((g / n + 0.5) | 0) << 8) | (((b / n + 0.5) | 0) << 16)) >>> 0;
    }
  }
  return out;
}
// Whether "two" shows what "one" did and nothing new, however strong it is drawn: compared
// piece by piece without the shade. A piece that was plain ground and has something in it now is
// new, however small: a button that only shows while its window has the keyboard. A caret is not.
function sameShapes(one, two, SIDE = 16) {
  if (one.width !== two.width || one.height !== two.height) return false;
  const light = (p) => ((p >> 16) & 255) * 0.3 + ((p >> 8) & 255) * 0.59 + (p & 255) * 0.11;
  const n = SIDE * SIDE, across = new Float64Array(2 * SIDE);
  const new4 = [Infinity, Infinity, -1, -1];
  let odd = 0, top = Infinity, low = 0;
  for (let y = 0; y + SIDE <= one.height; y += SIDE)
    for (let x = 0; x + SIDE <= one.width; x += SIDE) {
      let a = 0, b = 0, aa = 0, bb = 0, ab = 0, ra = 0, rb = 0;
      across.fill(0);
      for (let v = y; v < y + SIDE; v++) {
        let c = 0, d = 0;
        for (let u = x, k = v * one.width + x; u < x + SIDE; u++, k++) {
          const p = light(one.px[k]), q = light(two.px[k]);
          (c += p), (d += q), (aa += p * p), (bb += q * q), (ab += p * q);
          (across[u - x] += p), (across[SIDE + u - x] += q);
        }
        (a += c), (b += d), (ra += (c * c) / SIDE), (rb += (d * d) / SIDE);
      }
      let ca = 0, cb = 0;
      for (let i = 0; i < SIDE; i++) (ca += across[i] ** 2 / SIDE), (cb += across[SIDE + i] ** 2 / SIDE);
      // Plain ground, or a line from side to side such as the edge of a title bar or a field.
      const [one0, two0] = [Math.min(aa - ra, aa - ca) / n < 20, Math.min(bb - rb, bb - cb) / n < 20];
      if (one0 && two0) continue;
      if (one0) {
        const all = new Float64Array(n);
        for (let v = 0, k = 0; v < SIDE; v++) for (let u = 0; u < SIDE; u++) all[k++] = light(two.px[(y + v) * one.width + x + u]);
        const ground = all.sort()[n >> 1];
        for (let v = y; v < y + SIDE; v++)
          for (let u = x, k = v * one.width + x; u < x + SIDE; u++, k++) {
            if (Math.abs(light(two.px[k]) - ground) < 16) continue;
            (new4[0] = Math.min(new4[0], u)), (new4[1] = Math.min(new4[1], v)), (new4[2] = Math.max(new4[2], u)), (new4[3] = Math.max(new4[3], v));
          }
        if (new4[2] - new4[0] > 2 || new4[3] - new4[1] > 48) return false;
        continue;
      }
      // A field that gets the caret loses the pale example in it: one line at most.
      if (two0) {
        (top = Math.min(top, y)), (low = Math.max(low, y + SIDE));
        if (low - top <= 3 * SIDE) continue;
      }
      const [va, vb] = [aa / n - (a / n) ** 2, bb / n - (b / n) ** 2];
      // Light on dark where it was dark on light is the same thing, marked.
      if (Math.abs((ab / n - (a / n) * (b / n)) / Math.sqrt(Math.max(va, 1) * Math.max(vb, 1))) > 0.8) continue;
      if (++odd > 2) return false;
    }
  return true;
}
function jpeg(px, width, height) {
  const data = Buffer.allocUnsafe(4 * width * height);
  for (let i = 0, o = 0; i < px.length; i++, o += 4) {
    const p = px[i];
    data[o] = (p >> 16) & 255;
    data[o + 1] = (p >> 8) & 255;
    data[o + 2] = p & 255;
    data[o + 3] = 255;
  }
  return require("electron").nativeImage.createFromBitmap(data, { width, height }).toJPEG(QUALITY);
}
// Nothing a person would call a change. A caret that blinks is not one.
// skip: places in the picture that are left out.
// The pieces of the picture that differ from the same place in a grey one of the screen, as
// boxes on the screen. The two are drawn differently, so only their mean brightness counts.
function strays({ px, width, height, at, owner }, pic, skip = [], size = 8) {
  const out = [], hidden = pack(COVER), n = Math.round(size * pic.scale);
  for (let y = 0; y + size <= height; y += size)
    for (let x = 0; x + size <= width; x += size) {
      const box = [at[0] + x, at[1] + y, size, size];
      const l = Math.round((box[0] - pic.x) * pic.scale), t = Math.round((box[1] - pic.y) * pic.scale);
      if (l < 0 || t < 0 || l + n > pic.w || t + n > pic.h || !owner[y * width + x] || !owner[(y + size - 1) * width + x + size - 1]) continue;
      let one = 0, two = 0, covered = false;
      for (let r = 0; r < size; r += 2)
        for (let i = (y + r) * width + x, end = i + size; i < end; i += 2) {
          const v = px[i] & 0xffffff;
          covered ||= v === hidden;
          one += 0.299 * (v & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v >> 16);
        }
      for (let r = 0; r < n; r += 2) for (let i = (t + r) * pic.w + l, end = i + n; i < end; i += 2) two += pic.gray[i];
      if (covered || Math.abs(one / (size / 2) ** 2 - two / Math.ceil(n / 2) ** 2) < 40 || skip.some((b) => over(b, box))) continue;
      out.push(box);
    }
  return out;
}
function alikePictures(a, b, skip = []) {
  // An old picture whose pixels were let go is like none.
  if (!a || !b || a.width !== b.width || a.height !== b.height || a.px.length !== b.px.length) return false;
  let l = Infinity,
    t = Infinity,
    r = -1,
    u = -1;
  for (let i = 0; i < a.px.length; i++)
    if (a.px[i] !== b.px[i] && differ(a.px[i], b.px[i])) {
      const x = i % a.width,
        y = (i - x) / a.width;
      if (skip.some((s) => x >= s[0] && x < right(s) && y >= s[1] && y < low(s))) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > u) u = y;
      if (r - l > 1 && (r - l > 2 || u - t < 9)) return false;
    }
  return r < 0 || (r - l <= 1 && u - t >= 9 && u - t <= 48);
}

// Whether next to nothing is different: less than one in 150 points.
function few(a, b) {
  if (a.width !== b.width || a.height !== b.height || a.px.length !== b.px.length) return false;
  let n = 0;
  for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i] && differ(a.px[i], b.px[i])) n++;
  return n * 150 < a.px.length;
}

// A window with a document or a page of its own, not a dialog of another one: its
// title ends with the name of the app, as "Plan.ods — LibreOffice Calc" does. Every
// window of an office program or a browser has the same process, so that tells nothing.
const plain = (s) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
function apart({ title, class: app }) {
  const name = plain(String(title ?? "").split(/\s[-–—]\s/).slice(1).at(-1));
  const its = plain(String(app ?? "").split(".").at(-1));
  return name.length > 2 && its.length > 2 && (its.includes(name) || name.includes(its));
}

// A dialog or another small window that belongs to the chosen one: of the same app,
// and either it came up during the task or it lies on top of the chosen window and
// can't be a document of its own. Other windows of the app stay out.
function family(clients, chosen, before = []) {
  const main = clients.filter((c) => chosen.includes(c.address));
  return clients
    .filter((c) => !chosen.includes(c.address) && c.mapped && !c.hidden && !apart(c))
    .filter((c) => main.some((m) => m.pid === c.pid && m.workspace?.id === c.workspace?.id && !before.includes(c.address) && c.floating && over([...c.at, ...c.size], [...m.at, ...m.size])))
    .map((c) => c.address);
}

class SeeWindow {
  #places;
  #given = [];
  #last = null;
  #late = new Map();
  #restless = new Map();
  constructor({
    permitted = () => true,
    read = require("./hypr-info").read,
    places = new Places(),
    take = single,
    screen = area,
    encode = jpeg,
    rest = (box, skip, signal) => require("./see-point-hand").shared("eyes").settle(box, { quiet: CALM, first: CALM, most: 500, skip, signal }),
    agree = take === single ? (client, signal) => require("./see-point-hand").shared("eyes").agree(client.stableId, signal, FADES) : null,
    wait = WAIT,
  } = {}) {
    Object.assign(this, { permitted, read, take, screen, encode, rest, agree, wait });
    this.#places = places;
  }
  // Can be called as soon as a task begins.
  start() {
    this.#places.start();
    require("./see-point-hand").shared("eyes").start();
    require("./see-point-words").shared().warm(3);
  }
  close() {
    this.#places.close();
    this.forget();
  }
  // For a new conversation, which has no pictures yet.
  forget() {
    this.#given = [];
    this.#last = null;
    this.#restless.clear();
  }
  // windows: addresses the request is about, the one to work in last.
  // since: when the task last pressed or typed something. The picture is then taken
  // when the window has come to rest, and a window that shows nothing new yet gets a
  // moment longer.
  // big: only a large change is something new. After the wheel turned, a scroll bar
  // that lights up comes before the page moves.
  // slow: how long that moment is, in ms, for something that is still loading.
  // own: places on the screen that light up under the pointer. That is nothing new.
  // rises: the last step may have brought something up that is still fading in.
  // beside: called as soon as the picture is certain, for whoever has to look at the
  // same moment.
  // Answers { ok: true, picture, same, n, text, place, spot, cut }
  // or { ok: false, why, text }.
  async look(windows, options = {}) {
    try {
      const from = performance.now();
      let shot = await this.#take(windows, options),
        takes = 1;
      const { since, own = [], slow = SLOW, big = false } = options;
      while (since !== undefined && performance.now() - since < slow && this.#still(shot, own, big)) {
        await sleep(20, undefined, { signal: options.signal });
        shot = await this.#take(windows, options);
        takes++;
      }
      if (shot.agreed) {
        // What is needed anyway is done while that second look is taken.
        const t0 = performance.now(), { ms } = shot, address = windows.at(-1);
        shot.image = this.encode(shot.px, shot.width, shot.height);
        const t1 = performance.now(), then = await shot.agreed;
        if (then) then.calm ? this.#restless.delete(address) : this.#restless.set(address, (this.#restless.get(address) ?? 0) + 1);
        // Once is enough: it has come to rest now, or the time is up.
        if (then?.changes) shot = { ...(await this.#take(windows, { ...options, since: undefined })), ms };
        Object.assign(ms, { jpeg: Math.round(t1 - t0), fade: Math.round(performance.now() - t1), changes: then?.changes });
      }
      Object.assign(shot.ms, { takes, whole: Math.round(performance.now() - from) });
      options.signal?.throwIfAborted();
      if (this.permitted() !== true) throw new NoPicture("off");
      options.beside?.();
      return this.#give(shot);
    } catch (e) {
      options.signal?.throwIfAborted();
      const why = e instanceof NoPicture ? e.why : "failed";
      return { ok: false, why, text: said[why] };
    }
  }
  // Whether it looks as in the last picture that was given out.
  #still(shot, own, big) {
    const last = this.#given[this.#last - 1];
    const skip = own.map((b) => grown([b[0] - shot.at[0], b[1] - shot.at[1], b[2], b[3]], 8));
    return !!last && last.key === keyOf(shot) && (alikePictures(last, shot, skip) || (big && few(last, shot)));
  }
  async #take(windows, { request = "", since, rises, signal } = {}) {
    if (stayLocal.test(request)) throw new NoPicture("local");
    if (this.permitted() !== true) throw new NoPicture("off");
    const end = AbortSignal.timeout(this.wait);
    const both = signal ? AbortSignal.any([signal, end]) : end;
    for (let i = 0; ; i++) {
      try {
        return await this.#once(windows, both, since !== undefined, rises);
      } catch (e) {
        signal?.throwIfAborted();
        if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("LOOK fault", e?.why ?? e?.stack?.split("\n").slice(0, 3).join(" "));
        if (i >= 2 || end.aborted || e.why === "gone") throw e;
        // A window that is only just opening can't be taken yet.
        await sleep(e.why === "moved" ? 20 : 120, undefined, { signal: both });
      }
    }
  }
  async #clients(windows, signal) {
    const all = await this.read("clients", signal);
    // Opensky's own windows are never in a picture: its settings hold keys.
    const list = windows.map((address) => all.find((c) => c.address === address && c.mapped === true && c.hidden === false && c.pid !== process.pid));
    if (!list.length || !list.every((c) => c && rect([...c.at, ...c.size]) && c.pid > 0)) throw new NoPicture("gone");
    return { all, list, state: JSON.stringify(list.map((c) => [c.address, c.pid, c.stableId, c.class, c.at, c.size, c.workspace?.id])) };
  }
  async #once(windows, signal, calm, rises) {
    const t0 = performance.now();
    const { all, list, state } = await this.#clients(windows, signal);
    const wants = list.map((c, i) => ({ address: c.address, pid: c.pid, title: String(c.title ?? ""), rect: [...c.at, ...c.size], front: i === list.length - 1 }));
    let fades = null, agreed = null;
    if (calm) {
      const [x, y] = [0, 1].map((k) => Math.min(...list.map((c) => c.at[k])));
      const box = [x, y, Math.max(...list.map((c) => c.at[0] + c.size[0])) - x, Math.max(...list.map((c) => c.at[1] + c.size[1])) - y];
      // Opensky's own bar moves while it waits. That is no change.
      const skip = all.filter((c) => c.pid === process.pid && c.mapped && !c.hidden).map((c) => grown([...c.at, ...c.size], 14));
      const calmed = await this.rest(box, skip, signal);
      if (!calmed) await sleep(CALM, undefined, { signal });
      // A film never comes to rest, and what never does so isn't waited for a second time.
      else if (rises && calmed.calm !== false && (this.#restless.get(list.at(-1).address) ?? 0) < 2) fades = this.agree;
    }
    const t1 = performance.now();
    // Where its menus and password fields are. An app that is slow to say so
    // doesn't hold up the picture for long.
    const over = new AbortController();
    const app = list.at(-1).pid,
      late = this.#late.get(app) ?? 0;
    const [frames, told] = await Promise.all([
      Promise.all(list.map((c) => this.take(c, signal))).then((all) => {
        // Meanwhile it is looked at once more: a tip that is still fading in lets the letters
        // under it through, and they are read as its own.
        agreed = fades?.(list.at(-1), signal).catch(() => null);
        return all;
      }),
      Promise.race([this.#places.read(wants, { signal }).catch(() => null), sleep(TELL[late > 1 ? 1 : 0], null, { signal: over.signal }).catch(() => null)]).finally(() => over.abort()),
    ]);
    signal.throwIfAborted();
    this.#late.set(app, told ? 0 : late + 1);
    const t2 = performance.now();
    const pieces = [];
    let short = false;
    for (let i = 0; i < frames.length; i++) {
      const box = [...list[i].at, ...list[i].size],
        scale = frames[i].width / box[2],
        tell = told?.[i]?.missing ? null : told?.[i];
      if (!(scale >= 0.5 && scale <= 4) || Math.abs(frames[i].height / box[3] - scale) > 0.02 * scale + 2 / box[3]) throw new NoPicture("moved");
      for (const [x, y, w, h] of tell?.hidden ?? []) fill(frames[i], [(x - box[0]) * scale, (y - box[1]) * scale, w * scale, h * scale], pack(COVER), PAD * scale);
      pieces.push({ frame: frames[i], box, scale, window: list[i] });
      for (const m of outside(tell ? [tell] : [], box)) {
        const part = await this.#menu(m, box, list[i], all, signal).catch((e) => {
          signal.throwIfAborted();
          if (e instanceof NoPicture) return null;
          throw e;
        });
        if (part) pieces.push({ ...part, window: list[i] });
        else short = true;
      }
    }
    if ((await this.#clients(windows, signal)).state !== state) throw new NoPicture("moved");
    const shot = this.#join(pieces);
    return { ...shot, short, agreed, ms: { rest: Math.round(t1 - t0), take: Math.round(t2 - t1), join: Math.round(performance.now() - t2) } };
  }
  async #menu(menu, box, own, all, signal) {
    const none = (why) => {
      if (process.env.OPENSKY_PRIVATE_LAB === "yes") console.error("MENU", why, JSON.stringify({ menu, box }));
      return null;
    };
    const [monitors, layers] = await Promise.all([this.read("monitors", signal), this.read("layers", signal)]);
    const m = monitors.find((m) => m.id === own.monitor);
    if (!m || !(m.scale > 0) || m.transform) return none("monitor");
    const display = [m.x, m.y, Math.floor(m.width / m.scale), Math.floor(m.height / m.scale)];
    const wide = grown(menu, 40);
    const a = Math.max(display[0], wide[0]),
      b = Math.max(display[1], wide[1]);
    const at = [a, b, Math.min(right(display), right(wide)) - a, Math.min(low(display), low(wide)) - b];
    if (!rect(at)) return none("rect");
    // Nothing may lie over the menu: no panel, no message, no window on top.
    for (const level of ["2", "3"]) for (const l of layers[m.name]?.levels?.[level] || []) if (over([l.x, l.y, l.w, l.h], at)) return none("layer");
    const shot = await this.screen(at, signal);
    const scale = shot.width / at[2];
    if (Math.abs(shot.height - at[3] * scale) > 2) return none("size");
    for (const c of all) {
      if (c.address === own.address || !c.mapped || c.hidden || (!c.floating && !c.pinned)) continue;
      if (!c.pinned && c.workspace?.id !== own.workspace?.id) continue;
      const other = [...c.at, ...c.size];
      if (!over(other, menu)) continue;
      if (c.pinned || c.pid === process.pid || (await this.#above(c, other, menu, shot, at, scale, signal))) return none("window over it");
    }
    const found = menuPart(shot, at, menu, scale);
    if (!found) return none("no menu found");
    // Only outside of the window. The part over it is in the window's own picture.
    const [l, t, w, h] = found.box;
    const px = new Uint32Array(w * h).fill(pack(NOTHING));
    const inner = [(box[0] - at[0]) * scale, (box[1] - at[1]) * scale, box[2] * scale, box[3] * scale];
    const keep = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y + t) * shot.width + x + l;
        if (!found.mask[i]) continue;
        px[y * w + x] = shot.px[i];
        keep[y * w + x] = x + l >= inner[0] && x + l < right(inner) && y + t >= inner[1] && y + t < low(inner) ? 0 : 1;
      }
    const frame = { px, width: w, height: h };
    return { frame, keep, scale, menu: true, box: [at[0] + l / scale, at[1] + t / scale, w / scale, h / scale] };
  }
  // Whether another window is drawn over the menu: then the screen shows that window there.
  async #above(client, other, menu, shot, at, scale, signal) {
    const alone = await this.take(client, signal, true);
    let same = 0,
      all = 0;
    const seen = [],
      count = new Map();
    for (let y = Math.max(other[1], menu[1]) + 2; y < Math.min(low(other), low(menu)) - 2; y += 3)
      for (let x = Math.max(other[0], menu[0]) + 2; x < Math.min(right(other), right(menu)) - 2; x += 3) {
        const p = shot.px[Math.round((y - at[1]) * scale) * shot.width + Math.round((x - at[0]) * scale)],
          q = alone.px[Math.round((y - other[1]) * scale) * alone.width + Math.round((x - other[0]) * scale)];
        all++;
        if (!differ(p, q)) same++;
        seen.push([p, q]);
        count.set(q, (count.get(q) || 0) + 1);
      }
    // White on white says nothing. What that window has printed there does: it is seen, or it is not.
    let paper = 0,
      most = 0;
    for (const [q, n] of count) if (n > most) ((most = n), (paper = q));
    const print = seen.filter(([, q]) => differ(q, paper));
    if (print.length >= 40) return print.filter(([p, q]) => !differ(p, q)).length > 0.3 * print.length;
    return all > 0 && same > 0.85 * all;
  }
  // One picture at the size a person sees it, in points of the screen.
  #join(pieces) {
    const x = Math.floor(Math.min(...pieces.map((p) => p.box[0]))),
      y = Math.floor(Math.min(...pieces.map((p) => p.box[1])));
    const width = Math.ceil(Math.max(...pieces.map((p) => right(p.box)))) - x,
      height = Math.ceil(Math.max(...pieces.map((p) => low(p.box)))) - y;
    const [only] = pieces;
    if (pieces.length === 1 && only.frame.width === width && only.frame.height === height) return { px: only.frame.px, width, height, at: [x, y], owner: new Uint8Array(width * height).fill(1), pieces };
    const px = new Uint32Array(width * height).fill(pack(NOTHING));
    const owner = new Uint8Array(width * height);
    pieces.forEach((p, n) => {
      const w = Math.round(p.box[2]),
        h = Math.round(p.box[3]);
      const small = scaled(p.frame, w, h);
      const left = Math.round(p.box[0] - x),
        top = Math.round(p.box[1] - y);
      for (let r = 0; r < h && r + top < height; r++)
        for (let c = 0; c < w && c + left < width; c++) {
          if (p.keep) {
            // Every pixel that is averaged into this one has to be the menu's.
            const a = Math.floor((c * p.frame.width) / w),
              b = Math.floor((r * p.frame.height) / h),
              d = Math.min(p.frame.width - 1, Math.ceil(((c + 1) * p.frame.width) / w) - 1),
              e = Math.min(p.frame.height - 1, Math.ceil(((r + 1) * p.frame.height) / h) - 1);
            if (!(p.keep[b * p.frame.width + a] && p.keep[b * p.frame.width + d] && p.keep[e * p.frame.width + a] && p.keep[e * p.frame.width + d])) continue;
          }
          const i = (r + top) * width + c + left;
          px[i] = small[r * w + c];
          owner[i] = n + 1;
        }
    });
    return { px, width, height, at: [x, y], owner, pieces };
  }
  // Whether two pictures that were given show the same, one of them with the keyboard
  // elsewhere: many windows are paler then, but the same things stand at the same places.
  paler(n, m) {
    const [one, two] = [this.#given[n - 1], this.#given[m - 1]];
    if (n === m) return !!one;
    return !!one?.px.length && !!two?.px.length && one.key === two.key && sameShapes(one, two);
  }
  // Whether two pictures that were given differ only by a caret: one upright bar, the same in
  // each of its rows. On a screen with a crooked scale it is up to four columns wide.
  blinked(n, m) {
    const [one, two] = [this.#given[n - 1], this.#given[m - 1]];
    return !!one?.px.length && !!two?.px.length && one.key === two.key && one.width === two.width && one.height === two.height && barred(one, two);
  }
  // A picture that was given once more, for a conversation that never got it: early questions
  // about two windows are two conversations, and only one of them goes on.
  again(n) {
    const g = this.#given[n - 1];
    return g?.px.length ? { image: this.encode(g.px, g.width, g.height), width: g.width, height: g.height } : null;
  }
  #give(shot) {
    const { width, height, pieces, owner, at } = shot;
    const key = keyOf(shot);
    let n = this.#given.findIndex((g) => g.key === key && alikePictures(g, shot)) + 1;
    const before = n > 0;
    if (!before) {
      this.#given.push({ key, at, px: shot.px, width, height });
      n = this.#given.length;
      // Old pixels are let go. A return to one of those is a new picture.
      if (n > 12) this.#given[n - 13].px = new Uint32Array(0);
    }
    const last = this.#last;
    this.#last = n;
    const lines = [];
    if (!before) lines.push(`Picture ${n}: ${width} x ${height} pixels.`);
    else if (last === n) lines.push("Nothing has changed since the last picture.");
    else lines.push(`The window changed. It now looks exactly like picture ${n}, which you have: go by that one.`);
    if (shot.short) lines.push("A menu reaches out of the window and is not shown in full.");
    return {
      ok: true,
      same: before,
      n,
      text: lines.join(" "),
      picture: before ? null : { image: shot.image ?? this.encode(shot.px, width, height), width, height },
      width,
      height,
      short: shot.short,
      ms: shot.ms,
      // From the picture to the screen. Null where no chosen window is.
      place: (x, y) => {
        const a = Math.floor(x),
          b = Math.floor(y);
        const o = a >= 0 && b >= 0 && a < width && b < height ? owner[b * width + a] : 0;
        if (!o) return null;
        const p = pieces[o - 1];
        return { x: at[0] + x, y: at[1] + y, address: p.window.address, menu: p.menu === true };
      },
      // From the screen to the picture.
      spot: ([x, y, w, h]) => [x - at[0], y - at[1], w, h],
      // Where the screen looked different a moment later, in "pic" of see-point.
      apart: (pic, skip) => strays(shot, pic, skip),
      // A closer look at one place, or the piece for a card: at the size it was
      // taken, covers and all. box is on the screen. "bare": only the pixels.
      cut: (box, bare = false) => {
        const p = pieces.findLast((p) => over(p.box, box) && inside([box[0] + box[2] / 2, box[1] + box[3] / 2, 0, 0], p.box));
        if (!p || !rect(box.map(Math.round))) return null;
        const W = p.frame.width;
        const a = Math.max(0, Math.floor((box[0] - p.box[0]) * p.scale)),
          b = Math.max(0, Math.floor((box[1] - p.box[1]) * p.scale)),
          c = Math.min(W, Math.ceil((right(box) - p.box[0]) * p.scale)),
          d = Math.min(p.frame.height, Math.ceil((low(box) - p.box[1]) * p.scale));
        if (c - a < 8 || d - b < 8) return null;
        const px = new Uint32Array((c - a) * (d - b));
        for (let y = b; y < d; y++) px.set(p.frame.px.subarray(y * W + a, y * W + c), (y - b) * (c - a));
        return { px, width: c - a, height: d - b, ...(!bare && { image: this.encode(px, c - a, d - b) }) };
      },
    };
  }
}
function barred({ px: a, width, height }, { px: b }) {
  const rows = [];
  let first = -1;
  for (let y = 0; y < height; y++) {
    const row = [];
    for (let x = 0, i = y * width; x < width; x++, i++) if (a[i] !== b[i] && differ(a[i], b[i]) && row.push(x) > 4) return false;
    if (!row.length) continue;
    if (first < 0) first = y;
    // Without a gap, and no more than a tall line of text.
    if (y - first !== rows.push(row) - 1 || rows.length > 49) return false;
  }
  if (rows.length < 12) return !rows.length;
  // Its first and its last row can be paler.
  const bar = rows[1], same = (row) => row.length === bar.length && row.every((x, i) => x === bar[i]);
  return bar.at(-1) - bar[0] === bar.length - 1 && rows.slice(1, -1).every(same) && [rows[0], rows.at(-1)].every((row) => row.every((x) => bar.includes(x)));
}
const keyOf = ({ pieces, at }) => pieces.map((p) => p.window.address + (p.menu ? "m" : "")).join() + "@" + at.join();
// Menus the app tells of that lie at least partly outside of its window.
function outside(places, box) {
  const list = places.flatMap((t) => t.menus).filter((m) => rect(m) && !inside(m, grown(box, 3)) && m[2] >= 24 && m[3] >= 12);
  return list.filter((m, i) => !list.some((o, j) => j < i && Math.abs(o[0] - m[0]) + Math.abs(o[1] - m[1]) + Math.abs(o[2] - m[2]) + Math.abs(o[3] - m[3]) < 24) && !list.some((o) => o !== m && inside(m, o) && o[2] * o[3] > m[2] * m[3]));
}
module.exports = { sameShapes, SeeWindow, Places, NoPicture, family, apart, menuPart, alikePictures, scaled, said, COVER, NOTHING, PAD };
