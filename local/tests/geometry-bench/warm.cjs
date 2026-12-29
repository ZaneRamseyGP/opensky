'use strict'
// Answer only one unrelated read-only question. Never forward a request or
// provide model output or coordinates for the measured command.
const assert = require('node:assert/strict')
const { green } = require('./green.cjs')
function install(bench) {
  globalThis.fetch = async (url,options) => {
    if (bench.phase!=='warm' || bench.warmRequests!==0) {
      bench.requests++
      console.error('FETCH_DENIED '+JSON.stringify({phase:bench.phase,attempt:bench.requests}))
      throw Error('Provider request outside single warm-up')
    }
    bench.warmRequests++
    assert.equal(String(url),'http://127.0.0.1:8086/v1/chat/completions')
    assert.equal(options.method,'POST')
    const started=performance.now()
    const body=JSON.parse(options.body)
    assert.ok(['qwen3-vl-2b','qwen3-vl-2b-instruct'].includes(body.model))
    const last=body.messages.at(-1)
    assert.equal(last.role,'user')
    assert.ok(Array.isArray(last.content))
    const images=last.content.filter(item=>item.type==='image_url')
    assert.equal(images.length,1)
    const text=last.content.find(item=>item.type==='text').text
    const spot=green(images[0].image_url.url)
    assert.ok(text.endsWith(bench.warmPrompt))
    assert.ok(!body.response_format)
    const content='I see a green square.'
    bench.warm={...spot, ms:performance.now()-started}
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]})
  }
}
module.exports={install}
