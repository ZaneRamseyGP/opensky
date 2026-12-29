"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const goto = require("../live/goto.js");

const page = (o = {}) => ({ address: "0xa1", mapped: true, hidden: false, pid: 99, monitor: 0, at: [10, 10], size: [1700, 1090], focusHistoryID: 0, workspace: { id: 5, name: "5" }, class: "google-chrome", title: "Weather - Google Chrome", ...o });
const site = (q, front) => goto.wants(q, front)?.url ?? null;

test("every way to say that a site is wanted leads to its address", () => {
  for (const q of ["open YouTube", "go to YouTube", "can you open up YouTube for me", "open a browser and go to YouTube", "open YouTube in Chrome", "open YouTube in a new tab", "I want to watch YouTube", "show me YouTube", "pull up YouTube please", "take me to YouTube", "open the YouTube website", "hey, go on YouTube"])
    assert.equal(site(q), "https://www.youtube.com", q);
  assert.equal(site("go to nytimes.com"), "https://nytimes.com/");
  assert.equal(site("open a new tab and go to github.com/torvalds"), "https://github.com/torvalds");
});
test("a search on a site leads to its results", () => {
  const yt = "https://www.youtube.com/results?search_query=";
  for (const [q, url, play] of [
    ["open YouTube and search for lofi beats", yt + "lofi+beats", false],
    ["search YouTube for how to tie a tie", yt + "how+to+tie+a+tie", false],
    ["play lofi beats on YouTube", yt + "lofi+beats", true],
    ["open a browser and go to YouTube and play some lofi music", yt + "lofi+music", true],
    ["open YouTube and search for lofi beats and play the first one", yt + "lofi+beats", true],
    ["play a video about how volcanoes work on YouTube", yt + "how+volcanoes+work", true],
    ["open YouTube in a new tab and find a video about knots", yt + "knots", false],
    ["show me how to tie a tie on YouTube", yt + "how+to+tie+a+tie", false],
    ["google best pizza in Chicago", "https://www.google.com/search?q=best+pizza+in+Chicago", false],
    ["go to Wikipedia and look up the Eiffel Tower", "https://en.wikipedia.org/wiki/Special:Search?search=Eiffel+Tower", false],
    ["open Google Maps and find coffee shops in Boston", "https://www.google.com/maps/search/coffee+shops+in+Boston", false],
  ]) {
    const w = goto.wants(q);
    assert.equal(w?.url, url, q);
    assert.equal(w.play, play, q);
  }
  // What stands behind it can't get out of the search.
  assert.equal(site("search YouTube for salt & pepper"), yt + "salt+%26+pepper");
});
test("with the site in front, a search and a video are looked for there", () => {
  const tube = page({ title: "YouTube - Google Chrome" });
  assert.match(site("search for lofi beats", tube), /youtube\.com\/results\?search_query=lofi\+beats/);
  assert.equal(goto.wants("play a video about how volcanoes work", tube).play, true);
  assert.equal(site("search for pizza near me", tube), null);
  for (const q of ["search for lofi beats"]) assert.equal(site(q, page()), null, q);
  assert.equal(site(page({ title: "jazz - Google Search - Google Chrome" })), null);
  assert.equal(site("search for the word volcano on this page", tube), null);
});
test("what asks for more than that is left to the ways that can do it", () => {
  for (const q of ["open YouTube and subscribe to Veritasium", "open YouTube and play my liked videos", "open YouTube and search for lofi and like the first one", "play it on YouTube", "go to the settings page", "open the report on Reddit", "open the YouTube app", "open my email", "open notes", "write to Sam on LinkedIn", "open Chrome", "what is YouTube?", "close YouTube", "don't open YouTube", "how do I open YouTube?", "is YouTube open?", "move YouTube to workspace 5"])
    assert.equal(site(q), null, q);
});
test("only what a browser opens as a page is an address", () => {
  assert.equal(goto.address("youtube.com/results?search_query=a b"), "https://youtube.com/results?search_query=a+b");
  assert.equal(goto.address("http://localhost:3000/x"), "http://localhost:3000/x");
  for (const a of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "chrome://settings", "about:blank", "https://me:secret@example.com", "one\ntwo.com", "no address", ""]) assert.equal(goto.address(a), null, a);
});

// A browser that answers to its keys.
function browser({ title = "Weather - Google Chrome", takes = true } = {}) {
  const w = page({ title }), log = [];
  let typed = "";
  return {
    w, log,
    clients: async () => [structuredClone(w)],
    send: async (code) => {
      const [, mods, key] = /mods = "(.*?)", key = "(.*?)"/.exec(code) ?? [];
      log.push(key ? [mods, key].filter(Boolean).join("+") : code.slice(0, 16));
      if (!takes) return true;
      if (mods === "CTRL" && key === "t") w.title = "New Tab - Google Chrome";
      if (key === "Return") w.title = `${typed.startsWith("youtube.com/results") ? "lofi beats - YouTube" : "YouTube"} - Google Chrome`;
      return true;
    },
    type: async (_, text) => (log.push(text), (typed = text), true),
    run: async (_, args) => void log.push(args.join(" ")),
  };
}
test("the address goes into a new tab, and into the one in front when that is empty", async () => {
  const signal = new AbortController().signal, one = browser(), two = browser({ title: "New Tab - Google Chrome" });
  assert.equal(await goto.visit(one.w, "https://www.youtube.com/", { signal, tools: one }), true);
  assert.deepEqual(one.log, ["CTRL+t", "CTRL+l", "CTRL+a", "youtube.com", "Delete", "Return"]);
  assert.equal(await goto.visit(two.w, "https://www.youtube.com/", { signal, tools: two }), true);
  assert.deepEqual(two.log, ["CTRL+l", "CTRL+a", "youtube.com", "Delete", "Return"]);
});
test("a browser without a new tab gets nothing typed into its page", async () => {
  const signal = new AbortController().signal, tools = browser({ takes: false });
  assert.equal(await goto.visit(tools.w, "https://www.youtube.com/", { signal, tools }), false);
  assert.deepEqual(tools.log, ["CTRL+t"]);
});
test("the first video is the first one of the list, not an advertisement, a mix or a menu entry", () => {
  const link = (name, to, more) => ({ role: "link", name, to, ...more });
  const list = goto.videos([
    link("Buy this", "https://www.googleadservices.com/pagead/aclk?x=1"),
    link("Watch later", "https://www.youtube.com/watch?v=aaaaaaaaaaa"),
    link("Mix - Lo-Fi Beats", "https://www.youtube.com/watch?v=bbbbbbbbbbb&list=RD1"),
    link("12:31", "https://www.youtube.com/watch?v=ccccccccccc"),
    link("Rainy night 1 hour, 5 minutes", "https://www.youtube.com/watch?v=ccccccccccc&pp=1"),
    link("Rainy night", "https://www.youtube.com/watch?v=ccccccccccc"),
    link("Two 3 minutes, 1 second", "https://www.youtube.com/watch?v=ddddddddddd"),
  ]);
  assert.deepEqual(list.map((v) => [v.name, v.at]), [["Rainy night", 4], ["Two", 6]]);
});
test("the first result is the first one of the list, not an advertisement, a map or a question", () => {
  const list = goto.results([
    { name: "Best pizza near you www.ad.com › pizza", to: "https://www.googleadservices.com/pagead/aclk?x=1" },
    { name: "Giordano's", to: "https://www.google.com/maps/place/x" },
    { name: "People also ask", to: "https://support.google.com/x" },
    { name: "Visit the shop", to: "https://shop.example.com/" },
    { name: "10 Best Pizza in Chicago Tripadvisor https://www.tripadvisor.com › Restaurants", to: "https://www.tripadvisor.com/a" },
    { name: "The pizza guide eater.com › maps", to: "https://chicago.eater.com/maps" },
  ]);
  assert.deepEqual(list.map((v) => [v.name, v.at]), [["10 Best Pizza in Chicago Tripadvisor", 4], ["The pizza guide", 5]]);
});
test("a window that shows the site already is gone to, nothing is opened", async () => {
  const signal = new AbortController().signal, tools = browser({ title: "YouTube - Google Chrome" });
  const said = [], task = { say: (text) => (said.push(text), text) };
  await goto.act(task, goto.wants("go to YouTube"), { signal, input: "go to YouTube" }, tools);
  assert.deepEqual(said, ["Here is YouTube."]);
  assert.deepEqual(tools.log, ["hl.dsp.focus({ w"]);
});
test("the results that were opened are gone back to by their address", async () => {
  const signal = new AbortController().signal, tools = browser(), said = [], task = { say: (text) => (said.push(text), text) };
  assert.equal(site("go back to the results", tools.w), null);
  await goto.act(task, goto.wants("search YouTube for lofi beats"), { signal, input: "search YouTube for lofi beats" }, tools);
  assert.deepEqual(said, ["Here are the results for “lofi beats” on YouTube."]);
  const back = goto.wants("go back to the results", page({ title: "Rainy night - YouTube - Google Chrome" }));
  assert.deepEqual([back.url, back.here, back.play], ["https://www.youtube.com/results?search_query=lofi+beats", true, false]);
  assert.equal(site("go back to the results", page({ address: "0xb2" })), null, "another window");
});
test("nothing is typed while the address field hasn't got the keyboard, nor sent off from elsewhere", async () => {
  const signal = new AbortController().signal, texts = {};
  let tries = 0;
  const slow = browser(), never = browser(), astray = browser();
  slow.bar = async (w, take) => ({ found: true, focused: ++tries > 2, now: take ? "" : "https://www.youtube.com" });
  assert.equal(await goto.visit(slow.w, "https://www.youtube.com/", { signal, texts, tools: slow }), true);
  assert.deepEqual(slow.log, ["CTRL+t", "CTRL+l", "CTRL+l", "CTRL+a", "youtube.com", "Delete", "Return"]);
  never.bar = async () => ({ found: true, focused: false });
  assert.equal(await goto.visit(never.w, "https://www.youtube.com/", { signal, texts, tools: never }), false);
  assert.ok(!never.log.includes("youtube.com"));
  astray.bar = async (w, take) => ({ found: true, focused: true, now: take ? "" : "weather.com" });
  assert.equal(await goto.visit(astray.w, "https://www.youtube.com/", { signal, texts, tools: astray }), false);
  assert.ok(!astray.log.includes("Return"));
});
test("a video counts as playing only once the window shows it", async () => {
  const signal = new AbortController().signal, it = { name: "Rainy night", at: 4, to: "https://www.youtube.com/watch?v=ccccccccccc" };
  const good = browser({ title: "lofi - YouTube - Google Chrome" }), bad = browser({ title: "lofi - YouTube - Google Chrome", takes: false });
  good.follow = async (w, { at }) => (good.log.push("follow " + at), (good.w.title = "Rainy night - YouTube - Google Chrome"), { done: true });
  assert.equal(await goto.play(good.w, it, { signal, tools: good, texts: {} }), true);
  assert.deepEqual(good.log, ["follow 4"]);
  bad.follow = async () => ({ found: false });
  bad.bar = async () => ({ found: true, focused: false });
  assert.equal(await goto.play(bad.w, it, { signal, tools: bad, texts: {} }), false);
});
test("a list is only read once its page is there, and is gone back to after a video", async () => {
  const signal = new AbortController().signal, tools = browser({ title: "youtube.com/results?search_query=lofi - Google Chrome" });
  tools.w.address = "0xc3";
  let reads = 0;
  setTimeout(() => (tools.w.title = "lofi - YouTube - Google Chrome"), 200);
  tools.links = async (w) => (reads++, assert.equal(w.title, "lofi - YouTube - Google Chrome", "the old page is not read"), { links: [{ name: "Rainy night", to: "https://www.youtube.com/watch?v=ccccccccccc" }] });
  tools.follow = async () => ((tools.w.title = "Rainy night - YouTube - Google Chrome"), { done: true });
  assert.equal((await goto.open(tools.w, { signal, tools, texts: {} })).name, "Rainy night");
  assert.equal(reads, 1);
  const back = goto.wants("go back to the results", tools.w), said = [];
  const send = tools.send;
  tools.send = async (code) => (/key = "Left"/.test(code) && (tools.w.title = "lofi - YouTube - Google Chrome"), send(code));
  await goto.act({ say: (text) => said.push(text) }, back, { signal, input: "go back to the results" }, tools);
  assert.deepEqual(said, ["Back at the results."]);
  assert.equal(tools.log.at(-1), "ALT+Left");
  assert.equal(goto.wants("go back to the results", tools.w), null, "they are in front already");
});
test("a video or music without a site is looked for on YouTube, wherever the person is", () => {
  const oak = page({ title: "Oak - Wikipedia - Google Chrome" }), got = (q, front = oak, open) => (({ key, query, play } = {}) => key && `${key}: ${query}${play ? " >" : ""}`)(goto.wants(q, front, open) ?? {}) || null;
  for (const [q, is] of [
    ["play a video about how volcanoes work", "youtube: how volcanoes work >"], ["find a video about knots", "youtube: knots"], ["watch a video on how to tie a tie", "youtube: how to tie a tie >"],
    ["show me a video about cats", "youtube: cats >"], ["show me a funny cat video", "youtube: funny cat >"], ["play the trailer for dune", "youtube: dune trailer >"], ["find me a tutorial on changing a tire", "youtube: changing a tire tutorial"],
    ["play some lofi music", "youtube: lofi music >"], ["put on some jazz", "youtube: jazz >"], ["play bohemian rhapsody by queen", "youtube: bohemian rhapsody by queen >"],
    // Without the word it is a search on the site in front.
    ["search for red shoes", "wikipedia: red shoes"],
  ]) assert.equal(got(q), is, q);
  assert.equal(got("play a video about bees", null), "youtube: bees >");
  for (const q of ["play my playlist", "play the video in my downloads folder", "play that video", "play the next song", "play chess", "play rock paper scissors", "find the video settings", "start a video call with sam", "play a video", "show me the tutorial for this app"]) assert.equal(got(q), null, q);
  // A player for music that is open is the place for it, and so is another site for videos.
  assert.equal(got("play some jazz", oak, [oak, page({ address: "0xa2", title: "Spotify - Web Player: Music for everyone" })]), null);
  assert.notEqual(got("play a video about bees", page({ title: "Netflix - Google Chrome" })), "youtube: bees >");
});
test("another page of the same site stays in its tab, another site gets a new one", async () => {
  const signal = new AbortController().signal, texts = {}, at = (now) => {
    const tools = browser({ title: "Oak - Wikipedia - Google Chrome" });
    let typed = "";
    tools.type = ((type) => async (w, t) => ((typed = t), type(w, t)))(tools.type);
    tools.bar = async (w, take) => ({ found: true, focused: true, now: typed || now, take });
    return tools;
  };
  const one = at("en.wikipedia.org/wiki/Oak"), two = at("example.com/oak");
  await goto.visit(one.w, "https://en.wikipedia.org/wiki/Bread", { signal, texts, tools: one, same: true });
  await goto.visit(two.w, "https://en.wikipedia.org/wiki/Bread", { signal, texts, tools: two, same: true });
  assert.deepEqual([one, two].map((t) => t.log.some((l) => /CTRL\+t/.test(l))), [false, true]);
});
