"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const dns = require("node:dns");
const http = require("node:http");
const https = require("node:https");
const { once } = require("node:events");
const { ask, validate } = require("../live/model-transport");

const cloud = {
  kind: "compatible",
  baseURL: "https://gateway.example.com/ai/v1/",
  model: "demo/alpha:12b",
};
const local = {
  kind: "loopback",
  model: "demo",
  baseURL: "http://127.0.0.1:1234/v1",
};
const messages = { kind: "anthropic", model: "claude-fixture-2" };
const key = "not-a-real-credential";
function expect(code) {
  return (e) => {
    assert.equal(e.code, code);
    assert.ok(!e.message.includes(key));
    assert.equal(e.cause, undefined);
    return true;
  };
}
const chat = (content) => ({
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
});
const block = (text) => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text }],
});
const reply = (data) => async () => Response.json(data);
test("bounded profiles keep credentials and endpoint overrides out", () => {
  for (const p of [
    local,
    cloud,
    messages,
    { ...cloud, baseURL: "https://gateway.example.com:8443/v1" },
  ])
    assert.equal(validate(p), true);
  for (const p of [
    null,
    {},
    [],
    { kind: "unknown", model: "demo" },
    { ...messages, model: "hello" },
    { ...messages, baseURL: cloud.baseURL },
    { ...messages, key },
    { ...cloud, token: key },
    { ...local, model: "test\nfoo" },
    { ...cloud, model: "demo?x=1" },
    { ...messages, model: "claude-" + "x".repeat(82) },
    {
      ...local,
      get model() {
        throw Error(key);
      },
    },
  ])
    assert.throws(() => validate(p), expect("INVALID_PROFILE"));
});
test("loopback means explicit literal 127.0.0.1, http and port", () => {
  for (const baseURL of [
    "http://127.1:8080/v1",
    "https://127.0.0.1:9/v1",
    "http://localhost:3/v1",
    "http://127.0.0.1/v1",
    "http://127.0.0.1:0/v1",
    "http://127.0.0.1:65536/v1",
    "http://127.0.0.1:1234/v1?token",
    "http://127.0.0.1:1234" + "@" + "host.net/v1",
    "http://2130706433:8080/v1",
  ])
    assert.throws(
      () => validate({ ...local, baseURL }),
      expect("INVALID_PROFILE"),
    );
});
test("remote endpoints exclude literals, local names, credentials, redirect tricks and query strings", () => {
  for (const baseURL of [
    "http://api.example.com/v1",
    ...[
      "localhost",
      "id.localhost",
      "router.local",
      "box.internal",
      "metadata.google.internal",
      "x.home.arpa",
      "localmachine",
      "127.0.0.1",
      "10.0.0.1",
      "[::1]",
      "0x7f000001",
      "foo:123" + "@" + "api.example.com",
      "@api.example.com",
      "api.example.com:99999",
      "api.example.com.",
      "api.example.com\\@router.lan",
    ].map((host) => "https://" + host + "/v1"),
    ...[
      "?key=x",
      "#fragment",
      "/../v1",
      "/%2e/v1",
      "/chat/completions",
      "//v1",
    ].map((s) => "https://api.example.com/v1" + s),
  ])
    assert.throws(
      () => validate({ ...cloud, baseURL }),
      expect("INVALID_PROFILE"),
    );
});
test("connection-time DNS rejects mixed or non-public address answers without real networking", async (t) => {
  const request = t.mock.method(https, "request", (_url, opts) => {
    throw Object.assign(new Error(key), { lookup: opts.lookup });
  });
  await assert.rejects(ask(cloud, "test", { key }), expect("UNAVAILABLE"));
  const lookup = request.mock.calls[0].arguments[1].lookup;
  for (const address of [
    "127.0.0.1",
    "192.168.55.2",
    "169.254.169.254",
    "100.64.1.1",
    "::ffff:127.0.0.1",
    "::1",
    "fe80::1",
    "fc00::1",
    "2002:7f00:1::1",
  ]) {
    const stub = t.mock.method(dns, "lookup", (host, opt, cb) =>
      cb(null, [
        { address: "93.184.216.34", family: 4 },
        { address, family: address.includes(":") ? 6 : 4 },
      ]),
    );
    lookup("gateway.example.com", { all: true }, (err) =>
      assert.equal(err.code, "UNAVAILABLE"),
    );
    stub.mock.restore();
  }
  t.mock.method(dns, "lookup", (host, opt, cb) =>
    cb(null, [{ address: "93.184.216.34", family: 4 }]),
  );
  lookup("gateway.example.com", {}, (err, ip, family) =>
    assert.deepEqual([err, ip, family], [null, "93.184.216.34", 4]),
  );
});
test("Anthropic Messages request has a fixed URL, no tools and inclusive input counts", async () => {
  const seen = [];
  const result = await ask(messages, "Summarize", {
    key,
    onUsage: (u) => seen.push(u),
    fetchImpl: async (url, o) => {
      assert.equal(url, "https://api.anthropic.com/v1/messages");
      assert.equal(o.method, "POST");
      assert.equal(o.headers["x-api-key"], key);
      assert.equal(o.headers["anthropic-version"], "2023-06-01");
      assert.equal(o.headers.authorization, undefined);
      const body = JSON.parse(o.body);
      assert.equal(body.model, messages.model);
      assert.equal(body.tools, undefined);
      assert.equal(body.temperature, undefined);
      assert.equal(body.stream, false);
      assert.deepEqual(body.messages, [{ role: "user", content: "Summarize" }]);
      assert.match(body.system, /advice/);
      return Response.json({
        ...block("  Label  "),
        usage: {
          input_tokens: 5,
          cache_read_input_tokens: 4,
          cache_creation_input_tokens: 2,
          output_tokens: 3,
        },
      });
    },
  });
  assert.equal(result, "Label");
  assert.deepEqual(seen, [{ input: 11, cached: 4, output: 3 }]);
});
test("compatible navigation returns only normalized JSON, omits ambient credentials and counts cache once", async () => {
  let usage;
  const result = await ask(cloud, '{"options":["Settings"]}', {
    purpose: "navigation",
    key,
    onUsage: (u) => (usage = u),
    fetchImpl: async (url, o) => {
      assert.equal(url, "https://gateway.example.com/ai/v1/chat/completions");
      assert.equal(o.headers.authorization, "Bearer " + key);
      assert.equal(o.headers["x-api-key"], undefined);
      assert.equal(o.redirect, "error");
      assert.equal(o.credentials, "omit");
      const body = JSON.parse(o.body);
      assert.equal(body.max_tokens, 64);
      assert.equal(body.tools, undefined);
      assert.match(body.messages[0].content, /index/);
      return Response.json({
        ...chat(' { "index" : 0 } '),
        usage: {
          prompt_tokens: 10,
          prompt_tokens_details: { cached_tokens: 5 },
          completion_tokens: 3,
        },
      });
    },
  });
  assert.equal(result, '{"index":0}');
  assert.deepEqual(usage, { input: 10, cached: 5, output: 3 });
  assert.equal(
    await ask(messages, "{}", {
      purpose: "navigation",
      key,
      fetchImpl: reply(block('{"index":-1}')),
    }),
    '{"index":-1}',
  );
});
test("reject navigation prose, duplicated keys, extra properties, out-of-range indices and tool calls", async () => {
  for (const text of [
    "Click here",
    '{"index":1,"name":"Settings"}',
    '{"index":1,"index":1}',
    '{"index":-2}',
    '{"index":"1"}',
    '{"index":1000}',
    '{"index":1} extra',
  ]) {
    await assert.rejects(
      ask(local, "{}", { purpose: "navigation", fetchImpl: reply(chat(text)) }),
      expect("NO_ANSWER"),
    );
  }
  for (const data of [
    chat(" "),
    chat(key),
    chat("a".repeat(4097)),
    chat("bad\u202e"),
    chat([{ type: "text", text: "ok" }]),
    { choices: [{ finish_reason: "length", message: { content: "partial" } }] },
    {
      choices: [
        {
          finish_reason: "stop",
          message: { content: "text", tool_calls: [{}] },
        },
      ],
    },
  ])
    await assert.rejects(
      ask(cloud, "a", { key, fetchImpl: reply(data) }),
      expect("NO_ANSWER"),
    );
  await assert.rejects(
    ask(messages, "a", {
      key,
      fetchImpl: reply({
        ...block("ok"),
        content: [{ type: "tool_use" }, { type: "text", text: "ok" }],
      }),
    }),
    expect("NO_ANSWER"),
  );
});
test("never send a key to localhost, or send invalid input", async () => {
  let n = 0;
  const fetchImpl = async () => {
    n++;
    throw Error(key);
  };
  for (const [p, k] of [
    [local, key],
    [messages, undefined],
    [cloud, "bad\nkey"],
  ])
    await assert.rejects(
      ask(p, "hello", { key: k, fetchImpl }),
      expect("AUTH"),
    );
  for (const input of ["", "a".repeat(2049), "a\0b", null])
    await assert.rejects(
      ask(local, input, { fetchImpl }),
      expect("INVALID_INPUT"),
    );
  await assert.rejects(
    ask(local, "test", { purpose: "execute", fetchImpl }),
    expect("INVALID_INPUT"),
  );
  assert.equal(n, 0);
});
test("no retries, error bodies ignored, no raw errors", async () => {
  let calls = 0;
  for (const [status, code] of [
    [401, "AUTH"],
    [403, "AUTH"],
    [429, "RATE_LIMIT"],
    [302, "UNAVAILABLE"],
    [500, "UNAVAILABLE"],
  ]) {
    await assert.rejects(
      ask(cloud, "ask", {
        key,
        fetchImpl: async () => {
          calls++;
          return {
            status,
            get body() {
              throw Error(key);
            },
          };
        },
      }),
      expect(code),
    );
  }
  assert.equal(calls, 5);
  await assert.rejects(
    ask(cloud, "ask", {
      key,
      fetchImpl: async () => {
        throw Error(key);
      },
    }),
    expect("UNAVAILABLE"),
  );
});
test("response size, malformed JSON and malformed usage", async () => {
  for (const fake of [
    () => new Response("not json"),
    () => new Response("a".repeat(65537)),
    () => new Response("{}", { headers: { "content-length": "130000" } }),
  ])
    await assert.rejects(
      ask(local, "ask", { fetchImpl: fake }),
      expect("NO_ANSWER"),
    );
  const counts = [];
  assert.equal(
    await ask(local, "ask", {
      fetchImpl: reply({
        ...chat("ok"),
        usage: { prompt_tokens: 1, completion_tokens: -2 },
      }),
      onUsage: (u) => counts.push(u),
    }),
    "ok",
  );
  assert.deepEqual(counts, []);
});
test("deadline covers headers and stalled bodies; cancellation drops provider details", async () => {
  const hang = () => new Promise(() => {});
  for (const fetchImpl of [
    hang,
    async () => new Response(new ReadableStream({ pull: hang })),
  ])
    await assert.rejects(
      ask(local, "ask", { fetchImpl, timeoutMs: 15 }),
      expect("TIMEOUT"),
    );
  const control = new AbortController();
  const job = ask(local, "ask", { fetchImpl: hang, signal: control.signal });
  control.abort(Error(key));
  await assert.rejects(job, expect("CANCELLED"));
  await assert.rejects(
    ask(local, "ask", { signal: control.signal, fetchImpl: hang }),
    expect("CANCELLED"),
  );
});
test("private loopback HTTP fixture accepts one POST with no credentials and no tool payload", async (t) => {
  let received;
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    received = {
      route: req.url,
      method: req.method,
      headers: req.headers,
      body: JSON.parse(raw),
    };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(chat("Fixture reply")));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const baseURL = "http://127.0.0.1:" + server.address().port + "/v1";
  assert.equal(await ask({ ...local, baseURL }, "test"), "Fixture reply");
  assert.equal(received.route, "/v1/chat/completions");
  assert.equal(received.method, "POST");
  assert.equal(received.headers.authorization, undefined);
  assert.equal(received.headers.cookie, undefined);
  assert.equal(received.body.tools, undefined);
});

test("Luna fast mode is limited to the exact direct Chat Completions profile", async () => {
  const direct = "https://api.openai.com/v1";
  for (const [baseURL, model, fast] of [
    [direct, "gpt-6-luna", true],
    [direct + "/", "gpt-6-luna", true],
    ["https://API.OPENAI.COM:443/v1", "gpt-6-luna", true],
    ["https://api.openai.com:7443/v1", "gpt-6-luna", false],
    [cloud.baseURL, "gpt-6-luna", false],
    [direct, "demo", false],
  ]) {
    for (const purpose of ["navigation", "advice"]) {
      const response = purpose === "navigation" ? '{"index":0}' : "Ready";
      const result = await ask({ ...cloud, baseURL, model }, "Choose a tab", {
        key,
        purpose,
        fetchImpl: async (url, opts) => {
          const body = JSON.parse(opts.body);
          assert.equal(
            body.max_tokens,
            fast ? undefined : purpose === "navigation" ? 64 : 512,
          );
          assert.equal(
            body.max_completion_tokens,
            fast ? (purpose === "navigation" ? 64 : 512) : undefined,
          );
          assert.equal(body.reasoning_effort, fast ? "none" : undefined);
          assert.equal(body.tools, undefined);
          return Response.json(chat(response));
        },
      });
      assert.equal(result, response);
    }
  }
});
