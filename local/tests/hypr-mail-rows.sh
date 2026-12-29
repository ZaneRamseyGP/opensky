#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
exec timeout 24 tests/hypr/run.sh /check/with-a11y.sh /usr/bin/bash -se -c '
cat >/tmp/index.html <<EOF
<title>Mail lab</title><style>table{width:1200px}td{height:52px;background:#def} .subject{width:680px} h3{font:16px sans-serif}</style>
<table role="grid" aria-label="Conversations">
<tr tabindex=0><td><input type=checkbox aria-label=Select></td><td><button>Star</button></td><td>Robot mail</td><td class=subject><h3>Weekly report</h3></td><td>Today</td></tr>
<tr tabindex=0><td><input type=checkbox aria-label=Select></td><td><button>Star</button></td><td>Rain News</td><td class=subject>Cloud forecast</td><td>Yesterday</td></tr>
<tr><td><input type=checkbox></td><td></td><td>Vault</td><td><h3>Password reset 123456</h3></td><td>Today</td></tr>
<tr><td><input type=checkbox></td><td></td><td>Hidden</td><td><h3 hidden>Hidden subject</h3></td><td>Today</td></tr>
<tr><td><input type=checkbox></td><td></td><td>Action inside cell</td><td><h3>Inside button</h3><button>Archive</button></td><td>Today</td></tr>
<tr><td><input type=checkbox></td><td></td><td>Editable</td><td><input value="FIELD-VALUE"><h3>Editable subject</h3></td><td>Today</td></tr>
<tr><td><input type=checkbox></td><td></td><td>Overlap</td><td><h3 id="blocked">Occluded subject</h3></td><td>Today</td></tr>
<tr><td><input type=checkbox></td><td></td><td>No evidence</td><td><h3>One</h3><h3>Another</h3></td><td>Today</td></tr>
<tr><td></td><td></td><td>Missing selector</td><td><h3>Topic</h3></td><td>Today</td></tr>
<tr><td><input type=checkbox></td><td><button>Star</button></td><td>Example</td><td><strong>Team schedule</strong><span> - private preview</span></td><td>Today</td></tr>
</table>
<button id="cover" style="position:fixed;background:#ccc;width:200px;height:35px">Delete</button>
<script>
const blocked=document.querySelector("#blocked").getBoundingClientRect();
document.querySelector("#cover").style.cssText+=";left:"+blocked.left+"px;top:"+blocked.top+"px";
</script>
EOF
/opt/google/chrome/chrome --ozone-platform=wayland --no-first-run --disable-background-networking \
  --disable-sync --disable-gpu --no-sandbox --disable-dev-shm-usage --force-renderer-accessibility \
  --password-store=basic --user-data-dir=/tmp/profile file:///tmp/index.html >/tmp/chrome-log 2>&1 &
export PID=$!
trap "kill $PID 2>/dev/null || true" EXIT
node <<EOF
const {snapshot}=require("./live/accessible");
const assert=require("node:assert/strict");
const active=()=>JSON.parse(require("node:child_process").execFileSync("/usr/bin/hyprctl",["-j","activewindow"]));
(async()=>{
 for(let i=0;i<20;i++){
  await new Promise(r=>setTimeout(r,130));
  const win=active();
  if(win.pid!==Number(process.env.PID))continue;
  const target={...win,rect:[...win.at,...win.size],browser:true,chrome:true};
  const base=await snapshot(target);
  if(!base||!base.content.includes("Weekly report"))continue;
  assert.ok(!base.controls.some(c=>c.role==="table-row"));
  // Test fixture only. Production receives app from the verified Gmail window.
  const result=await snapshot({...target,app:true});
  assert.equal(active().address,win.address);
  const rows=result?.controls.filter(c=>c.role==="table-row");
  console.log("Private AX row labels and boxes",rows);
  assert.deepEqual(rows?.map(c=>c.name),["Robot mail · Weekly report","Rain News · Cloud forecast","Example · Team schedule"]);
  for(const {box:[x,y,w,h]} of rows){
    assert.ok(x>win.at[0]+240&&x<win.at[0]+550);
    assert.ok(w>=70&&w<180&&h>=12&&h<=25);
  }
  assert.ok(rows[1].box[1]>rows[0].box[1]);
  assert.doesNotMatch(JSON.stringify(result),/FIELD-VALUE|Password reset|123456|Hidden subject|Occluded subject|Inside button|private preview/);
  return;
 }
 throw Error("Fixture unavailable");
})()
EOF
'
