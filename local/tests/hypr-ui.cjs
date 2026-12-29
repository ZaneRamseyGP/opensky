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
const speech=process.env.OPENSKY_LAB_VOICE==='1'?require('./mic-fixture.cjs'):null
source.choose=async()=>area
require('../main')
// The cards are a setting now. This goes through all of them.
require('../live/providers').router().setAskEveryStep(true)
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
 const video=process.env.OPENSKY_LAB_VIDEO==='1'
 const desktop=video&&process.env.OPENSKY_LAB_DISPLAY==='1'
 async function listenOnce(){
   await pair()
   await press(panel,'mic')
   await until(()=>speech.mic.started&&!speech.mic.killed,'test microphone not started')
 }
 if(video)await js('$("#goal").value="What does the button say? One word."')
 else await js('$("[data-mode=text]").click()')
 await wait(100)
 if(desktop){
   await press(panel,'desktop')
   await until(()=>js('return $("#share").open'),'no sharing confirmation')
   await press(panel,'share-screen')
 }else await press(panel,'start')
 await wait(850)
 const state=()=>js('return [$("#status").textContent,$("#answer").textContent,$("#privacy").textContent,$("#reading").textContent]')
 const label=async()=>(await state())[video?3:1].split('\n')[0]
 console.log('FIRST',await state())
 const png=execFileSync('/usr/bin/grim',['-g',area,'-'])

 console.log('CROP',execFileSync('benchmarks/venv/bin/python',['-B','live/verify-label.py','--region='+area,'--label=Save'],{input:png}).toString())
 await until(async()=>await label()==='Save','no OCR match')
 if(video){
   await until(async()=>/save/i.test((await state())[1]),'video did not answer',20000)
   console.log('LIQUID',await state())
 }
 async function command(button,text,expected,needsReview=true){
    await pair()
    assert.ok(current().every(w=>[target.pid,process.pid].includes(w.pid)))
    if(speech&&text==='Type hello'){
      await listenOnce()
      const before=events
      const end=await speech.say('Type hello.')
      await until(()=>js('return $("#review").open'),'voice did not propose the requested action')
      console.log('SPOKEN PREVIEW',Math.round(performance.now()-end),'ms')
      assert.equal(events,before)
    }else{
      await js('$("#goal").value='+JSON.stringify(text))
      await press(panel,button)
    }
    await until(()=>js('return $("#review").open'),'no command preview')
    const actual=await js('return $("#command").textContent')
    if(speech&&text==='Type hello')assert.match(actual,/^[Tt]ype hello$/)
    else assert.equal(actual,expected)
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
      await press(w,'allow')
    }
    await until(()=>status&&['done','paused','error','answer','cancelled'].includes(status.state),'action timeout',11000)
    console.log('RESULT',expected,Math.round(performance.now()-start),'ms',await state())
    assert.equal(status.state,'done')
 }
 if(desktop)await command('ask','Click Save','Click Save')
 else if(video)await command('act','Click the Save button.','Click Save')
 else await command('label','Save','Click Save')
 await until(()=>/Click \d+ \d+ 1/.test(events),'no button hit')
 await wait(600)
 console.log('AFTER',await state())
 await until(async()=>await label()==='Saved','no updated OCR',2200)
 if(video){
   await until(async()=>/saved/i.test((await state())[1]),'video did not catch up',10000)
   console.log('UPDATED',await state())
 }
 console.log('HISTORY',await js('return $("#history").textContent'))
 console.log('ACTIVE',info('activewindow').title)
 await command('act','Press Tab','Press Tab',false)
 await until(()=>events.includes('[Tab]'),'no Tab')
 await command('act','Type hello','Type hello')
 await until(()=>events.includes('[Tab]hello'),'no text')
 assert.equal((events.match(/Click/g)||[]).length,1)
 if(speech){
   assert.ok(speech.mic.killed,'first command should end capture')
   await listenOnce()
   await speech.say('Stop.')
   await until(async()=>speech.mic.killed&&/Screen off · Mic off/.test((await state())[2]),'voice stop failed')
 }else await js('$("#stop").click()')
 await wait(300)
 console.log('PASS PRIVATE HYPRLAND',JSON.stringify(events),await state())
 target.kill()
 app.quit()
}).catch(e=>{console.error(e);target?.kill();app.emit('before-quit');app.exit(1)})
