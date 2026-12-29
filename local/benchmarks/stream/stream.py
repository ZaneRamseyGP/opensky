"""Record only the synthetic Sway output created by ../../headless-test.sh."""
import argparse, json, os, random, re, signal, stat, subprocess as sp, sys, threading, time
from pathlib import Path

W,H=1280,800
N=W*H*3
clock=time.monotonic_ns
here=Path(__file__).resolve().parent
runtime=Path(os.environ.get('XDG_RUNTIME_DIR',''))
display=os.environ.get('WAYLAND_DISPLAY','')
if not (re.fullmatch(r'/tmp/opensky-test\.\w{8}',str(runtime))
        and os.environ.get('SWAYSOCK','').startswith(str(runtime)+'/sway-ipc.')
        and re.fullmatch(r'wayland-\d+',display) and (runtime/display).is_socket()
        and 'WAYLAND_SOCKET' not in os.environ and os.getenv('GDK_BACKEND')=='wayland'):
    sys.exit('Use run.sh in a new private session')
outputs=json.loads(sp.check_output(['swaymsg','-t','get_outputs','-r']))
if len(outputs)!=1 or outputs[0]['name']!='HEADLESS-1' or not outputs[0]['active'] or [outputs[0]['rect'][k] for k in ('width','height')]!=[W,H]:
    sys.exit('Expected only the 1280x800 HEADLESS-1 output')

import gi
gi.require_version('Gtk','3.0')
from gi.repository import Gtk, Gdk, GLib, GLibUnix

p=argparse.ArgumentParser()
p.add_argument('events',type=Path)
p.add_argument('--cycles',type=int,default=1)
p.add_argument('--target',action='store_true')
p.add_argument('--grid',action='store_true',help='Use a 16x16 board with one bright blue square')
p.add_argument('--clicks',type=Path)
p.add_argument('--attempts', action='store_true', help='Advance after every target click, including misses')
p.add_argument('--seconds', type=float, help='End successfully this many seconds after first draw')
p.add_argument('--seed',type=int,default=42)
p.add_argument('--timeout',type=int,default=120)
a=p.parse_args()
if a.cycles<1 or a.target!=bool(a.clicks): p.error('Use --target with --clicks FIFO and positive cycles')
if a.seconds is not None and not (0 < a.seconds <= 86400): p.error('Use 0 < seconds <= 86400')
if a.attempts and not a.target:p.error('--attempts requires --target')
if a.grid and not a.target:p.error('--grid requires --target')
GRID_BLUE=bytes((54,150,252))
rng=random.Random(a.seed)
log=open(a.events,'x',buffering=1)
lock=threading.Lock()
def emit(kind,**kw):
    with lock:
        log.write(json.dumps(dict(type=kind,t_ns=kw.pop("received_ns",clock()),**kw),separators=(',',':'))+'\n')

states=[('Starting',650),('Passed 12',700),('Failed 3',150),('Passed 54',500),
        ('Failed 7',80),('Passed 81',600),('Failed 2',40),('Passed 24',650)]
targets=[]
current=0
pending=True
finished=False
started=False
status=1
def stop(code=0):
    global status
    status=code
    Gtk.main_quit()
    return False

def advance():
    global pending
    if not finished:
        pending=True
        win.queue_draw()
    return False

def draw(win,c):
    global current,pending
    if (win.get_allocated_width(),win.get_allocated_height())!=(W,H): return False
    changed=pending and started
    if changed:
        current+=1
        pending=False
        if current==1 and a.seconds is not None:
            GLib.timeout_add(max(1,round(a.seconds*1000)),stop)
    if a.grid:
        c.set_source_rgb(0,0,0); c.paint()
        c.set_source_rgb(20/255,26/255,37/255)
        c.rectangle(240,0,800,800); c.fill()
        c.set_source_rgb(86/255,103/255,133/255)
        c.set_line_width(2)
        c.rectangle(240,0,800,800); c.clip()
        for k in range(17):
            c.move_to(240+k*50,0); c.line_to(240+k*50,800)
            c.move_to(240,k*50); c.line_to(1040,k*50)
        c.stroke()
        if not current:return False
        if changed:
            while True:
                x,y=265+50*rng.randrange(16),25+50*rng.randrange(16)
                if not targets or (x,y)!=targets[-1]:break
            targets.append((x,y))
        x,y=targets[-1]
        c.set_source_rgb(*(v/255 for v in GRID_BLUE))
        c.rectangle(x-25,y-25,50,50); c.fill()
        if changed:
            emit('change',id=current,x=x,y=y,row=y//50,col=(x-240)//50,
                 text='blue square',duration_ms=None)
    elif a.target:
        c.set_source_rgb(1,1,1); c.paint()
        if not current:return False
        if changed:
            while True:
                x,y=rng.randrange(60,W-60),rng.randrange(60,H-60)
                if not targets or (x-targets[-1][0])**2+(y-targets[-1][1])**2>150**2:break
            targets.append((x,y))
        x,y=targets[-1]
        c.set_source_rgb(0,0,1); c.arc(x,y,55,0,6.28318530718); c.fill()
        if changed:emit('change',id=current,x=x,y=y,text='blue target',duration_ms=None)
    elif current:
        text,delay=states[(current-1)%len(states)]
        c.set_source_rgb(.08,.10,.12); c.paint()
        c.select_font_face('monospace'); c.set_font_size(26)
        for i,line in enumerate(['$ make test','Running checks...', 'Status: '+text,'------------------------','build / linux-arm64']):
            c.set_source_rgb(*((.52,.91,.69) if i==0 else (.94,.95,.97)))
            c.move_to(72,110+48*i); c.show_text(line)
        # RGB marker stores the event ID separately from the terminal region.
        c.set_source_rgb(1,(current>>8)/255,(current%256)/255)
        c.rectangle(0,0,4,4); c.fill()
        if changed:
            emit('change',id=current,text=text,duration_ms=delay)
            GLib.timeout_add(delay,stop if current==len(states)*a.cycles else advance)
    return False

def click(win,e):
    global finished
    if not current or pending or finished or e.type!=Gdk.EventType.BUTTON_PRESS:return False
    x,y=targets[-1]
    if a.grid:
        hit=x-25<=e.x<x+25 and y-25<=e.y<y+25
    else:
        hit=(e.x-x)**2+(e.y-y)**2<=55**2
    emit('click',id=current,x=e.x,y=e.y,hit=hit)
    if hit or a.attempts:
        if current>=a.cycles:
            finished=True
            GLib.timeout_add(80,stop)
        else: advance()
    return True

def receive(fd,cond):
    buf.extend(os.read(fd,4096))
    while b'\n' in buf:
        line,_,rest=buf.partition(b'\n')
        buf[:]=rest
        if line==b'DONE':
            emit('finished',id=current)
            return stop()
        try:
            x,y=map(int,line.split())
            if not (0<=x<W and 0<=y<H):raise ValueError
        except ValueError:
            emit('invalid',id=current)
            continue
        emit('send',id=current,x=x,y=y)
        pointer.stdin.write(f'{x} {y}\n'.encode());pointer.stdin.flush()
    return True

def begin():
    global started
    started=True
    return advance()

def frames(reader):
    try:
        idx=0
        while True:
            raw=reader.read(N)
            if len(raw)!=N: raise EOFError('recorder stopped midstream')
            received=clock()
            if idx==0: GLib.idle_add(begin)
            if a.target:
                # Sample known centers. Stop on the newest visible target.
                ident=0
                for j in reversed(range(len(targets))):
                    x,y=targets[j]
                    pos=3*(y*W+(x if a.grid else x-30))
                    if raw[pos:pos+3]==(GRID_BLUE if a.grid else b'\x00\x00\xff'):
                        ident=j+1
                        break
            else:
                ident=int.from_bytes(raw[1:3],'big') if raw[0]==255 else 0
                if not 0<ident<=current:ident=0
            emit('frame',index=idx,id=ident,received_ns=received)
            view=memoryview(raw)
            while view:
                view=view[os.write(1,view):]
            idx+=1
    except (BrokenPipeError,EOFError,OSError) as ex:
        if not exiting:
            print(ex,file=sys.stderr)
            GLib.idle_add(stop,2)

win=Gtk.Window()
win.set_decorated(False)
win.fullscreen()
win.connect_after('draw',draw)
if a.target:
    win.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
    win.connect('button-press-event',click)
win.show_all()
win.get_window().set_cursor(Gdk.Cursor.new_for_display(win.get_display(),Gdk.CursorType.BLANK_CURSOR))
buf=bytearray()
pointer=rec=None
created=exiting=False
try:
    if a.target:
        proto=here.parents[1]/'wlrctl/build'
        binary=runtime/'pointer'
        sp.run(['cc','-O2','-I',proto,here/'pointer.c',proto/'wlr-virtual-pointer-unstable-v1-protocol.c','-lwayland-client','-o',binary],check=True)
        pointer=sp.Popen([binary],stdin=sp.PIPE,stdout=sp.PIPE)
        if pointer.stdout.readline()!=b'ready\n':raise RuntimeError('Virtual pointer failed')
        if not a.clicks.exists():
            os.mkfifo(a.clicks,0o600)
            created=True
        if not stat.S_ISFIFO(a.clicks.lstat().st_mode):raise ValueError('Expected a FIFO')
        fifo=os.open(a.clicks,os.O_RDWR|os.O_NONBLOCK|os.O_NOFOLLOW)
        GLib.io_add_watch(fifo,GLib.IO_IN,receive)
    r,w=os.pipe()
    rec=sp.Popen(['wf-recorder','--no-dmabuf','-D','-o','HEADLESS-1','-c','rawvideo','-m','rawvideo','-x','rgb24','-f',f'pipe:{w}'],pass_fds=[w],stdout=sys.stderr)
    os.close(w)
    thread=threading.Thread(target=frames,args=(os.fdopen(r,'rb'),),daemon=True)
    thread.start()
    GLib.timeout_add_seconds(a.timeout,stop,124)
    for sig in (signal.SIGINT,signal.SIGTERM): GLibUnix.signal_add(GLib.PRIORITY_DEFAULT,sig,stop,128+sig)
    Gtk.main()
finally:
    exiting=True
    for proc in (rec,pointer):
        if proc and proc.poll() is None:
            proc.terminate()
            try:proc.wait(timeout=.5)
            except sp.TimeoutExpired:proc.kill();proc.wait()
    if 'thread' in globals(): thread.join(timeout=.25)
    if created:a.clicks.unlink(missing_ok=True)
    emit('end',status=status)
sys.exit(status)
