"""Gives Opensky's own windows the keyboard when the desktop says that they have it.

Under XWayland the bar can be the active window while no X window at all has the
keyboard: after it was hidden with the keyboard in it, every second opening ended
like that. Then each letter is lost, and a click on the bar changes nothing.

keyboard.py PID: waits for changes of the active window, without any work in
between. Only a window of PID is ever given the keyboard, only when it's the active
one and nothing else has it. Ends with its caller (standard input closes).
"""
import ctypes as C
import select
import sys
import time

ID = C.c_ulong
NOBODY = (0, 1)  # None, and "whatever is under the pointer"


def due(active, focus, pid, ours):
    return bool(active) and focus in NOBODY and pid == ours


class Display:
    def __init__(self):
        x = self.x = C.CDLL("libX11.so.6")
        x.XOpenDisplay.restype = C.c_void_p
        x.XOpenDisplay.argtypes = [C.c_char_p]
        x.XDefaultRootWindow.restype = ID
        x.XInternAtom.restype = ID
        x.XInternAtom.argtypes = [C.c_void_p, C.c_char_p, C.c_int]
        x.XGetInputFocus.argtypes = [C.c_void_p, C.POINTER(ID), C.POINTER(C.c_int)]
        x.XSetInputFocus.argtypes = [C.c_void_p, ID, C.c_int, ID]
        x.XSelectInput.argtypes = [C.c_void_p, ID, C.c_long]
        x.XNextEvent.argtypes = [C.c_void_p, C.c_void_p]
        x.XSync.argtypes = [C.c_void_p, C.c_int]
        x.XFree.argtypes = [C.c_void_p]
        x.XGetWindowProperty.argtypes = [C.c_void_p, ID, ID, C.c_long, C.c_long, C.c_int, ID,
                                         C.POINTER(ID), C.POINTER(C.c_int), C.POINTER(ID), C.POINTER(ID), C.POINTER(C.POINTER(ID))]
        for f in (x.XDefaultRootWindow, x.XPending, x.XConnectionNumber):
            f.argtypes = [C.c_void_p]
        # A window can go at any moment. That is no reason to end.
        self.ignore = C.CFUNCTYPE(C.c_int, C.c_void_p, C.c_void_p)(lambda *_: 0)
        x.XSetErrorHandler(self.ignore)
        self.d = x.XOpenDisplay(None)
        if not self.d:
            raise SystemExit(0)
        self.root = x.XDefaultRootWindow(self.d)
        self.active, self.pid = (x.XInternAtom(self.d, n, 0) for n in (b"_NET_ACTIVE_WINDOW", b"_NET_WM_PID"))
        x.XSelectInput(self.d, self.root, 1 << 22 | 1 << 21)  # The active window, and the keyboard

    def number(self, window, name):
        kind, form, count, left, data = ID(), C.c_int(), ID(), ID(), C.POINTER(ID)()
        if self.x.XGetWindowProperty(self.d, window, name, 0, 1, 0, 0, C.byref(kind), C.byref(form), C.byref(count), C.byref(left), C.byref(data)) or not data:
            return 0
        value = data[0] if count.value and form.value == 32 else 0
        self.x.XFree(data)
        return value

    def look(self, ours):
        window = self.number(self.root, self.active)
        focus, back = ID(), C.c_int()
        self.x.XGetInputFocus(self.d, C.byref(focus), C.byref(back))
        if due(window, focus.value, window and self.number(window, self.pid), ours):
            self.x.XSetInputFocus(self.d, window, 1, 0)
            self.x.XSync(self.d, 0)

    def drain(self):
        event, any_ = C.create_string_buffer(256), False
        while self.x.XPending(self.d):
            self.x.XNextEvent(self.d, event)
            any_ = True
        return any_


def main():
    ours = int(sys.argv[1])
    desk = Display()
    x = desk.x.XConnectionNumber(desk.d)
    # The window may not be on the screen yet when it becomes the active one, so a few looks follow.
    looks, news = [], True
    while True:
        # Asking can bring news along as well.
        if desk.drain() or news:
            now, news = time.monotonic(), False
            looks = [now + s for s in (0, 0.01, 0.03, 0.08, 0.2, 0.5)]
        wait = max(0, looks[0] - time.monotonic()) if looks else None
        ready = select.select([x, sys.stdin], [], [], wait)[0]
        if sys.stdin in ready and not sys.stdin.buffer.read1(64):
            return
        while looks and looks[0] <= time.monotonic():
            looks.pop(0)
            desk.look(ours)


if __name__ == "__main__":
    main()
