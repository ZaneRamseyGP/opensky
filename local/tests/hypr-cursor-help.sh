#!/usr/bin/bash
# A single passive control covers the initial pointer position in each fixture.
# The lab pointer stays where the compositor put it throughout the test.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} != --inside ]]; then
  export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1 OPENSKY_LAB_DECISION=0
  exec timeout 36 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/bash /opt/opensky/local/tests/hypr-cursor-help.sh --inside
fi
[[ $PWD == /opt/opensky/local && $HOME == /sandbox && $XDG_RUNTIME_DIR == /run/w &&
   -s /run/w/session && $WAYLAND_DISPLAY =~ ^wayland-[0-9]+$ && $WAYLAND_DISPLAY != wayland-8 &&
   -S /run/w/$WAYLAND_DISPLAY && ! -e /home && ! -e /run/user && ! -e /dev/input &&
   $DBUS_SESSION_BUS_ADDRESS == unix:path=/tmp/* ]]
ip -j addr | jq -e 'map(.ifname)==["lo"]' >/dev/null
hyprctl -j monitors | jq -e 'length==1 and .[0].name=="WAYLAND-1" and .[0].scale==2' >/dev/null
cat >/tmp/fixture.py <<'PY'
import gi
gi.require_version("Gtk","3.0")
from gi.repository import Gtk, GLib
GLib.set_prgname('cursor-fixture')
window=Gtk.Window(title="Pointer fixture")
window.set_decorated(False)
button=Gtk.Button(label="Preferences")
window.add(button)
window.show_all()
Gtk.main()
PY
cat >/tmp/fixture.html <<'HTML'
<!doctype html><meta charset="utf-8"><title>Pointer fixture</title>
<style>body{margin:0}button{width:100vw;height:100vh}</style>
<button>Overview</button>
HTML
for kind in gtk chrome; do
 if [[ $kind == gtk ]]; then
   GDK_BACKEND=wayland python3 -I -B /tmp/fixture.py >/tmp/gtk-log 2>&1 &
   export LABEL=Preferences
 else
   /opt/google/chrome/chrome --ozone-platform=wayland --kiosk --no-first-run --disable-background-networking \
    --disable-sync --disable-gpu --no-sandbox --disable-dev-shm-usage --force-renderer-accessibility \
    --password-store=basic '--host-resolver-rules=MAP * ~NOTFOUND' --user-data-dir=/tmp/profile file:///tmp/fixture.html >/tmp/chrome-log 2>&1 &
   export LABEL=Overview
 fi
 export PID=$!
 trap 'kill "$PID" 2>/dev/null || true' EXIT
 node <<'JS'
const {Task}=require("./live/task");
const {Operator}=require("./live/operator");
const {mock}=require("node:test");
const forbidden=mock.fn(()=>{throw Error("Unexpected model, network or input");});
global.fetch=forbidden;
const task=new Task({operator:new Operator({planner:{propose:forbidden,explain:forbidden},paths:{list:()=>[]}})});
task.operator.research.search=task.brain.online.ask=task.brain.models.reason.ask=forbidden;
const desktop=task.operator.desktop;
desktop.focus=desktop.open=desktop.type=desktop.point=forbidden;
const {execFileSync}=require("node:child_process");
const assert=require("node:assert/strict");
const wait=require("node:timers/promises").setTimeout;
const ctl=key=>JSON.parse(execFileSync("/usr/bin/hyprctl",["-j",key]));
(async()=>{
 for(let i=0;i<36;i++){
   await wait(105);
   const target=ctl("activewindow");
   if(target.pid!==Number(process.env.PID)||!target.title.startsWith("Pointer fixture"))continue;
   const p=ctl("cursorpos");
   const input=process.env.LABEL==="Overview"?"Explain this button":"What am I pointing at?";
   const route=task.route(input);
   assert.equal(route?.intent?.kind,"cursorHelp");
   const status=[];
   const opts={signal:AbortSignal.timeout(8000),status:t=>status.push(t)};
   const start=performance.now();
   const r=await task.handle(route,{input,...opts});
   const elapsed=Math.round(performance.now()-start);
   assert.equal(forbidden.mock.callCount(),0);
   assert.deepEqual(task.turns,[]);
   const buttons=r.buttons.filter(b=>b.label==="Check pointer");
   assert.equal(buttons.length,1);
   assert.deepEqual(ctl("cursorpos"),p);
   assert.equal(ctl("activewindow").address,target.address);
   if(r.paused)continue;
   assert.ok(r.text.includes(process.env.LABEL));
   const retry=task.consume(buttons[0].id);
   assert.ok(retry&&!task.consume(buttons[0].id));
   const tick=performance.now();
   const second=await task.handle(retry,{input:"",...opts});
   const after=Math.round(performance.now()-tick);
   assert.ok(after>=2990);
   assert.deepEqual(status.filter(t=>/hold the pointer still/.test(t)).map(t=>t.slice(-1)),["3","2","1"]);
   assert.equal(second.text,r.text);
   assert.equal(forbidden.mock.callCount(),0);
   assert.deepEqual(task.turns,[]);
   assert.deepEqual(ctl("cursorpos"),p);
   assert.equal(ctl("activewindow").address,target.address);
   console.log("PASS",process.env.LABEL,elapsed,"ms, retry with countdown",after,"ms");
   return;
 }
 throw Error("Unverified fixture "+process.env.LABEL);
})()
JS
 kill "$PID" || true
 wait "$PID" || true
 trap - EXIT
done
