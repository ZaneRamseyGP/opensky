#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} != --inside ]];then
  export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
  exec timeout 38 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/bash /opt/opensky/local/tests/hypr-option.sh --inside
fi
[[ $PWD == /opt/opensky/local && $HOME == /sandbox && $XDG_RUNTIME_DIR == /run/w &&
   -s /run/w/session && $WAYLAND_DISPLAY =~ ^wayland-[0-9]+$ && $WAYLAND_DISPLAY != wayland-8 &&
   -S /run/w/$WAYLAND_DISPLAY && ! -e /home && ! -e /run/user && ! -e /dev/input &&
   $DBUS_SESSION_BUS_ADDRESS == unix:path=/tmp/* ]]
cat > /tmp/option.html <<'HTML'
<!doctype html><meta charset="utf-8"><title>Option fixture</title>
<style>body{margin:80px;font:24px sans-serif}input,select,option{font:inherit}select{width:280px}label{display:block;margin-top:24px}</style>
<label>Region <select id="region" autofocus><option>East</option><option>West</option><option>South</option></select></label>
<label><input type="checkbox" checked>Alerts</label>
<label><input type="radio" name="choice" checked>Day</label>
<label><input type="radio" name="choice">Night</label>
<p id="result">Ready</p>
<input type="password" aria-label="Private input" value="PROTECTED-CANARY">
<input list="places" aria-label="Suggestions" value="EDITABLE-CANARY">
<datalist id="places"><option>HIDDEN-CANARY</option></datalist>
<select disabled aria-label="Disabled"><option>DISABLED-CANARY</option></select>
<div style="position:absolute;top:5000px"><select aria-label="Offscreen"><option>OFFSCREEN-CANARY</option></select></div>
<script>region.onchange=e=>document.querySelector("#result").textContent=e.isTrusted?"Selected "+region.value:"Unexpected";</script>
HTML
/opt/google/chrome/chrome --ozone-platform=wayland --no-first-run --disable-background-networking \
  --disable-sync --disable-gpu --no-sandbox --disable-dev-shm-usage --force-renderer-accessibility \
  --password-store=basic '--host-resolver-rules=MAP * ~NOTFOUND' --user-data-dir=/tmp/profile file:///tmp/option.html >/tmp/chrome-log 2>&1 &
export PID=$!
trap 'kill "$PID" 2>/dev/null || true' EXIT
node <<'JS'
"use strict";
const assert=require("node:assert/strict");
const sleep=require("node:timers/promises").setTimeout;
const {Task}=require("./live/task");
const {mock}=require("node:test");
const {discover}=require("./live/option");
const task=new Task();
const desktop=task.operator.desktop;
const points=mock.method(desktop,"point");
const snapshots=mock.method(desktop,"snapshot");
const signal=AbortSignal.timeout(26000);
async function until(fn){
  for(let i=0;i<24;i++){
    const result=await fn();
    if(result)return result;
    await sleep(65,undefined,{signal});
  }
  throw Error("No verified fixture state");
}
(async()=>{
  const target=await until(async()=>{
    const win=await desktop.query("activewindow",signal);
    if(win.pid===Number(process.env.PID)&&win.title.startsWith("Option fixture"))return desktop.focus(signal);
  });
  const read=async()=>{
    await desktop.check(target,signal);
    const view=await desktop.tree.snapshot(target,signal);
    await desktop.check(target,signal);
    if(!view)return;
    assert.ok(!/CANARY|Offscreen|Disabled|Private input/.test(JSON.stringify(view)));
    return {...view,source:"atspi"};
  };
  const start=await until(async()=>{
    const view=await read();
    if(view?.content.includes("Ready"))return view;
  });
  const get=(s,name)=>s.controls.find(c=>c.name===name);
  assert.equal(get(start,"Alerts").checked,true);
  assert.equal(get(start,"Day").selected,true);
  assert.equal(get(start,"Night").selected,false);
  const initial=discover(start,"Region","West");
  assert.equal(initial?.state,"closed");
  assert.equal(initial.control.selection,"East");
  assert.equal(initial.control.options,undefined);
  assert.ok(!/West|South/.test(JSON.stringify(start)));
  async function handle(route,input=""){
    assert.equal(route?.type,"operator",input);
    const result=await task.handle(route,{input,signal,status:()=>{}});
    assert.doesNotMatch(JSON.stringify(result),/CANARY|Private input/);
    assert.equal(task.turns.length,0);
    return result;
  }
  async function change(input,review,verified,clicks,state){
    const send=()=>handle(task.route(input),input);
    const count=points.mock.callCount();
    const before=await read();
    const pending=await send();
    assert.ok(pending.paused,pending.text);
    assert.match(pending.text,review);
    const buttons=pending.buttons.filter(b=>b.label==="Change once");
    assert.equal(buttons.length,1);
    assert.equal(state(before),false);
    assert.deepEqual((await read()).controls,before.controls);
    assert.equal(points.mock.callCount(),count);
    const approved=task.consume(buttons[0].id);
    assert.ok(approved&&!task.consume(buttons[0].id));
    const result=await handle(approved);
    assert.match(result.text,verified);
    assert.ok(!result.paused);
    assert.equal(points.mock.callCount(),count+clicks);
    assert.equal(state(await read()),true);
    const repeat=await send();
    assert.match(repeat.text,/already/i);
    assert.ok(!repeat.paused&&!repeat.buttons?.some(b=>b.label==="Change once"));
    assert.equal(points.mock.callCount(),count+clicks);
    assert.equal(state(await read()),true);
  }
  await change("Select West from the Region dropdown",/Region.*East.*West/,/Verified Region is set to .*West/,2,view=>{
    const result=discover(view,"Region","West",initial.control);
    return result?.state==="selected"&&result.control.focused&&view.content.includes("Selected West");
  });
  const views=await Promise.all(snapshots.mock.calls.map(c=>c.result));
  const opened=views.map(view=>discover(view,"Region","West",initial.control)).find(o=>o?.state==="open");
  assert.deepEqual(opened.control.options.map(o=>o.name),["East","West","South"]);
  assert.equal(opened.item.name,"West");
  assert.ok(!/East|South/.test(JSON.stringify(await read())));
  for(const voice of [true,false]) {
    const prior=await handle(task.route("Uncheck the Alerts checkbox"));
    const old=prior.buttons.find(b=>b.label==="Change once").id;
    const correction="Keep West, but select Night instead";
    const route=task.route(correction,{voice});
    assert.equal(route?.intent?.kind,"steer");
    const result=await task.handle(route,{input:correction,signal,voice});
    assert.equal(task.consume(old),undefined);
    assert(result.paused&&/Night/.test(result.text),result.text);
    assert(!/Alerts/.test(result.text),result.text);
    const before=await read();
    assert.equal(get(before,"Region").selection,"West");
    assert.equal(get(before,"Alerts").checked,true);
    assert.equal(get(before,"Day").selected,true);
    if(voice){
      await handle(task.consume(result.buttons.find(b=>b.label==="Cancel").id));
      continue;
    }
    const agreed=task.consume(result.buttons.find(b=>b.primary).id);
    await handle(agreed);
    const current=await read();
    assert.equal(get(current,"Region").selection,"West");
    assert.equal(get(current,"Alerts").checked,true);
    assert.equal(get(current,"Night").selected,true);
    console.log("Steering passed for voice transcript and typing. First change retained, skipped checkbox unchanged, stale review rejected.");
  }
  await change("Select the Day radio button",/Turn on .*Day/,/Verified Day is on/,1,
    view=>get(view,"Day").selected===true&&get(view,"Night").selected===false);
  await change("Uncheck the Alerts checkbox",/Turn off .*Alerts/,/Verified Alerts is off/,1,
    view=>get(view,"Alerts").checked===false);
  await change("Select the Night radio button",/Turn on .*Night/,/Verified Night is on/,1,
    view=>get(view,"Night").selected===true&&get(view,"Day").selected===false);
  console.log("Private Chrome verified Task review, one-use approval, native state and idempotence for dropdown, checkbox and radio.");
})();
JS
