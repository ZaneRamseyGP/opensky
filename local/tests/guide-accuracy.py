"""Synthetic scene and direction fixtures only. No capture or microphone."""
import base64,json,sys,itertools
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'benchmarks'))
from video import mp4
from steering import screen
from PIL import Image
for kind in ['plain','panel','change']:
    for order in ['aabb','abbb','bb']:
        for i,(a,b) in enumerate(itertools.permutations(['blue','red','yellow'],2)):
            old,new=42+13*i,94-11*i
            ocr='Status '+str(new) if kind!='plain' else ''
            if kind=='plain':
                frames=[Image.new('RGB',(320,200),a if t=='a' else b) for t in order]
            else:
                frames=[(screen(a,old,640) if t=='a' else screen(b,new,640)).resize((320,200)) for t in order]
            q={'plain':'What color is visible? One word.','panel':'What is the current square color and the latest status number? Give just one color and one number.',
               'change':'What were the first and last colors of the square, and the latest status number? Answer as First: [color]. Last: [color]. Status: [number].'}[kind]
            if order=='bb' and kind=='change':continue
            print(json.dumps(dict(q=q,clip=base64.b64encode(mp4(frames)).decode(),ocr=ocr,first=a,last=b,n=new,kind=kind,order=order)))
