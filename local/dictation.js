const {spawn}=require('node:child_process')
const {transcribe}=require('../app/local-services')
function wav(samples){
 const b=Buffer.alloc(44)
 b.write('RIFF'); b.writeUInt32LE(samples.length+36,4);b.write('WAVEfmt ',8)
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
 b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28)
 b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36)
 b.writeUInt32LE(samples.length,40)
 return 'data:audio/wav;base64,'+Buffer.concat([b,samples]).toString('base64')
}
function record(done){
 const proc=spawn('/usr/bin/parec',['--raw','--format=s16le','--rate=16000','--channels=1','--latency-msec=80'],{stdio:['ignore','pipe','ignore']})
 const chunks=[],controller=new AbortController()
 let size=0,finished=false
 const finish=()=>{finished=true;proc.kill()}
 const timer=setTimeout(finish,20000)
 proc.stdout.on('data',buf=>{chunks.push(buf);size+=buf.length;if(size>=640000)finish()})
 proc.on('error',()=>{})
 proc.on('close',async()=>{
   clearTimeout(timer)
   if(controller.signal.aborted)return
   let text
   try{
     if(finished&&size>=3200)text=await transcribe(wav(Buffer.concat(chunks)),fetch,controller.signal,'en')
   }catch{}
   if(!controller.signal.aborted)done(text?.trim())
 })
 return {finish,cancel(){controller.abort();clearTimeout(timer);proc.kill()}}
}
module.exports={record,wav}
