"""Draw one inert button and display the keys delivered to this private test surface."""
import sys,os
if os.environ.get('OPENSKY_PRIVATE_LAB')!='yes' or not os.path.isdir('/opt/opensky/local/tests'):
    sys.exit('Private compositor required.')
import gi
gi.require_version('Gtk','3.0')
from gi.repository import Gtk, Gdk
w=Gtk.Window(title='Local Test Target')
w.set_decorated(False)
w.set_resizable(False)
w.set_default_size(640,400)
hits=0
text=''
updates=['Save','Saved','Open','Done','Copy','Undo','Close'] if os.getenv('OPENSKY_TEST_UPDATES') == '1' else []
def draw(widget,ctx):
    ctx.set_source_rgb(.10,.14,.21)
    ctx.paint()
    ctx.set_source_rgb(.16,.26,.45) if not hits else ctx.set_source_rgb(.08,.40,.32)
    ctx.rectangle(100,80,240,96)
    ctx.fill()
    ctx.set_source_rgb(.98,.98,.98)
    ctx.select_font_face('sans-serif')
    ctx.set_font_size(34)
    ctx.move_to(181,138)
    ctx.show_text(updates[hits] if updates else ('Save' if not hits else 'Saved'))
    ctx.move_to(64,285)
    ctx.show_text('Keys '+text)
def click(widget,e):
    global hits
    if 100<=e.x<340 and 80<=e.y<176 and e.button==1:hits+=1
    print('Click',int(e.x),int(e.y),hits,flush=True)
    widget.queue_draw()
    return True
def key(widget,e):
    global text
    code=Gdk.keyval_to_unicode(e.keyval)
    if Gdk.keyval_name(e.keyval)=='Tab':text+='[Tab]'
    elif code>=32:text+=chr(code)
    print('Key',text,flush=True)
    widget.queue_draw()
    return True
w.add_events(Gdk.EventMask.BUTTON_PRESS_MASK|Gdk.EventMask.KEY_PRESS_MASK)
w.connect('button-press-event',click)
w.connect('key-press-event',key)
w.connect_after('draw',draw)
w.connect('destroy',Gtk.main_quit)
if os.getenv('OPENSKY_TEST_UPDATES') == '1':
    import signal
    from gi.repository import GLib
    def change():
        global hits
        hits = (hits+1)%len(updates)
        w.queue_draw()
        return True
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGUSR1, change)
w.show_all()
print('Ready',flush=True)
Gtk.main()
