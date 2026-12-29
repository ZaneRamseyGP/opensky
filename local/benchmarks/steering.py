"""Compare fast settings on changed two-state and four-state videos, without screen access."""
import time, re, itertools, json, subprocess as sp, pathlib, socket, statistics, urllib.request
from video import ask
from PIL import Image, ImageDraw, ImageFont

home = pathlib.Path.home()
root = pathlib.Path(__file__).resolve().parents[1]
model = root / 'stream-models/LFM3-Omni-2B-GGUF'
binary = home / '.local/share/muse-glimmer/llama-b13520/llama-server'
def screen(color, n, w=448):
    im = Image.new('RGB', (w, w*5//8), '#192333')
    g = ImageDraw.Draw(im)
    f = ImageFont.truetype(sp.check_output(['fc-match','-f','%{file}','sans']).decode(), round(w * .068))
    g.rounded_rectangle((w*.36, w*.09, w*.64, w*.37), radius=10, fill=color)
    g.text((w*.5, w*.48), 'Status '+str(n), font=f, fill='white', anchor='mm')
    return im

def generate(tag, args):
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        port = s.getsockname()[1]
    with open(root/f'benchmarks/steer-{tag}.log','w') as log:
        cmd = [binary, '--offline','--host','127.0.0.1','--port',str(port),'--alias','lfm3-omni-2b',
            '--model','LFM3-Omni-2B-Q4_K_M.gguf','--mmproj','mmproj-LFM3-Omni-2B-F16.gguf',
            '--parallel','1','-c','8192','-ngl','99','-fa','on','-t','6','--poll','0','--poll-batch','0',
            '--cors-origins','localhost','--temp','0','--reasoning','off','--no-webui',*args]
        proc = sp.Popen(cmd,cwd=model,stdout=log,stderr=log)
        try:
            for _ in range(100):
                if proc.poll() is not None: raise RuntimeError('startup '+tag)
                try:
                    with urllib.request.urlopen('http://127.0.0.1:%d/health'%port,timeout=.25) as r:
                        if r.status==200: break
                except OSError: time.sleep(.1)
            for w in (448,320,224):
                for count in (2,4) if w==448 else (2,):
                    results=[]
                    for i,(a,b) in enumerate(itertools.permutations(['red','blue','yellow'],2)):
                        old=42+13*i
                        new=94-11*i
                        f=[screen(a,old,w),screen(b,new,w)]
                        if count==4:f=[f[0],f[0],f[1],f[1]]
                        r=ask(f,'In video order, name first and last square colors and the final status number. Just two colors and one number.',port=port,limit=19)
                        t=r['text'].lower()
                        results.append(dict(width=w,frames=count,tag=tag,correct=0<=t.find(a)<t.find(b) and str(new) in t,expected=[a,b,new],**r))
                    print(tag,w,count,round(statistics.median(r['request_ms'] for r in results)),sum(r['correct'] for r in results),[r['input'] for r in results],flush=True)
                    with open(root/'benchmarks/steering.jsonl','a') as res:
                        for r in results:res.write(json.dumps(r)+'\n')
        finally:
            proc.terminate()
            try:proc.wait(5)
            except sp.TimeoutExpired:proc.kill();proc.wait()

if __name__=='__main__':
 for label,settings in [('normal',[]),('fps2',['--video-fps','2']),('limit48',['--image-max-tokens','48','--video-fps','2']),('batch',['--mtmd-batch-max-tokens','1024','--video-fps','2'])]:
    generate(label,settings)
