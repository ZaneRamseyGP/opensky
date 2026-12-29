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
// Preserve all calls and return values. Durations are inclusive and can overlap.
assert.equal(process.env.HOME,'/sandbox')
assert.deepEqual(JSON.parse(execFileSync('/usr/bin/ip',['-j','addr'])).map(i=>i.ifname),['lo'])
assert.ok(!process.env.OPENSKY_LAB_MODELS&&!process.env.OPENSKY_LAB_VIDEO&&!process.env.OPENSKY_LAB_DESKTOP)
let origin,records=[]
const now=()=>performance.now()-origin
function timing(name,start=now()){if(origin)records.push([Math.round(start),Math.round(now()-start),name])}
function time(obj,key,prefix){
 const fn=obj[key]
 if(typeof fn!=='function')return
 obj[key]=function(...args){
   const start=now()
   const out=fn.apply(this,args)
   const done=()=>timing(prefix+'.'+key,start)
   if(out&&typeof out.then==='function')out.then(done,done)
   else done()
   return out
 }
}
const stock='../../app/'
const guard=require(stock+'controls/guard')
const StockGuard=guard.Guard
guard.Guard=class extends StockGuard {
 constructor(...args){
  super(...args)
  for(const k of ['read','delay','approve','patchMatches','before','recheck','after','observe'])time(this,k,'guard')
 }
}
const point=require('../live/point-guard'),guided=point.guided
point.guided=(...args)=>{
 const p=guided(...args)
 for(const k of ['prepare','beforeReview','read','consume','allow'])time(p,k,'point')
 return p
}
const linux=require(stock+'linux')
const pointer=require('../live/pointer'),install=pointer.install
pointer.install=mod=>{
 install(mod)
 const linux=mod.linux
 mod.linux=(...args)=>{
  const d=linux(...args)
  for(const k of ['click','press','type','move','screenshot','monitor','cursor'])time(d,k,'driver')
  return d
 }
}
const image=require('electron').nativeImage
time(image,'createFromBuffer','image')
time(image,'createFromDataURL','image')
const approve=require(stock+'controls/review')
time(approve,'approve','review')
const source=require('../live/source')
source.choose=async()=>area
require('../main')
const actions=require('../live/actions')
actions.onState(event=>{timing("state."+event.state+" "+event.text);status=event;console.log('ACTION',JSON.stringify(event))})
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
 target.stdout.on('data',chunk=>{timing("GTK."+chunk.toString().trim().split("\n")[0]);events+=chunk.toString();console.log('TARGET',chunk.toString().trim())})
 await until(gtk,'missing inert target')
 await wait(280)
 const win=gtk()
 assert.equal(win.pid,target.pid)
 assert.ok(win.floating,'test target must float')
 assert.deepEqual(win.size,[640,400])
 console.log('MONITOR',display.name,display.scale,'GTK',win.at,win.size,'PANEL',live().at,live().size)
 area=(win.at[0]+70)+','+(win.at[1]+45)+' 302x164'
 await pair()
 // Compare lossless transports on this inert fixture only, before any action.
 // No outputs are saved, and none of these samples enter the guard.
 if(process.env.OPENSKY_COMPARE_CAPTURE==='1'){
   const run=require('node:util').promisify(require('node:child_process').execFile)
   await wait(500)
   let reference
   for(const format of ['1','0','ppm','1','0','ppm']){
     const args=format==='ppm'?['-t','ppm']:['-t','png','-l',format]
     const start=performance.now()
     const {stdout}=await run('/usr/bin/grim',['-o',display.name,...args,'-'],{encoding:'buffer',maxBuffer:48*1024*1024})
     const captured=performance.now()
     let img
     if(format==='ppm'){
       const prefix=Buffer.from('P6\n3456 2234\n255\n')
       assert.ok(stdout.subarray(0,prefix.length).equals(prefix))
       assert.equal(stdout.length,prefix.length+3456*2234*3)
       const bgra=Buffer.alloc(3456*2234*4)
       for(let i=prefix.length,j=0;i<stdout.length;i+=3,j+=4){
         bgra[j]=stdout[i+2];bgra[j+1]=stdout[i+1];bgra[j+2]=stdout[i];bgra[j+3]=255
       }
       img=image.createFromBitmap(bgra,{width:3456,height:2234})
     }else img=image.createFromBuffer(stdout)
     const decoded=performance.now()
     const pixels=img.crop({x:win.at[0]*2,y:win.at[1]*2,width:1280,height:800}).toBitmap()
     reference??=pixels
     console.log('TRANSPORT',format,stdout.length,Math.round(captured-start),Math.round(decoded-captured),Math.round(decoded-start),'GTK-identical',reference.equals(pixels))
   }
 }
 const video=process.env.OPENSKY_LAB_VIDEO==='1'
 const desktop=video&&process.env.OPENSKY_LAB_DISPLAY==='1'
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
    await js('$("#goal").value='+JSON.stringify(text))
    await press(panel,button)
    await until(()=>js('return $("#review").open'),'no command preview')
    assert.equal(await js('return $("#command").textContent'),expected)
    status=null
    const start=origin=performance.now(); records=[]
    await press(panel,'confirm')
    if(needsReview){
      await until(review,'no approval for '+text,10000)
      timing("visible");console.log("APPROVAL",expected,Math.round(performance.now()-start),'ms')
      await wait(620)
      const w=review()
      assert.ok(gtk()&&w&&current().every(win=>[target.pid,process.pid].includes(win.pid)))
      assert.equal(w.webContents.getURL().endsWith('/controls/review.html'),true)
      timing("allow");await press(w,"allow")
    }
    await until(()=>status&&['done','paused','error','answer','cancelled'].includes(status.state),'action timeout',11000)
    console.log('RESULT',expected,Math.round(performance.now()-start),'ms',await state())
    origin=null; for(const [start,ms,what] of records.sort((a,b)=>a[0]-b[0]))console.log("TIME",start,ms,what)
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
 await js('$("#stop").click()')
 await wait(300)
 console.log('PASS PRIVATE HYPRLAND',JSON.stringify(events),await state())
 target.kill()
 app.quit()
}).catch(e=>{console.error(e);target?.kill();app.emit('before-quit');app.exit(1)})
