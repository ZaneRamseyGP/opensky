"""One-shot check of named page controls for an approved task step.

Says whether a control is where it was, uncovered, focused, and already holds
an expected value. The value itself is compared here and never returned.
Number boxes and short status messages, which accessible.py leaves out, are
listed too, and the fields that page-fields.py knows.
No actions, no clipboard, no events.
"""
import hashlib
import hmac
import importlib.util
import json
import os
import re
import sys
import time

spec = importlib.util.spec_from_file_location(
    "accessible", os.path.join(os.path.dirname(os.path.abspath(__file__)), "accessible.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
spec = importlib.util.spec_from_file_location(
    "page_fields", os.path.join(os.path.dirname(os.path.abspath(__file__)), "page-fields.py"))
extra = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extra)
NOTICES = {"status-bar", "alert", "notification", "log"}
ROLES = {**base.CONTROLS, "spin-button": "textbox", **extra.KINDS}


MOST = 20000  # Letters in a field that something is added to.


def seal(salt, words):
    """Tells later whether the words are still there, without giving them away."""
    return hmac.new(salt.encode(), words.encode(), hashlib.sha256).hexdigest()


def inspect(desktop, pid, rect, checks, screen, text, value=None, numbers=False):
    deadline = time.monotonic() + 0.9
    x, y, width, height = rect
    seen = 0

    def states(node):
        return {s.value_nick for s in node.get_state_set().get_states()}

    def children(node, limit):
        nonlocal seen
        for i in range(min(limit, node.get_child_count())):
            seen += 1
            if seen > 900 or time.monotonic() > deadline:
                raise TimeoutError()
            child = node.get_child_at_index(i)
            if child is not None and child.get_process_id() == pid:
                yield child

    def bounds(node):
        b = node.get_extents(screen)
        return b.x, b.y, b.width, b.height

    found = []
    for i in range(min(128, desktop.get_child_count())):
        app = desktop.get_child_at_index(i)
        if app is None or app.get_process_id() != pid:
            continue
        app.clear_cache()
        for win in children(app, 64):
            win.clear_cache()
            state = states(win)
            if (win.get_role().value_nick in base.WINDOWS and "active" in state
                    and base.visible(state)):
                found.append(win)
    if len(found) != 1:
        return None
    win = found[0]
    origin = left, top, w, h = bounds(win)
    if w < 1 or h < 1:
        return None
    scale = width / w
    if not 0.25 <= scale <= 4 or abs(scale * h - height) > 3:
        return None

    documents = []

    def find(parent, depth):
        for node in children(parent, 96):
            role = node.get_role().value_nick
            if role in base.DOCUMENTS:
                if base.visible(states(node)):
                    documents.append(node)
            elif depth < 20 and role in base.PAGE_BRANCHES and base.visible(states(node)):
                find(node, depth + 1)

    find(win, 0)
    if len(documents) != 1:
        return None
    page = documents[0]
    # The same rule as accessible.py. Page geometry can be in physical pixels.
    a, b, c, d = bounds(page)
    factor = 1
    for n in (2, 3, 4, 1.25, 1.5, 1.75):
        if (abs(a-left*n) <= 1 and abs(c-w*n) <= 1 and abs(b+d-(top+h)*n) <= 1):
            factor = n
            break

    def box(node):
        a, b, c, d = bounds(node)
        a, b, c, d = a/factor-left, b/factor-top, c/factor, d/factor
        if c < 1 or d < 1 or a < 0 or b < 0 or a+c > w or b+d > h:
            return None
        start, end = round(a*width/w), round((a+c)*width/w)
        upper, lower = round(b*height/h), round((b+d)*height/h)
        return [x+start, y+upper, end-start, lower-upper] if end > start and lower > upper else None

    view = box(page)
    # Date fields, sliders and drawn drop-downs. Each also names its own kind.
    more = extra.Fields(base, states, box, text, value, [c["name"] for c in checks])
    special = {}
    controls = []
    notices = []

    def visit(parent, depth, live=False):
        for node in children(parent, 96):
            role = node.get_role().value_nick
            if role in base.DOCUMENTS:
                continue
            state = base.drawn(node, role, states(node))
            if not base.visible(state):
                continue
            if role in NOTICES:
                # Such as "Saved", which accessible.py also leaves out.
                visit(node, depth + 1, True)
                continue
            if live and role == "static":
                line = base.clean(node.get_name())
                if line:
                    notices.append(line[:200])
                continue
            role = base.kind_of(role, state)
            kind = more.kind(node, role, state)
            if kind:
                name, pos = more.label(node, kind), box(node)
                if name and pos and len(name) <= 128:
                    special[len(controls)] = more.describe(node, kind, name, pos, state)
                    controls.append((node, kind, name, pos, state))
                continue
            if role in ROLES:
                name, pos = base.clean(node.get_name()), base.place_of(node, role, state, box)
                if name and pos and len(name) <= 128:
                    controls.append((node, role, name, pos, state))
            elif depth < 28 and (role in base.PAGE_BRANCHES or role in base.POPUPS):
                visit(node, depth + 1, live)

    visit(page, 0)

    def inside(pos):
        a, b, c, d = view
        return pos[0] >= a and pos[1] >= b and pos[0]+pos[2] <= a+c and pos[1]+pos[3] <= b+d

    def usable(state):
        return "enabled" in state and "editable" in state and "read-only" not in state

    def at_point(node, role, pos):
        # What a click in the middle would reach. Chrome's first answer can be
        # stale, so ask again.
        px = round((left + (pos[0]+pos[2]//2-x)*w/width)*factor)
        py = round((top + (pos[1]+pos[3]//2-y)*h/height)*factor)
        # A click on the words of a checkbox reaches it as well, unless it meets
        # a link or a button that lies among those words.
        own = base.label_of(node) if ROLES.get(role) in ("checkbox", "radio", "switch") and box(node) != pos else node

        def reaches(hit):
            for up in above(hit, 6):
                if up == node or up == own:
                    return True
                if own != node and up.get_role().value_nick in base.ACTIVE:
                    return False
            return False

        page.get_accessible_at_point(px, py, screen)
        # Chrome looks the point up in its own time, so "something else" is
        # only believed once it has had some.
        for pause in (0.008, 0.02, 0.04):
            time.sleep(pause)
            hit = page.get_accessible_at_point(px, py, screen)
            if reaches(hit):
                return True, hit
        return False, hit

    def above(node, limit=40):
        # The node itself and what holds it, up to the page.
        found = []
        while node is not None and len(found) < limit:
            found.append(node)
            if node == page:
                break
            node = node.get_parent()
        return found

    def on_top(node, hit, pos):
        # What lies on top, from the inside out, as long as it reaches over
        # the middle of the control below it and does not hold that control.
        below = above(node)
        px, py = pos[0]+pos[2]/2, pos[1]+pos[3]/2
        parts = []
        for up in above(hit):
            if any(up == b for b in below):
                return parts
            area = box(up)
            if area and area[0] <= px <= area[0]+area[2] and area[1] <= py <= area[1]+area[3]:
                parts.append(up)
        return []

    def words(node, most=6):
        """The first words that stand in a part of the page, a heading before the rest."""
        found = []

        def look(at, depth):
            for child in children(at, 24):
                role = child.get_role().value_nick
                if role in base.DOCUMENTS or role in ROLES or role in extra.KINDS or len(found) >= most:
                    continue
                if role == "heading":
                    name = base.clean(child.get_name())
                    if name:
                        found.insert(0, name)
                        return True
                if role == "static":
                    name = base.clean(child.get_name())
                    if name and any(c.isalnum() for c in name):
                        found.append(name)
                elif depth and look(child, depth - 1):
                    return True
            return False

        look(node, 4)
        return found[0][:60] if found else ""

    def places():
        """For controls of the same kind and name: the group, card or row each one is in."""
        same = {}
        for c in controls:
            if inside(c[3]):
                same.setdefault((ROLES[c[1]], c[2]), []).append(c)
        found = []
        for (role, name), several in same.items():
            if not 1 < len(several) <= 24:
                continue
            lines = [above(c[0]) for c in several]
            for c, up in zip(several, lines):
                # The largest part around it that holds none of the others.
                own = up[0]
                for part in up[1:]:
                    if any(any(part == p for p in line) for line in lines if line is not up):
                        break
                    own = part
                title = "" if own == up[0] else base.clean(own.get_name() or "")[:60]
                title = "" if title == name else title
                title = title or ("" if own == up[0] else words(own))
                if title and title != name:
                    found.append(dict(role=role, name=name, box=c[3], place=title))
        return found

    def ending(node, state, salt):
        """Whether the caret is after all the text of a focused field, and what goes between."""
        count = text.get_character_count(node)
        if not 0 <= count <= MOST or "focused" not in state:
            return dict(ready=False)
        held = text.get_text(node, 0, count) if count else ""
        held = held.rstrip()
        ready = text.get_caret_offset(node) >= len(held) and all(
            r.start_offset == r.end_offset for r in (text.get_selection(node, i) for i in range(text.get_n_selections(node))))
        gap = "" if not held else "line" if "multi-line" in state else "space"
        return dict(ready=ready, gap=gap, size=len(held), mark=seal(salt, held))

    def added(node, want):
        """Whether the new words follow what was there, and that still is."""
        count = text.get_character_count(node)
        after = want["after"]
        if not 0 < count <= MOST:
            return False
        held = text.get_text(node, 0, count)
        return (hmac.compare_digest(seal(after["salt"], held[:after["size"]]), after["mark"])
                and held[after["size"]:].strip() == want["expect"].strip())

    replies = []
    overlay = []
    for i, want in enumerate(checks):
        same = [c for c in controls if ROLES[c[1]] == want["role"] and c[2] == want["name"]
                and all(abs(p-q) <= 2 for p, q in zip(c[3], want["box"]))]
        if not same:
            # A menu can grow with its choices. A press where it was still meets it.
            same = [c for c in controls if (c[1] in extra.KINDS or c[1] == "combo-box") and ROLES[c[1]] == want["role"] and c[2] == want["name"]
                    and extra.met(c[3], want["box"])]
        if len(same) != 1:
            replies.append(dict(found=False))
            continue
        node, role, _, pos, state = same[0]
        reached, hit = at_point(node, role, pos)
        reply = dict(found=True, covered=not reached, focused="focused" in state)
        if i == 0 and not reached:
            overlay = on_top(node, hit, pos)
        elif overlay:
            reply["onTop"] = any(up == part for up in above(node) for part in overlay)
        if role == "combo-box" and want.get("option") is not None:
            role = "menu"  # Its choices came in, so it is a plain one now.
        if role in extra.KINDS:
            reply.update(more.check(node, role, pos, state, want))
        elif want.get("expect") is not None and ROLES[role] == "textbox" and usable(state):
            count = text.get_character_count(node)
            held = text.get_text(node, 0, count) if 0 < count <= 600 else ""
            # A box that was emptied can keep an empty line.
            reply["match"] = added(node, want) if want.get("after") else (
                0 <= count <= 600 and (held == want["expect"] or not want["expect"] and not held.strip()))
        if want.get("tail") and ROLES[role] == "textbox" and usable(state):
            reply.update(ending(node, state, want["tail"]))
        replies.append(reply)
    fields = [dict(role="textbox", name=c[2], box=c[3], editable=True, digits=True,
                   **({"focused": True} if "focused" in c[4] else {}))
              for c in controls if c[1] == "spin-button" and usable(c[4]) and inside(c[3])]
    fields += [item for item in special.values() if item and inside(item["box"])]
    held, where = [], []
    if not checks:
        try:
            # Whether a field holds text, never which. The number in a number
            # field goes along only when the request changes it by an amount.
            for node, role, name, pos, state in controls:
                if role in ("entry", "text", "spin-button", "combo-box") and ROLES[role] == "textbox" and usable(state) and inside(pos):
                    count = text.get_character_count(node)
                    item = dict(name=name, box=pos, empty=count <= 0, lines="multi-line" in state)
                    if numbers and role == "spin-button" and 0 < count <= 9:
                        now = text.get_text(node, 0, count).strip()
                        if re.fullmatch(r"-?\d{1,6}(?:\.\d{1,2})?", now):
                            item["now"] = now
                    held.append(item)
            where = places()
        except Exception:
            pass  # Extra help only. The fields themselves are read already.
    if bounds(win) != origin or "active" not in states(win):
        return None
    return dict(held=held[:64], places=where[:64], checks=replies, fields=fields[:32], notices=notices[:8],
                menus=[m for m in more.plain if len(m["choices"]) <= 40][:24] if not checks else [])


def main():
    import gi
    gi.require_version("Atspi", "2.0")
    # Started early to save time. Nothing is known until this line arrives.
    line = sys.stdin.buffer.readline(16385)
    if len(line) > 16384 or not line.endswith(b"\n"):
        return None
    (pid, rect, checks, *more), env = json.loads(line)
    for key in ("DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
        if key in env:
            os.environ[key] = env[key]
    from gi.repository import Atspi
    Atspi.set_timeout(100, 300)
    Atspi.init()
    return inspect(Atspi.get_desktop(0), pid, rect, checks, Atspi.CoordType.SCREEN, Atspi.Text, Atspi.Value,
                   numbers=more == ["numbers"])


if __name__ == "__main__":
    try:
        reply = json.dumps(main())
    except Exception:
        reply = "null"
    print(reply, flush=True)
    os._exit(0)
