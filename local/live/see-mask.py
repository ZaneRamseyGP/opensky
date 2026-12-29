"""Tells see-window.js where the password fields and the menus of a window are: the
fields to cover them, the menus because they can reach out of the window.

It only looks, and returns places and no words. It uses native-read.py for finding
a window and its parts.

First line in: the session's bus addresses. Then one JSON request a line:
  {"id":1,"windows":[{"address","pid","title","rect","front"}]}
"""
import importlib.util
import json
import os
import signal
import sys

spec = importlib.util.spec_from_file_location(
    "native_read", os.path.join(os.path.dirname(os.path.abspath(__file__)), "native-read.py"))
nr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nr)

class Reader(nr.Reader):
    # A window is read level by level, and an app that is drawing answers each
    # level only after its next frame. Most of it is the same as in the last read,
    # so those questions are asked again all at once. Every answer is a new one, and
    # each is used once: what is asked a second time in one read is asked again.
    LOOKS = {"GetRole", "GetState", "Get", "GetChildren", "GetExtents", "GetText", "GetItems", "GetRelationSet", "GetAttributes", "GetConnectionUnixProcessID"}
    prior, ahead, asked = None, {}, None

    def many(self, calls):
        if self.asked is not None:
            self.asked += [c for c in calls if c[3] in self.LOOKS]
        old = [self.ahead.pop(c, None) for c in calls]
        if not any(old):
            return super().many(calls)
        got = iter(super().many([c for c, o in zip(calls, old) if not o]))
        return [o[0] if o else next(got) for o in old]

    def again(self, wants):
        key = [(w["address"], w["pid"]) for w in wants]
        self.ahead, self.asked = {}, None
        if self.prior and self.prior[0] == key:
            calls = list(dict.fromkeys(self.prior[1]))[:12000]
            self.ahead = {c: (answer,) for c, answer in zip(calls, super().many(calls)) if answer is not None}
        self.asked = []
        self.prior = [key, self.asked]

    def enough(self):
        """From here on everything is asked anew, and nothing is kept for the next read."""
        self.ahead, self.asked = {}, None

    def places(self, wants):
        self.again(wants)
        windows, _, popups = self.match(wants)
        out = []
        for want in wants:
            win = next((w for w in windows if w.want is want), None)
            if win is None:
                out.append(dict(address=want["address"], missing=True))
                continue
            first = next(w for w in windows if w.want["pid"] == want["pid"])
            mine = [p for p in popups if win is first and p[0].key[0] == win.top.key[0]]
            self.build(win, mine)
            out.append(self.told(win, {id(p[0]) for p in mine}))
        self.enough()
        return dict(windows=out)

    def told(self, win, tops):
        info, shifts = dict(address=win.want["address"], hidden=[], menus=[]), {}
        for n in win.nodes:
            if n.up is None or not n.shown or not n.box or min(n.box[2:]) < 1:
                continue
            if id(n) in tops or n.role in nr.MENUS and n.kids:
                info["menus"].append(self.round(n.box))
            if n.role == "password-text":
                b = n.box
                if win.kit == "gtk4":
                    dx, dy = self.shift(n, shifts)
                    # Two places are possible. Both are inside this one.
                    b = (b[0], b[1], b[2] + dx, b[3] + dy)
                info["hidden"].append(self.round(b))
        return info


def main():
    signal.alarm(125)
    env = json.loads(sys.stdin.buffer.readline(8193))
    for key in ("DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS"):
        if key in env:
            os.environ[key] = env[key]
    import gi  # noqa: F401
    reader = Reader(nr.Bus(env))
    # Reads a window the way the loop that works by sight does.
    reader.sight = nr.UNPIN = True
    while True:
        line = sys.stdin.buffer.readline(65537)
        if not line.endswith(b"\n") or len(line) > 65536:
            return
        signal.alarm(125)
        request = {}
        try:
            request = json.loads(line)
            wants = request.get("windows")
            if not reader.sane(wants):
                raise ValueError()
            start = reader.clock()
            reader.end = start + 0.9
            reply = reader.places(wants)
            reply["ms"] = round((reader.clock() - start) * 1000)
        except nr.Late:
            reply = dict(error="slow")
        except Exception as e:
            # Only the kind of fault. Its words could quote the window.
            reply = dict(error="read", kind=type(e).__name__)
        reply["id"] = request.get("id") if isinstance(request, dict) else None
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    try:
        main()
    finally:
        os._exit(0)
