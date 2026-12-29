"""One short-lived, explicitly approved Chrome document. Call serially.

The owner verifies the Chrome executable, active compositor surface and rect,
then binds once after approval. Call close() on user input, stop, lost focus,
or cancellation. No automatic rebind or alternate input method. Process-local
state only. Use a dedicated, interruptible worker with an external deadline.
"""
from time import monotonic, sleep

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib

_SCREEN = Atspi.CoordType.SCREEN
_DOCUMENTS = {"document-web", "document-frame"}
_BLOCKED = {"invalid", "defunct", "stale", "iconified"}
_CONTENT = {"landmark", "article", "panel", "section", "group", "grouping",
            "heading", "paragraph", "list", "list-item", "html-container",
            "header", "footer", "block-quote", "static", "label"}
_grant = None
_prepared = None
_scrolling = False


def close():
    global _grant, _prepared
    _grant = _prepared = None


def _require(condition):
    if not condition:
        raise ValueError("Cannot verify the selected document")


def _state(n):
    st = {s.value_nick for s in n.get_state_set().get_states()}
    if {"visible", "showing"} <= st:
        _require(not (_BLOCKED & st))
    return st


def _box(n):
    b = n.get_extents(_SCREEN)
    _require(b.width > 0 and b.height > 0)
    return (b.x, b.y, b.width, b.height)


def _id(n):
    owner, path = n.app.bus_name, n.path
    _require(owner and owner.startswith(":") and path and path.startswith("/"))
    return (owner, path)


def _children(n, limit):
    count = n.get_child_count()
    _require(0 <= count <= limit)
    for i in range(count):
        child = n.get_child_at_index(i)
        _require(child is not None)
        yield child


def _inspect(pid, rect, *, review=False):
    """Inspect native chrome only, stopping at the web document boundary."""
    deadline = monotonic() + 0.35
    context = GLib.MainContext.default()
    for _ in range(128):
        if not context.iteration(False):
            break
    apps = [a for a in _children(Atspi.get_desktop(0), 128)
            if a.get_process_id() == pid]
    _require(len(apps) == 1)
    app = apps[0]
    app.clear_cache()
    active = []
    for w in _children(app, 64):
        if w.get_role().value_nick not in {"frame", "window", "dialog"}:
            continue
        flags = _state(w)
        if not {"visible", "showing"} <= flags:
            continue
        if review:
            # The user is reviewing the offer in the bar, so Chrome can be
            # inactive. Read only an unambiguous matching window's identity.
            x, y, width, height = _box(w)
            if (x, y) not in {(0, 0), rect[:2]} or abs(width-rect[2]) > 2 or abs(height-rect[3]) > 2:
                continue
        elif "active" not in flags:
            continue
        active.append(w)
    _require(len(active) == 1)
    win = active[0]
    _require(win.get_role().value_nick in {"window", "frame"})
    _require(win.get_process_id() == pid)
    native = _box(win)
    left, top, width, height = native
    # Wayland may report a window-relative origin, while Chrome's web
    # document uses physical pixels. Never feed compositor positions to AT-SPI.
    _require((left, top) in {(0, 0), rect[:2]})
    _require(abs(width - rect[2]) <= 2 and abs(height - rect[3]) <= 2)
    key = _id(win)
    documents = []
    seen = 0

    def visit(parent, depth):
        nonlocal seen
        _require(depth <= 28)
        for child in _children(parent, 160):
            seen += 1
            _require(seen <= 640 and monotonic() < deadline)
            st = _state(child)
            if not {"visible", "showing"} <= st:
                continue
            _require(_id(child)[0] == key[0] and child.get_process_id() == pid)
            role = child.get_role().value_nick
            _require("modal" not in st and role not in {"dialog", "alert", "frame", "window"})
            if role in _DOCUMENTS:
                _require((review or "focused" in st) and "editable" not in st)
                documents.append(child)
                continue
            # Chromium can report the document AND an omnibox as focused.
            _require("focused" not in st)
            visit(child, depth + 1)

    visit(win, 0)
    _require(len(documents) == 1)
    doc = documents[0]
    doc.clear_cache()
    flags = _state(doc)
    _require({"visible", "showing"} <= flags and "editable" not in flags)
    _require(review or "focused" in flags)
    viewport = _box(doc)
    x, y, w, h = viewport
    scale = w / width
    _require(0.5 <= scale <= 4 and abs(x - left * scale) <= 2)
    _require(y >= top * scale and abs(y + h - (top + height) * scale) <= 2)
    _require(monotonic() < deadline)
    return (key, _id(doc), native, viewport), doc


def _reference(identity):
    # Opaque equality check across two processes. The reference contains
    # native bus/object identifiers and geometry only. No page content.
    from hashlib import sha256
    return sha256(repr(identity).encode("utf-8")).hexdigest()


def bind(pid, rect, *, expected=None):
    """Create a 12-second grant. Never call without new explicit approval."""
    global _grant
    close()
    try:
        _require(not _scrolling)
        _require(type(pid) is int and 0 < pid <= 4194304)
        rect = tuple(rect)
        _require(len(rect) == 4 and all(type(x) is int for x in rect))
        _require(rect[2] > 0 and rect[3] > 0)
        Atspi.set_timeout(100, 300)
        Atspi.init()
        deadline = monotonic() + 12
        identity, doc = _inspect(pid, rect)
        _require(expected is None or _reference(identity) == expected)
        token = (pid, rect, identity, deadline)
        surface = _surface(token, doc)
        _, y, _, h = identity[-1]
        _, top, _, height = surface[1]
        # Only credit header and margin space actually observed at bind time.
        margins = (max(0, top-y), max(0, y+h-top-height))
        _grant = (*token, margins, [surface])
        return True
    except Exception:
        return False


def _alive(grant):
    _require(grant is not None and grant is _grant and monotonic() < grant[3])


def _current(grant, *, moved=False):
    _alive(grant)
    identity, doc = _inspect(grant[0], grant[1])
    _require(identity == grant[2])
    if not moved:
        _require(_surface(grant, doc) == grant[5][0])
    _alive(grant)
    return doc


def valid():
    try:
        _current(_grant)
        return True
    except Exception:
        close()
        return False


def _content(node, grant):
    _require(node and node.get_process_id() == grant[0])
    _require(_id(node)[0] == grant[2][0][0])
    _require(node.get_role().value_nick in _CONTENT)
    flags = _state(node)
    _require({"visible", "showing"} <= flags)
    _require(not flags.intersection({"editable", "focused", "modal", "expanded"}))


# Only a unique, large document-level block can prove remaining scroll room.
_ROOT = {"landmark", "article", "section", "panel", "html-container"}
_TEXT = {"static", "label"}


def _surface(grant, doc):
    x, y, w, h = grant[2][-1]
    roots, structure = [], []
    for node in _children(doc, 8):
        _require(node.get_process_id() == grant[0])
        ident = _id(node)
        _require(ident[0] == grant[2][0][0])
        role = node.get_role().value_nick
        structure.append((ident, role))
        st = _state(node)
        _require(not st.intersection({"modal", "focused", "editable"}))
        if not {"visible", "showing"} <= st:
            continue
        a, b, c, d = bounds = _box(node)
        _require(x <= a and a+c <= x+w and c >= w/2)
        if d > h:
            _require(role in _ROOT and a <= x+w//2 < a+c)
            _require(b <= y+h//5 and b+d >= y+4*h//5)
            roots.append((ident, bounds, node.get_child_count()))
        else:
            # Reserve the outer fifths for full-width headers and footers.
            _require(role in {"header", "footer", "landmark"})
            _require(d <= h//5 and (b+d <= y+h//5 or b >= y+4*h//5))
    _require(len(roots) == 1 and roots[0][2] > 0)
    return (*roots[0], tuple(structure))


def _anchor(grant, doc, px, py):
    """Only passive blocks on a short, unambiguous chain to the bound root."""
    node = doc.get_accessible_at_point(px, py, _SCREEN)
    chain = []
    while node != doc:
        _require(len(chain) < 4)
        _content(node, grant)
        chain.append(node)
        node = node.get_parent()
    _require(chain and _id(chain[-1]) == grant[5][0][0])
    if chain[0].get_role().value_nick in _TEXT and len(chain) > 2:
        chain.pop(0)
    if len(chain) == 1:
        return tuple(chain), ()  # Search between blocks. Never move the root itself.
    _require(2 <= len(chain) <= 3)
    boxes = tuple(_box(a) for a in chain)
    x, y, w, h = grant[2][-1]
    a, b, c, d = boxes[0]
    _require(a <= px < a+c and b <= py < b+d)
    _require(boxes[-1] == grant[5][0][1])
    if len(chain) == 3:
        # Accept an article inside main only if both span the viewport.
        _require(chain[1].get_role().value_nick == "article")
        ax, ay, aw, ah = boxes[1]
        _require(ah > h and ay <= y+h//4 and ay+ah >= y+3*h//4)
        _require(ax <= a and a+c <= ax+aw and ay <= b and b+d <= ay+ah)
    if d > h and len(chain) == 2 and chain[0].get_role().value_nick == "article":
        return tuple(chain), ()
    _require(d <= h//3 and x <= a and a+c <= x+w and y <= b and b+d <= y+h)
    return tuple(chain), boxes


def _pick(grant, doc, down):
    x, y, w, h = grant[2][-1]
    px, py = x+w//2, y+(4 if down else 1)*h//5
    doc.get_accessible_at_point(px, py, _SCREEN)
    sleep(.008)
    _alive(grant)
    path, boxes = _anchor(grant, doc, px, py)
    if boxes:
        return px, py, (path, boxes)

    # The initial point fell in whitespace between children. Look only at
    # showing, inert direct children and use their own geometry for the
    # second hit. Never use offscreen coordinates to infer visibility.
    best = None
    for node in _children(path[0], 192):
        flags = _state(node)
        if not {"visible", "showing"} <= flags:
            continue
        if node.get_role().value_nick not in _CONTENT:
            continue
        a, b, c, d = _box(node)
        center = b+d//2
        gap = abs(center-py)
        if (a <= px < a+c and y <= b and b+d <= y+h and d <= h//3 and
                gap <= h//6 and (best is None or gap < best[0])):
            best = gap, center, node
    _require(best)
    _, py, expected = best
    doc.get_accessible_at_point(px, py, _SCREEN)
    sleep(.006)
    _alive(grant)
    chain, boxes = _anchor(grant, doc, px, py)
    if not boxes and chain == path:
        # Chrome sometimes returns the previous whitespace hit for one
        # frame after moving the query to an adjacent text block. Ask
        # once more before any handoff. Never retry a different target.
        sleep(.016)
        doc = _current(grant)
        chain, boxes = _anchor(grant, doc, px, py)
    _require(boxes and chain[0] == expected and chain[1:] == path)
    return px, py, (chain, boxes)


def _confirm(grant, chain, boxes, doc, target, sign):
    surface = _surface(grant, doc)
    prior = grant[5][0]
    _require(surface[0] == prior[0] and surface[2:] == prior[2:])
    dy = target - boxes[0][1]
    _require(dy*sign > 0)
    for node, parent, old in zip(chain, (*chain[1:], doc), boxes):
        _content(node, grant)
        _require(node.get_parent() == parent)
        new = _box(node)
        _require(old[0] == new[0] and old[2:] == new[2:])
        _require(abs(new[1]-old[1]-dy) <= 2)
    _require(_box(chain[-1]) == surface[1])
    _alive(grant)
    grant[5][0] = surface


def prepare(direction):
    """Find a candidate block while the speaker might still retract a turn.

    This function has no path to movement. A result is usable once, for at
    most 320 ms and only if the document, hit and geometry still agree.
    """
    global _prepared
    _prepared = None
    grant = _grant
    try:
        _require(not _scrolling and direction in ("down", "up"))
        doc = _current(grant)
    except Exception:
        close()
        return False
    try:
        picked = _pick(grant, doc, direction == "down")
        _alive(grant)
        _prepared = (grant, direction, monotonic(), picked)
    except Exception:
        # No candidate at the edge of a page is routine. A final request
        # still has to pass its complete, independent checks.
        pass
    return True


def scroll(direction, *, can_commit):
    """Send once or refuse. Do not retry an unverified request.

    The owner must bound any blocking operation inside can_commit. Only a
    literal True within 25 ms authorizes this one request.
    """
    global _scrolling, _prepared
    if _scrolling:
        close()
        return "refused"
    _scrolling = True
    grant, sent = _grant, False
    try:
        _alive(grant)
        _require(direction in ("down", "up") and callable(can_commit))
        ready, _prepared = _prepared, None
        down = direction == "down"
        x, y, w, h = grant[2][-1]
        if (ready and ready[0] is grant and ready[1] == direction and
                0 <= monotonic() - ready[2] < .320):
            px, py, (chain, boxes) = ready[3]
        else:
            px, py, (chain, boxes) = _pick(grant, _current(grant), down)
        ax, ay, _, ah = boxes[0]
        _, ry, _, rh = boxes[-1]
        before, after = grant[4]
        room = ry+rh+after-y-h if down else y+before-ry
        # Aim for a reversible half-viewport move. Reserve larger margins
        # when there are separate header/footer siblings.
        edge = h//5 if len(grant[5][0][3]) > 1 else h//8
        sign = -1 if down else 1
        distance = min(room, h//2, ay-y-edge if down else y+h-edge-ah-ay)
        _require(distance >= max(8, h//150))
        target = ay + sign*distance
        doc = _current(grant)
        _require(_anchor(grant, doc, px, py) == (chain, boxes))
        _alive(grant)
        started = monotonic()
        _require(can_commit() is True and monotonic()-started <= .025)
        _alive(grant)
        doc.clear_cache()
        flags = _state(doc)
        _require({"visible", "showing", "focused"} <= flags and "editable" not in flags)
        _require(_box(doc) == grant[2][-1] and _surface(grant, doc) == grant[5][0])
        _require(_anchor(grant, doc, px, py) == (chain, boxes))
        _require(monotonic()-started <= .025)
        _alive(grant)
        sent = True
        _require(chain[0].scroll_to_point(_SCREEN, ax, target))
        sleep(.035)
        _alive(grant)
        # Query the expected location twice. Chrome can return a cached hit.
        expected = py + target - ay
        doc.get_accessible_at_point(px, expected, _SCREEN)
        sleep(.012)
        doc = _current(grant, moved=True)
        _confirm(grant, chain, boxes, doc, target, sign)
        _require(_anchor(grant, doc, px, expected)[0] == chain)
        _alive(grant)
        return "changed"
    except Exception:
        close()
        return "unverified" if sent else "refused"
    finally:
        _scrolling = False


if __name__ == "__main__":
    # A separate, read-only invocation for an explicit review press.
    import sys
    try:
        _require(len(sys.argv) == 7 and sys.argv[1] == "--review")
        pid, *bounds = map(int, sys.argv[2:])
        _require(0 < pid <= 4194304 and min(bounds[2:]) > 0)
        Atspi.set_timeout(100, 300)
        Atspi.init()
        identity, _ = _inspect(pid, tuple(bounds), review=True)
        print(_reference(identity))
    except Exception:
        sys.exit(1)
