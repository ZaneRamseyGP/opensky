"""Exercise the regular launcher in a throwaway, offline Hyprland only."""
import os,sys,time,subprocess as sp,json,urllib.request,ipaddress
from pathlib import Path
assert os.environ['HOME']=='/sandbox' and os.environ['XDG_RUNTIME_DIR']=='/run/w'
assert not any(Path(d).exists() for d in ['/dev/input','/home','/run/user','/dev/dri/card0'])
assert [a['ifname'] for a in json.loads(sp.check_output(['ip','-j','addr']))]==['lo']
def ctl(k):
    return json.loads(sp.check_output(['/usr/bin/hyprctl','-j',k]))
assert [(p['name'],p['scale']) for p in ctl('monitors')]==[('WAYLAND-1',2)]
assert ctl('clients')==[]
def windows():
    return {w['title']:w for w in ctl('clients') if w['mapped'] and not w['hidden']}
def active():
    return {p.parent.name:p.read_text().strip() for p in Path('/proc').glob('[0-9]*/comm') if p.is_file()}
def quiet():
    assert not set(active().values())&{'parec','wf-recorder','slurp'}
def ready(port):
    with urllib.request.urlopen(f'http://127.0.0.1:{port}/health',timeout=2) as r:
        return json.load(r)['status']=='ok'
def idle_vision_ready():
    try:return ready(8086)
    except (OSError,ValueError):return False
def run(*args):
    sp.run(['/tools/opensky',*args],timeout=12,check=True)
def wait(check,seconds=8):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        if check():return
        if p.poll() is not None:raise RuntimeError('premature launcher exit '+str(p.returncode))
        time.sleep(.07)
    raise RuntimeError('window state '+str(list(windows())))
run('--stop')
run('--quit')
p=sp.Popen(['/tools/opensky'])
try:
    wait(idle_vision_ready,12)
    assert 'llama-server' not in active().values()
    assert not windows()
    run('--quit')
    assert p.wait(timeout=10)==0
    assert not windows()
    assert 'llama-server' not in active().values()
    print('PASS cancelled while loading',flush=True)
finally:
    if p.poll() is None:p.terminate();p.wait(timeout=10)
now=time.monotonic()
p=sp.Popen(['/tools/opensky'])
try:
    wait(lambda: 'Opensky Live' in windows() and 'Opensky' in windows(),35)
    time.sleep(.5)
    current=windows()
    print('Launcher windows',[(k,w['at'],w['size']) for k,w in current.items()],'ready',round(time.monotonic()-now,2),'s',flush=True)
    assert current['Opensky Live']['size']==[436,515]
    assert current['Opensky Live']['at']==[1264,100]
    assert current['Opensky Live']['pid']==current['Opensky']['pid']
    assert all(ready(i) for i in [8086,8178])
    assert 'llama-server' not in active().values()
    assert any(b'vision_host.py' in cmd.read_bytes().split(b'\x00') for cmd in Path('/proc').glob('[0-9]*/cmdline') if cmd.is_file())
    if Path('/opt/opensky/local/speech/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8').exists():
        assert any(b'--parakeet' in cmd.read_bytes().split(b'\x00') for cmd in Path('/proc').glob('[0-9]*/cmdline') if cmd.is_file())
        print('PASS local Parakeet running',flush=True)
    quiet()
    run('--stop')
    wait(lambda:not windows())
    print('Stopped and hidden',flush=True)
    quiet()
    run()
    wait(lambda:'Opensky Live' in windows() and 'Opensky' in windows())
    assert windows()['Opensky Live']['pid']==current['Opensky Live']['pid']
    quiet()
    assert ready(8086) and 'llama-server' not in active().values()
    print('Same process reopened idle, no vision worker resident',flush=True)
    run('--quit')
    assert p.wait(timeout=10)==0
    time.sleep(.2)
    assert not windows()
    assert 'llama-server' not in active().values()
    quiet()
    for i in [8086,8178]:
        try:ready(i)
        except OSError:continue
        raise RuntimeError('port still open')
    print('PASS isolated launcher, health, stop, reopen and quit',flush=True)
finally:
    if p.poll() is None:p.terminate();p.wait(timeout=10)
