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
let area,target,events='',status
const current=()=>info('clients').filter(w=>w.mapped&&!w.hidden)
const gtk=()=>current().find(w=>w.pid===target.pid&&w.title==='Local Test Target')
const focus=async win=>{
  assert.ok(win&&/^0x[\da-f]+$/i.test(win.address))
  assert.equal(ctl('dispatch','hl.dsp.focus({ window = "address:'+win.address+'" })'),'ok')
  await wait(130)
  assert.equal(info('activewindow').address,win.address)
}
assert.equal(process.env.HOME,'/sandbox')
assert.deepEqual(JSON.parse(execFileSync('/usr/bin/ip',['-j','addr'])).map(i=>i.ifname),['lo'])
const stockReview=require('../../app/controls/review')
const showReview=stockReview.approve
let proposed
stockReview.approve=(p,...opts)=>{
 proposed=p.step
 console.log('PROPOSED',proposed)
 return showReview(p,...opts)
}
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
 const pair=async()=>{await focus(gtk());await focus(live());assert.ok(panel.isFocused())}
 target=spawn('/usr/bin/python',['-B','tests/inert-target.py'],{env:{...process.env,GDK_BACKEND:'wayland',GDK_SCALE:'1',NO_AT_BRIDGE:'1'},stdio:['ignore','pipe','inherit']})
 target.stdout.on('data',chunk=>{events+=chunk.toString();console.log('TARGET',chunk.toString().trim())})
 await until(gtk,'missing inert target')
 await wait(280)
 const win=gtk()
 assert.equal(win.pid,target.pid)
 assert.ok(win.floating,'test target must float')
 assert.deepEqual(win.size,[640,400])
 console.log('MONITOR',display.name,display.scale,'GTK',win.at,win.size,'PANEL',live().at,live().size)
 const state=()=>js('return [$("#status").textContent,$("#answer").textContent,$("#privacy").textContent]')
 async function task(text,click=false){
  await pair()
  assert.ok(current().every(w=>[target.pid,process.pid].includes(w.pid)))
  await js('$("#goal").value='+JSON.stringify(text))
  await press(panel,'act')
  await until(()=>js('return $("#review").open'),'no command preview')
  assert.equal(await js('return $("#command").textContent'),text)
  status=null
  proposed=null
  const start=performance.now()
  await press(panel,'confirm')
  const finished=()=>status&&['done','paused','error','answer','cancelled'].includes(status.state)
  await until(()=>review()||finished(),'no answer or proposal',45000)
  console.log('FIRST RESULT',Math.round(performance.now()-start),'ms',await state())
  if(review()){
    await wait(600)
    assert.ok(click&&proposed?.action==='click')
    assert.ok(gtk()&&current().every(w=>[target.pid,process.pid].includes(w.pid)))
    const x=Math.round(proposed.x*1.728)-win.at[0]
    const y=Math.round(proposed.y*1.117)-win.at[1]
    if(x<100||x>=340||y<80||y>=176){
      await press(review(),'cancel')
      throw Error('Point outside the inert control, cancelled.')
    }
    const approved=performance.now()
    await press(review(),'allow')
    await until(()=>review()&&review().isVisible()&&proposed?.action!=='click'||finished(),'did not finish after one click',23000)
    assert.equal((events.match(/Click/g)||[]).length,1)
    console.log('AFTER APPROVAL',Math.round(performance.now()-approved),'ms')
    assert.match(status?.text||'',/Sent one click to the reviewed target/)
  }
  console.log('FINAL',Math.round(performance.now()-start),'ms',await state())
  if(click)assert.ok(/Click \d+ \d+ 1/.test(events))
  else assert.match(status.text,/save/i)
 }
 await task('What word is on the big blue button in the middle of the desktop? Answer with one word.')
 await task('Click the Save button.',true)
 await js('$("#stop").click()')
 await wait(400)
 console.log('PASS PRIVATE HYPRLAND MODEL',JSON.stringify(events),await state())
 target.kill()
 app.quit()
}).catch(e=>{console.error(e);target?.kill();app.emit('before-quit');app.exit(1)})
