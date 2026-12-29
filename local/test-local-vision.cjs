'use strict';
const assert = require('node:assert/strict');
const LocalVision = require('../app/local-vision');
const image = 'data:image/png;base64,' + require('node:fs').readFileSync(__dirname + '/vision/sample.png').toString('base64');
async function probe(prompt, readOnly=false) {
  const started = Date.now();
  const result = {prompt, calls:0, frames:0, actions:[]};
  const provider = new LocalVision(null,{
    provider:'here',model:'qwen3-vl-2b',server:async()=> 'http://127.0.0.1:8086',
    preferences:'',language:'en',arm(){},status(){},cancel(){},prepare(){},
    frame:async()=>{result.frames++;return image},
    act:async steps=>{result.actions.push(...steps); provider.interrupt();},
    done:text=>{result.answer=text},error:message=>{result.error=message}
  }, (url,opts)=>{
    assert.equal(url,'http://127.0.0.1:8086/v1/chat/completions');
    assert.equal(JSON.parse(opts.body).model,'qwen3-vl-2b');
    result.calls++;
    return fetch(url,opts).then(async res=>{ console.log((await res.clone().json()).choices[0].message.content);return res; });
  });
  try { if (readOnly) await provider.look(prompt, new AbortController().signal); else await provider.ask(prompt); }
  finally { provider.close(); }
  console.log(JSON.stringify({...result,ms:Date.now()-started}));
  assert.ok(!result.error,result.error);
  assert.equal(result.frames,1);
  return result;
}
(async()=>{
  const prompt='What colors are visible on the screen, from left to right?';
  const info=await probe(prompt,true);
  assert.equal(info.actions.length,0);
  assert.match(info.answer,/blue.*red/is);
  const task=await probe('Click the center of the red rectangle on the right side of the screen.');
  assert.equal(task.actions.length,1);
  const [step]=task.actions;
  assert.equal(step.action,'click');
  assert.ok(step.x>500 && step.x<=1000 && step.y>=0 && step.y<=1000);
  const failures=[];
  for(const question of ['Which two colors do you see here?', 'What color is on the left of this screen?',prompt]) {
    const response=await probe(question);
    if(response.actions.length) failures.push(question);
  }
  if(failures.length) {
    console.warn('Upstream ask misclassified questions as tasks:',failures);
    if(process.argv.includes('--strict')) process.exitCode=1;
  }
})();
