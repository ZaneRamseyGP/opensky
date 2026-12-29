"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

// A disposable installation with no real profile storage or keyring access.
// The preload intercepts child creation before the entry point loads.
function lab(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "model-cli-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const live = path.join(home, "live"),
    tools = path.join(home, "tools");
  fs.mkdirSync(live);
  fs.mkdirSync(tools);
  const cli = path.join(tools, "opensky-models"),
    bin = path.join(home, "opensky-models");
  fs.copyFileSync(path.join(__dirname, "../tools/opensky-models"), cli);
  fs.symlinkSync(cli, bin);
  fs.copyFileSync(
    path.join(__dirname, "../live/model-transport.js"),
    path.join(live, "model-transport.js"),
  );
  fs.writeFileSync(
    path.join(live, "providers.js"),
    `
 const fs = require("node:fs");
 const file=process.env.HOME+"/profiles.json";
 exports.readProfiles=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{};
 exports.writeProfiles=profiles=>fs.writeFileSync(file,JSON.stringify(profiles));
 exports.profile=(id,raw)=>{
   if(id==="blocked"||!raw.model||/\\s/.test(raw.model))throw Error("internal detail");
 };
 exports.secretArgs=(id,raw)=>["application","opensky-local","id",id,"endpoint",raw.baseURL||raw.kind];
 `,
  );
  const preload = path.join(home, "stub.cjs");
  fs.writeFileSync(
    preload,
    `
 const cp=require("node:child_process");
 const fs=require("node:fs");
 if(process.env.FAKE_TTY)for(const stream of [process.stdin,process.stderr,process.stdout])
   Object.defineProperty(stream,"isTTY",{value:true});
 cp.spawnSync=(file,args,opts)=>{
   fs.writeFileSync(process.env.HOME+"/invocation",JSON.stringify({file,args,opts}));
   return {status:process.env.FAIL_STORE?1:0};
 };
 `,
  );
  const read = (name) =>
    JSON.parse(fs.readFileSync(path.join(home, name), "utf8"));
  const run = (args, env = {}) => {
    const result = spawnSync(
      process.execPath,
      ["--require", preload, bin, ...args],
      {
        cwd: home,
        env: { HOME: home, PATH: "/usr/bin", ...env },
        timeout: 5000,
        encoding: "utf8",
      },
    );
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.doesNotMatch(
      result.stderr + result.stdout,
      /internal detail|sensitive-argument/,
    );
    return result;
  };
  return {
    run,
    profiles: () => read("profiles.json"),
    stored: () => read("invocation"),
    untouched: () => !fs.existsSync(path.join(home, "invocation")),
  };
}
const url = "https://gateway.example.com/api/v1";
const remote = ["add", "demo", "compatible", "example/model", url];
test("registration through symlink lists raw profiles without selecting or overwriting", (t) => {
  const { run, profiles, untouched } = lab(t);
  assert.match(run(["--help"]).stdout, /opensky-models key ID/);
  assert.match(run(["list"]).stdout, /No custom/);
  for (const args of [
    remote,
    ["add", "fast", "loopback", "demo", "http://127.0.0.1:9999/v1"],
    ["add", "alpha", "anthropic", "claude-example"],
    ["add", "code", "codex", "example"],
  ])
    assert.equal(run(args).status, 0);
  const before = profiles();
  assert.deepEqual(before.demo, {
    kind: "compatible",
    model: "example/model",
    baseURL: url,
  });
  assert.deepEqual(Object.keys(before).sort(), [
    "alpha",
    "code",
    "demo",
    "fast",
  ]);
  assert.equal(run(["add", "demo", "codex", "other"]).status, 1);
  assert.deepEqual(profiles(), before);
  const list = run(["list"]).stdout;
  assert.ok(list.includes(url));
  assert.match(list, /alpha.*anthropic.*claude-example/);
  assert.equal(run(["remove", "missing"]).status, 1);
  assert.match(run(["remove", "demo"]).stdout, /remains in the system keyring/);
  assert.ok(!Object.hasOwn(profiles(), "demo"));
  assert.equal(run(remote).status, 0);
  assert.ok(untouched());
});
test("reject malformed, reserved and provider-invalid input without echoing values", (t) => {
  const { run, untouched } = lab(t);
  for (const id of [
    "cx-main",
    "chatgpt",
    "chatgpt-plus",
    "ID",
    "1test",
    "a".repeat(32),
    "blocked",
    "../../name",
  ])
    assert.equal(run(["add", id, "codex", "example"]).status, 2);
  for (const args of [
    ["add", "demo", "unknown", "example"],
    ["add", "demo", "compatible", "example"],
    ["add", "demo", "anthropic", "claude-example", url],
    ["add", "demo", "codex", "example", "sensitive-argument"],
    ["add", "demo", "loopback", "demo", url],
    [
      "add",
      "demo",
      "compatible",
      "example",
      "https://sensitive-argument" + "@" + "gateway.example.com/v1",
    ],
    ["key", "demo", "sensitive-argument"],
    ["list", "extra"],
    ["remove", "demo", "extra"],
  ])
    assert.equal(run(args).status, 2);
  assert.match(run(["list"]).stdout, /No custom/);
  assert.ok(untouched());
});
test("keyring entry requires a terminal and an eligible existing profile", (t) => {
  const { run, untouched } = lab(t);
  assert.equal(run(remote).status, 0);
  assert.match(run(["key", "demo"]).stderr, /interactive terminal/);
  for (const id of ["missing", "fast", "code"]) {
    if (id === "fast")
      assert.equal(
        run(["add", id, "loopback", "example", "http://127.0.0.1:1234/v1"])
          .status,
        0,
      );
    if (id === "code")
      assert.equal(run(["add", id, "codex", "example"]).status, 0);
    assert.equal(run(["key", id], { FAKE_TTY: "1" }).status, 1);
  }
  assert.ok(untouched());
});
test("only the keyring prompt receives input, scoped to the profile and endpoint", (t) => {
  const { run, stored, profiles } = lab(t);
  assert.equal(run(remote).status, 0);
  const before = profiles();
  assert.equal(run(["key", "demo"], { FAKE_TTY: "1" }).status, 0);
  const call = stored();
  assert.equal(call.file, "/usr/bin/secret-tool");
  assert.equal(call.args[0], "store");
  assert.match(call.args[1], /^--label=.*gateway\.example\.com/);
  assert.deepEqual(call.args.slice(2), [
    "application",
    "opensky-local",
    "id",
    "demo",
    "endpoint",
    url,
  ]);
  assert.deepEqual(call.opts, { stdio: "inherit", shell: false });
  assert.deepEqual(profiles(), before);
  assert.equal(run(["add", "alpha", "anthropic", "claude-example"]).status, 0);
  assert.equal(
    run(["key", "alpha"], { FAKE_TTY: "1", FAIL_STORE: "1" }).status,
    1,
  );
  assert.match(stored().args[1], /api\.anthropic\.com/);
  assert.equal(stored().args.at(-1), "anthropic");
});
