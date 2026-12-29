#!/usr/bin/bash
# Offline Chrome app identity test. No login, user profile, address substitution
# or network fixture. The isolated namespace only has loopback.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} != --inside ]];then
  export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
  exec timeout 20 tests/hypr/run.sh /usr/bin/bash /opt/opensky/local/tests/hypr-mail-window.sh --inside
fi
[[ $PWD == /opt/opensky/local && $HOME == /sandbox && $XDG_RUNTIME_DIR == /run/w &&
   -s /run/w/session && $WAYLAND_DISPLAY =~ ^wayland-[0-9]+$ && $WAYLAND_DISPLAY != wayland-8 &&
   -S /run/w/$WAYLAND_DISPLAY && ! -e /home && ! -e /run/user && ! -e /dev/input ]]
exec /usr/bin/node <<'JS'
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {spawn,execFileSync}=require("node:child_process");
const {setTimeout:sleep}=require("node:timers/promises");
const {browserWindow,Desktop}=require("./live/browser");
const {createLauncher}=require("./live/launch");
const mail=require("./live/mail");
const interfaces=fs.readFileSync("/proc/net/dev","utf8").split("\n").slice(2)
  .filter(Boolean).map(row=>row.split(":")[0].trim());
assert.deepEqual(interfaces,["lo"]);
assert.deepEqual(fs.readFileSync("/proc/net/route","utf8").trim().split("\n").slice(1),[]);
const profile=fs.mkdtempSync("/tmp/isolated-mail-");
const chrome="/opt/google/chrome/chrome";
const intent={kind:"mail",query:'subject:"Synthetic Purple Kestrel" is:unread'};
const expected=mail.url(intent.query);
assert.equal(expected,"https://mail.google.com/mail/#search/subject%3A%22Synthetic%20Purple%20Kestrel%22%20is%3Aunread");
const query=key=>JSON.parse(execFileSync("/usr/bin/hyprctl",["-j",key],{timeout:700}));
const signal=AbortSignal.timeout(8000);
let child;
const launcher=createLauncher({
  userManager:()=>false,executable:file=>file==="/opt/google/chrome/google-chrome",readFile:()=>"",
  run:async(file,args)=>{
    assert.equal(child,undefined);
    assert.equal(file,"/opt/google/chrome/google-chrome");
    assert.deepEqual(args,["--force-renderer-accessibility","--app="+expected]);
    child=spawn(chrome,[
      "--ozone-platform=wayland","--no-first-run","--no-default-browser-check",
      "--disable-background-networking","--disable-sync","--disable-component-update",
      "--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
      "--password-store=basic","--user-data-dir="+profile,...args,
    ],{stdio:"ignore",shell:false});
    await new Promise((resolve,reject)=>{
      child.once("error",reject);
      child.once("spawn",resolve);
    });
  },
});
async function test(){
  const before=new Set(query("clients").map(w=>w.address));
  const start=performance.now();
  const desktop=new Desktop({launcher});
  const opening=desktop.open(intent,signal).then(target=>({target}),error=>({error}));
  let first,last,seenAt,prior;
  do {
    signal.throwIfAborted();
    const w=query("clients").find(w=>w.pid===child?.pid&&w.mapped&&!w.hidden&&!before.has(w.address));
    if(w){
      const elapsed=Math.round(performance.now()-start);
      if(!first){first=w;seenAt=elapsed;}
      last=w;
      const parsed=browserWindow(w);
      const state={class:w.class,initialClass:w.initialClass,recognized:!!parsed?.app,chrome:!!parsed?.chrome};
      if(JSON.stringify(state)!==prior){
        console.log("Chrome class",elapsed+"ms",state);
        prior=JSON.stringify(state);
      }
      if(elapsed-seenAt>=1800)break;
    }
    await sleep(first?35:10,undefined,{signal});
  }while(performance.now()-start<6000);
  const {target,error}=await opening;
  if(!first&&error)throw error;
  assert.ok(first&&last,"Missing new app window");
  console.log("Settled class",last.class,"initialClass",last.initialClass,
    "title changed",first.title!==last.title,"launcher",error?.code||"verified");
  if(error)throw error;
  assert.equal(first.address,last.address);
  assert.equal(target.address,last.address);
  assert.equal(query("activewindow").address,last.address);
  for(const w of [first,last]){
    assert.equal(browserWindow(w)?.app,true);
    assert.equal(browserWindow(w)?.chrome,true);
    assert.ok([w.class,w.initialClass].includes("chrome-mail.google.com__mail_-Default"));
  }
  console.log("Title changed since Desktop.open",target.title!==last.title);
  const refreshed=await desktop.check(target,signal,false);
  assert.equal(refreshed.address,last.address);
  assert.equal(await desktop.verify(browserWindow(last)),true);
}
test().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{
  if(child&&child.exitCode===null)child.kill("SIGTERM");
});
JS
