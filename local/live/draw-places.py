"""What stands where in the windows that can be seen, as the apps themselves tell it.

Asked with [{"pid", "title", "at": [x, y], "size": [w, h]}, ...], front window first, answers
[[name, role, x, y, w, h], ...] in places on the screen. Only what can be seen, nothing is changed.
With a name after it, it goes on looking and tells where things of that name are each time that
this changes, until nobody listens any more."""
import json
import sys
import time

LIMIT = 0.9
MOST = 260
THINGS = {"button", "push-button", "toggle-button", "link", "entry", "check-box", "radio-button", "combo-box", "switch", "slider", "spin-button", "page-tab", "menu-item", "check-menu-item", "radio-menu-item", "menu", "list-item", "tree-item", "image", "icon", "heading", "table-cell", "column-header", "row-header", "static", "label", "text", "paragraph", "password-text", "search-box", "list-box-option", "option"}
CLOSED = {"password-text"}  # Its words are never read.


def boxed(node, kind):
    b = node.get_extents(kind)
    return b.x, b.y, b.width, b.height


def factor(doc, frame):
    # Chromium tells the frame in the desktop's units and the page in the screen's own.
    (a, b, c, d), (left, top, w, h) = doc, frame
    for f in (2, 3, 4, 1.25, 1.5, 1.75):
        if abs(a - left * f) <= 2 and abs(c - w * f) <= 2 and abs(b + d - (top + h) * f) <= 2:
            return f
    return 1


def walk(frame, area, kind, end, out):
    left, top, w, h = origin = boxed(frame, kind)
    if w < 1 or h < 1:
        return
    x, y, width, height = area
    # Windows that draw their own shadow count it in. What is told is then larger all around.
    extra = (w - width) / 2 if 0 < w - width <= 120 and 0 < h - height <= 120 else 0
    scale = 1 if extra else width / w
    if not 0.25 <= scale <= 4:
        return
    todo = [(frame, 1, area, 0)]
    while todo and time.monotonic() < end and len(out) < MOST:
        node, f, view, depth = todo.pop()
        for i in reversed(range(min(node.get_child_count(), 400))):
            if time.monotonic() > end:
                return
            child = node.get_child_at_index(i)
            if child is None:
                continue
            state = {s.value_nick for s in child.get_state_set().get_states()}
            if "showing" not in state and "visible" not in state:
                continue
            role, g, seen = child.get_role().value_nick, f, view
            raw = boxed(child, kind)
            if role in ("document-web", "document-frame"):
                g = factor(raw, origin)
            a, b, c, d = (n / g for n in raw)
            at = [x + (a - left - extra) * scale, y + (b - top - extra) * scale, c * scale, d * scale]
            # What was scrolled away isn't there to be seen.
            cut = [max(at[0], view[0]), max(at[1], view[1]), min(at[0] + at[2], view[0] + view[2]), min(at[1] + at[3], view[1] + view[3])]
            shows = cut[2] - cut[0] >= 4 and cut[3] - cut[1] >= 4
            if role in ("document-web", "document-frame") and shows:
                seen = [cut[0], cut[1], cut[2] - cut[0], cut[3] - cut[1]]
            if not shows and c >= 1 and d >= 1 and depth > 2:
                continue
            if shows and role in THINGS and "showing" in state:
                name = " ".join((child.get_name() or ("" if role in CLOSED else child.get_description()) or "").split())[:80]
                if name:
                    out.append([name, role, round(cut[0]), round(cut[1]), round(cut[2] - cut[0]), round(cut[3] - cut[1])])
            if depth < 40:
                todo.append((child, g, seen, depth + 1))


def once(out):
    """The words of a button or a cell are often told once more by what stands in it. A button is as
    large as itself, a cell or a line of text only as large as its words."""
    short = []
    for t in out:
        name, role, x, y, w, h = t
        for s in reversed(short[-12:]):
            if s[0] == name and s[2] - 3 <= x and s[3] - 3 <= y and x + w <= s[2] + s[4] + 3 and y + h <= s[3] + s[5] + 3:
                if s[1] in ("table-cell", "column-header", "row-header", "list-item", "tree-item", "heading", "paragraph", "text", "static", "label"):
                    s[2:] = [x, y, w, h]
                break
        else:
            short.append(t)
    return short


def main():
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi

    Atspi.init()
    Atspi.set_timeout(250, 400)
    asked = json.loads(sys.argv[1])
    root, frames = Atspi.get_desktop(0), []
    pids = {w["pid"] for w in asked}
    for i in range(root.get_child_count()):
        app = root.get_child_at_index(i)
        if app is None or app.get_process_id() not in pids:
            continue
        for j in range(min(app.get_child_count(), 40)):
            frame = app.get_child_at_index(j)
            if frame is not None:
                frames.append((app.get_process_id(), frame.get_name() or "", frame))
    chosen = []
    for w in asked:
        mine = [f for f in frames if f[0] == w["pid"]]
        frame = next((f for f in mine if f[1] == w["title"]), mine[0] if len(mine) == 1 else None)
        if frame:
            chosen.append((frame[2], [*w["at"], *w["size"]]))

    def look():
        out, end = [], time.monotonic() + LIMIT
        for frame, area in chosen:
            walk(frame, area, Atspi.CoordType.WINDOW, end, out)
        return once(out)

    if len(sys.argv) < 3:
        print(json.dumps(look(), ensure_ascii=False))
        return
    import re

    # "Accept", "Accept!" and "Accept (2)" are the same name.
    bare = lambda s: re.sub(r"\s*\(\d+\)$", "", re.sub(r"[^\w()+\-×÷=*/<>&%#. ]+", "", s.lower()).strip()).strip(" .")
    name, last, rests = bare(sys.argv[2]), None, 0.04
    while chosen:
        t = time.monotonic()
        now = [f for f in look() if bare(f[0]) == name]
        if now != last:
            print(json.dumps(now, ensure_ascii=False), flush=True)
            last = now
        # Never more than half of the time, so that the app itself stays quick.
        time.sleep(max(rests, time.monotonic() - t))


if __name__ == "__main__":
    main()
