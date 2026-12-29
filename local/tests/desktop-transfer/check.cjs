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
const second = process.argv[2] === "--independent";
const held = process.argv[2] === "--final";
const ordinary = process.argv[2] === "--ordinary";
const validation = process.argv[2] === "--validation";
const source = validation
  ? "../desktop-validation/requests.json"
  : ordinary
    ? "../desktop-ordinary/requests.json"
    : held
      ? "../desktop-final/requests.json"
      : second
        ? "../desktop-independent/requests.json"
        : "./requests.json";
const data = require(source),
  machine = require("../../live/machine");
const make = () =>
  new Task({
    brain: {
      machine,
      models: { decision, semantic },
      launcher: {
        inventory: () =>
          list
            .filter((s) => s.route.startsWith("app:"))
            .map((s) => ({ id: s.id, name: s.label.slice(5) })),
      },
      stop() {},
    },
  });
let pick,
  calls = 0;
const decision = new D1();
let embeddings = 0;
const supported = fs.existsSync(
  "/opt/opensky/local/decision-models/all-MiniLM-L6-v2-Q8_0.gguf",
);
const semantic = supported ? new (require("../../live/minilm").MiniLM)() : null;
if (semantic) {
  const embed = semantic.embed.bind(semantic);
  semantic.embed = async (...args) => {
    embeddings++;
    const answer = await embed(...args);
    assert.ok(answer?.length === 1, "Missing embeddings in lab");
    return answer;
  };
}
const ask = decision.ask.bind(decision);
decision.ask = async (input, signal) => {
  calls++;
  pick = await ask(input, signal);
  return pick;
};
const signal = AbortSignal.timeout(190000);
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

const { setTimeout: wait } = require("node:timers/promises");
const { cpuMargin } = require("../../live/headroom");
const temp = cpuMargin();
async function run() {
  assert.equal(
    require("node:crypto")
      .createHash("sha256")
      .update(fs.readFileSync(__dirname + "/" + source))
      .digest("hex"),
    validation
      ? "ed5d3f1c684b6b33044f1797815cca1eab5f972f7d0f5992ed40d18bf4f65481"
      : ordinary
        ? "e89bfd8062e610ac77e2743efa2f1e4df9463c9c6d815b7efd1612a3e609097d"
        : held
          ? "bd48c15f3de581927b2f4862314beb4c5859b5abf2246512a04d9b1844bcbb83"
          : second
            ? "8f27015b623f9baf8420b1d6b815101dd19c391abf71e10b9081d47428f1d81d"
            : "a61be31ff843dc0e487cb1010e9619ec3814041fdb93ea8093f1476a069d0813",
  );
  for (const item of list) assert.ok(resolve(item.id, make()));
  for (const { id, text, expect } of data) {
    const t = make();
    while ((temp() ?? 25) < 17) await wait(750, undefined, { signal });
    const before = calls,
      prev = embeddings;
    pick = null;
    const start = performance.now();
    const r = t.route(text);
    const first = direct(r);
    let proposed;
    if (
      !first &&
      r &&
      t.suggestible.has(r) &&
      eligible(r.text) &&
      (!supported || !require("../../live/brain").complex(r.text))
    )
      proposed = await propose(t, r.text, signal);
    const ms = +(performance.now() - start).toFixed(2);
    const result = first ?? proposed?.id ?? null;
    const path = first
      ? "direct"
      : before !== calls
        ? "d1"
        : proposed?.semantic
          ? "semantic"
          : proposed?.quick
            ? "quick"
            : "unresolved";
    console.log(
      "DESKTOP " +
        JSON.stringify({
          id,
          expect,
          result,
          path,
          route: r?.type,
          ms,
          cold: calls === 1 && before === 0,
          embedded: embeddings > prev,
          firstEmbedding: embeddings === 1 && prev === 0,
        }),
    );
    // A test must never execute commands, including a correctly proposed one.
    assert.ok(calls <= before + 1 && embeddings <= prev + 1);
    if (calls !== before) await wait(850, undefined, { signal });
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    decision.stop();
    semantic?.stop();
  });
