"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { Router, connected } = require("../live/providers");
assert.equal(process.env.HOME, "/sandbox");
assert(
  !fs.existsSync("/home") &&
    !fs.existsSync("/dev/input") &&
    !fs.existsSync("/run/user"),
);
assert.equal(connected(), false);
assert.deepEqual(Object.keys(require("node:os").networkInterfaces()), ["lo"]);
const helper = (...args) =>
  execFileSync("/app/tools/opensky-models", args, { encoding: "utf8" });
async function run() {
  let requests = 0;
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const b of req) chunks.push(b);
    const body = JSON.parse(Buffer.concat(chunks));
    requests++;
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(body.model, "test-small");
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[1].content, "Explain a widget");
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        choices: [
          {
            message: { role: "assistant", content: "A desktop control." },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 39, completion_tokens: 4 },
      }),
    );
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  try {
    helper(
      "add",
      "desk",
      "loopback",
      "test-small",
      "http://127.0.0.1:" + srv.address().port + "/v1",
    );
    assert.match(helper("list"), /desk/);
    const r = new Router();
    await assert.rejects(r.ask("Explain a widget"), { code: "OFFLINE" });
    assert.equal(r.list().used, 0);
    const item = r.list().choices.find((c) => c.id === "desk");
    r.select("desk", 1, item.fingerprint);
    assert.equal(await r.ask("Explain a widget"), "A desktop control.");
    const s = new Router();
    assert.equal(s.list().measured, 1);
    assert.equal(s.list().used, 1);
    assert.equal(s.list().input, 39);
    assert.equal(s.list().output, 4);
    await assert.rejects(s.ask("Explain a widget"), { code: "LIMIT" });
    assert.equal(requests, 1);
    const root = "/sandbox/.local/share/opensky-local";
    for (const name of fs.readdirSync(root)) {
      const file = root + "/" + name;
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.doesNotMatch(
        fs.readFileSync(file, "utf8"),
        /Explain a widget|A desktop control/,
      );
    }
    console.log(
      "PASS no Wi-Fi, no external request, local provider CLI + completion + restart + cost limit",
    );
  } finally {
    srv.close();
    srv.closeAllConnections();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
