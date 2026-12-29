#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export OPENSKY_LAB_MODELS=0 OPENSKY_LAB_VOICE=0 OPENSKY_LAB_REASON=0 OPENSKY_LAB_CHROME=1
exec timeout 24 tests/hypr/run.sh /usr/bin/bash -se -c '
[[ "$HOME" == /sandbox && "$XDG_RUNTIME_DIR" == /run/w && ! -e /run/user && ! -e /home ]]
cat >/tmp/index.html <<EOF
<title>Fixture</title>
<style>body { font:24px sans-serif; margin:140px 60px; }button { font:22px sans-serif; }</style>
<h1>Inbox fixture</h1><p>Visible snippet</p><button>Save</button>
EOF
/opt/google/chrome/chrome --ozone-platform=wayland --no-first-run --disable-background-networking \
  --disable-sync --disable-gpu --no-sandbox --disable-dev-shm-usage \
  --password-store=basic --user-data-dir=/tmp/profile file:///tmp/index.html >/tmp/chrome-log 2>&1 &
export PID=$!
trap "kill $PID 2>/dev/null || true" EXIT
node <<EOF
const {snapshot}=require("./live/page-ocr");
const assert=require("node:assert/strict");
const active=()=>JSON.parse(require("node:child_process").execFileSync("/usr/bin/hyprctl",["-j","activewindow"]));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  for(let i=0;i<32;i++){
    await wait(120);
    const win=active();
    if(win.pid!==Number(process.env.PID)||!win.title.startsWith("Fixture"))continue;
    await wait(650);
    const ready=active();
    const target={...ready,rect:[...ready.at,...ready.size]};
    assert.equal(target.pid,win.pid);
    assert.equal(target.class,"google-chrome");
    assert.equal(await snapshot({...target,title:"Stale"}),null);
    const times=[];
    for(let j=0;j<4;j++){
      const start=performance.now();
      const result=await snapshot(target);
      times.push(Math.round(performance.now()-start));
      if(!j)console.log(target.rect,result);
      assert.ok(result);
      assert.match(result.content,/Visible snippet/i);
      assert.doesNotMatch(result.content,/file:|tmp|index.html|Chrome/i);
      assert.ok(result.controls.some(c=>c.role==="text"&&c.name==="Save"));
      assert.equal(active().address,target.address);
    }
    console.log("Private Chrome OCR ms",times);
    const overlay=require("node:child_process").spawn("/usr/bin/python3",["-B","-c",[
      "import gi","gi.require_version(\"Gtk\", \"3.0\")","from gi.repository import Gtk",
      "w=Gtk.Window(title=\"Opensky Overlay\")","w.set_accept_focus(False)",
      "w.add(Gtk.Label(label=\"Synthetic overlay\"))","w.show_all()","Gtk.main()"
    ].join("\n")],{env:{...process.env,GDK_BACKEND:"wayland"}});
    try {
      await wait(950);
      const windows=JSON.parse(require("node:child_process").execFileSync("/usr/bin/hyprctl",["-j","clients"]));
      const cover=windows.find(c=>c.title==="Opensky Overlay");
      assert.ok(cover?.mapped&&cover.visible&&cover.size[0]>=target.rect[2]);
      assert.equal(active().address,target.address);
      assert.equal(await snapshot(target),null);
      console.log("Covered foreground Chrome refused");
    } finally { overlay.kill(); }
    return;
  }
  throw Error("Missing private fixture");
})()
EOF
'
