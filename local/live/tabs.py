"""Read only Chrome's horizontal native tab strip. Never descend into a page."""
import json
import re
import sys
import time
import unicodedata

NORMAL = re.compile(r" - (?:Google Chrome|Chromium)$")
MEMORY = re.compile(r" - Memory usage - [0-9]{1,4}(?:\.[0-9]{1,2})? (?:KB|MB|GB)")
PRIVATE = re.compile(
    r"incognito|private (?:browsing|window)|password|passkeys?|keychain|"
    r"verification code|authenticate|bitwarden|two.factor|vault unlocked|"
    r"recovery code|secret|access token|api.key|(?:\d[ -]?){13,}", re.I)


def read(root, pid, rect, screen):
    deadline = time.monotonic() + 0.75
    remaining = 640
    x, y, width, height = rect

    def children(node, cap):
        nonlocal remaining
        count = node.get_child_count()
        if not 0 <= count <= cap:
            raise ValueError()
        for i in range(count):
            remaining -= 1
            if remaining < 0 or time.monotonic() > deadline:
                raise TimeoutError()
            obj = node.get_child_at_index(i)
            if obj is None:
                raise ValueError()
            if obj.get_process_id() == pid:
                yield obj

    def flags(node):
        state = {s.value_nick for s in node.get_state_set().get_states()}
        if (not {"visible", "showing"} <= state or state.intersection(
                {"iconified", "stale", "defunct", "editable", "invalid"})):
            return set()
        return state

    def active():
        found = []
        for app in children(root, 128):
            app.clear_cache()
            for window in children(app, 48):
                window.clear_cache()
                if "active" in flags(window):
                    found.append(window)
        if len(found) != 1 or found[0].get_role().value_nick != "frame":
            raise ValueError()
        frame = found[0]
        name = frame.get_name()
        if not name or PRIVATE.search(name) or not NORMAL.search(name):
            raise ValueError()
        return frame, name

    def bounds(node):
        b = node.get_extents(screen)
        return b.x, b.y, b.width, b.height

    frame, title = active()
    origin = bounds(frame)
    left, top, w, h = origin
    if (w < 1 or h < 1 or abs(left) > 100000 or abs(top) > 100000 or
            not 0.25 <= width/w <= 4 or abs(width/w*h-height) > 2):
        return None

    def box(node):
        a, b, c, d = bounds(node)
        a -= left
        b -= top
        if c <= 0 or d <= 0 or a < 0 or b < 0 or a+c > w or b+d > h:
            raise ValueError()
        i, j = round(a*width/w), round(b*height/h)
        return [x+i, y+j, round((a+c)*width/w)-i, round((b+d)*height/h)-j]

    def strips(parent, depth=0):
        if depth > 12:
            raise ValueError()
        for child in children(parent, 80):
            role = child.get_role().value_nick
            if role == "panel" and flags(child):
                yield from strips(child, depth+1)
            elif role == "page-tab-list" and "enabled" in flags(child):
                yield child

    def collect():
        strip, = strips(frame)
        sx, sy, sw, sh = box(strip)
        if sy-y > 60 or not 20 <= sh <= 64:
            raise ValueError()
        result = []
        for tab in children(strip, 50):
            tab.clear_cache()
            state = flags(tab)
            if not state or tab.get_role().value_nick != "page-tab":
                continue
            if "enabled" not in state:
                raise ValueError()
            pos = box(tab)
            a, b, c, d = pos
            if a < sx or a+c > sx+sw or b != sy or d != sh or c < 64:
                raise ValueError()
            # Avoid compact tabs whose midpoint could hit a close/mute button.
            mid = a + c//2
            for part in children(tab, 16):
                if part.get_role().value_nick in ("button", "push-button", "toggle-button") and flags(part):
                    u, _, size, _ = box(part)
                    if u-5 <= mid <= u+size+5:
                        raise ValueError()
            label = tab.get_name()
            if (not label or not label.strip() or len(label) > 200 or PRIVATE.search(label)
                    or any(unicodedata.category(ch).startswith("C") for ch in label)):
                raise ValueError()
            # On hover Chrome can append live memory use to the selected
            # accessibility label. Only its active native frame can tell us
            # where the real title ends. Never shorten an inactive tab name.
            selected = "selected" in state
            if selected:
                actual = NORMAL.sub("", title)
                if label != actual:
                    if (not actual.strip() or not label.startswith(actual) or
                            not MEMORY.fullmatch(label[len(actual):])):
                        raise ValueError()
                    label = actual
            result.append(dict(name=label, role="tab", box=pos, selected=selected))
        if sum(t["selected"] for t in result) != 1:
            raise ValueError()
        result.sort(key=lambda t: t["box"][0])
        for before, after in zip(result, result[1:]):
            a, _, c, _ = before["box"]
            b, _, d, _ = after["box"]
            if a+c//2 >= b or b+d//2 <= a+c:
                raise ValueError()
        return result

    tabs = collect()
    if (active() != (frame, title) or bounds(frame) != origin or collect() != tabs
            or time.monotonic() > deadline):
        return None
    return tabs


def main():
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
    pid, rect = json.loads(sys.argv[1])
    Atspi.set_timeout(90, 240)
    Atspi.init()
    return read(Atspi.get_desktop(0), pid, rect, Atspi.CoordType.SCREEN)


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except Exception:
        print("null")

