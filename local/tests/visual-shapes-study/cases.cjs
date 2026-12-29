'use strict'
// Iterate once per frame to bound memory. The origin is the top-left pixel.
// Expected points are rounded centroids of the painted target pixels.
const palette = {
  red:    [0xe32828, 0xf12d31, 0xda2028],
  yellow: [0xffe21a, 0xffeb27, 0xffdb14],
  green:  [0x15bb38, 0x1bb345, 0x25ad35],
  orange: [0xff8415, 0xff9414, 0xf77d13],
  blue:   [0x226be5, 0x275bef, 0x2374f0],
  purple: [0x863acf, 0x8f40cb, 0x923cdc],
  pink:   [0xff75ad, 0xff6dba, 0xfc76be]
}
const colors = Object.keys(palette)
const shapes = ['square', 'circle', 'rectangle', 'triangle']
const screens = [
  [640,480], [720,450], [800,600], [960,540], [1024,640], [1152,720],
  [1280,720], [1280,800], [1366,768], [1440,900], [1536,864], [1600,900],
  [1680,720], [1920,1080], [1920,800], [2048,864]
]
const bgra = rgb => Buffer.from([rgb & 255, (rgb >>> 8) & 255, rgb >>> 16, 255])

module.exports = function* cases() {
  let seed = 0x6391ac5b
  const draw = n => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) % n
  }
  const pick = a => a[draw(a.length)]
  const different = (a, v) => pick(a.filter(x => x !== v))
  const order = Array.from({length:64}, (_, i) => i)
  for (let i=order.length-1; i>0; i--) {
    const j=draw(i+1)
    ;[order[i], order[j]] = [order[j], order[i]]
  }

  for (const [index, key] of order.entries()) {
    const id = 'scene-' + String(index+1).padStart(2,'0')
    const color = colors[key%7], shape = shapes[key%4]
    const prompt = 'click the ' + color + ' ' + shape
    const [width,height] = screens[index%screens.length]
    const bg = pick(color === 'yellow'
      ? [0x20242a, 0x333339, 0x171b21]
      : [0x20242a, 0x41424b, 0x171b21, 0xf2f3f5, 0xe4e6e9])
    const bitmap = Buffer.alloc(width*height*4, bgra(bg))
    const boxes = []

    function paint(hue, kind, edge = -1) {
      const ink = bgra(pick(palette[hue]))
      const d = edge < 0 ? 18 + draw(83) : 47 + draw(54)
      let w=d, h=d, turn=0
      if (kind === 'rectangle') {
        h = edge < 0 ? 18 + draw(33) : 35 + draw(15)
        w = Math.min(100, Math.round(h*(1.55 + draw(71)/100)))
        if (draw(2)) [w,h] = [h,w]
      }
      if (kind === 'triangle') {
        w = h = Math.min(99,d|1)
        turn = pick([0,0,0,1,2,3])
      }
      let left,top
      for (let attempt=0; ; attempt++) {
        if (attempt >= 200) throw Error('Placement failed for ' + id)
        left = 8 + draw(width-w-15)
        top = 8 + draw(height-h-15)
        if (edge===0) left = -Math.floor(w/3)
        if (edge===1) left = width-Math.ceil(w*2/3)
        if (edge===2) top = -Math.floor(h/3)
        if (edge===3) top = height-Math.ceil(h*2/3)
        if (boxes.every(b => left+w+14 <= b.left || b.left+b.w+14 <= left ||
                             top+h+14 <= b.top || b.top+b.h+14 <= top)) break
      }
      boxes.push({left,top,w,h})
      let sx=0, sy=0, n=0
      for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
        const px=left+x, py=top+y
        if (px<0 || py<0 || px>=width || py>=height) continue
        const u=Math.abs(2*x+1-w), v=Math.abs(2*y+1-h)
        if (kind==='circle' && u*u+v*v > w*w) continue
        if (kind==='triangle' && (turn===0 ? u>y : turn===1 ? v>w-1-x :
                                  turn===2 ? u>h-1-y : v>x)) continue
        ink.copy(bitmap, 4*(py*width+px))
        sx+=px
        sy+=py
        n++
      }
      return [Math.round(sx/n),Math.round(sy/n)]
    }

    let expected=null
    if (key<42) expected=paint(color,shape)
    else if (key>=49 && key<56) {
      paint(color,shape)
      paint(color,shape)
    } else if (key>=56) paint(color,shape,(key%4) ^ (key>>2&3))
    // Every scene contains near matches along both dimensions.
    paint(different(colors,color),shape)
    paint(color,different(shapes,shape))
    for (let i=draw(5); i>0; i--) {
      const hue=pick(colors)
      paint(hue, hue===color ? different(shapes,shape) : pick(shapes))
    }
    yield {id,width,height,bitmap,prompt,expected}
  }
}
