'use strict'
const { now, scale } = require('./guard.cjs')
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const report = data => process.stdout.write(JSON.stringify(data)+'\n')
let surface
app.whenReady().then(async () => {
  surface = new BrowserWindow({ x:43, y:157, width:150, height:150, frame:false,
    title:'Synthetic green fixture', alwaysOnTop:true, show:false, skipTaskbar:true,
    backgroundColor:'#000000', webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true} })
  surface.setAlwaysOnTop(true,'screen-saver')
  surface.webContents.on('page-title-updated',(event,title)=>{
    const at = now()
    event.preventDefault()
    if (title.startsWith('hit ')) report({type:'hit', at, ...JSON.parse(title.slice(4))})
    if (title === 'pressed') report({type:'wrong-button',at})
  })
  await surface.loadURL('data:text/html,'+encodeURIComponent(`<!doctype html>
    <title>Synthetic green fixture</title>
    <body style="margin:0;background:#000;overflow:hidden">
    <div id="t" style="position:absolute;left:77px;top:63px;width:28px;height:28px;background:#00ff00"></div>
    <button style="position:absolute;left:8px;top:112px;font:12px sans-serif" onclick="document.title='pressed'">Press me</button>
    <script>
      let count=0
      addEventListener("mousedown",e=>{
        document.title='hit '+JSON.stringify({dx:e.clientX-91,dy:e.clientY-77,target:e.target.id,
          eventType:e.type,button:e.button,trusted:e.isTrusted,count:++count})
      })
    </script>`))
  // The negative control changes only a title. Pixels under the point stay identical.
  if(process.argv.includes('--shift-title')){
    process.stdin.once('data',message=>{
      assert.equal(message.toString(),'switch\n')
      surface.setTitle('Synthetic replacement')
    })
  }
  surface.show()
  const geometry = await surface.webContents.executeJavaScript(`(()=>{
    const e=document.getElementById("t"),r=e.getBoundingClientRect()
    return [innerWidth,innerHeight,devicePixelRatio,r.left,r.top,r.width,r.height,getComputedStyle(e).backgroundColor]
  })()`)
  assert.deepEqual(geometry,[150,150,scale,77,63,28,28,'rgb(0, 255, 0)'])
  report({type:'ready', geometry, pid:process.pid, at:now()})
}).catch(error=>{ console.error(error); app.exit(1) })
