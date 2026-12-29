"""Inert native form, only inside tests/hypr/run.sh."""
import os
import sys

if not (os.environ.get("OPENSKY_PRIVATE_LAB") == "yes"
        and os.environ.get("HOME") == "/sandbox"
        and os.environ.get("XDG_RUNTIME_DIR") == "/run/w"
        and os.environ.get("DBUS_SESSION_BUS_ADDRESS", "").startswith("unix:path=/tmp/")
        and os.path.isfile("/check/inner.sh")
        and not os.path.exists("/home") and not os.path.exists("/run/user")):
    sys.exit("Expected private compositor and bus")

import gi
gtk4 = os.getenv("OPENSKY_NATIVE_GTK") == "4"
gi.require_version("Gtk", "4.0" if gtk4 else "3.0")
from gi.repository import GLib, Gtk

GLib.set_prgname("opensky-native-fixture")
win = Gtk.Window(title="Private target")
win.set_decorated(False)
win.set_resizable(False)
win.set_default_size(640, 400)
form = Gtk.Fixed()
if gtk4:
    loop = GLib.MainLoop()
    win.connect("close-request", lambda _: loop.quit())
    win.set_child(form)
else:
    win.connect("destroy", Gtk.main_quit)
    win.add(form)
button = Gtk.Button(label="Preferences")
check = Gtk.CheckButton(label="Spelling")
entry = Gtk.Entry()
if gtk4:
    entry.update_property([Gtk.AccessibleProperty.LABEL], ["Title"])
else:
    entry.get_accessible().set_name("Title")
entry.set_placeholder_text("Title")
for index, control in enumerate((button, check, entry)):
    control.set_size_request(260, 48)
    form.put(control, 90, 60 + index * 90)
button.connect("clicked", lambda _: print("Preferences", flush=True))
check.connect("toggled", lambda w: print("Spelling", int(w.get_active()), flush=True))
def edited(field):
    value = field.get_text()
    if not "Fixture".startswith(value):
        print("Unexpected edit", flush=True)
    elif value == "Fixture":
        print("Typed", flush=True)
entry.connect("changed", edited)
entry.connect("activate", lambda _: print("Unexpected submit", flush=True))
if gtk4:
    win.present()
else:
    win.show_all()
print("Ready", flush=True)
if gtk4:
    loop.run()
else:
    Gtk.main()
