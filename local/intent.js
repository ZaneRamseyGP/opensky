// Keep ambiguous vision requests on Opensky's read-only look() path.
// Local deterministic shortcuts are processed separately by Opensky.
const LocalVision = require("../app/local-vision");
const original = LocalVision.prototype.complete;
// Bind color/shape requests to the user's own turn. Neither a page label
// nor an observation appended by a tool can select this path.
const shapeRounds = new WeakMap();
LocalVision.prototype.complete = async function (
  messages,
  point,
  signal,
  options,
) {
  if (
    this.here &&
    options?.schema?.properties?.kind?.enum?.includes("question")
  ) {
    const raw = String(messages.at(-1)?.content || "").trim();
    const input = require("./live/polite").polite(raw);
    shapeRounds.delete(this);
    if (
      process.versions.electron &&
      signal &&
      this.round?.signal === signal &&
      require("./live/visual-shapes").request(raw)
    )
      shapeRounds.set(this, { signal, raw });
    const command =
      /^(?:please\s+)?(?:click|double[- ]click|right[- ]click|type|scroll|press|open|launch|select|choose|close|switch|move|go|navigate|turn|set|change|enable|disable|drag|focus|fill|write|copy|paste|save|search|start|stop|run|create|rename|resize|toggle|expand|collapse|check|uncheck|mute|unmute|play|pause|tap|hit)\b/i;
    return JSON.stringify({
      kind: command.test(input) && !input.includes("?") ? "task" : "question",
    });
  }
  if (this.here && process.versions.electron) {
    const shape = shapeRounds.get(this);
    if (shape && shape.signal === signal && !point && !options?.textOnly) {
      shapeRounds.delete(this);
      signal.throwIfAborted();
      const proposal = require("./live/visual-shapes").propose(
        messages,
        require("electron"),
        shape.raw,
      );
      signal.throwIfAborted();
      if (proposal) return proposal;
    }
    messages = require("./live/model-view").modelView(messages);
  }
  return original.call(this, messages, point, signal, options);
};
