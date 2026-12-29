"use strict";
// Local proposal only. Every coordinate still passes through the normal
// screenshot review, pointer guard, dispatch and post-click verification.
const colors = {
  red: [-13, 13],
  orange: [16, 42],
  yellow: [45, 70],
  green: [79, 164],
  blue: [190, 250],
  purple: [254, 299],
  pink: [303, 345],
};
function request(text) {
  if (
    typeof text !== "string" ||
    text.length > 95 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(text)
  )
    return;
  const m =
    /^(?:please )?(?:click|tap)(?: on)? (?:the )?(red|orange|yellow|green|blue|purple|pink) (square|circle|rectangle|triangle)(?: once)?[.!]?$/i.exec(
      text.trim(),
    );
  if (m) return { color: m[1].toLowerCase(), shape: m[2].toLowerCase() };
}
function matches(r, g, b, low, high) {
  const top = Math.max(r, g, b),
    diff = top - Math.min(r, g, b);
  if (top < 66 || diff < 45 || diff * 100 < top * 37) return false;
  let hue =
    60 *
    (top === r
      ? (g - b) / diff
      : top === g
        ? 2 + (b - r) / diff
        : 4 + (r - g) / diff);
  if (hue < 0 && low >= 0) hue += 360;
  return hue >= low && hue <= high;
}
// Reject text, outlines and adjacent regions. Fractional area alone would
// confuse an L with a triangle. Compare the interior to a solid shape too.
function fit(shape, mask, w, bounds, area) {
  const [x, y, width, height] = bounds;
  const ratio = Math.max(width, height) / Math.min(width, height);
  const fill = area / (width * height);
  if (shape === "circle" && (ratio > 1.13 || fill < 0.71 || fill > 0.86))
    return;
  if (shape === "circle" && Math.min(width, height) >= 36) {
    // A large disk narrows to a short chord at each pole. Broad flats
    // at both ends indicate a polygon or a rounded panel.
    const edges = [0, 0, 0, 0];
    for (let dx = 0; dx < width; dx++) {
      if (mask[y * w + x + dx] === 2) edges[0]++;
      if (mask[(y + height - 1) * w + x + dx] === 2) edges[1]++;
    }
    for (let dy = 0; dy < height; dy++) {
      if (mask[(y + dy) * w + x] === 2) edges[2]++;
      if (mask[(y + dy) * w + x + width - 1] === 2) edges[3]++;
    }
    if (edges.filter((n, i) => n > (i < 2 ? width : height) * 0.34).length >= 2)
      return;
  }
  if (shape === "triangle" && (ratio > 2.35 || fill < 0.42 || fill > 0.59))
    return;
  if (shape === "square" && (ratio > 1.11 || fill < 0.91)) return;
  if (shape === "rectangle" && (ratio < 1.22 || ratio > 7 || fill < 0.91))
    return;
  const scores = [0, 0, 0, 0],
    n = 24;
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      const u = (col + 0.5) / n,
        v = (row + 0.5) / n;
      const marked =
        mask[(y + Math.floor(v * height)) * w + x + Math.floor(u * width)] ===
        2;
      if (shape === "triangle") {
        if (Math.abs(u - 0.5) * 2 <= v !== marked) scores[0]++;
        if (Math.abs(u - 0.5) * 2 <= 1 - v !== marked) scores[1]++;
        if (Math.abs(v - 0.5) * 2 <= u !== marked) scores[2]++;
        if (Math.abs(v - 0.5) * 2 <= 1 - u !== marked) scores[3]++;
      } else {
        const ideal =
          shape !== "circle" || (u - 0.5) ** 2 + (v - 0.5) ** 2 <= 0.25;
        if (marked !== ideal) scores[0]++;
      }
    }
  const mismatch = shape === "triangle" ? Math.min(...scores) : scores[0];
  return (
    mismatch / (n * n) <=
    (shape === "triangle" ? 0.09 : shape === "circle" ? 0.069 : 0.053)
  );
}
function locate({ width: w, height: h, bitmap, mask: blocked = [] }, target) {
  if (
    !target ||
    !Object.hasOwn(colors, target.color) ||
    !["circle", "square", "triangle", "rectangle"].includes(target.shape) ||
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    w < 32 ||
    h < 32 ||
    w > 5500 ||
    h > 5500 ||
    w * h > 9400000 ||
    !Buffer.isBuffer(bitmap) ||
    bitmap.length !== w * h * 4
  )
    return null;
  const [low, high] = colors[target.color],
    mask = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    if (
      bitmap[j + 3] > 245 &&
      matches(bitmap[j + 2], bitmap[j + 1], bitmap[j], low, high)
    )
      mask[i] = 1;
  }
  let found,
    scans = 0;
  const queue = new Uint32Array(Math.min(w * h, 1000000));
  for (let start = 0; start < w * h; start++) {
    if (mask[start] !== 1) continue;
    if (++scans > 20000) return null;
    let left = w,
      top = h,
      right = 0,
      bottom = 0,
      sumX = 0,
      sumY = 0,
      n = 1;
    queue[0] = start;
    mask[start] = 2;
    for (let j = 0; j < n; j++) {
      if (n > queue.length - 4) return null;
      const i = queue[j],
        x = i % w,
        y = (i / w) | 0;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      sumX += x;
      sumY += y;
      if (x && mask[i - 1] === 1) {
        mask[i - 1] = 2;
        queue[n++] = i - 1;
      }
      if (x + 1 < w && mask[i + 1] === 1) {
        mask[i + 1] = 2;
        queue[n++] = i + 1;
      }
      if (y && mask[i - w] === 1) {
        mask[i - w] = 2;
        queue[n++] = i - w;
      }
      if (y + 1 < h && mask[i + w] === 1) {
        mask[i + w] = 2;
        queue[n++] = i + w;
      }
    }
    const width = right - left + 1,
      height = bottom - top + 1;
    if (
      width < 11 ||
      height < 11 ||
      width > w * 0.55 ||
      height > h * 0.55 ||
      left < 2 ||
      top < 2 ||
      right >= w - 2 ||
      bottom >= h - 2
    )
      continue;
    if (
      blocked.some(
        (b) =>
          left < b.right &&
          right >= b.left &&
          top < b.bottom &&
          bottom >= b.top,
      )
    )
      continue;
    if (!fit(target.shape, mask, w, [left, top, width, height], n)) continue;
    // A precise instruction must have a unique candidate.
    if (found) return null;
    const x = sumX / n,
      y = sumY / n;
    for (let yy = Math.round(y) - 2; yy <= Math.round(y) + 2; yy++)
      for (let xx = Math.round(x) - 2; xx <= Math.round(x) + 2; xx++)
        if (mask[yy * w + xx] !== 2) return null;
    found = { x, y, width, height };
  }
  return found || null;
}
function propose(messages, electron, original) {
  const last = messages?.at(-1);
  const target = request(original);
  if (!target) return;
  const hold = JSON.stringify({
    answer:
      "I couldn’t isolate one " +
      target.color +
      " " +
      target.shape +
      ". Show a single target or describe a visible label. I haven’t clicked.",
  });
  try {
    if (
      messages[0]?.role !== "system" ||
      last?.role !== "user" ||
      !Array.isArray(last.content) ||
      last.content.length !== 2
    )
      return hold;
    const prompt = last.content.find((c) => c.type === "text")?.text;
    if (
      typeof prompt !== "string" ||
      (prompt !== original && !prompt.endsWith("\n" + original))
    )
      return hold;
    const { screen, BrowserWindow, nativeImage } = electron;
    const displays = screen.getAllDisplays();
    if (displays.length !== 1) return hold;
    const valid = (b) =>
      b &&
      [b.x, b.y, b.width, b.height].every(Number.isFinite) &&
      b.width > 0 &&
      b.height > 0;
    const display = displays[0].bounds;
    if (!valid(display)) return hold;
    const url = last.content.find((c) => c.type === "image_url")?.image_url
      ?.url;
    if (
      typeof url !== "string" ||
      !/^data:image\/(?:png|jpeg);base64,/.test(url)
    )
      return hold;
    const image = nativeImage.createFromDataURL(url),
      { width, height } = image.getSize();
    if (
      !width ||
      !height ||
      Math.abs(width / height - display.width / display.height) > 0.015
    )
      return hold;
    const { maskRegion } = require("./model-view");
    const windows = BrowserWindow.getAllWindows()
      .filter((w) => !w.isDestroyed() && w.isVisible())
      .map((w) => w.getBounds());
    if (!windows.every(valid)) return hold;
    const mask = windows.map((bounds) =>
      maskRegion(bounds, display, width, height),
    );
    const point = locate(
      { width, height, bitmap: image.toBitmap(), mask },
      target,
    );
    if (!point) return hold;
    const x = Math.round(((point.x + 0.5) * 1000) / width),
      y = Math.round(((point.y + 0.5) * 1000) / height);
    if (x <= 0 || x >= 1000 || y <= 0 || y >= 1000) return hold;
    return JSON.stringify({
      steps: [{ action: "click", x, y, effect: "none" }],
    });
  } catch {
    return hold;
  }
}
module.exports = { request, locate, propose };
