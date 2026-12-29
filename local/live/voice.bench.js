// Replay prerecorded WAV streams on a 20 ms clock, no microphone.
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {setTimeout:wait} = require('node:timers/promises')
const {EventEmitter} = require('node:events')
const {PassThrough} = require('node:stream')
const {Voice} = require('./voice')
const assert = require('node:assert/strict')
async function run() {
  assert.equal(process.env.OPENSKY_WHISPER_PORT,'28178')
  for(const name of ['status','color','change','locate']) {
    const wav=readFileSync(join(__dirname,'../benchmarks/speech-test',name+'.wav'))
    const pcm=Buffer.concat([wav.subarray(wav.indexOf('data')+8),Buffer.alloc(32000)])
    const mic = Object.assign(new EventEmitter(),{stdout:new PassThrough(),kill(){}})
    let lastVoice=0
    const elapsed=[]
    const voice = new Voice(e=>{
      if(e.type==='transcript') elapsed.push(Math.round(performance.now()-lastVoice))
      if(e.type==='error') throw Error(e.text)
    },{spawnProcess:()=>mic})
    voice.start()
    const start=performance.now()
    for(let i=0;i+640<=pcm.length;i+=640) {
      await wait(Math.max(0,start+20*i/640-performance.now()))
      const frame=pcm.subarray(i,i+640)
      let total=0
      for(let j=0;j<640;j+=2) total+=frame.readInt16LE(j)**2
      if(Math.sqrt(total/320)>190) lastVoice=performance.now()
      mic.stdout.write(frame)
    }
    await voice.finish()
    assert.equal(elapsed.length,1)
    console.log(name,'last voiced 20 ms frame to transcript (ms)',elapsed[0])
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
