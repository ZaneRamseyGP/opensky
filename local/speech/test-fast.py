#!/usr/bin/python -B
"""Offline loopback test. Launch only a throwaway CPU server on an ephemeral port."""
import http.client, json, os, pathlib, socket, statistics, subprocess, time
root = pathlib.Path(__file__).resolve().parent
with socket.socket() as s:
    s.bind(("127.0.0.1",0))
    port = s.getsockname()[1]
def request(method, path, audio=b"", language="en", extra=None):
    conn=http.client.HTTPConnection('127.0.0.1',port, timeout=10)
    body = (b'--testbound\r\nContent-Disposition: form-data; name="file"; filename="clip.wav"\r\nContent-Type: audio/wav\r\n\r\n'+audio+
            b'\r\n--testbound\r\nContent-Disposition: form-data; name="language"\r\n\r\n'+language.encode()+b'\r\n--testbound--\r\n')
    try:
        conn.request(method,path,body if method=="POST" else None,{"Content-Type":"multipart/form-data; boundary=testbound",**(extra or {})})
        r=conn.getresponse()
        return r.status,json.loads(r.read())
    finally:
        conn.close()
proc=subprocess.Popen([root/'serve'],env={**os.environ,"OPENSKY_WHISPER_PORT":str(port)},stderr=subprocess.DEVNULL)
try:
    for _ in range(100):
        try:
            assert request("GET","/health")== (200,{"status":"ok"})
            break
        except ConnectionRefusedError:
            assert proc.poll() is None
            time.sleep(.05)
    else:
        raise AssertionError("server unavailable")
    infer=lambda *a,**kw:request("POST","/inference",*a,**kw)
    assert infer(b"bad")[0]==400
    assert infer(b"bad","fr")[0]==422
    assert request("GET","/health",extra={"Origin":"https://example.org"})[0]==403
    assert request("GET","/health",extra={"Host":"example.org"})[0]==403
    assert request("GET","/other")[0]==404
    samples=root.parent/'benchmarks/speech-test'
    cases={samples/'status.wav':'status line', samples/'color.wav':'color',samples/'change.wav':'changes',
           samples/'locate.wav':'coordinates',pathlib.Path('/usr/share/sounds/alsa/Front_Center.wav'):'center'}
    elapsed=[]
    for wav,expected in cases.items():
        audio=wav.read_bytes()
        times=[]
        for n in range(5):
            t=time.perf_counter()
            code,data=infer(audio,"en" if n else "auto")
            times.append(round(1000*(time.perf_counter()-t)))
            assert code==200 and expected in data['text'].lower() and len(data['text'])<150, data
        print(wav.name, times,data['text'],flush=True)
        elapsed.extend(times)
    print("HTTP ms p50/p95/max",statistics.median(elapsed),sorted(elapsed)[-2],max(elapsed))
finally:
    proc.terminate()
    proc.wait(5)
