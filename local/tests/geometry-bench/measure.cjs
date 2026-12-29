'use strict'
const { ctl, info, now, monitor, scale } = require('./guard.cjs')
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { setTimeout:wait } = require('node:timers/promises')
const path = require('node:path')
const replacement=process.argv.includes('--shift-title')
const root = '/opt/opensky/local'
const stock = '/opt/opensky/app'
const { green } = require('./green.cjs')
const receipt = 'Sent one click to the reviewed target. Check the app for the result.'
const bench = {
  phase:'setup', warmPrompt:'What color is the square on the screen?',
  prompt:'click the green square',warmRequests:0,requests:0
}
assert.deepEqual(info('clients'),[])
require('./warm.cjs').install(bench)
const noFetch=()=>assert.equal(bench.requests,0,'Unexpected fetch outside warm-up')
const stockReview=require(stock+'/controls/review')
const approve=stockReview.approve
const proposals=[]
stockReview.approve=(proposal,...args)=>{
  proposals.push(proposal)
  return approve(proposal,...args)
}
require(root+'/main')
const actions=require(root+'/live/actions')
let target, panel, status
const hits=[], changes=[]
actions.onState(event=>{status=event;changes.push({at:now(),state:event.state,text:event.text})})
const clients=()=>info('clients').filter(w=>w.mapped&&!w.hidden)
const targetWindow=()=>clients().find(w=>w.pid===target.pid)
const live=()=>clients().find(w=>w.pid===process.pid&&w.title==='Opensky Live')
const review=()=>BrowserWindow.getAllWindows().find(w=>w.isVisible()&&w.webContents.getURL().endsWith('/controls/review.html'))
const js=code=>panel.webContents.executeJavaScript('(()=>{const q=s=>document.querySelector(s);'+code+'})()')
const state=()=>js('return [q("#status").textContent,q("#answer").textContent,q("#privacy").textContent]')
const terminal=()=>status&&['done','paused','error','answer','cancelled'].includes(status.state)
const ready=async(check,reason,limit=10000)=>{
  const end=now()+limit
  do {
    noFetch()
    if(target)assert.ok(target.exitCode===null&&target.signalCode===null,'fixture exited')
    const value=await check()
    if(value)return value
    await wait(8)
  }while(now()<end)
  throw Error(reason)
}
const focus=async win=>{
  assert.ok(win&&/^0x[0-9a-f]+$/i.test(win.address))
  assert.equal(ctl('dispatch','hl.dsp.focus({ window = "address:'+win.address+'" })'),'ok')
  await wait(135)
  assert.equal(info('activewindow').address,win.address)
}
const verifyFixture=()=>{
  monitor()
  const windows=clients()
  assert.ok(windows.every(w=>[target.pid,process.pid].includes(w.pid)))
  const focused=windows.filter(w=>w.pid===target.pid)
  assert.equal(focused.length,1)
  const [w]=focused
  assert.deepEqual(w.at,[43,157])
  assert.deepEqual(w.size,[150,150])
  assert.ok(w.floating)
  assert.equal(w.title,'Synthetic green fixture')
  assert.equal(hits.length,0)
}
async function button(win,id){
  assert.ok(win?.isVisible())
  const [x,y,label]=await win.webContents.executeJavaScript(`(()=>{
    const b=document.getElementById("${id}"),r=b.getBoundingClientRect()
    if(b.disabled||!r.width||!r.height)throw Error("button unavailable")
    return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2),b.textContent.trim()]
  })()`)
  if(id==='allow')assert.equal(label,'Allow')
  if(id==='confirm')assert.equal(label,'Run in Opensky')
  return ()=>{
    const at=now()
    for (const type of ['mouseMove','mouseDown','mouseUp'])
      win.webContents.sendInputEvent({type,x,y,button:'left',clickCount:1})
    return at
  }
}
async function fill(text) {
  await focus(targetWindow())
  await focus(live())
  assert.ok(panel.isFocused())
  await js('q("#goal").focus();q("#goal").select()')
  await panel.webContents.insertText(text)
  assert.equal(await js('return q("#goal").value'),text)
  verifyFixture()
  status=null
}
async function confirm(command){
  await ready(()=>js('return q("#review").open && !q("#confirm").disabled'),'No visible command preview',3500)
  const visible=now()
  assert.equal(await js('return q("#command").textContent'),command)
  assert.ok(panel.isFocused())
  verifyFixture()
  const click=await button(panel,'confirm')
  return {visible,send:click()}
}
async function warm(){
  await fill(bench.warmPrompt)
  const run=await button(panel,'act')
  bench.phase='warm'
  run()
  await confirm(bench.warmPrompt)
  await ready(()=>review()||terminal(),'Warm screenshot failed')
  assert.ok(!review()&&proposals.length===0&&hits.length===0)
  assert.equal(status.text,'I see a green square.')
  assert.equal(bench.warmRequests,1)
  assert.ok(bench.warm)
  console.log('WARM',JSON.stringify(bench.warm))
  await wait(800)
  noFetch()
  bench.phase='measure'
}
async function measure(){
  await fill(bench.prompt)
  assert.equal(await js('return document.activeElement===q("#goal")'),true)
  changes.length=0
  const t0=now()
  for (const type of ['keyDown','keyUp']) panel.webContents.sendInputEvent({type,keyCode:'Enter'})
  const command=await confirm(bench.prompt)
  await ready(()=>review()||terminal(),'No visible point review')
  const visible=now()
  const popup=review()
  assert.ok(popup,'Unexpected terminal state before point approval')
  assert.equal(proposals.length,1)
  noFetch()
  const {step,frame,signal}=proposals[0]
  assert.equal(step.action,'click')
  assert.ok(!step.effect || step.effect==='none')
  assert.ok(Number.isFinite(step.x)&&Number.isFinite(step.y))
  const source=green(frame)
  for (const point of [source,step]){
    assert.ok(Math.abs(point.x*1.28-134)<=5&&Math.abs(point.y*.8-234)<=5,JSON.stringify({source,step}))
  }
  // Both the independently found square and the approved point must also agree.
  assert.ok(Math.abs((source.x-step.x)*1.28)<=5 && Math.abs((source.y-step.y)*.8)<=5)
  const check=async()=>{
    noFetch()
    assert.ok(!signal.aborted&&popup===review()&&proposals.length===1)
    const front=info('activewindow')
    console.log('REVIEW_WINDOW',front.pid,front.title,front.at,front.size,popup.getTitle(),popup.getBounds())
    if(front.pid!==target.pid){
      assert.equal(front.pid,process.pid)
      assert.equal(front.title,popup.getTitle())
      assert.notEqual(front.title,'Opensky Live')
    }
    verifyFixture()
    assert.ok(await popup.webContents.executeJavaScript(`(()=>{
      const q=s=>document.querySelector(s)
      return q('#title').textContent.trim()==='Click here?' && !q('#allow').disabled &&
        !q('#picture').hidden && q('#preview').naturalWidth>0
    })()`))
  }
  await check()
  // The app requires 400 ms of dwell before accepting mouse approval.
  await wait(Math.max(0,410-(now()-visible)))
  await check()
  const click=await button(popup,'allow')
  noFetch()
  if(replacement){
    const before=targetWindow()
    target.stdin.end('switch\n')
    await ready(()=>targetWindow()?.title==='Synthetic replacement','Title did not change')
    assert.equal(targetWindow().address,before.address)
    assert.deepEqual(targetWindow().at,before.at)
    assert.deepEqual(targetWindow().size,before.size)
    assert.equal(hits.length,0)
  }
  const send=click()
  await ready(()=>terminal(),'No final action notification')
  if(replacement){
    await wait(300)
    noFetch()
    assert.equal(hits.length,0)
    assert.equal(proposals.length,1)
    assert.notEqual(status.text,receipt)
    assert.match(status.text,/Paused|target window|focus|changed/i)
    console.log('PASS unchanged image, new title blocked after approval',status)
    return
  }
  assert.ok(['answer','done'].includes(status.state))
  assert.equal(status.text,receipt)
  await ready(()=>js('return q("#answer").textContent==='+JSON.stringify(receipt)+' && q("#answer").getBoundingClientRect().height>0'),'Final receipt not visible')
  const t2=now()
  await ready(()=>hits.length,'No fixture mouse down',1500)
  const [hit]=hits
  assert.equal(hit.type,'hit')
  assert.equal(hit.eventType,'mousedown')
  assert.equal(hit.target,'t')
  assert.equal(hit.button,0)
  assert.equal(hit.trusted,true)
  assert.equal(hit.count,1)
  assert.ok(Math.abs(hit.dx)<=5&&Math.abs(hit.dy)<=5)
  const hitVsProposal=[134+hit.dx-step.x*1.28,234+hit.dy-step.y*.8]
  assert.ok(hitVsProposal.every(d=>Math.abs(d)<=5),'Delivered point differs from reviewed point')
  const t1=hit.at
  assert.ok(t1>=send&&t2>=t1)
  await wait(180)
  assert.equal(hits.length,1)
  assert.equal(proposals.length,1)
  noFetch()
  assert.equal(bench.warmRequests,1)
  assert.equal(status.text,receipt)
  const cmdWait=command.send-command.visible, pointWait=send-visible
  assert.ok(pointWait>=400)
  const dwell=cmdWait+pointWait
  const optional=dwell-400
  assert.ok(optional>=0)
  const metric=t=>({wall:t-t0,excludingReviewWait:t-t0-optional,excludingAllVisibleReview:t-t0-dwell})
  const result={
    scale,logical:[1280,800],physical:[1280*scale,800*scale],electron:process.versions.electron,
    prompt:bench.prompt,hit:[hit.dx,hit.dy],hitVsProposal,provider:[],proposal:[step.x,step.y],source,
    providerRequests:bench.requests,warmRequests:bench.warmRequests,mode:'geometry-no-fetch',
    mouseEvent:{type:hit.eventType,trusted:hit.trusted,target:hit.target,button:hit.button,count:hit.count,received:hits.length},
    commandVisible:command.visible-t0,commandWait:cmdWait,
    pointVisible:visible-t0,pointWait,requiredDwell:400,reviewWait:optional,
    mousedown:metric(t1),final:metric(t2),finalText:status.text,
    phases:changes.map(c=>[c.at-t0,c.state,c.text])
  }
  console.log('RESULT_JSON '+JSON.stringify(result,(_,v)=>typeof v==='number'?Math.round(v*1000)/1000:v))
}
app.whenReady().then(async()=>{
  await wait(1250)
  panel=BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Opensky Live')
  assert.ok(panel)
  const displays=screen.getAllDisplays()
  console.log('DISPLAY',displays.map(d=>[d.bounds,d.scaleFactor]))
  assert.equal(displays.length,1)
  target=spawn(process.execPath,['--disable-gpu','--ozone-platform=x11',
    '--force-device-scale-factor='+scale,'--user-data-dir=/tmp/fixture-profile',path.join(__dirname,'target.cjs'),...(replacement?['--shift-title']:[])],
    {stdio:[replacement?'pipe':'ignore','pipe','inherit']})
  let fixture
  createInterface({input:target.stdout}).on('line',line=>{
    const event=JSON.parse(line)
    if(event.type==='ready')fixture=event
    else hits.push(event)
  })
  await ready(()=>fixture&&targetWindow(),'Missing fixture')
  assert.equal(fixture.pid,target.pid)
  await wait(810)
  console.log('GEOMETRY',JSON.stringify(clients().map(w=>[w.pid,w.title,w.at,w.size,w.floating])))
  verifyFixture()
  await warm()
  await measure()
  target.kill()
  app.quit()
}).catch(async error=>{
  console.error('FAILED',error,JSON.stringify({status,changes,hits,phase:bench.phase,warmRequests:bench.warmRequests,requests:bench.requests}))
  if(panel&&!panel.isDestroyed())console.error('STATE',await state().catch(()=>null))
  target?.kill()
  app.emit('before-quit')
  app.exit(1)
})
