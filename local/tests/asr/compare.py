"""Evaluate live microphone segmentation on generated synthetic prompts only."""
from pathlib import Path
import ctypes as ct,sys,os,subprocess,base64,time,statistics,json,re
root=Path(__file__).resolve().parent
os.environ.update(OMP_NUM_THREADS='1',OPENBLAS_NUM_THREADS='1')
threads=int(os.environ.get('ASR_THREADS',4))
def engine(kind):
    if kind.startswith('parakeet'):
        import sherpa_onnx as s
        import numpy as np
        model=root/'models'/('sherpa-onnx-nemo-parakeet-tdt-0.6b-'+kind.split('-')[1]+'-int8')
        rec=s.OfflineRecognizer.from_transducer(**{k:str(model/(k+'.int8.onnx')) for k in ('encoder','decoder','joiner')},tokens=str(model/'tokens.txt'),model_type='nemo_transducer',num_threads=threads)
        def transcribe(pcm):
            stream=rec.create_stream()
            stream.accept_waveform(16000,np.frombuffer(pcm,dtype='<i2').astype(np.float32)/32768)
            rec.decode_stream(stream)
            return stream.result.text.strip()
        return transcribe
    model=Path.home()/'.local/share/voxtype/models/ggml-base.en.bin' if kind=='base.en' else root/'models'/('ggml-'+kind+'.bin')
    lib=ct.CDLL(str(root.parent.parent/'speech/libspeech.so'))
    lib.load_model.argtypes=[ct.c_char_p]
    lib.load_model.restype=ct.c_bool
    lib.recognize_samples.argtypes=[ct.c_char_p,ct.c_int,ct.c_int,ct.c_int]
    lib.recognize_samples.restype=ct.c_char_p
    assert lib.load_model(bytes(model))
    def transcribe(pcm):
        n=len(pcm)//2
        window=min(1500,max(256,((n+319)//320+95)//32*32))
        return lib.recognize_samples(pcm,n,threads,window).decode().strip()
    return transcribe
def norm(t):return ' '.join(re.findall(r'[a-z0-9]+',t.lower()))
if __name__=='__main__':
    kind=sys.argv[1]
    decoder=engine(kind)
    data=[]
    for line in sys.stdin:
        item=json.loads(line)
        audio=base64.b64decode(item.pop('pcm'))
        t=time.monotonic()
        result=decoder(audio)
        ms=round((time.monotonic()-t)*1000)
        item.update(actual=result,correct=norm(item['text'])==norm(result),ms=ms)
        data.append(item)
        print(json.dumps(item),flush=True)
        if len(data)==int(os.getenv('ASR_LIMIT',0)):break
    print(kind,sum(i['correct'] for i in data),'/',len(data),'median',statistics.median(i['ms'] for i in data),file=sys.stderr)
