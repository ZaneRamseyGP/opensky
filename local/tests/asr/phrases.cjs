// Only synthetic text-to-speech is injected into the real Voice segmentation.
const {Voice}=require('../../live/voice')
const {execFileSync}=require('node:child_process')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const fs=require('node:fs')
const root=require('node:path').resolve(__dirname,'../../benchmarks/speech-test/usr')
const samples=['Type hello','Type good morning','Type meeting notes','Press Tab','Press Enter','Open the browser','Click Save','Scroll down','Stop','Stop now','Cancel that','Read the status line on my screen','What color is the square on screen','Move to the next tab','Type welcome back','Type thank you','Click the blue button','Open settings','Select all','Press Escape','Close this window','Stop listening','Go back','Type lunch at noon','Find the red circle','Open a new tab']
async function build(text,voice,rate){
 const input=execFileSync(root+'/bin/espeak-ng',['-v',voice,'-s',String(rate),'--stdout',text+'.'],{env:{LD_LIBRARY_PATH:root+'/lib',ESPEAK_DATA_PATH:root+'/share/espeak-ng-data'}})
 const pcm=execFileSync('/usr/bin/ffmpeg',['-threads','1','-filter_threads','1','-v','error','-i','pipe:0','-ar','16000','-ac','1','-f','s16le','pipe:1'],{input})
 const mic=Object.assign(new EventEmitter(),{stdout:new PassThrough(),kill(){}})
 let last
 const listener=new Voice(()=>{},{spawnProcess:()=>mic,request:async(url,{body})=>{
   last=Buffer.from(await body.get('file').arrayBuffer()).subarray(44)
   return {ok:true,json:async()=>({text:'sample'})}
 }})
 listener.start()
 mic.stdout.write(Buffer.concat([Buffer.alloc(3840),pcm,Buffer.alloc(24000)]))
 await listener.finish()
 console.log(JSON.stringify({text,voice,rate,pcm:last.toString('base64')}))
}
;(async()=>{
 for(const [voice,rate] of [['en-us',162],['en-gb+f3',152],['en-us+m4',182]]){
   for(const text of samples)await build(text,voice,rate)
 }
})()
