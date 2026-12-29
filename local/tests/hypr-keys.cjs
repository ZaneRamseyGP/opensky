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
const reviewModule=require('../../app/controls/review')
const match=reviewModule.patchMatches
reviewModule.patchMatches=(a,b,s,area)=>{
 const ok=match(a,b,s,area)
 if(!ok && s.action==='type'){
  const ni=require('electron').nativeImage
  const images=[a,b].map(x=>ni.createFromDataURL(x))
  const {width:w,height:h}=images[0].getSize()
  const [left,right]=images.map(x=>x.toBitmap())
  const cells=new Map
  for(let p=0;p<left.length;p+=4)if(Math.abs(left[p]-right[p])+Math.abs(left[p+1]-right[p+1])+Math.abs(left[p+2]-right[p+2])>84){
   const key=Math.floor((p/4%w)*12/w)+','+Math.floor((p/4/w)*8/h);cells.set(key,(cells.get(key)||0)+1)
  }
  console.log('DIFF',JSON.stringify({w,h,area,cells:Object.fromEntries(cells),focus:info('activewindow').title,windows:current().map(x=>[x.title,x.at,x.size])}))
 }
 return ok
}
app.on("browser-window-focus",(_,w)=>console.log("focus",w.getTitle(),info("activewindow").title))
app.on("browser-window-blur",(_,w)=>console.log("blur",w.getTitle(),info("activewindow").title))
const actions=require('../live/actions')
actions.onState(event=>{status=event;console.log('ACTION',JSON.stringify(event))})
require('../main')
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
 console.log('PNG',png.toString('base64'))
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
      await press(w,'allow')
      console.log("AFTER ALLOW",info("activewindow").title); await wait(100);console.log("100ms",info("activewindow").title);
    }
    await until(()=>status&&['done','paused','error','answer','cancelled'].includes(status.state),'action timeout',11000)
    console.log('RESULT',expected,Math.round(performance.now()-start),'ms',await state())
    assert.equal(status.state,'done')
 }
 await command('act','Press Tab','Press Tab',false)
 await until(()=>events.includes('[Tab]'),'no Tab')
 await command('act','Type hello','Type hello')
 await until(()=>events.includes('[Tab]hello'),'no text')
 assert.equal((events.match(/Click/g)||[]).length,0)
 await js('$("#stop").click()')
 await wait(300)
 console.log('PASS PRIVATE HYPRLAND',JSON.stringify(events),await state())
 target.kill()
 app.quit()
}).catch(e=>{console.error(e);target?.kill();app.emit('before-quit');app.exit(1)})
