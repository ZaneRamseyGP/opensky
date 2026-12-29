"""Private test PTY. Input bytes are data only. Never evaluate or echo them."""
import os
from pathlib import Path
import tty

if (os.environ.get("XDG_RUNTIME_DIR") != "/run/w" or os.environ.get("HOME") != "/sandbox"
        or Path("/home").exists() or Path("/dev/input").exists()
        or not os.isatty(0) or not os.isatty(1)):
    raise SystemExit("Private terminal required")

tty.setraw(0)
seen = bytearray()
with open("/tmp/terminal-input","xb",buffering=0) as output:
    os.write(1,b"\x1b[?25l\x1b[2J\x1b[HBuild passed 47")
    while data := os.read(0,128):
        output.write(data)
        seen.extend(data)
        if seen == b"hello":
            os.write(1,b"\x1b[HBuild passed 48")
        if seen == b"hello\t":
            os.write(1,b"\x1b[HBuild passed 49")

