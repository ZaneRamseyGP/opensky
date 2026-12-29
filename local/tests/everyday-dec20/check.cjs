"use strict";
const fs = require("node:fs"),
  assert = require("node:assert/strict");
assert.ok(
  process.env.HOME === "/sandbox" &&
    fs.existsSync("/check/inner.sh") &&
    !fs.existsSync("/run/user") &&
    !fs.existsSync("/home"),
);
const { Task } = require("../../live/task");
const { D1 } = require("../../live/d1");
const { propose, list, eligible, resolve } = require("../../live/local-intent");
const data = require("./cases.json"),
  machine = require("../../live/machine");
const make = () =>
  new Task({
    brain: {
      machine,
      models: { decision },
      launcher: {
        inventory: () =>
          list
            .filter((s) => s.route.startsWith("app:"))
            .map((s) => ({ id: s.id, name: s.label.slice(5) })),
      },
      stop() {},
    },
  });
let pick;
const decision = new D1();
const ask = decision.ask.bind(decision);
decision.ask = async (input, signal) => {
  pick = await ask(input, signal);
  return pick;
};
const signal = AbortSignal.timeout(90000);
function direct(d) {
  if (!d) return;
  if (d.type === "app") return d.id;
  if (d.type === "gpu") return "gpu";
  if (d.type === "diagnose")
    return {
      disk: "disk",
      performance: "processes",
      cpu: "processes",
      ram: "processes",
      failed: "services",
    }[d.intent.kind];
  if (d.type === "check" && d.topics.length === 1)
    return {
      audio: "volume",
      display: "brightness",
      battery: "battery",
      workspaces: "workspace",
      system: "memory",
      windows: "windows",
      theme: "theme",
      defaults: "defaults",
    }[d.topics[0]];
}
async function run() {
  for (const v of list) assert.ok(resolve(v.id, make()), v.label);
  for (const c of data) {
    const t = make(),
      r = t.route(c.text),
      previous = direct(r);
    const row = {
      id: c.id,
      expect: c.expect,
      text: c.text,
      type: r?.type,
      direct: previous,
      eligible: false,
    };
    if (!previous && r && t.suggestible.has(r) && eligible(r.text)) {
      const start = performance.now();
      const suggested = await propose(t, r.text, signal);
      row.time = Math.round(performance.now() - start);
      row.eligible = true;
      row.pick = pick;
      row.proposed = suggested?.id;
    }
    row.result = previous ?? row.proposed ?? null;
    console.log("LANGUAGE_JSON " + JSON.stringify(row));
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => decision.stop());
