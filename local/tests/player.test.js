"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const player = require("../live/player.js");

const win = (title, o = {}) => ({ address: "0xa1", mapped: true, hidden: false, pid: 99, monitor: 0, at: [10, 10], size: [1700, 1090], focusHistoryID: 0, workspace: { id: 5, name: "5" }, class: "google-chrome", title, ...o });
const tube = [win("How volcanoes work - YouTube - Google Chrome")];

test("what plays is told what to do in the words people use", () => {
  for (const [q, is] of [
    ["pause it", { do: "pause" }], ["pause the video please", { do: "pause" }], ["stop the music", { do: "pause" }], ["turn the music off", { do: "pause" }], ["resume the video", { do: "play" }], ["keep playing", { do: "play" }],
    ["next video", { do: "next" }], ["skip this song", { do: "next" }], ["previous song", { do: "previous" }], ["mute it", { do: "mute" }], ["unmute", { do: "unmute" }],
    ["make it full screen", { do: "full" }], ["exit full screen", { do: "small" }], ["skip ahead 30 seconds", { do: "jump", by: 30 }], ["go back 10 seconds", { do: "jump", by: -10 }],
    ["rewind two minutes", { do: "jump", by: -120 }], ["fast forward a minute", { do: "jump", by: 60 }], ["play the second video", { do: "nth", n: 2 }], ["open the first one", { do: "nth", n: 1 }],
  ]) assert.deepEqual(player.wants(q, tube), is, q);
});
test("the same words about something else are not taken for the player", () => {
  for (const q of ["pause", "stop", "go back", "pause it and write to Sam", "play chess", "next", "open the second email", "pause the download", "continue"]) assert.equal(player.wants(q, tube), null, q);
  // Nothing is open that plays.
  for (const q of ["pause it", "next song", "open the first one", "make it full screen"]) assert.equal(player.wants(q, [win("Budget - Google Sheets - Google Chrome")]), null, q);
});

function bus(status, { deaf = false, at } = {}) {
  const log = [], state = { status };
  const call = async (...args) => {
    if (args[0] === "--list") return "org.mpris.MediaPlayer2.chromium.instance99 99 chrome\n";
    if (args[0] === "get-property" && args.at(-1) === "Position") return at === undefined ? "" : `x ${at * 1e6}`;
    if (args[0] === "get-property") return `s "${state.status}"`;
    log.push(args.slice(4).join(" "));
    if (!deaf && args[4] === "Seek" && at !== undefined) at = Math.max(0, at + Number(args[7]) / 1e6);
    if (!deaf && args[4] === "Pause") state.status = "Paused";
    if (!deaf && args[4] === "Play") state.status = "Playing";
    return "";
  };
  // The keys of YouTube, as long as the page has the keyboard.
  const key = (k) => {
    if (deaf) return;
    if (at !== undefined) at = Math.max(0, at + ({ l: 10, j: -10, Right: 5, Left: -5 }[k] ?? 0));
    if (k === "m") made.names = made.names?.map((n) => (/^Mute \(/.test(n) ? "Unmute (m)" : /^Unmute \(/.test(n) ? "Mute (m)" : n));
    if (k === "f") made.clients = tube.map((w) => ({ ...w, fullscreen: 2 }));
  };
  const made = { call, log, key };
  return made;
}
const act = async (want, b, input = "pause it") => {
  const said = [], sent = [], done = [];
  const task = { say: (text) => (said.push(text), text), perform: async (route) => void done.push(route.type) };
  await player.act(task, want, { signal: new AbortController().signal, input }, { call: b.call, tools: { clients: async () => b.clients ?? tube, send: async (c) => /focus/.test(c) || (sent.push(/key = "(.*?)"/.exec(c)?.[1]), b.key(sent.at(-1)), true) }, buttons: async () => b.names ?? [] });
  return { said, sent, done };
};
test("pause and play go to what plays, and are only said when they happened", async () => {
  let b = bus("Playing");
  assert.deepEqual((await act({ do: "pause" }, b)).said, ["Paused."]);
  assert.deepEqual(b.log, ["Pause"]);
  b = bus("Paused");
  assert.deepEqual((await act({ do: "pause" }, b)).said, ["It is paused already."]);
  assert.deepEqual(b.log, []);
  assert.deepEqual((await act({ do: "play" }, b)).said, ["Playing."]);
  // It doesn't listen: somebody has to look.
  assert.deepEqual(await act({ do: "play" }, bus("Paused", { deaf: true })), { said: [], sent: [], done: ["see"] });
});
test("a jump is given in both directions, on YouTube by its keys", async () => {
  // Its page takes the desktop's own command without a word and stays where it is.
  let b = bus("Playing", { at: 200 });
  assert.deepEqual(await act({ do: "jump", by: 30 }, b), { said: ["30 seconds ahead."], sent: ["l", "l", "l"], done: [] });
  assert.deepEqual(await act({ do: "jump", by: -15 }, b), { said: ["15 seconds back."], sent: ["j", "Left"], done: [] });
  assert.equal((await act({ do: "jump", by: -120 }, b)).sent.length, 12);
  assert.deepEqual(b.log, []);
  b = Object.assign(bus("Playing", { at: 200 }), { clients: [win("Concert.mkv - mpv", { class: "mpv" })] });
  assert.deepEqual(await act({ do: "jump", by: 30 }, b), { said: ["30 seconds ahead."], sent: [], done: [] });
  assert.deepEqual(b.log, ["Seek x -- 30000000"]);
});
test("a jump that moved nothing is not said to have happened", async () => {
  assert.deepEqual((await act({ do: "jump", by: -60 }, bus("Playing", { at: 12 }))).said, ["1 minute back."]);
  const { said, done } = await act({ do: "jump", by: 30 }, bus("Playing", { at: 40, deaf: true }));
  assert.deepEqual([said, done], [[], ["see"]]);
  const ad = await act({ do: "jump", by: 30 }, Object.assign(bus("Playing", { at: 9, deaf: true }), { names: ["Pause (k)", "My Ad Center"] }));
  assert.match(ad.said[0], /^An advertisement is on/);
  assert.deepEqual(ad.done, []);
});
test("a page that passed over the keys gets them once more, with the focus", async () => {
  const b = bus("Playing", { at: 40 }), key = b.key;
  let lost = 3;
  b.key = (k) => (lost-- > 0 ? undefined : key(k));
  assert.deepEqual(await act({ do: "jump", by: 30 }, b), { said: ["30 seconds ahead."], sent: Array(6).fill("l"), done: [] });
});
test("a key that a field on the page took is not said to have worked", async () => {
  assert.deepEqual((await act({ do: "mute" }, Object.assign(bus("Playing", { deaf: true }), { names: ["Mute (m)"] }))).done, ["see"]);
  assert.deepEqual((await act({ do: "full" }, bus("Playing", { deaf: true }))).done, ["see"]);
  assert.deepEqual((await act({ do: "full" }, bus("Playing"))).said, ["On the full screen."]);
});
test("the key that turns the sound over is only pressed when that is wanted", async () => {
  assert.deepEqual(await act({ do: "mute" }, Object.assign(bus("Playing"), { names: ["Pause (k)", "Mute (m)"] })), { said: ["Muted."], sent: ["m"], done: [] });
  assert.deepEqual(await act({ do: "mute" }, Object.assign(bus("Playing"), { names: ["Pause (k)", "Unmute (m)", "Mute tab"] })), { said: ["It is muted already."], sent: [], done: [] });
  assert.deepEqual(await act({ do: "unmute" }, Object.assign(bus("Playing"), { names: ["Mute (m)"] })), { said: ["The sound is on already."], sent: [], done: [] });
});
