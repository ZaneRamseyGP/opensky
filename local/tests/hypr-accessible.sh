#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
exec timeout 24 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/bash -se -c '
cat >/tmp/index.html <<EOF
<title>Fixture</title><h1>Inbox fixture</h1><p>Visible snippet</p>
<input aria-label="Search mail" autofocus value="FIELD-VALUE">
<input type=password aria-label="Protected" value="HIDDEN">
<button>Save</button><a href="#news">News</a>
EOF
/opt/google/chrome/chrome --ozone-platform=wayland --no-first-run --disable-background-networking \
  --disable-sync --disable-gpu --no-sandbox --disable-dev-shm-usage --force-renderer-accessibility \
  --password-store=basic --user-data-dir=/tmp/profile file:///tmp/index.html >/tmp/chrome-log 2>&1 &
export PID=$!
trap "kill $PID 2>/dev/null || true" EXIT
node <<EOF
const {snapshot,findBar}=require("./live/accessible");
const assert=require("node:assert/strict");
const active=()=>JSON.parse(require("node:child_process").execFileSync("/usr/bin/hyprctl",["-j","activewindow"]));
(async()=>{
  for(let i=0;i<28;i++){
    await new Promise(r=>setTimeout(r,150));
    const win=active();
    if(win.pid!==Number(process.env.PID))continue;
    const target={...win,rect:[...win.at,...win.size]};
    const result=await snapshot(target);
    if(!result||!result.controls.some(c=>c.name==="Save"))continue;
    assert.equal(active().address,win.address);
    const search=result.controls.find(c=>c.name==="Search mail");
    assert.ok(search?.editable&&search.focused);
    assert.equal(search.box[0],win.at[0]+8);
    assert.ok(search.box[3]>=18&&search.box[3]<=26);
    assert.ok(result.controls.some(c=>c.role==="link"&&c.name==="News"));
    assert.match(result.content,/Visible snippet/);
    assert.doesNotMatch(JSON.stringify(result),/Protected|HIDDEN|FIELD-VALUE/);
    assert.equal(await findBar(target),false);
    assert.equal(active().address,win.address);
    require("node:child_process").execFileSync("/usr/bin/wtype",["-M","ctrl","-k","f","-m","ctrl"]);
    await new Promise(r=>setTimeout(r,350));
    assert.equal(active().address,win.address);
    assert.equal(await findBar(target),true);
    console.log("Private Chrome controls and Find passed", target.rect,result);
    return;
  }
  throw Error("No verified Chrome page");
})()
EOF
'
