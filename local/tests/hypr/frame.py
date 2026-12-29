"""An opaque static reference surface for private capture comparisons."""
import os
from pathlib import Path
import gi
import cairo

assert os.getenv('HOME')=='/sandbox' and os.getenv('XDG_RUNTIME_DIR')=='/run/w'
assert not Path('/home').exists() and not Path('/dev/input').exists()
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk
w=Gtk.Window(title='Static reference')
w.set_decorated(False)
def draw(_,ctx):
    width,height=w.get_allocated_width(),w.get_allocated_height()
    gradient=cairo.LinearGradient(0,0,width,height)
    gradient.add_color_stop_rgb(0,.10,.18,.23)
    gradient.add_color_stop_rgb(1,.43,.57,.75)
    ctx.set_source(gradient)
    ctx.paint()
    for i,rgb in enumerate(((1,0,0),(0,1,0),(0,0,1),(.83,.94,.67),(1,1,1),(0,0,0))):
        ctx.set_source_rgb(*rgb)
        ctx.rectangle(20+i*151,100,150,90)
        ctx.fill()
    ctx.set_source_rgb(.98,.96,.97)
    ctx.select_font_face('sans-serif')
    for i in range(19):
        ctx.move_to(91,249+i*44)
        ctx.set_font_size(12+i)
        ctx.show_text('Check the current display before approving. %02d'%i)
    return True
w.connect('draw',draw)
w.fullscreen()
w.show_all()
Gtk.main()
