"""Private, single-grant Chrome reader. The pipe carries no page or voice data."""
import os
import select
import sys
import time

# Launched with -I. Only the installed component beside this file is trusted.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scroll_component as page


def take(seconds):
    if not 0 < seconds <= 12 or not select.select([0], [], [], seconds)[0]:
        return b""
    value = os.read(0, 2)
    return value if len(value) == 1 else b""


def send(value):
    if os.write(1, value) != 1:
        raise BrokenPipeError()


def main():
    if len(sys.argv) != 6 or os.isatty(0) or os.isatty(1):
        return
    deadline = time.monotonic() + 12
    pid, *rect = map(int, sys.argv[1:])
    expected = os.environ.pop("OPENSKY_REVIEWED_PAGE", "")
    if len(expected) != 64 or not page.bind(pid, rect, expected=expected):
        return
    send(b"R")
    while True:
        cmd = take(deadline - time.monotonic())
        if cmd == b"?" and page.valid():
            send(b"Y")
            continue
        hint = {b"d": "down", b"u": "up"}.get(cmd)
        if hint and page.prepare(hint):
            send(b"y")
            continue
        direction = {b"D": "down", b"U": "up"}.get(cmd)
        if not direction:
            return

        def confirm():
            send(b"G")
            return take(.023) == b"+" and time.monotonic() < deadline

        result = page.scroll(direction, can_commit=confirm)
        if result != "changed":
            send(b"!" if result == "unverified" else b"-")
            return
        send(b"M")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError):
        pass
    finally:
        page.close()
