'use strict'
const {join}=require('node:path')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const {setTimeout:delay}=require('node:timers/promises')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const real=require('../live/voice')
const rt=process.env.XDG_RUNTIME_DIR
if(process.env.OPENSKY_LAB_VOICE==='1'){
 const fs=require('node:fs')
 assert.equal(process.env.HOME,'/sandbox')
 assert.equal(process.env.OPENSKY_PRIVATE_LAB,'yes')
 assert.equal(rt,'/run/w')
 assert.ok(process.env.HYPRLAND_INSTANCE_SIGNATURE&&!fs.existsSync('/home')&&!fs.existsSync('/run/user')&&!fs.existsSync('/dev/input'))
 assert.deepEqual(JSON.parse(execFileSync('/usr/bin/ip',['-j','addr'])).map(i=>i.ifname),['lo'])
}else{
 assert.match(rt,/^\/tmp\/opensky-test\.\w{8}$/)
 assert.ok(process.env.SWAYSOCK?.startsWith(rt+'/sway-ipc.')&&!process.env.HYPRLAND_INSTANCE_SIGNATURE)
}
assert.ok(+process.env.OPENSKY_WHISPER_PORT>1024&&+process.env.OPENSKY_WHISPER_PORT!==8178)
const createMic=()=>Object.assign(new EventEmitter(),{stdout:new PassThrough(),kill(){this.killed=true;this.emit('close')}})
let mic=createMic()
let transcript,start
real.Voice=class TestVoice extends real.Voice {
 constructor(emit){
  super(item=>{
    if(item.type==='transcript')transcript={...item,time:performance.now()}
    if(item.type==='speech-start')start=performance.now()
    if(item.type==='error')console.log('SPEECH ERROR',item)
    emit(item)
  },{spawnProcess:program=>{assert.equal(program,'/usr/bin/parec');if(mic.killed)mic=createMic();mic.started=true;return mic}})
 }
}
function synth(text){
  const root=join(__dirname,'../benchmarks/speech-test/usr')
  const input=execFileSync(join(root,'bin/espeak-ng'),['-v','en-us','-s','162','--stdout',text],{
    env:{LD_LIBRARY_PATH:join(root,'lib'),ESPEAK_DATA_PATH:join(root,'share/espeak-ng-data')}
  })
  return execFileSync('/usr/bin/ffmpeg',['-v','error','-i','pipe:0','-ar','16000','-ac','1','-f','s16le','pipe:1'],{input})
}
async function say(text){
 assert.ok(mic.started&&!mic.killed)
 transcript=null
 const bytes=Buffer.concat([Buffer.alloc(3840),synth(text),Buffer.alloc(24000)])
 const now=performance.now()
 let last=0,first=0
 for(let i=0;i+640<=bytes.length;i+=640){
   await delay(Math.max(0,now+i/32-performance.now()))
   const frame=bytes.subarray(i,i+640)
   let power=0
   for(let j=0;j<640;j+=2)power+=frame.readInt16LE(j)**2
   if(Math.sqrt(power/320)>190){last=performance.now();first ||=last}
   mic.stdout.write(frame)
   if(transcript)break
 }
 for(let n=0;n<300&&!transcript;n++)await delay(10)
 assert.ok(transcript,'No transcript')
 console.log('VOICE',JSON.stringify({text:transcript.text,onsetMs:Math.round(start-first),recognizedMs:Math.round(transcript.time-last)}))
 return last
}
module.exports={say,get mic(){return mic}}
