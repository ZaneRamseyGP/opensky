"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  ask,
  reader,
  holdsSecret,
  questionHoldsSecret,
  stayLocal,
} = require("../live/cloud-text");
const { TextService } = require("../live/models");
const signal = new AbortController().signal;
const rows = (content) => [
  { role: "system", content: "Answer briefly." },
  { role: "user", content },
];
const cloud = (reply = "Friday at 3.", ready = true) => ({
  asked: [],
  ready: (s) => ready && s === "text",
  async ask(q) {
    this.asked.push(q);
    if (reply instanceof Error) throw reply;
    return reply;
  },
});
test("text goes to the cloud only when allowed", async () => {
  const c = cloud();
  assert.equal(reader(c), "Claude");
  assert.equal(await ask(c, rows("Email: lunch Friday at 3. When?"), signal, 200), "Friday at 3.");
  assert.equal(c.asked[0].scope, "text");
  assert.equal(c.asked[0].system, "Answer briefly.");
  const off = cloud("x", false);
  assert.equal(reader(off), "Qwen");
  assert.equal(await ask(off, rows("When?"), signal, 200), undefined);
  assert.equal(off.asked.length, 0);
});
test("requests to stay local never leave, everything else goes", async () => {
  for (const text of [
    "Summarize this, but don't use Claude",
    "Answer locally: what is this?",
    "Never send this to the cloud",
  ]) {
    const c = cloud();
    assert.equal(await ask(c, rows(text), signal, 200), undefined, text);
    assert.equal(c.asked.length, 0, text);
  }
  for (const text of [
    "How do I reset my password?",
    "Your password is hunter2",
    "card 4111 1111 1111 1111",
    "Is my printer offline?",
    "Invoice total is $1,250.40, due 12/30/2026",
    "Call me on 555 0134",
  ]) {
    const c = cloud();
    assert.equal(await ask(c, rows(text), signal, 200), "Friday at 3.", text);
  }
});
test("earlier turns are included once, and a wish to stay here in any of them stops it", async () => {
  const c = cloud();
  const chat = [...rows("First"), { role: "assistant", content: "One" }, { role: "user", content: "Second" }];
  await ask(c, chat, signal, 200);
  assert.match(c.asked[0].text, /First.*One.*Second/s);
  chat[1].content = "Keep this on this computer: hello";
  assert.equal(await ask(c, chat, signal, 200), undefined);
  assert.equal(c.asked.length, 1);
});
test("the local model answers after a cloud failure or when a button promised it", async (t) => {
  const c = cloud(Error("offline"));
  let local = 0;
  const service = new TextService({ fast: c });
  service.request = async () => (local++, "Local answer");
  t.after(() => service.stop());
  assert.equal(await service.ask(rows("Hi"), signal, 200), "Local answer");
  assert.equal(service.answeredBy, "Qwen");
  const works = cloud("Cloud answer");
  service.fast = works;
  assert.equal(await service.ask(rows("Hi"), signal, 200), "Cloud answer");
  assert.equal(service.answeredBy, "Claude");
  assert.equal(await service.ask(rows("Hi"), signal, 200, undefined, { local: true }), "Local answer");
  assert.equal(works.asked.length, 1);
  assert.equal(local, 2);
});
test("Stop during a cloud answer never starts the local model", async (t) => {
  const stop = new AbortController();
  const service = new TextService({
    fast: { ready: () => true, ask: async () => { stop.abort(); return "late"; } },
  });
  let local = 0;
  service.request = async () => local++;
  t.after(() => service.stop());
  await assert.rejects(service.ask(rows("Hi"), stop.signal, 200), /abort/i);
  assert.equal(local, 0);
});

// ---- Findings of the review on 22 December ----
test("each way of saying “not the cloud” is understood", () => {
  for (const s of ["Fill in this form from the sentence, do not use the cloud","Fill it in but don't use Claude","without using Claude","When is the delivery? Don't use Claude","do not send this to the cloud","Answer locally: what is this?","Never send this to the cloud","no cloud please","keep it offline","keep Claude out of this","don't let the AI see this","don’t show this to ChatGPT","don't share this with Claude","keep this on my laptop","without the cloud","don't upload it to the cloud","Summarize this, but don't use Claude","on this laptop only","keep everything local","don't send any of it to Claude","local only","not with any AI"])
    assert.equal(stayLocal.test(s), true, s);
  for (const s of ["Draft a reply. Do not send it.","Is my printer offline?","How does the cloud work?","Fill in the form, then save, do not submit","open the private page","set my cloud storage to 5","leave the model field empty","Find a local shop only","Reply but don't send it to Alex","don't use the model number","what is Claude","Set visibility to private","keep the private notes"])
    assert.equal(stayLocal.test(s), false, s);
});
test("a simple request without the cloud doesn't start the large local model", async (t) => {
  let started = 0;
  const service = new TextService({ launch: () => (started++, assert.fail("started")), free: () => 64, fast: cloud(Error("offline")) });
  t.after(() => service.stop());
  service.asleep = true;
  await assert.rejects(service.ask(rows("Hi"), signal, 200), /isn't started for this/);
  assert.equal(service.prepareReader(), undefined);
  assert.equal(started, 0);
});
test("a question ended from elsewhere loads no local model", async (t) => {
  const ended = Object.assign(Error("ENDED"), { code: "ENDED" });
  const service = new TextService({ fast: cloud(ended) });
  let local = 0;
  service.request = async () => local++;
  t.after(() => service.stop());
  await assert.rejects(service.ask(rows("Hi"), signal, 200), /was stopped. Ask it again/);
  assert.equal(local, 0);
});

// ---- The short card code and identity papers ----
