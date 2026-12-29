'use strict'
// Independent review-frame check. These coordinates never enter the application.
const { nativeImage } = require('electron')
const assert = require('node:assert/strict')
function green(url) {
  assert.match(url,/^data:image\/(?:jpeg|png);base64,/)
  const image=nativeImage.createFromDataURL(url)
  const {width,height}=image.getSize(), pixels=image.toBitmap()
  assert.equal(pixels.length, width*height*4)
  let count=0, sx=0, sy=0, left=width, right=-1, top=height, bottom=-1
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const index=(y*width+x)*4
    if(pixels[index+1]>200 && pixels[index]<70 && pixels[index+2]<70){
      count++
      sx+=x
      sy+=y
      left=Math.min(left,x)
      right=Math.max(right,x)
      top=Math.min(top,y)
      bottom=Math.max(bottom,y)
    }
  }
  const w=right-left+1,h=bottom-top+1
  assert.ok(count>=20 && w>1 && h>1 && count>=.7*w*h && Math.abs(w-h)<=Math.max(3,w*.2),
    JSON.stringify({error:'Expected one solid green square',width,height,count,left,top,w,h}))
  const px=Math.round(sx/count),py=Math.round(sy/count)
  const x=Math.round(px*1000/width), y=Math.round(py*1000/height)
  return {width,height,count,left,top,w,h,px,py,x,y}
}
module.exports={green}
