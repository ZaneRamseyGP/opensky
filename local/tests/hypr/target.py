"""An inert visual target used only in the private compositor."""
import os
import sys
from pathlib import Path
if (os.getenv('XDG_RUNTIME_DIR') != '/run/w' or os.getenv('HOME') != '/sandbox'
        or not os.getenv('HYPRLAND_INSTANCE_SIGNATURE') or Path('/run/user').exists()):
    sys.exit('Use tests/hypr/run.sh')
os.environ['GDK_BACKEND']='wayland'
import gi
gi.require_version('Gtk','3.0')
from gi.repository import Gtk, Gdk
win=Gtk.Window(title='Private target')
win.set_decorated(False)
win.set_default_size(540,320)
win.set_resizable(False)
win.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
def draw(window,c):
    c.set_source_rgb(.1,.13,.16)
    c.paint()
    c.set_source_rgb(1,1,1)
    c.select_font_face('monospace')
    c.set_font_size(24)
    c.move_to(32,66)
    c.show_text('Status: Passed 24')
    c.set_source_rgb(.15,.43,.90)
    c.rectangle(32,120,180,54)
    c.fill()
    c.set_source_rgb(1,1,1)
    c.move_to(76,155)
    c.show_text('Details')
    return True
def click(window,e):
    if e.type==Gdk.EventType.BUTTON_PRESS:
        print('target received',round(e.x),round(e.y),flush=True)
    return True
win.connect_after('draw',draw)
win.connect('button-press-event',click)
win.connect('destroy',Gtk.main_quit)
win.show_all()
Gtk.main()
