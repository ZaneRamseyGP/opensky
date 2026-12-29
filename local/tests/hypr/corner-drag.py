"""One fixed launcher drag on the disposable 2x test compositor only."""
import json
import os
import re
import socket
import struct
import subprocess
import time

if not (os.environ.get("OPENSKY_PRIVATE_LAB") == "yes"
        and os.environ.get("XDG_RUNTIME_DIR") == "/run/w"
        and os.environ.get("HOME") == "/sandbox"
        and os.path.isfile("/check/inner.sh")
        and not any(os.path.exists(p) for p in ("/home", "/dev/input", "/run/user"))
        and re.fullmatch(r"wayland-\d+", os.environ["WAYLAND_DISPLAY"])
        and os.environ["WAYLAND_DISPLAY"] != "wayland-8"):
    raise SystemExit("Private compositor required")


def query(name):
    return json.loads(subprocess.check_output(["/usr/bin/hyprctl", "-j", name]))


monitor, = query("monitors")
if (monitor["name"], monitor["width"], monitor["height"], monitor["scale"]) != ("WAYLAND-1", 3456, 2234, 2):
    raise SystemExit("Unexpected lab display")
if not any(w["pid"] == os.getppid() and w["title"] == "Opensky" and w["mapped"]
           and w["size"] == [36, 36] and w["at"] == [846, 40] for w in query("clients")):
    raise SystemExit("Expected the centered launcher")

# One Wayland connection for the entire gesture. No runtime compiler needed.
sock = socket.socket(socket.AF_UNIX)
sock.settimeout(2)
sock.connect("/run/w/" + os.environ["WAYLAND_DISPLAY"])


def words(*args):
    return struct.pack("=" + "I" * len(args), *args)


def send(obj, op, data=b""):
    sock.sendall(words(obj, ((8 + len(data)) << 16) | op) + data)


def read(n):
    data = sock.recv(n, socket.MSG_WAITALL)
    if len(data) != n:
        raise EOFError("Wayland disconnected")
    return data


def sync(callback):
    send(1, 0, words(callback))
    while True:
        obj, header = struct.unpack("=II", read(8))
        data = read((header >> 16) - 8)
        op = header & 65535
        if obj == 1 and op == 0:
            raise RuntimeError(data)
        if obj == callback:
            return
        if obj == 2 and op == 0:
            name, length = struct.unpack_from("=II", data)
            globals_[data[8:7+length]] = name


def bind(interface, obj):
    name = interface + b"\0"
    send(2, 0, words(globals_[interface], len(name)) + name.ljust((len(name)+3)&~3, b"\0") + words(1, obj))


def event(op, *args):
    send(6, op, words(int(time.monotonic()*1000) & 0xffffffff, *args))
    send(6, 4)  # frame
    time.sleep(0.055)


globals_ = {}
send(1, 1, words(2))  # get_registry
sync(3)
bind(b"zwlr_virtual_pointer_manager_v1", 4)
bind(b"wl_seat", 5)
send(4, 0, words(5, 6))
sync(7)
event(1, 1729, 117, 3456, 2234)
if query("cursorpos") != {"x": 864, "y": 58}:
    raise SystemExit("Pointer missed launcher")
event(2, 0x110, 1)
try:
    for i in range(1, 17):
        event(1, 1729 - i*24, 117 + i*12, 3456, 2234)
finally:
    event(2, 0x110, 0)
    sync(8)
    sock.close()
