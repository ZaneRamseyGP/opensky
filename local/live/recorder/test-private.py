"""Compare only disposable frames inside tests/hypr/run.sh."""
import json
import os
from pathlib import Path
import select
import subprocess as sp
import sys
import time

if (os.getenv('XDG_RUNTIME_DIR') != '/run/w' or os.getenv('HOME') != '/sandbox'
        or any(Path(x).exists() for x in ('/run/user','/dev/input','/home'))
        or not os.getenv('HYPRLAND_INSTANCE_SIGNATURE') or not Path('/check/target.py').exists()):
    sys.exit('Use tests/hypr/run.sh python -B live/recorder/test-private.py')


def ctl(name):
    return json.loads(sp.check_output(['hyprctl','-j',name]))


def frame(binary, region):
    width, height = 776,104
    reader, writer = os.pipe()
    cmd = [binary,'--no-dmabuf','-D','-g',region,'-F',f'scale={width}:{height}:flags=fast_bilinear',
           '-c','rawvideo','-m','rawvideo','-x','rgb24','-f',f'pipe:{writer}']
    proc = sp.Popen(cmd,pass_fds=(writer,),stdout=sp.DEVNULL,stderr=sp.PIPE)
    os.close(writer)
    try:
        pixels=bytearray()
        while len(pixels)<width*height*3:
            if not select.select([reader],[],[],3)[0]:
                raise TimeoutError('No frame')
            chunk=os.read(reader,width*height*3-len(pixels))
            if not chunk:
                raise RuntimeError(proc.stderr.read().decode())
            pixels.extend(chunk)
    finally:
        proc.kill()
        _,msg=proc.communicate(timeout=2)
        os.close(reader)
    assert ('selected region '+region).encode() in msg.splitlines(),msg
    return pixels


assert [m['name'] for m in ctl('monitors')]==['WAYLAND-1']
assert not ctl('clients')
ui=sp.Popen(['/usr/bin/python','-B','/check/target.py'])
try:
    time.sleep(1)
    rows=ctl('clients')
    assert len(rows)==1 and rows[0]['pid']==ui.pid,rows
    x,y=rows[0]['at']
    region=f'{x+14},{y+30} 388x52'
    results=[]
    for dx,dy in [(440,240),(155,53)]:
        assert ctl('clients')[0]['pid']==ui.pid
        sp.run(['live/pointer/move',str(x+dx),str(y+dy)],check=True)
        time.sleep(.3)
        assert ctl('cursorpos')==dict(x=x+dx,y=y+dy)
        results.append([frame(b,region) for b in ('/usr/bin/wf-recorder','live/recorder/wf-recorder')])
    stock, local = [sum(a!=b for a,b in zip(before,after)) for before,after in zip(*results)]
    print('Changed RGB bytes after moving pointer onto text:',stock,'stock,',local,'local')
    assert results[0][0]==results[0][1] and stock>0 and local==0
finally:
    ui.terminate()
    ui.wait(timeout=2)
