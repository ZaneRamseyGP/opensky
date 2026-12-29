"use strict";
// One request that needs a web page and desktop windows together.
const assert = require("node:assert/strict");
const { control, field, button, row, win, desk, lab, labels, n, click, put, done } = require("./fake-desktop");
const { same, browserWindow } = require("../live/browser");
const across = require("../live/across");
const front = require("../live/in-front");
const native = require("../live/native-surface");

// A made-up Chrome window among the windows of fake-desktop.js, with a
// reader and input of its own that work only while it is in front.
const site = (title, controls, text, more = {}) => win(title + " - Google Chrome", controls, { class: "google-chrome", text, ...more });
function both(d, page, options = {}) {
  const h = lab(d, options);
  const { query } = d.desktop;
  d.desktop.query = async (what) => (what === "activewindow" ? (await query("clients"))[0] : query(what));
  const clients = () => d.wins.map((w, i) => ({
    address: w.address, pid: w.pid, title: w.title, class: w.class, initialClass: w.class, mapped: true, hidden: false,
    workspace: { id: 1 }, at: [0, 0], size: [800, 600], focusHistoryID: i,
  }));
  const active = (t, strict = true) => {
    const now = browserWindow(clients()[0]);
    if (!now || (t && !same(t, now, strict))) throw Object.assign(Error("Window changed"), { code: "CHANGED" });
    return now;
  };
  const box = (c) => [20, 20 + 40 * page.controls.indexOf(c), 200, 30];
  const at = (item) => page.controls.find((c) => c.role === item.role && c.name === item.name);
  h.reads = 0;
  h.log = [];
  h.launched = [];
  h.operator.desktop = {
    candidate: () => !!browserWindow(clients()[0]),
    query: async () => ({ ...d.cursor }),
    verify: async () => true,
    idle: async () => {},
    launcher: { launch: async (id) => (h.launched.push(id), h.onLaunch?.(id), { id, verified: true }) },
    check: async (t, s, strict) => active(t, strict),
    focus: async (s, t) => active(t),
    snapshot: async (t) => {
      active(t);
      h.reads++;
      return {
        source: "atspi", content: page.text.join("\n"), title: t.title, ...page.site,
        controls: page.controls.map(({ value, does, id, ...c }) => ({ ...c, box: box(page.controls.find((x) => x.id === id)) })),
      };
    },
    point: async (t, item, s, press, check) => {
      active(t);
      if (check && !(await check())) throw Object.assign(Error("The control changed."), { code: "CHANGED" });
      h.focus = at(item);
      h.log.push("click " + item.name);
      h.focus.does?.(page, h.focus);
    },
    exec: async (file, args, s, text) => {
      active();
      if (text !== undefined) {
        h.focus.value = text;
        h.log.push("type " + text + " into " + h.focus.name);
      }
    },
  };
  h.operator.fields.check = async (t, wanted) => {
    active(t, false);
    return {
      fields: [], notices: page.notices,
      checks: wanted.map((c) => ({ found: !!at(c), covered: false, focused: h.focus === at(c), ...(c.expect !== undefined && { match: at(c)?.value === c.expect }) })),
    };
  };
  h.go = (goal, more = {}) => {
    const route = h.operator.acrossTask(goal, { page: browserWindow(clients().find((c) => c.address === page.address)), apps: [], ...more });
    assert.ok(route, goal);
    return h.run(route, goal);
  };
  h.route = (goal, usual) => front.route(h.operator, goal, usual);
  h.sent = () => JSON.stringify(h.asked);
  return h;
}
const saves = (w) => (w.saved = Object.fromEntries(w.controls.filter((c) => c.role === "textbox").map((c) => [c.name, c.value])), (w.notices = ["Saved"]), (w.times = (w.times ?? 0) + 1));
const order = () => site("Order 88", [button("Print")], ["Supplier phone 0191 555 0134", "Due 9 March"]);
const card = () => win("Receiving Desk", [field("Phone"), field("Due"), button("Save", { does: saves })], { text: ["New entry"] });

module.exports = { both, site, card, order, saves, browserWindow, across, front, native, ...require("./fake-desktop") };
