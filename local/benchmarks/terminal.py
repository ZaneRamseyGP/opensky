"""No input actions. Capture a mock build and read visible status changes from video."""
import time,pathlib,sys,os,subprocess,threading,tempfile,collections,math,re,json,statistics,ctypes as C
from PIL import Image,ImageChops,ImageOps
from video import ask
class TextReader:
 def __init__(self):
  os.environ['OMP_THREAD_LIMIT']='1'
  self.lib=C.CDLL('libtesseract.so.5')
  def fn(name,out,*args):
   f=getattr(self.lib,name)
   f.argtypes=args
   f.restype=out
   return f
  V,I,S=C.c_void_p,C.c_int,C.c_char_p
  self.handle=fn('TessBaseAPICreate',V)()
  if fn('TessBaseAPIInit3',I,V,S,S)(self.handle,None,b'eng')!=0:raise RuntimeError('OCR init')
  fn('TessBaseAPISetPageSegMode',None,V,I)(self.handle,7)
  self.set=fn('TessBaseAPISetImage',None,V,S,I,I,I,I)
  self.get=fn('TessBaseAPIGetUTF8Text',V,V)
  self.release=fn('TessDeleteText',None,V)
  self.delete=fn('TessBaseAPIDelete',None,V)
 def read(self,img):
  inp=ImageOps.invert(img.convert('L'))
  raw=inp.tobytes()
  self.set(self.handle,raw,inp.width,inp.height,1,inp.width)
  ptr=self.get(self.handle)
  if not ptr:return ''
  try:return C.string_at(ptr).decode('utf8').strip()
  finally:self.release(ptr)
def recognize(batch):
 if mode=='ocr':return engine.read(batch[-1])
 frames=[f.resize((448,192),Image.Resampling.BILINEAR) for f in batch]
 return ask(frames,'Read the latest Status line. Return just the status and its number if shown.',port=port,limit=20)['text']
def read_video():
 global done
 index=0
 while True:
  data=proc.stdout.read(1280*800*3)
  if len(data)!=1280*800*3:break
  frame=Image.frombytes('RGB',(1280,800),data).crop(region)
  with cond:
   buf.append((index,frame));cond.notify()
  index+=1
 with cond:done=True;cond.notify()
def normalized(text):
 return re.sub('[^a-z0-9]','',text.lower()).removeprefix("status")
def stats():
 events=[json.loads(row) for row in (out/'events.jsonl').read_text().splitlines()]
 ids={e['index']:e['id'] for e in events if e['type']=='frame'}
 truth={e['id']:e for e in events if e['type']=='change'}
 log=[]
 for index,ts,text in answers:
  ident=ids.get(index)
  if not ident:continue
  row=truth[ident]
  ms=round((ts-row['t_ns'])/1e6,1)
  log.append(dict(id=ident,text=text,expected=row['text'],correct=normalized(text)==normalized(row['text']),delay_ms=ms,before_next=ms<row['duration_ms'],duration_ms=row['duration_ms']))
 (out/'readings.json').write_text(json.dumps(log,indent=2))
 ok={v['id']:v for v in log if v['correct']}
 delays=[v['delay_ms'] for v in ok.values()]
 brief=[v for v in truth.values() if v['duration_ms']<=150]
 result=dict(name=out.name,changes=len(truth),readings=len(log),hits=len(ok),fast_hits=sum(v['before_next'] for v in ok.values()),mean_ms=statistics.mean(delays) if delays else None,median_ms=statistics.median(delays) if delays else None,transient=len(brief),transient_ok=sum(v['id'] in ok for v in brief),frames=len(ids))
 print(result,flush=True)
 (out/'summary.json').write_text(json.dumps(result,indent=2))
mode=sys.argv[1];cycles=int(sys.argv[2])
if mode=='ocr':
 engine=TextReader()
 region=(50,171,510,219)
else:
 port={'qwen':8086,'lfm':18089}[mode]
 region=(40,48,600,288)
base=pathlib.Path(__file__).resolve().parent
out=base/'results'/('terminal-'+mode+'-'+str(cycles))
out.mkdir(exist_ok=False)
done=False
cond=threading.Condition()
buf=collections.deque(maxlen=3)
answers=[]
with open(out/'capture.log','w') as err:
 proc=subprocess.Popen([str(base/'stream/run.sh'),str(out/'events.jsonl'),'--cycles',str(cycles)],stdout=subprocess.PIPE,stderr=err)
 reader=threading.Thread(target=read_video,daemon=True);reader.start()
 idx=-1
 prev=None
 try:
  while not done:
   with cond:
    cond.wait_for(lambda:done or (buf and buf[-1][0]>idx))
    if done:break
    idx,frame=buf[-1]
   if prev is None:
    prev=frame
    continue
   if not ImageChops.difference(frame,prev).getbbox():continue
   batch=[frame]
   if mode!='ocr':
    with cond:
     cond.wait_for(lambda:done or buf[-1][0]>idx)
     if done:break
     idx,frame=buf[-1]
     batch.append(frame)
   prev=frame
   text=recognize(batch)
   answers.append((idx,time.monotonic_ns(),text))
 finally:
  if not done:proc.terminate()
  proc.wait(timeout=6)
  reader.join(1)
  if mode=='ocr':engine.delete(engine.handle)
  stats()
