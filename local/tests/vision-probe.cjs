// No input or real screenshot, only a synthetic image and a stub for actions.
'use strict'
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {app,nativeImage}=require('electron')
assert.equal(process.env.HOME,'/sandbox')
assert.equal(process.cwd(),'/opt/opensky/local')
assert.deepEqual(JSON.parse(execFileSync('/usr/bin/ip',['-j','addr'])).map(i=>i.ifname),['lo'])
const fixtures=JSON.parse(execFileSync('benchmarks/venv/bin/python',['-B','tests/controls.py']))
const LocalVision=require('../../app/local-vision')
require('../intent')
async function task(fixture,max){
 const {path,label,box,area}=fixture
 const im=nativeImage.createFromPath(path).resize({width:1440,quality:'best'})
 const crop=max<0
 let view=im
 let [x,y,w,h]=crop?area:[0,0,1728,1117]
 if(crop){
   const at=im.getSize()
   view=im.crop({x:Math.floor(x*at.width/1728),y:Math.floor(y*at.height/1117),width:Math.round(w*at.width/1728),height:Math.round(h*at.height/1117)})
 }
 if(view.getSize().width>Math.abs(max))view=view.resize({width:Math.abs(max),quality:'best'})
 const data='data:image/jpeg;base64,'+view.toJPEG(81).toString('base64')
 const t=performance.now()
 let first,answer='',input,decode,pp
 const provider=new LocalVision(null,{
    provider:'here',model:'qwen3-vl-2b-instruct',server:async()=> 'http://127.0.0.1:8086',
    preferences:'',language:'en',arm(){},status(){},cancel(){},prepare(){},
    frame:async()=>data,
    act:async steps=>{first=steps[0]; provider.interrupt()},
    done:text=>{answer=text}, error:message=>{answer=message}
 }, async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:8086/v1/chat/completions')
    const res=await fetch(url,opts)
    const info=await res.clone().json()
    input=info.usage?.prompt_tokens
    decode=info.timings?.predicted_per_second
    pp=info.timings?.prompt_ms
    return res
 })
 try{await provider.ask('Click the '+label+' button.')}finally{provider.close()}
 const px=first?.x*w/1000+x,py=first?.y*h/1000+y
 const hit=first?.action==='click'&&px>=box[0]&&py>=box[1]&&px<box[2]&&py<box[3]
 console.log('SCORE',JSON.stringify({max,label,px,py,hit,box,ms:Math.round(performance.now()-t),input,decode,pp,answer}))
}
app.whenReady().then(async()=>{
 for(const max of [-768,768,960,1440])for(const f of fixtures)await task(f,max)
 app.quit()
}).catch(e=>{console.log(e);app.exit(1)})
