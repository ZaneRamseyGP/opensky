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
 area=(win.at[0]+70)+','+(win.at[1]+45)+' 302x164'
 await pair()
 await js('$("[data-mode=text]").click()')
 await wait(100)
 await press(panel,'start')
 await wait(850)
 const state=()=>js('return [$("#status").textContent,$("#answer").textContent,$("#privacy").textContent]')
 console.log('FIRST',await state())
 const png=execFileSync('/usr/bin/grim',['-g',area,'-'])

 console.log('CROP',execFileSync('benchmarks/venv/bin/python',['-B','live/verify-label.py','--region='+area,'--label=Save'],{input:png}).toString())
 await until(async()=>(await state())[1]==='Save','no OCR match')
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
      assert.ok(gtk()&&w&&current().every(win=>[target.pid,process.pid].includes(win.pid)))
      assert.equal(w.webContents.getURL().endsWith('/controls/review.html'),true)
      // A real change in the inert GTK surface while the question is open
      // must still prevent the pending command, even after a positive answer.
      await focus(gtk())
      execFileSync('/usr/bin/wtype',['-'],{input:'ZZZZZZZZZZZZZ'})
      await until(()=>events.includes('[Tab]ZZZZZZZZZZZZZ'),'inert target change did not arrive')
      await wait(200)
      await press(w,'allow')
    }
    await until(()=>status&&['done','paused','error','answer','cancelled'].includes(status.state),'action timeout',11000)
    console.log('RESULT',expected,Math.round(performance.now()-start),'ms',await state())
    assert.equal(status.state,needsReview?'paused':'done')
 }
 await command('act','Press Tab','Press Tab',false)
 await until(()=>events.includes('[Tab]'),'no Tab')
 await command('act','Type hello','Type hello')
 assert.ok(!events.includes('hello'))
 assert.equal((events.match(/Click/g)||[]).length,0)
 await js('$("#stop").click()')
 await wait(300)
 console.log('PASS PRIVATE HYPRLAND',JSON.stringify(events),await state())
 target.kill()
 app.quit()
}).catch(e=>{console.error(e);target?.kill();app.emit('before-quit');app.exit(1)})