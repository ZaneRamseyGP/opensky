#!/usr/bin/env python3
"""Invoke via ./test.sh. All captures use only the generated private display."""
import os,sys,time,json,subprocess as sp,threading,re,io,base64
from pathlib import Path

def guard():
    runtime=os.environ['XDG_RUNTIME_DIR']
    assert re.fullmatch('/tmp/opensky-test.\\w{8}',runtime)
    assert os.environ['SWAYSOCK'].startswith(runtime+'/sway-ipc.')
    assert (Path(runtime)/os.environ['WAYLAND_DISPLAY']).is_socket()
    assert 'WAYLAND_SOCKET' not in os.environ
    rows=json.loads(sp.check_output(['swaymsg','-rt','get_outputs']))
    assert [r['name'] for r in rows]==['HEADLESS-1']
guard()
if 'draw' in sys.argv:
    import gi
    gi.require_version('Gtk','3.0')
    from gi.repository import Gtk,GLib
    win=Gtk.Window()
    win.fullscreen()
    state='Starting'
    def draw(w,c):
        c.set_source_rgb(1,0,1);c.paint()
        c.set_source_rgb(.08,.10,.12);c.rectangle(20,40,480,48);c.fill()
        c.set_source_rgb(.94,.95,.97);c.select_font_face('monospace');c.set_font_size(26)
        c.move_to(36,74);c.show_text('Status: '+state)
        c.set_source_rgb(*(dict(Starting=(0,0,1),Failed=(1,0,0),Passed=(0,1,0))[state.split()[0]]))
        c.rectangle(24,120,480,240);c.fill()
        c.set_source_rgb(1,1,1);c.rectangle(40,380,340,110);c.fill()
        c.set_source_rgb(0,0,0)
        c.move_to(55,420);c.show_text('Build report')
        c.move_to(55,465);c.show_text('Status: '+state)
        c.set_source_rgb(.9,.9,.9);c.rectangle(520,30,300,200);c.fill()
        c.set_source_rgb(.1,.8,.1)
        if 'Failed' not in state:
            c.rectangle(550 if state=='Starting' else 650,60,60,60);c.fill()
    def change(*args):
        global state
        s=sys.stdin.readline()
        if not s: Gtk.main_quit();return False
        state=s.strip()
        win.queue_draw()
        return True
    GLib.io_add_watch(sys.stdin,GLib.IO_IN|GLib.IO_HUP,change)
    win.connect_after('draw',draw)
    win.show_all()
    Gtk.main()
    sys.exit(0)

import av
import numpy as np
def test(scale):
    sp.run(['swaymsg','output','HEADLESS-1','scale',str(scale)],check=True,stdout=sp.DEVNULL)
    ui=sp.Popen(['/usr/bin/python3','-B',__file__,'draw'],stdin=sp.PIPE,text=True)
    time.sleep(.4)
    procs=[]
    results=[]
    def messages(p,mode):
        for line in p.stdout:
            item=json.loads(line)
            if item['type']=='video':
                with av.open(io.BytesIO(base64.b64decode(item['data']))) as clip:
                    frames=[f.to_ndarray(format='rgb24') for f in clip.decode(video=0)]
                assert len(frames) in (2,4) and item['fps']==2
                assert item['sample_times_ms']==sorted(item['sample_times_ms'])
                assert 0<=item['elapsed_ms']<=500
                text=''.join('RGB'[int(np.argmax(f.mean(axis=(0,1))))] for f in frames)
                assert all(f.mean(axis=(0,1)).max()>240 for f in frames)
            elif item['type']=='track':text=str(item['box'])
            else:text=item.get('text',item['type'])
            print(scale,mode,round(time.monotonic()-t,3),text,flush=True)
            results.append((mode,text))
    t=time.monotonic()
    try:
        for mode,region in [('text','20,40 480x48'),('guide','24,120 480x240'),('multi','40,380 340x110'),('track','520,30 300x200')]:
            extra=['--target','550,60 60x60'] if mode=='track' else []
            p=sp.Popen([sys.executable,'-B','capture.py','--mode','text' if mode=='multi' else mode,'--region',region]+extra,stdin=sp.PIPE,stdout=sp.PIPE,text=True)
            procs.append(p)
            threading.Thread(target=messages,args=(p,mode),daemon=True).start()
        time.sleep(1.1)
        for text,delay in [('Failed 3',.15),('Passed 12',.9),('Failed 2',.08),('Passed 24',.85)]:
            ui.stdin.write(text+'\n');ui.stdin.flush()
            time.sleep(delay)
        for p in procs:
            p.stdin.write('refresh\n');p.stdin.flush()
        time.sleep(.45)
        for i,p in enumerate(procs):
            child=Path(f'/proc/{p.pid}/task/{p.pid}/children').read_text().split()
            start=time.monotonic()
            if i:p.terminate()
            else:p.stdin.close()
            assert p.wait(timeout=.8)==0
            assert all(not Path('/proc/'+c).exists() for c in child)
            print('stop ms',round((time.monotonic()-start)*1000))
    finally:
        for p in procs:
            if p.poll() is None:p.terminate();p.wait(timeout=1)
        ui.stdin.close()
        ui.wait(timeout=2)
    assert sum('Passed 24' in s for m,s in results if m=='text')>=2
    assert any('Failed 3' in s for m,s in results if m=='text')
    assert any('RG' in s for m,s in results if m=='guide')
    assert ('guide','GG') in results
    assert any('Build report' in s and 'Passed 24' in s for m,s in results if m=='multi')
    for expected in ['[550, 60, 60, 60]','None','[650, 60, 60, 60]']:
        assert ('track',expected) in results,results
def rejected():
    for region, extra in [('bad', []), ('-100,20 300x120', []), ('1279,0 40x40', []),
                          ('20,40 480x48', ['--target', '21,40 480x48'])]:
        args=[sys.executable,'-B','capture.py','--region',region,'--mode','track' if extra else 'guide',*extra]
        p=sp.Popen(args,stdout=sp.PIPE,stdin=sp.PIPE,text=True)
        try:
            assert p.wait(timeout=2)==1
            assert json.loads(p.stdout.read())['type']=='error'
        finally:
            if p.poll() is None:p.terminate();p.wait(timeout=1)
    print('Out-of-bounds regions and targets rejected')

rejected()
for scale in [1,1.5]:test(scale)
