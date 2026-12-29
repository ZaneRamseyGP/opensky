const {app,BrowserWindow}=require('electron')
const {execFileSync}=require('child_process')
const assert=require('node:assert/strict')
const wait=ms=>new Promise(r=>setTimeout(r,ms))
assert.match(process.env.XDG_RUNTIME_DIR,/^\/tmp\/opensky-test\.\w{8}$/)
assert.ok(process.env.SWAYSOCK?.startsWith(process.env.XDG_RUNTIME_DIR+'/sway-ipc.'))
const out=JSON.parse(execFileSync('swaymsg',['-t','get_outputs','-r']))
assert.deepEqual(out.map(x=>x.name),['HEADLESS-1'])
require('./intent')
const LocalVision=require('../app/local-vision')
const driver=require('../app/linux').linux({HYPRLAND_INSTANCE_SIGNATURE:'simulator'})
app.whenReady().then(async()=>{
 const w=new BrowserWindow({width:1280,height:800,frame:false,backgroundColor:'#0000ff'})
 w.setMenu(null)
 await w.loadURL('data:text/html,'+encodeURIComponent('<style>body{margin:0;background:blue}div{position:absolute;left:50%;width:50%;height:100%;background:red}</style><div onclick="document.title=\'Target hit\'"></div>'))
 await wait(500)
 execFileSync('swaymsg',['fullscreen enable'])
 await wait(400)
 let hit=false
 const provider=new LocalVision(null,{
 provider:'here',model:'qwen3-vl-2b-instruct',server:async()=> 'http://127.0.0.1:8086',
 preferences:'',language:'en',arm(){},status(){},cancel(){},prepare(){},
 frame:async()=>'data:image/png;base64,'+(await driver.screenshot('HEADLESS-1')).toString('base64'),
 act:async steps=>{
  provider.interrupt()
  console.log(steps)
  assert.equal(steps.length,1)
  const [{action,x,y}]=steps
  assert.equal(action,'click')
  assert.ok(x>500&&x<1000&&y>0&&y<1000)
  execFileSync('bash',['headless-point.sh',String(Math.round(x*1.28)),String(Math.round(y*.8))])
  await wait(350)
  hit=w.getTitle()==='Target hit'
 },done:console.log,error:console.error})
 await provider.ask('Click the center of the red rectangle on the right side of the screen.')
 provider.close()
 console.log('Target hit',hit)
 assert.ok(hit)
 app.quit()
}).catch(e=>{console.error(e);app.exit(1)})
