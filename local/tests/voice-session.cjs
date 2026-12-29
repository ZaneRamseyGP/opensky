'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {join}=require('node:path')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const {setTimeout:delay}=require('node:timers/promises')
const {Voice}=require('../live/voice')
const {Session}=require('../live/session')
const port=Number(process.env.OPENSKY_WHISPER_PORT)
assert.ok(port>1024 && port<=65535 && port!==8178,'Use tests/voice-session.sh on a temporary port')
function synth(text,rate=162){
  const root=join(__dirname,'../benchmarks/speech-test/usr')
  const input=execFileSync(join(root,'bin/espeak-ng'),['-v','en-us','-s',String(rate),'--stdout',text],{
    env:{LD_LIBRARY_PATH:join(root,'lib'),ESPEAK_DATA_PATH:join(root,'share/espeak-ng-data')}
  })
  return execFileSync('/usr/bin/ffmpeg',['-v','error','-i','pipe:0','-ar','16000','-ac','1','-f','s16le','pipe:1'],{input})
}
const silent=ms=>Buffer.alloc(32*ms)
function harness(t){
  const mic=Object.assign(new EventEmitter(),{stdout:new PassThrough(),kill(){this.killed=true;this.emit('close')}})
  const events=[],calls=[],states=[]
  let camera,starts=0,modelStops=0,actions=0
  class ReplayVoice extends Voice{
    constructor(emit){
      super(item=>{
        events.push({...item,at:performance.now()})
        emit(item)
      },{spawnProcess:(program)=>{
        assert.equal(program,'/usr/bin/parec')
        starts++
        return mic
      }})
    }
  }
  class Camera {
    constructor(options,receive){camera=this; this.receive=receive}
    refresh(){this.receive({type:'video',data:'fake-frame'})}
    stop(){this.stopped=true}
  }
  const session=new Session({
    voice:ReplayVoice, source:Camera, chooseArea:async()=> '100,100 320x180',
    panel:{isFocused:()=>false},emit:s=>states.push(s),
    actions:{onState:()=>()=>{},busy:()=>false,cancel(){},run(){actions++;throw Error('Action execution forbidden')}},
    models:{stop(){modelStops++}, guide(clip,goal,signal,prior){
      return new Promise(resolve=>calls.push({goal,prior,signal,resolve}))
    },explain(){throw Error('Unexpected reasoning request')}}
  })
  t.after(()=>{session.dispose();assert.equal(actions,0)})
  return {session,mic,calls,states,events,get camera(){return camera},get starts(){return starts},get modelStops(){return modelStops}}
}
async function say(h,pcm,realTime=true) {
  const count=h.events.length
  const bytes=Buffer.concat([silent(120),pcm,silent(500)])
  let last=0, first=0
  const start=performance.now()
  for(let i=0;i+640<=bytes.length;i+=640){
    if(realTime) await delay(Math.max(0,start+i/32-performance.now()))
    const frame=bytes.subarray(i,i+640)
    let power=0
    for(let j=0;j<640;j+=2)power+=frame.readInt16LE(j)**2
    if(Math.sqrt(power/320)>190) {last=performance.now();first ||=last}
    h.mic.stdout.write(frame)
    if(h.events.slice(count).some(e=>e.type==='transcript'))break
  }
  for(let n=0;n<200 && !h.events.slice(count).some(e=>e.type==='transcript');n++) await delay(10)
  const events=h.events.slice(count)
  const utterance=events.find(e=>e.type==='transcript')
  assert.ok(utterance, JSON.stringify(events))
  if(realTime) console.log(JSON.stringify({text:utterance.text,onsetMs:Math.round(events.find(e=>e.type==='speech-start').at-first),
    endToTranscriptMs:Math.round(utterance.at-last)}))
  return utterance.text
}
test('two spoken direction changes and spoken stop with in-flight model work',async t=>{
  const h=harness(t)
  const commands=['Read the status line on my screen.','What color is the square on screen?','Stop.'].map(text=>synth(text))
  await h.session.select('guide')
  h.camera.receive({type:'ready'})
  assert.equal(h.starts,0)
  h.session.listen(true)
  assert.equal(h.starts,1)
  assert.match(await say(h,commands[0]),/status line/i)
  assert.match(h.calls[0].goal,/status line/i)
  assert.match(await say(h,commands[1]),/color/i)
  assert.ok(h.calls[0].signal.aborted)
  assert.match(h.calls[1].goal,/color/i)
  assert.match(h.calls[1].prior,/status line/i)
  h.calls[0].resolve('obsolete')
  await delay(0)
  assert.notEqual(h.session.state.result,'obsolete')
  assert.equal(h.session.state.mic,'listening')
  const stop=await say(h,commands[2])
  assert.ok(h.mic.killed && h.camera.stopped && h.calls[1].signal.aborted && h.modelStops>0,stop)
  assert.equal(h.session.state.mic,'off')
  assert.equal(h.session.state.stage,'idle')
  assert.equal(h.session.state.goal,'')
  h.calls[1].resolve('stale')
  h.mic.stdout.write(Buffer.concat([commands[0],silent(600)]))
  await delay(100)
  assert.equal(h.session.state.result,'')
  assert.equal(h.calls.length,2)
  assert.equal(h.starts,1)
})
test('spoken action preview can be cancelled by voice without running it',async t=>{
  const h=harness(t)
  h.session.listen(true)
  const command=await say(h,synth('Run command, open the browser.'),false)
  console.log('Preview transcript',command)
  assert.match(h.session.state.review?.command||'',/browser/i)
  await say(h,synth('Stop.'),false)
  assert.equal(h.session.state.review,null)
  assert.equal(h.session.state.mic,'off')
})
test('synthetic speech replaces an outstanding browser choice without applying it',async t=>{
  const h=harness(t);
  const {Task}=require('../live/task');
  const {Operator}=require('../live/operator');
  const target={pid:482,class:"google-chrome",workspace:1,address:"0xae",title:"Test form",rect:[50,50,1000,800],app:false,browser:true,chrome:true};
  const controls=["Settings","Privacy"].map((name,i)=>({name,role:"button",box:[120+200*i,250,140,42]}));
  const desktop={candidate:()=>true,focus:async()=>target,check:async()=>target,snapshot:async()=>({content:"Fixture",source:"atspi",title:target.title,controls}),point:()=>assert.fail("No manual approval")};
  const task=new Task({operator:new Operator({desktop})});
  t.after(()=>task.clear());
  const kinds=[];
  h.session.classify=(input,voice)=>task.route(input,{voice});
  h.session.actions.discuss=async(input,voice,signal,notify)=>{
    const route=task.route(input,{voice});
    kinds.push(route?.intent?.kind);
    if(route?.type!=="operator")return false;
    notify("end",await task.handle(route,{input,voice,signal}));
    return true;
  };
  h.session.actions.stopAll=()=>task.clear();
  await h.session.redirect("click the Settings button");
  const old=h.session.state.choices.find(b=>b.primary).id;
  assert.match(h.session.state.result,/Settings/);
  h.session.listen(true);
  const speech=await say(h,synth("No, click Privacy instead.",146));
  await delay(60);
  assert.match(speech,/privacy/i);
  assert.deepEqual(kinds,["interact","steer"]);
  assert.match(h.session.state.result,/Privacy/);
  assert.doesNotMatch(h.session.state.result,/Settings/);
  assert.equal(task.consume(old),undefined);
  assert.equal(h.session.state.choices.find(b=>b.primary)?.label,"Click once");
  await say(h,synth("Stop.",163));
  assert.equal(h.session.state.mic,"off");
  assert.equal(task.pending.size,0);
  assert.deepEqual(h.session.state.choices,[]);
});
test('spoken stop variants, offline recognition diagnostic',async t=>{
  const observations=[]
  for(const [text,speed] of [['Stop.',130],['Stop.',162],['Stop.',195],['Stop all.',130],['Stop all.',162],['Stop all.',195],['Stop now.',162],['Stop listening.',162],['Open Sky, stop.',162],['Cancel that.',162],['Never mind.',162]]) {
    const h=harness(t)
    await h.session.select('guide')
    h.camera.receive({type:'ready'})
    h.session.listen()
    const actual=await say(h,synth(text,speed),false)
    observations.push({text,speed,actual,stopped:!!h.mic.killed && !!h.camera.stopped})
    h.session.stop()
  }
  console.log('Stop recognition diagnostics', JSON.stringify(observations))
  assert.deepEqual(observations.filter(item=>!item.stopped),[])
})
