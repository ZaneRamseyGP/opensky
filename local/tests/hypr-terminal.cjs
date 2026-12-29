// Work only in the isolated compositor from tests/hypr/run.sh, without a
// physical input device, sound server, desktop bus, network or user profile.
'use strict'
const {app,BrowserWindow}=require('electron')
const {execFileSync,spawn}=require('node:child_process')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const root=process.env.XDG_RUNTIME_DIR
assert.equal(process.env.OPENSKY_PRIVATE_LAB,'yes')
assert.equal(fs.realpathSync(process.cwd()),'/opt/opensky/local')
assert.ok(!fs.existsSync('/home')&&!fs.existsSync('/dev/input'))
assert.ok(process.env.HYPRLAND_INSTANCE_SIGNATURE&&!process.env.SWAYSOCK)
assert.ok(app.getPath('userData').startsWith('/tmp/'))
const ctl=(...args)=>execFileSync('/usr/bin/hyprctl',args,{encoding:'utf8',timeout:2200}).trim()
const info=name=>JSON.parse(ctl('-j',name))
const [display]=info('monitors')
assert.equal(display.width,3456)
assert.equal(display.height,2234)
assert.equal(display.scale,2)
assert.ok(!/^eDP|^HDMI|^DP-/.test(display.name))
assert.equal(root,'/run/w')
assert.equal(process.env.HOME,'/sandbox')
assert.equal(display.name,'WAYLAND-1')
assert.deepEqual(info('clients'),[])
assert.ok(!fs.existsSync('/tools/opensky')&&!fs.existsSync('/dev/dri/card0')&&!fs.existsSync('/run/user'))
assert.deepEqual(JSON.parse(execFileSync('/usr/bin/ip',['-j','addr'])).map(i=>i.ifname),['lo'])
const typed=()=>fs.existsSync('/tmp/terminal-input')?fs.readFileSync('/tmp/terminal-input'):Buffer.alloc(0)
let area,target,events='',status
const current=()=>info('clients').filter(w=>w.mapped&&!w.hidden)
const foot=()=>current().find(w=>w.pid===target.pid&&w.title==='Private target')
const focus=async win=>{
  assert.ok(win&&/^0x[\da-f]+$/i.test(win.address))
  assert.equal(ctl('dispatch','hl.dsp.focus({ window = "address:'+win.address+'" })'),'ok')
  await wait(130)
  assert.equal(info('activewindow').address,win.address)
}
const source=require('../live/source')
source.choose=async()=>area
require('../main')
const actions=require('../live/actions')
actions.onState(event=>{status=event;console.log('ACTION',JSON.stringify(event))})
const review=()=>BrowserWindow.getAllWindows().find(w=>w.isVisible()&&w.webContents.getURL().endsWith('/controls/review.html'))
async function until(check,why,timeout=8500){
 const limit=performance.now()+timeout
 do{if(await check())return;await wait(35)}while(performance.now()<limit)
 throw Error(why+' '+JSON.stringify(status)+' '+events)
}
async function press(win,id){
 assert.ok(win.isVisible())
 const view=win.webContents
 const [x,y]=await view.executeJavaScript(`(()=>{const b=document.getElementById("${id}");const r=b.getBoundingClientRect();if(b.disabled||!r.width)throw Error("button inactive");return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()`)
 for(const type of ['mouseMove','mouseDown','mouseUp'])view.sendInputEvent({type,x,y,button:'left',clickCount:1})
}
app.whenReady().then(async()=>{
 await wait(1200)
 const panel=BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Opensky Live')
 assert.ok(panel,'No panel')
 const live=()=>current().find(w=>w.pid===process.pid&&w.title==='Opensky Live')
 const js=expr=>panel.webContents.executeJavaScript('(()=>{const $=s=>document.querySelector(s);'+expr+'})()')
 const pair=async()=>{await focus(foot());await focus(live());assert.ok(panel.isFocused())}
 target=spawn('/usr/bin/foot',['--title=Private target','--font=monospace:size=20','--window-size-pixels=540x320','-o','pad=16x12','/usr/bin/python','-I','-B','/check/terminal.py'],{stdio:['ignore','ignore','inherit']})
 target.on('exit',(code,sig)=>console.log('Foot exit',code,sig))
 await until(foot,'missing terminal')
 await wait(500)
 const win=foot()
 assert.ok(win.floating&&!win.xwayland&&win.pid===target.pid)
 console.log('Foot',win.at,win.size)
 area=win.at.join(',')+' '+Math.min(405,win.size[0])+'x70'
 await pair()
 await js('$("[data-mode=text]").click()')
 await wait(100)
 await press(panel,'start')
 const state=()=>js('return [$("#status").textContent,$("#answer").textContent]')
 const matches=async text=>(await state())[1].trim()===text
 await wait(720)
 console.log('FIRST',await state())
 await until(()=>matches('Build passed 47'),'initial OCR',2200)
 async function command(button,text,expected,needsReview=true){
    await pair()
    assert.ok(current().every(w=>[target.pid,process.pid].includes(w.pid)))
    await js('$("#goal").value='+JSON.stringify(text))
    await press(panel,button)
    await until(()=>js('return $("#review").open'),'no command preview')
    assert.equal(await js('return $("#command").textContent'),expected)
    status=null
    const start=performance.now()
    await press(panel,'confirm')
    if(needsReview){
      await until(review,'no approval for '+text,10000)
      console.log('APPROVAL',expected,Math.round(performance.now()-start),'ms')
      await wait(620)
      const w=review()
      assert.ok(foot()&&w&&current().every(win=>[target.pid,process.pid].includes(win.pid)))
      assert.equal(w.webContents.getURL().endsWith('/controls/review.html'),true)
      assert.equal(typed().length,0,'text arrived before approval')
      await press(w,'allow')
    }
    await until(()=>status&&['done','paused','error','answer','cancelled'].includes(status.state),'action timeout',11000)
    console.log('RESULT',expected,Math.round(performance.now()-start),'ms',await state())
    assert.equal(status.state,'done')
 }
 await command('act','Type hello','Type hello')
 await until(()=>typed().toString()==='hello','no PTY text',2200)
 assert.deepEqual([...typed()],[104,101,108,108,111])
 await until(()=>matches('Build passed 48'),'OCR after typing',2500)
 await command('act','Press Tab','Press Tab',false)
 await until(()=>typed().toString()==='hello\t','no PTY Tab',1800)
 await until(()=>matches('Build passed 49'),'OCR after Tab',2500)
 console.log('PASS terminal',JSON.stringify(typed().toString()),await state())
 await js('$("#stop").click()')
 target.kill()
 app.quit()
}).catch(e=>{console.error(e,'PTY bytes',[...typed()]);target?.kill();app.emit('before-quit');app.exit(1)})

