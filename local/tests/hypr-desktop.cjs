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
let target,events="",status
const current=()=>info('clients').filter(w=>w.mapped&&!w.hidden)
const gtk=()=>current().find(w=>w.pid===target.pid&&w.title==='Local Test Target')
const focus=async win=>{
  assert.ok(win&&/^0x[\da-f]+$/i.test(win.address))
  assert.equal(ctl('dispatch','hl.dsp.focus({ window = "address:'+win.address+'" })'),'ok')
  await wait(130)
  assert.equal(info('activewindow').address,win.address)
}
const source=require('../live/source')
assert.equal(process.env.HOME,"/sandbox")
assert.deepEqual(JSON.parse(execFileSync("/usr/bin/ip",["-j","addr"])).map(i=>i.ifname),["lo"])
assert.equal(info("monitors").length,1)
const cameras=[]
source.Camera=class extends source.Camera { constructor(...args){ super(...args);cameras.push(this);console.log("CAPTURE",this.region) } }
const {Models}=require("../live/models")
const guide=Models.prototype.guide
let calls=0
Models.prototype.guide=function(...args){ console.log("GUIDE",++calls);return guide.apply(this,args) }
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
 target=spawn('/usr/bin/python',['-B','tests/inert-target.py'],{env:{...process.env,OPENSKY_TEST_UPDATES:'1',GDK_BACKEND:'wayland',GDK_SCALE:'1',NO_AT_BRIDGE:'1'},stdio:['ignore','pipe','inherit']})
 target.stdout.on('data',chunk=>{events+=chunk.toString();console.log('TARGET',chunk.toString().trim())})
 await until(gtk,'missing inert target')
 await wait(280)
 const win=gtk()
 assert.equal(win.pid,target.pid)
 assert.ok(win.floating,'test target must float')
 assert.deepEqual(win.size,[640,400])
 console.log('MONITOR',display.name,display.scale,'GTK',win.at,win.size,'PANEL',live().at,live().size)
 await pair()
 assert.ok(current().every(w=>[target.pid,process.pid].includes(w.pid)))
 const state=()=>js(`return {mode:document.body.dataset.mode,status:$("#status").textContent,
  privacy:$("#privacy").textContent,share:$("#share").open,hidden:$("#label").hidden,
  review:$("#review").open,reading:$("#reading").textContent,answer:$("#answer").textContent}`)
 const passive=async()=>{
   assert.equal(status,undefined)
   assert.equal(events.trim(),'Ready')
   assert.ok(!review()&&!(await state()).review)
 }
 const idle=async()=>{
   const s=await state()
   assert.match(s.privacy,/^Screen off .*Mic off/)
   assert.equal(s.mode,'guide')
   assert.ok(s.hidden)
   assert.equal(cameras.length,0)
   assert.equal(calls,0)
   await passive()
 }
 const click=id=>press(panel,id)
 const modal=async()=>{
   await click('desktop')
   await until(async()=>(await state()).share,'sharing confirmation missing')
   await idle()
 }
 console.log('DEFAULT',await state())
 await idle()
 await modal()
 await click('no-share')
 await wait(450)
 assert.ok(!(await state()).share)
 await idle()
 console.log('CANCELLED',await state())
 await js('$("#goal").value="What word is on the colored button? Answer with one word."')
 await modal()
 const started=performance.now()
 await click('share-screen')
 const elapsed=()=>Math.round(performance.now()-started)
 try{
   await until(async()=>/^Display on/.test((await state()).privacy),'no display indicator',13000)
   console.log('SHARING',elapsed(),await state())
   assert.equal(cameras.length,1)
   assert.equal(cameras[0].region,'0,0 1728x1117')
   await until(async()=>{
     const s=await state()
     assert.ok(!s.share)
     if(s.reading)assert.equal(s.hidden,false)
     assert.match(s.privacy,/^Display on .*Mic off/)
     return calls>0&&s.status==='Watching for changes'&&s.answer.trim()
   },'no video answer',35000)
   const answer=await state()
   console.log('ANSWER',elapsed(),answer)
   await wait(1200)
   const count=calls
   await wait(4500)
   const stable=await state()
   console.log('QUIET',count,calls,stable)
   assert.equal(count,calls,'repeated inference despite static display')
   const desk=require('../live/task').active()
   assert.equal(desk.auto,true)
   for (const [direction,expected] of [['Local only',false], ['Cloud status?',false], ['Hybrid mode',true]]) {
     await js('$("#goal").value='+JSON.stringify(direction))
     await click('ask')
     await until(async()=>desk.auto===expected && (await js('return $("#detail").textContent')).startsWith(expected?'Auto':'Local only'),'mode change while viewing')
     assert.equal(await js('return $("#consult").open'),false)
     assert.equal((await state()).answer,answer.answer)
     assert.match((await state()).privacy,/^Display on .*Mic off/)
     assert.equal(cameras.length,1)
   }
   assert.equal(count,calls,'mode change should preserve visual goal')
   console.log('PASS local-only, status and auto while viewing')
   await passive()
   for(const text of ['Saved','Open','Done','Copy','Undo','Close']){
      const begin=performance.now(),prior=calls
      let delay
      target.kill('SIGUSR1')
      const pattern=new RegExp('\\b'+text+'\\b','i')
      await until(async()=>{
        const s=await state()
        if(pattern.test(s.reading)&&!delay)delay=Math.round(performance.now()-begin)
        return calls>prior&&s.status==='Watching for changes'&&pattern.test(s.answer)
      },'display missed '+text,15000)
      console.log('CHANGE',text,Math.round(performance.now()-begin),'ms OCR',delay,await state())
      assert.ok(delay)
      await wait(300)
   }
   await passive()
   const before=live().at
   const beforeMove=calls
   const startMove=performance.now()
   panel.setPosition(60,185)
   await until(()=>live()?.at.some((p,i)=>p!==before[i]),'panel did not move')
   await until(async()=>/^Screen off/.test((await state()).privacy)&&cameras[0].closed,'movement did not end capture',3500)
   await until(()=>cameras[0].proc.exitCode!=null||cameras[0].proc.signalCode!=null,'reader still alive',3000)
   console.log('MOVE STOP',Math.round(performance.now()-startMove),await state())
   await passive()
   assert.equal(cameras.length,1)
   assert.equal(beforeMove,calls,'received extra model work after the panel moved')
   assert.equal(stable.status,'Watching for changes')
   assert.equal(stable.answer,answer.answer)
   assert.match(answer.answer,/\bsave\b/i)
   assert.match(stable.reading,/\bsave\b/i)
   assert.doesNotMatch(stable.reading,/What word is on|Display on|Watching for changes|Answer with one word/i)
   console.log('PASS PRIVATE DESKTOP')
 }finally{console.log('LAST',await state())}
 target.kill()
 app.quit()
}).catch(e=>{console.error(e);target?.kill();app.emit('before-quit');app.exit(1)})
