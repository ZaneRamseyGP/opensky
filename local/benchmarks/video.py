import sys,base64,io,urllib.request,urllib.error,json,time,re,os
from PIL import Image, ImageDraw
import av

def mp4(frames,fps=2):
    out=io.BytesIO()
    with av.open(out,'w',format='mp4') as file:
        stream=file.add_stream('libx264',rate=fps)
        stream.cctx.width,stream.cctx.height=frames[0].size
        stream.cctx.pix_fmt='yuv420p'
        stream.cctx.options={'preset':'ultrafast','tune':'zerolatency','crf':'13','threads':'1'}
        for f in frames:
            for p in stream.encode(av.VideoFrame.from_image(f)):file.mux(p)
        for p in stream.encode():file.mux(p)
    return out.getvalue()

def ask(frames,text=None,port=8086,fps=2,limit=14,grammar=None,model=None):
    t0=time.monotonic()
    if len(frames)==1:
        buf=io.BytesIO();frames[0].save(buf,'JPEG',quality=85)
        media={'type':'image_url','image_url':{'url':'data:image/jpeg;base64,'+base64.b64encode(buf.getvalue()).decode()}}
    else:
        media={'type':'input_video','input_video':{'data':base64.b64encode(mp4(frames,fps)).decode()}}
    content=[media,{'type':'text','text':text or 'Point at the center of the blue circle in the last frame. Return only [x,y] on a 0 to 1000 scale.'}]
    payload={'model':model or ('qwen3-vl-2b-instruct' if port==8086 else 'lfm3-omni-2b'),'messages':[{'role':'user','content':content}],'temperature':0,'max_tokens':limit,'stream':False,'chat_template_kwargs':{'enable_thinking':False}}
    if grammar:payload['grammar']=grammar
    req=urllib.request.Request(f'http://127.0.0.1:{port}/v1/chat/completions', data=json.dumps(payload).encode(), headers={'Content-Type':'application/json'})
    t1=time.monotonic()
    try:
        with urllib.request.urlopen(req,timeout=55) as r: data=json.load(r)
    except urllib.error.HTTPError as e:raise RuntimeError(e.read(600)) from e
    t2=time.monotonic()
    return dict(text=data['choices'][0]['message']['content'],prep_ms=round((t1-t0)*1000,1),request_ms=round((t2-t1)*1000,1),tokens=data['usage']['completion_tokens'],input=data['usage']['prompt_tokens'],timing=data.get('timings',{}))
def target(x,y,width=320):
    im=Image.new('RGB',(width,width*5//8),'white')
    f=width/1280
    ImageDraw.Draw(im).ellipse([(x-55)*f,(y-55)*f,(x+55)*f,(y+55)*f],fill='blue')
    return im
if __name__=='__main__':
 port=int(sys.argv[1]) if len(sys.argv)>1 else 8086
 for n in (1,2,4):
    for width in (256,384):
        a=target(240,610,width);b=target(885,202,width)
        frames=([a,a,b,b] if n==4 else [b]*n)
        print(n,width,ask(frames,port=port),flush=True)
