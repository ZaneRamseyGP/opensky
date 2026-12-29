const cp=require('node:child_process'),assert=require('node:assert/strict'),wait=require('node:timers/promises').setTimeout;
const run=cp.execFile;
let frame='blue',captures=0, calls=0, aborts=0;
cp.execFile=(exe,args,opts,cb)=>{
  assert.equal(exe,'/usr/bin/grim');
  assert.deepEqual(args.slice(0,2),['-g','-10,20 800x600']);
  captures++;
  return run('/usr/bin/magick',['-size','384x288','xc:'+frame,'-strip','PNG24:-'],opts,(e,stdout,stderr)=>cb(e,{stdout,stderr}));
};
const realFetch=global.fetch;
global.fetch=async(url,options)=>{
 calls++;
 try{return await realFetch(url,options)}catch(e){if(options.signal.aborted)aborts++;throw e}
};
const {Watch}=require('./watch.js');
const start=Date.now(),events=[],answers=[];
const w=new Watch(evt=>{events.push(evt);console.log(Date.now()-start,evt);if(evt.type==='answer')answers.push(evt.text)});
async function until(fn){for(let i=0;i<600;i++){if(fn())return;await wait(50)}throw new Error('timeout')}
(async()=>{
 try{
 w.start('', 'x');assert.equal(events.at(-1).type,'error');assert.equal(captures,0);
 w.start('-10,20 800x600','What color fills this image? Give one word.');
 await until(()=>answers.length===1);assert.match(answers[0],/blue/i);
 await wait(2700);assert.ok(captures>=2);assert.equal(calls,1);
 frame='red';await until(()=>answers.length===2);assert.match(answers[1],/red/i);
 w.redirect('Describe this image in detail.');
 await until(()=>calls===3);await wait(100);
 w.redirect('Output only the Spanish name for the color of this image.');
 await until(()=>answers.length===3);assert.match(answers[2],/rojo/i);
 w.redirect('Describe the contents of this image.');
 await until(()=>calls===5);await wait(100);w.stop();
 const count=events.length;
 frame='green';await wait(3000);assert.equal(events.length,count);assert.equal(aborts,2);
 console.log('passed',{captures,calls,aborts});
 } finally{w.stop()}
})();
