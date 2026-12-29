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
echo "<title>Second fixture</title><button role=tab>fake page tab</button>" >/tmp/second.html
echo "<title>Third fixture</title>" >/tmp/third.html
/opt/google/chrome/chrome --ozone-platform=wayland --no-first-run --disable-background-networking \
  --disable-sync --disable-gpu --no-sandbox --disable-dev-shm-usage --force-renderer-accessibility \
  --password-store=basic --user-data-dir=/tmp/profile file:///tmp/index.html file:///tmp/second.html file:///tmp/third.html >/tmp/chrome-log 2>&1 &
export PID=$!
trap "kill $PID 2>/dev/null || true" EXIT
node <<EOF
const {tabs}=require("./live/tabs");
const {Desktop}=require("./live/browser");
const assert=require("node:assert/strict");
const {setTimeout:wait}=require("node:timers/promises");
const d=new Desktop(),signal=AbortSignal.timeout(9000);
async function current(selected){
 for(let i=0;i<26;i++){
  await wait(110);
  if((await d.query("activewindow",signal)).pid!==Number(process.env.PID))continue;
  const target=await d.focus(signal);
  const items=await tabs(target,signal);
  if(items?.length===3&&items.find(t=>t.selected)?.name===selected)return {target,items};
 }
 throw Error("No verified tab strip for "+selected);
}
(async()=>{
 const {target,items}=await current("Fixture");
 assert.deepEqual(items.map(t=>t.name),["Fixture","Second fixture","Third fixture"]);
 assert.equal(items[0].box[0],target.rect[0]+28);
 const hits=items.filter(t=>t.name==="Second fixture");
 assert.equal(hits.length,1);
 assert.deepEqual(await tabs(target,signal),items);
 await d.point(target,hits[0],signal,true);
 const next=await current("Second fixture");
 assert.equal(next.target.address,target.address);
 assert.match(next.target.title,/^Second fixture - Google Chrome/);
 assert.equal(await tabs(target,signal),null);
 const {Task}=require("./live/task");
 const task=new Task();
 const send=(input)=>task.handle(task.route(input),{input,signal});
 const listed=await send("List tabs");
 assert.match(listed.text,/Second fixture · selected/);
 const review=await send("Switch to the Third fixture tab");
 assert.match(review.text,/Third fixture/);
 const id=review.buttons.find(b=>b.label==="Switch tab")?.id;
 assert(id);
 assert((await current("Second fixture")).target.pid===target.pid);
 const changed=await task.handle(task.consume(id),{input:"",signal});
 assert.equal(task.consume(id),undefined);
 assert.match(changed.text,/verified.+selected/);
 assert.equal((await current("Third fixture")).target.address,target.address);
 assert.equal(task.turns.length,0);
 task.clear();
 console.log("PASS native tab switch, no web tabs",next.items);
})()
EOF
'
