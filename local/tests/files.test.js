"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { createFiles } = require("../live/files");
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-docs-"));
  const root = path.join(dir, "Work");
  fs.mkdirSync(root, { mode: 0o700 });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (name) => path.join(root, name);
  const write = (name, body) =>
    fs.writeFileSync(file(name), body, { mode: 0o600 });
  return { dir, root, file, write, docs: createFiles({ root }) };
}
test("Bounded listing, literal name/content search, display and nested paths", async (t) => {
  const { docs, write, file } = setup(t);
  fs.mkdirSync(file("Themes"));
  write("Themes/colors.toml", 'background = "#000000"\naccent = "#ff00ff"');
  write("Notes.md", "hello\nworld 🌍\n");
  write("long.txt", "a ".repeat(10000));
  assert.deepEqual((await docs.list()).split("\n"), [
    "Notes.md",
    "Themes/",
    "long.txt",
  ]);
  assert.equal(await docs.list("Themes"), "colors.toml");
  assert.equal(await docs.read("Notes.md"), "Notes.md\nhello\nworld 🌍\n");
  assert.ok((await docs.read("long.txt")).length <= 6000);
  assert.equal(await docs.search("ACCENT"), "Themes/colors.toml · line 2");
  assert.equal(await docs.search("notes"), "Notes.md");
  assert.match(await docs.search(".*"), /No matches/);
  assert.equal(await docs.search("world"), "Notes.md · line 2");
  await assert.rejects(docs.search(""));
  await assert.rejects(docs.search("x".repeat(101)));
});
test("Create requires original proposal and creates only requested missing folders after review", async (t) => {
  const { root, docs, file } = setup(t);
  const input = { path: "Notes/Idea/First.md", text: "A proposal\n🌤" };
  const p = await docs.preview(input);
  assert.ok(Object.isFrozen(p));
  assert.equal(p.kind, "create");
  assert.match(p.summary, /2 missing folder/);
  assert.ok(p.summary.includes(JSON.stringify(input.text)));
  input.text = "different";
  input.path = "changed.md";
  await assert.rejects(docs.change({ ...p }), /Review/);
  await assert.rejects(createFiles({ root }).change(p), /Review/);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.match(await docs.change(p), /Created/);
  assert.equal(fs.readFileSync(file(p.path), "utf8"), "A proposal\n🌤");
  assert.equal(fs.statSync(file(p.path)).mode & 0o777, 0o600);
  await assert.rejects(docs.change(p));
  await assert.rejects(docs.undo({ ...p }));
  assert.match(await docs.undo(p), /Removed/);
  assert.deepEqual(fs.readdirSync(root), []);
  await assert.rejects(docs.undo(p));
});
test("An exact edit changes one literal string and undo restores original bytes and permissions", async (t) => {
  const { docs, file, write } = setup(t);
  const original = 'background = "#001122"\r\naccent = "#aabbcc"\r\n';
  write("colors.toml", original);
  fs.chmodSync(file("colors.toml"), 0o644);
  const p = await docs.preview({
    path: "colors.toml",
    find: "#aabbcc",
    replace: "#887766",
  });
  assert.equal(p.kind, "edit");
  assert.match(p.summary, /#aabbcc.*\nWith\n.*#887766/);
  assert.equal(fs.readFileSync(file(p.path), "utf8"), original);
  await docs.change(p);
  assert.equal(
    fs.readFileSync(file(p.path), "utf8"),
    original.replace("#aabbcc", "#887766"),
  );
  await docs.undo(p);
  assert.equal(fs.readFileSync(file(p.path), "utf8"), original);
  assert.equal(fs.statSync(file(p.path)).mode & 0o777, 0o644);
  write("Doc.txt", "unique line");
  await docs.change(
    await docs.preview({ path: "Doc.txt", find: "unique", replace: "$&" }),
  );
  assert.equal(fs.readFileSync(file("Doc.txt"), "utf8"), "$& line");
});
test("Wrong paths, hidden or executable files, untrusted content and configs never enter results", async (t) => {
  const { docs, root, write, file } = setup(t);
  for (const name of [
    "../file.md",
    "root/../b.txt",
    "/tmp/notes.txt",
    "A//B.md",
    ".env",
    ".notes/word.txt",
    "dir\\test.md",
    "file.txt\n",
    "script.sh",
    "run.desktop",
    "test.js",
    "Makefile",
    "task.md/../test.md",
    "package.json",
    "pyproject.toml",
    "user credentials.txt",
    "AGENTS.md",
    "foo/".repeat(9) + "a.md",
  ]) {
    await assert.rejects(docs.preview({ path: name, text: "example" }), name);
    await assert.rejects(docs.read(name), name);
  }
  assert.deepEqual(fs.readdirSync(root), []);
  for (const [name, body] of Object.entries({
    "bad.txt": "payload\0",
    "big.md": "x".repeat(70000),
    "encoded.md": Buffer.from([0xc0, 0x80]),
    "credentials.md": "payload",
    "data.json": '{"scripts":{"test":"payload"}}',
    "test.css": "@import 'payload';",
    "binary.txt": "#!/usr/bin/bash\npayload",
    "redirect.md": "<script>payload</script>",
    "program.md": "payload",
  })) {
    write(name, body);
    if (name === "program.md") fs.chmodSync(file(name), 0o700);
    await assert.rejects(docs.read(name));
  }
  assert.match(await docs.list(), /No eligible/);
  assert.match(await docs.search("payload"), /No matches/);
});
test("Words such as token and password are ordinary text in a document", async (t) => {
  const { docs, write } = setup(t);
  const path = "Performance.md";
  const body =
    "After 1,024 input tokens I saw 65.8 tokens/s. Time to first token. Compare tokens per second.";
  const p = await docs.preview({ path, text: body });
  await docs.change(p);
  assert.equal(await docs.read(path), path + "\n" + body);
  assert.match(await docs.search("tokens/s"), /Performance.md/);
  const edit = await docs.preview({
    path,
    find: "65.8 tokens/s",
    replace: "62 tokens/s",
  });
  await docs.change(edit);
  assert.match(await docs.read(path), /62 tokens/);
  write("Other.md", "The wifi password: blue heron");
  assert.match(await docs.read("Other.md"), /blue heron/);
});
test("long Markdown reference targets and declared checksums can be omitted only for reading", async (t) => {
  const { docs, write, file } = setup(t);
  const path = "Guide.md";
  const digest = "0abc".repeat(16);
  const target = "https://example.test/reference/" + "guide".repeat(12);
  const body =
    "Read the [reference](" +
    target +
    ").\nArchive SHA-256 was " +
    digest +
    ".";
  write(path, body);
  const shown = await docs.read(path);
  assert.match(shown, /link omitted/);
  assert.match(shown, /digest omitted/);
  assert.ok(!shown.includes(digest) && !shown.includes(target));
  assert.match(await docs.search("Archive"), /line 2/);
  assert.match(await docs.search("guideguide"), /No matches/);
  await assert.rejects(
    docs.preview({ path, find: "reference", replace: "link" }),
  );
  assert.equal(fs.readFileSync(file(path), "utf8"), body);
  for (const value of [
    "<script>run()</script>",
    "evil\u202e",
  ]) {
    write(path, body + "\n" + value);
    await assert.rejects(docs.read(path), value);
  }
});
test("Reject symlinks in roots, ancestors and leaf files, and hard links", async (t) => {
  const { docs, root, dir, file } = setup(t);
  const outside = path.join(dir, "other");
  fs.mkdirSync(outside);
  const source = path.join(outside, "target.txt");
  fs.writeFileSync(source, "outside");
  fs.symlinkSync(outside, file("Alias"));
  fs.symlinkSync(source, file("Sym.txt"));
  fs.linkSync(source, file("Hard.txt"));
  const rootLink = path.join(dir, "link");
  fs.symlinkSync(root, rootLink);
  await assert.rejects(createFiles({ root: rootLink }).list());
  await assert.rejects(docs.list("Alias"));
  for (const name of ["Alias/target.txt", "Sym.txt", "Hard.txt"]) {
    await assert.rejects(docs.read(name));
    await assert.rejects(
      docs.preview({ path: name, find: "outside", replace: "bad" }),
    );
  }
  assert.match(await docs.search("outside"), /No matches/);
  assert.equal(fs.readFileSync(source, "utf8"), "outside");
});
test("No overwrites, ambiguous edits or invalid JSON", async (t) => {
  const { docs, write } = setup(t);
  write("x.txt", "aaa");
  for (const change of [
    { text: "existing" },
    { find: "aa", replace: "b" },
    { find: "absent", replace: "new" },
    { find: "aaa", replace: "aaa" },
    { text: "a", find: "a", replace: "b" },
    { find: "", replace: "b" },
  ])
    await assert.rejects(docs.preview({ path: "x.txt", ...change }));
  for (const text of ["", "x".repeat(1401), "\u202Eabc", "a\0b"])
    await assert.rejects(docs.preview({ path: "new.txt", text }));
  await assert.rejects(docs.preview({ path: "new.json", text: "{bad" }));
  const p = await docs.preview({
    path: "notes.json",
    text: '{"title":"Draft"}',
  });
  await docs.change(p);
  assert.match(await docs.read("notes.json"), /Draft/);
});
test("Stale approvals reject content changes, inode swaps and a file appearing after review", async (t) => {
  const { docs, write, file } = setup(t);
  write("notes.md", "Initial");
  const edit = () =>
    docs.preview({ path: "notes.md", find: "Initial", replace: "Next" });
  let p = await edit();
  write("notes.md", "Revised");
  await assert.rejects(docs.change(p), /changed/);
  assert.equal(await docs.read("notes.md"), "notes.md\nRevised");
  write("notes.md", "Initial");
  p = await edit();
  write("other.md", "Initial");
  fs.renameSync(file("other.md"), file("notes.md"));
  await assert.rejects(docs.change(p), /changed/);
  const q = await docs.preview({ path: "extra.md", text: "Proposal" });
  write("extra.md", "Someone else");
  await assert.rejects(docs.change(q), /changed/);
  assert.equal(await docs.read("extra.md"), "extra.md\nSomeone else");
});
test("Changed ancestor blocks commit and changed content blocks both kinds of undo", async (t) => {
  const { docs, write, file } = setup(t);
  fs.mkdirSync(file("A"));
  const p = await docs.preview({ path: "A/note.md", text: "clean" });
  fs.renameSync(file("A"), file("B"));
  fs.mkdirSync(file("A"));
  await assert.rejects(docs.change(p));
  assert.deepEqual(fs.readdirSync(file("A")), []);
  for (const data of [
    { text: "new" },
    { find: "revised", replace: "edited" },
  ]) {
    const q = await docs.preview({ path: "item.md", ...data });
    await docs.change(q);
    write("item.md", "revised");
    await assert.rejects(docs.undo(q));
    assert.equal(await docs.read("item.md"), "item.md\nrevised");
  }
});
test("Undo leaves unrelated work and nonempty folders intact. Abort never changes a document", async (t) => {
  const { docs, write, file } = setup(t);
  const p = await docs.preview({ path: "New/hello.txt", text: "hello" });
  await assert.rejects(docs.change(p, AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.ok(!fs.existsSync(file("New")));
  await docs.change(p);
  write("New/other.txt", "other");
  await assert.rejects(docs.undo(p, AbortSignal.abort()), {
    name: "AbortError",
  });
  await docs.undo(p);
  assert.deepEqual(fs.readdirSync(file("New")), ["other.txt"]);
  await assert.rejects(docs.search("hello", AbortSignal.abort()), {
    name: "AbortError",
  });
});
test("Private key files and disguised automation keys are blocked", async (t) => {
  const { docs } = setup(t);
  await assert.rejects(docs.preview({ path: "notes.txt", text: ["-----BEGIN", "OPENSSH", "PRIVATE KEY-----"].join(" ") }));
  for (const text of [
    '{"scr\\u0069pts":{"do":"something"}}',
  ])
    await assert.rejects(docs.preview({ path: "notes.json", text }));
});
test("Bound traversal and avoid partial writes when folders or leaves become links after approval", async (t) => {
  const { docs, dir, file, write } = setup(t);
  const outside = path.join(dir, "outside");
  fs.mkdirSync(outside);
  const p = await docs.preview({ path: "Sub/note.md", text: "test" });
  fs.symlinkSync(outside, file("Sub"));
  await assert.rejects(docs.change(p));
  assert.deepEqual(fs.readdirSync(outside), []);
  write("first.txt", "initial");
  const e = await docs.preview({
    path: "first.txt",
    find: "initial",
    replace: "updated",
  });
  fs.renameSync(file("first.txt"), path.join(outside, "user.txt"));
  fs.symlinkSync(path.join(outside, "user.txt"), file("first.txt"));
  await assert.rejects(docs.change(e));
  assert.equal(
    fs.readFileSync(path.join(outside, "user.txt"), "utf8"),
    "initial",
  );
  for (let i = 0; i < 80; i++) write("sample-" + i + ".txt", "hello");
  assert.match(await docs.search("hello"), /limit reached/);
  assert.ok((await docs.list()).length <= 3600);
});
function setAttr(file) {
  const fd = fs.openSync(file, "r");
  try {
    require("node:child_process").execFileSync(
      "/usr/bin/python3",
      ["-I", "-S", "-B", "-c", "import os; os.setxattr(3,'user.test',b'test')"],
      { env: {}, stdio: ["ignore", "ignore", "ignore", fd], timeout: 1000 },
    );
  } finally {
    fs.closeSync(fd);
  }
}
test("Extended attributes prevent edit previews, stale commits and undo without obstructing ordinary reads", async (t) => {
  const { docs, file, write, root } = setup(t);
  const edit = (path) =>
    docs.preview({ path, find: "initial", replace: "replacement" });
  write("old.md", "initial");
  setAttr(file("old.md"));
  assert.match(await docs.read("old.md"), /initial/);
  assert.equal(await docs.search("initial"), "old.md · line 1");
  await assert.rejects(edit("old.md"), /extended attributes/);
  write("changed.md", "initial");
  const p = await edit("changed.md");
  setAttr(file("changed.md"));
  await assert.rejects(docs.change(p), /extended attributes/);
  assert.equal(fs.readFileSync(file("changed.md"), "utf8"), "initial");
  write("undo.md", "initial");
  const q = await edit("undo.md");
  await docs.change(q);
  setAttr(file("undo.md"));
  await assert.rejects(docs.undo(q), /extended attributes/);
  assert.equal(fs.readFileSync(file("undo.md"), "utf8"), "replacement");
  const r = await docs.preview({ path: "created.md", text: "created" });
  await docs.change(r);
  assert.equal(fs.statSync(file("created.md")).mode & 0o777, 0o600);
  setAttr(file("created.md"));
  await assert.rejects(docs.undo(r), /extended attributes/);
  assert.deepEqual(fs.readdirSync(root).sort(), [
    "changed.md",
    "created.md",
    "old.md",
    "undo.md",
  ]);
});
test("A failed metadata query blocks edits and leaves no creation residue, while reads need no helper", async (t) => {
  const { docs, file, root, write } = setup(t);
  write("doc.txt", "initial");
  let calls = 0;
  t.mock.method(
    require("node:child_process"),
    "spawnSync",
    (command, args, options) => {
      calls++;
      assert.equal(command, "/usr/bin/python3");
      assert.deepEqual(args.slice(0, 4), ["-I", "-S", "-B", "-c"]);
      assert.equal(args.length, 5);
      assert.equal(options.shell, false);
      assert.deepEqual(options.env, {});
      assert.ok(options.timeout <= 500);
      assert.deepEqual(options.stdio.slice(0, 3), [
        "ignore",
        "ignore",
        "ignore",
      ]);
      assert.ok(fs.fstatSync(options.stdio[3]).isFile());
      return { status: null, signal: "SIGKILL", error: new Error("timeout") };
    },
  );
  assert.equal(await docs.read("doc.txt"), "doc.txt\ninitial");
  await docs.list();
  await docs.search("initial");
  assert.equal(calls, 0);
  await assert.rejects(
    docs.preview({ path: "doc.txt", find: "initial", replace: "next" }),
    /could not verify/,
  );
  const p = await docs.preview({ path: "new/file.txt", text: "content" });
  await assert.rejects(docs.change(p), /could not verify/);
  assert.equal(calls, 2);
  assert.deepEqual(fs.readdirSync(root), ["doc.txt"]);
  assert.equal(fs.readFileSync(file("doc.txt"), "utf8"), "initial");
});
test("Refuse a Linux ACL even if ordinary file permission bits look safe", async (t) => {
  const { docs, file, write } = setup(t);
  if (!fs.existsSync("/usr/bin/setfacl")) return t.skip("setfacl unavailable");
  write("acl.txt", "original");
  require("node:child_process").execFileSync(
    "/usr/bin/setfacl",
    ["-m", "u:" + process.getuid() + ":r--", file("acl.txt")],
    { env: {}, timeout: 1000, stdio: "ignore" },
  );
  await assert.rejects(
    docs.preview({ path: "acl.txt", find: "original", replace: "next" }),
    /extended attributes/,
  );
  assert.match(await docs.read("acl.txt"), /original/);
});
