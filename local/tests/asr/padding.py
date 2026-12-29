from compare import *
kind=sys.argv[1]
decoder=engine(kind)
items=[json.loads(l) for l in sys.stdin]
for lead,tail in ((0,0),(0,200),(160,160),(320,320),(0,520),(200,0)):
    out=[]
    for i in items:
        audio=bytes(32*lead)+base64.b64decode(i['pcm'])+bytes(32*tail)
        start=time.monotonic()
        result=decoder(audio)
        ms=round((time.monotonic()-start)*1000)
        out.append(dict(text=i['text'],voice=i['voice'],actual=result,ms=ms,correct=norm(result)==norm(i['text'])))
    print(kind,'lead',lead,'tail',tail,'accuracy',sum(i['correct'] for i in out),len(out),'median',statistics.median(i['ms'] for i in out),'misses',[(i['voice'],i['text'],i['actual']) for i in out if not i['correct'] and i['text'].startswith(('Stop','Type hello','Cancel'))],flush=True)
    (root/f'{kind}-{lead}-{tail}.json').write_text(json.dumps(out,indent=2))
