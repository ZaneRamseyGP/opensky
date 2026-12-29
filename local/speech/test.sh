#!/usr/bin/bash
set -eu
cd "$(dirname "$0")"
export OPENSKY_WHISPER_PORT="${OPENSKY_WHISPER_PORT:-18178}"
./server.py &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
sleep .3
kill -0 "$pid"
node <<'JS'
const {ready,transcribe,endpoint} = require(process.cwd()+"/../../app/local-services.js");
const assert = require("node:assert/strict");
(async () => {
  const signal=new AbortController().signal;
  await ready("whisper",fetch,signal);
  const wav = require("node:fs").readFileSync("/usr/share/sounds/alsa/Front_Center.wav");
  const text=await transcribe("data:audio/wav;base64,"+wav.toString("base64"), fetch, signal, "en");
  console.log("CPU result",text);
  assert.match(text,/front.*center/i);
  const form = new FormData();
  form.append("file",new Blob(["invalid"]),"test.wav");
  const url = endpoint("whisper")+"/inference";
  const send = headers => fetch(url,{method:"POST", headers,body:form}).then(r=>r.status);
  assert.equal(await send({}),400);
  form.append("language","fr");
  assert.equal(await send({}),422);
  assert.equal((await fetch(url,{method:"POST",headers:{Origin:"https://example.com"}})).status,403);
  console.log("Health, transcription and rejection tests passed");
})().catch(e=>{console.error(e);process.exitCode=1});
JS
