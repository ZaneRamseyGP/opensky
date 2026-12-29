"""Check the production reader and a disposable GTK surface in the private display."""
import subprocess as sp
import json,sys,os,time,select
from pathlib import Path
if (os.getenv('XDG_RUNTIME_DIR') != '/run/w' or os.getenv('HOME') != '/sandbox'
        or Path('/run/user').exists() or Path('/dev/input').exists()
        or Path('/home').exists() or not os.getenv('HYPRLAND_INSTANCE_SIGNATURE')):
    sys.exit('Use tests/hypr/run.sh')
def ctl(name):
    return json.loads(sp.check_output(['hyprctl','-j',name]))
assert [m['name'] for m in ctl('monitors')]==['WAYLAND-1']
assert not ctl('clients')
ui=sp.Popen(['/usr/bin/python','-B','/check/target.py'],stdout=sp.PIPE,text=True)
try:
    time.sleep(.9)
    rows=ctl('clients')
    assert len(rows)==1 and rows[0]['pid']==ui.pid,rows
    x,y=rows[0]['at']
    print('target',x,y,rows[0]['size'],flush=True)
    proc=sp.Popen(['benchmarks/venv/bin/python','-B','live/capture.py','--mode=text',
                   f'--region={x+14},{y+30} 388x52'],stdin=sp.PIPE,stdout=sp.PIPE)
    try:
        for _ in range(2):
            assert select.select([proc.stdout],[],[],5)[0],'No capture output'
            event=json.loads(proc.stdout.readline())
            print(event,flush=True)
            if event['type']=='text':break
            assert event['type']=='ready'
        assert 'Passed 24' in event['text']
    finally:
        proc.stdin.close()
        proc.wait(timeout=2)
    for dx in (115,125):
        pos={'x':x+dx,'y':y+148}
        assert ctl('clients')[0]['pid']==ui.pid
        sp.run(['hyprctl','dispatch',f'hl.dsp.cursor.move({{ x = {x+dx}, y = {y+148} }})'],check=True)
        time.sleep(.15)
        assert ctl('cursorpos')==pos
        for step in ['1','-1']:
            sp.run(['wlrctl','pointer','move',step,'0'],check=True)
            time.sleep(.04)
        assert ctl('cursorpos')==pos
        sp.run(['wlrctl','pointer','click','left'],check=True)
        assert select.select([ui.stdout],[],[],.5)[0]
        message=ui.stdout.readline().strip()
        print(message,flush=True)
        assert message==f'target received {dx} 148'
finally:
    if ui.poll() is None:
        ui.terminate()
        ui.wait(timeout=2)
