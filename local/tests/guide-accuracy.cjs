'use strict'
const {Models}=require('../live/models')
const {execFileSync}=require('node:child_process')
const models=new Models()
const rows=execFileSync('benchmarks/venv/bin/python',['-B','tests/guide-accuracy.py'],{maxBuffer:4e6}).toString().trim().split('\n').map(r=>JSON.parse(r))
;(async()=>{
 try{
 for(const {q,clip,ocr,first,last,n,kind,order} of rows){
  const t=performance.now()
  const answer=await models.guide(clip,q,new AbortController().signal,'',ocr)
  const colors=answer.toLowerCase().match(/red|blue|yellow/g)||[]
  const correct=colors.at(-1)===last&&(kind==='plain'||answer.includes(n))&&(kind!=='change'||colors[0]===first)
  console.log(JSON.stringify({kind,order,first,last,n,answer,correct,ms:Math.round(performance.now()-t)}))
 }
 }finally{models.stop()}
})().catch(err=>{console.error(err);process.exitCode=1})
