"use strict";
// The review guard retains the stock image. Only the copy passed to on-device
// Qwen is reduced. Coordinates remain normalized to the entire display.
function scaleFor(text) {
  if (
    /\b(?:small|tiny|transcribe|exact|read|terminal|paragraph|code|log|error|detail|numbers?|address|spreadsheet|menu items|list all|labels?)\b/i.test(
      text,
    )
  )
    return 1440;
  if (
    text.length < 180 &&
    /^(?:is .+ visible in this screenshot|(?:please )?(?:click|double[- ]click|right[- ]click|tap|select|choose|press|point|what (?:word|color)|which (?:color|button)))/i.test(
      text,
    )
  )
    return 768;
  return 960;
}
function maskRegion(rect, display, width, height) {
  const x = width / display.width,
    y = height / display.height;
  const clamp = (v, limit) => Math.max(0, Math.min(limit, v));
  return {
    left: clamp(Math.floor((rect.x - display.x - 5) * x), width),
    top: clamp(Math.floor((rect.y - display.y - 5) * y), height),
    right: clamp(Math.ceil((rect.x + rect.width - display.x + 5) * x), width),
    bottom: clamp(
      Math.ceil((rect.y + rect.height - display.y + 5) * y),
      height,
    ),
  };
}
function screenCopy(url, electron, display, panel, maxDimension) {
  const { nativeImage } = electron;
  if (!/^data:image\/(?:jpeg|png);base64,/.test(url)) return url;
  let img = nativeImage.createFromDataURL(url);
  const { width, height } = img.getSize();
  if (
    !width ||
    !height ||
    Math.abs(width / height - display.width / display.height) > 0.015
  )
    return url;
  if (panel) {
    const { left, right, top, bottom } = maskRegion(
      panel,
      display,
      width,
      height,
    );
    if (left < right && top < bottom) {
      const data = img.toBitmap();
      if (data.length !== 4 * width * height)
        throw Error("Could not prepare local image.");
      const fill = Buffer.from([38, 31, 25, 255]);
      for (let row = top; row < bottom; row++)
        data.fill(fill, 4 * (row * width + left), 4 * (row * width + right));
      img = nativeImage.createFromBitmap(data, { width, height });
    }
  }
  if (Math.max(width, height) > maxDimension)
    img = img.resize({
      ...(width > height ? { width: maxDimension } : { height: maxDimension }),
      quality: "best",
    });
  return "data:image/jpeg;base64," + img.toJPEG(85).toString("base64");
}
function modelView(messages) {
  const last = messages.at(-1);
  if (
    !Array.isArray(last?.content) ||
    !last.content.some((c) => c.type === "image_url")
  )
    return messages;
  const { BrowserWindow, screen } = require("electron");
  if (!BrowserWindow || !screen) return messages;
  const displays = screen.getAllDisplays();
  if (displays.length !== 1) return messages;
  const display = displays[0].bounds;
  const panel = BrowserWindow.getAllWindows().find(
    (w) => w.isVisible() && w.getTitle() === "Opensky Live",
  );
  if (!panel) return messages;
  const goal = last.content.find((c) => c.type === "text")?.text || "";
  const maxDimension = scaleFor(goal);
  const box = panel.getBounds();
  const content = last.content.map((c) =>
    c.type === "image_url"
      ? {
          ...c,
          image_url: {
            ...c.image_url,
            url: screenCopy(
              c.image_url.url,
              require("electron"),
              display,
              box,
              maxDimension,
            ),
          },
        }
      : c,
  );
  return [...messages.slice(0, -1), { ...last, content }];
}
module.exports = { scaleFor, maskRegion, screenCopy, modelView };
