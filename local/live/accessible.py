"""One-shot AT-SPI inspection. No Action, Text, Value, clipboard or event APIs."""
import json
import re
import sys
import time
import unicodedata

WINDOWS = {"window", "frame", "dialog"}
DOCUMENTS = {"document-web", "document-frame"}
CONTAINERS = set("""
    root-pane layered-pane panel filler group grouping scroll-pane viewport
    section form landmark article page html-container embedded list list-item
    table table-row table-cell header footer caption split-pane page-tab-list
    heading paragraph block-quote description-list description-term definition
    internal-frame document-text
""".split())
CONTROLS = {
    "button": "button", "push-button": "button", "toggle-button": "button",
    "push-button-menu": "button", "link": "link", "switch": "switch",
    "check-box": "checkbox", "radio-button": "radio", "page-tab": "tab",
    "entry": "textbox", "text": "textbox", "combo-box": "combobox",
}
# A browser's toolbar, tabs and other leaf controls cannot contain a page.
# Keep every container (including composite labels) for document discovery.
PAGE_BRANCHES = CONTAINERS | DOCUMENTS | {"label"}
SUPPORTED = PAGE_BRANCHES | set(CONTROLS) | {"static"}
# Something a page draws over itself. Read only inside a page. Chrome calls
# role="alertdialog" an alert, and role="alert" a notification.
POPUPS = {"dialog", "alert", "notification"}


# No words are left out. native-read.py still adds to this one.
SENSITIVE = re.compile(r"(?!)")


def clean(name):
    if not name or len(name) > 4096:
        return ""
    text = " ".join(name.split())
    return "" if any(unicodedata.category(c).startswith("C") for c in text) else text


def visible(states):
    return {"visible", "showing"} <= states and not states.intersection(
        {"defunct", "iconified", "stale", "invalid"})


def kind_of(role, state):
    """Chrome calls a page's on/off switch a toggle button, but says that it can be on."""
    return "switch" if role == "toggle-button" and "checkable" in state else role


TICKS = {"check-box", "radio-button", "switch"}
# Anything that does something of its own when it is pressed.
ACTIVE = set(CONTROLS) | {"spin-button", "slider", "date-editor", "menu-item", "password-text"}


def label_of(node):
    """The words of a checkbox, which can be pressed in its place."""
    def shown(n):
        return visible({s.value_nick for s in n.get_state_set().get_states()})

    parent = up = node.get_parent()
    for _ in range(3):
        if up is None:
            break
        if up.get_role().value_nick == "label":
            return up if shown(up) else None
        up = up.get_parent()
    # The label can stand next to it. Then only its words are listed.
    name = clean(node.get_name())
    if parent is None or not name:
        return None
    words = [k for k in (parent.get_child_at_index(i) for i in range(min(12, parent.get_child_count())))
             if k is not None and k.get_role().value_nick == "static" and clean(k.get_name()) == name and shown(k)]
    return words[0] if len(words) == 1 else None


def drawn(node, role, state):
    """Many pages hide the real checkbox or switch and draw their own in its
    label. It is as visible as those words are."""
    if (kind_of(role, state) in TICKS and "visible" in state and "showing" not in state
            and label_of(node) is not None):
        return state | {"showing", "drawn"}
    return state


def page_host(node):
    # Only the site's name leaves this process. The rest can be private.
    try:
        # Chrome says "URI", some other browsers "DocURL".
        url = (node.get_document_attribute_value("URI")
               or node.get_document_attribute_value("DocURL") or "")
    except Exception:
        return ""
    host = re.match(r"https?://(?:[^/?#@]*@)?([a-z0-9.-]{1,253})(?::\d+)?(?:[/?#]|$)", url, re.I)
    return host.group(1).lower() if host else ""


def below(node, depth=4):
    """What a label holds, from its first word on. Not into its controls."""
    for i in range(min(24, node.get_child_count())):
        child = node.get_child_at_index(i)
        if child is None:
            continue
        yield child
        if depth and child.get_role().value_nick not in ACTIVE:
            yield from below(child, depth - 1)


def ticks_at(label, node, box):
    """Where a press on the label ticks its box and does nothing else. A link or
    a button inside it can lie anywhere, so then only the label's own words count."""
    parts = list(below(label))
    if not any(k.get_role().value_nick in ACTIVE and k != node for k in parts):
        return box(label)
    for k in parts:
        if k.get_role().value_nick == "static" and visible({s.value_nick for s in k.get_state_set().get_states()}):
            pos = box(k)
            if pos and min(pos[2:]) >= 6:
                return pos
    return None


def place_of(node, role, state, box):
    """Where to press a control. For a hidden checkbox that is its label."""
    pos = box(node)
    if role not in TICKS or "drawn" not in state and pos and min(pos[2:]) >= 6:
        return pos
    label = label_of(node)
    return label is not None and ticks_at(label, node, box) or (None if "drawn" in state else pos)


def inspect(desktop, pid, rect, browser, screen, find_bar=False, mail=False, scroll=False,
            after_page_key=False):
    deadline = time.monotonic() + 0.95
    x, y, width, height = rect

    def check():
        if time.monotonic() > deadline:
            raise TimeoutError()

    def children(node, limit, strict=False):
        count = node.get_child_count()
        if strict and not 0 <= count <= limit:
            raise ValueError()
        for i in range(min(limit, count)):
            check()
            child = node.get_child_at_index(i)
            if child is None:
                if strict:
                    raise ValueError()
                continue
            yield child

    def states(node):
        return {s.value_nick for s in node.get_state_set().get_states()}

    def bounds(node):
        b = node.get_extents(screen)
        return b.x, b.y, b.width, b.height

    def active():
        matches = []
        for app in children(desktop, 128, True):
            if app.get_process_id() != pid:
                continue
            app.clear_cache()
            for win in children(app, 64, True):
                if win.get_process_id() != pid:
                    continue
                win.clear_cache()
                if win.get_role().value_nick not in WINDOWS:
                    continue
                state = states(win)
                if "active" in state and visible(state):
                    matches.append(win)
        if len(matches) != 1:
            raise ValueError()
        return matches[0]

    win = active()
    origin = bounds(win)
    left, top, w, h = origin
    top_edge = top
    # Wayland may expose window-relative extents. XWayland and toolkit scale
    # factors can differ from the logical rect verified by the compositor.
    if w < 1 or h < 1 or abs(left) > 100000 or abs(top) > 100000:
        return None
    scale = width / w
    if not 0.25 <= scale <= 4 or abs(scale * h - height) > 3:
        return None

    def document_scale(node):
        # Chromium reports window geometry in DIPs but page geometry in
        # physical pixels. Require agreement at three viewport edges before
        # applying a different scale, including the XWayland origin.
        a, b, c, d = bounds(node)
        for factor in (2, 3, 4, 1.25, 1.5, 1.75):
            if (abs(a-left*factor) <= 1 and abs(c-w*factor) <= 1
                    and abs(b+d-(top+h)*factor) <= 1):
                return factor
        return 1

    def box(node, factor=1):
        a, b, c, d = bounds(node)
        a, b = a/factor - left, b/factor - top
        c, d = c/factor, d/factor
        if c < 1 or d < 1 or a < 0 or b < 0 or a+c > w or b+d > h:
            return None
        start, end = round(a*width/w), round((a+c)*width/w)
        upper, lower = round(b*height/h), round((b+d)*height/h)
        if end <= start or lower <= upper:
            return None
        return [x+start, y+upper, end-start, lower-upper]

    if find_bar:
        # Chrome's Find dialog is a native child frame, never part of the
        # web document. Don't inspect the frame title (includes page title).
        def find_entry():
            found = []
            for frame in children(win, 32, True):
                if (frame.get_process_id() != pid or frame.get_role().value_nick != "frame"
                        or not visible(states(frame)) or not box(frame)):
                    continue
                panel = frame
                for _ in range(3):
                    panels = [c for c in children(panel, 32, True)
                              if c.get_process_id() == pid and c.get_role().value_nick == "panel"
                              and visible(states(c))]
                    if len(panels) != 1:
                        break
                    panel = panels[0]
                else:
                    entries = []
                    close = False
                    for n in children(panel, 32, True):
                        if n.get_process_id() != pid:
                            continue
                        role = n.get_role().value_nick
                        if role not in ("entry", "button", "push-button"):
                            continue
                        n.clear_cache()
                        state = states(n)
                        if not visible(state) or "enabled" not in state or not box(n):
                            continue
                        if role == "entry":
                            if ({"editable", "focused", "single-line"} <= state
                                    and "read-only" not in state and n.get_name() == "Find"):
                                entries.append(n)
                        elif n.get_name() == "Close find bar":
                            close = True
                    if close:
                        found.extend(entries)
            return found[0] if len(found) == 1 else None

        entry = find_entry()
        return bool(entry is not None and active() == win and bounds(win) == origin
                    and find_entry() == entry)

    def inside(pos, area, margin=0):
        a, b, c, d = area
        i, j, k, l = pos
        return i >= a-margin and j >= b-margin and i+k <= a+c+margin and j+l <= b+d+margin

    def native_select(node, state, rect, page):
        # Every menu that is turned away here is read by page-fields.py.
        # Only a noneditable document combo with Chromium's single menu
        # child. Never descend into editable autocomplete suggestions.
        if (not page or not browser or not {"expandable", "has-popup", "focusable"} <= state
                or "read-only" in state or node.get_child_count() != 1):
            return None
        menu = node.get_child_at_index(0)
        if (not menu or menu.get_process_id() != pid or menu.get_role().value_nick != "menu"
                or not 1 <= menu.get_child_count() <= 40):
            return None
        expanded = "expanded" in state
        menu_state = states(menu)
        if expanded != visible(menu_state) or {"editable", "multi-selectable"} & menu_state:
            return None
        area = rect
        if expanded:
            # The native popup frame uses window coordinates, whereas option
            # extents are in the document's coordinate space. Reject overlays
            # detached from this selector or extending beyond the viewport.
            popups = []
            for child in children(win, 32, True):
                if (child.get_process_id() != pid or child.get_role().value_nick != "frame"
                        or not visible(states(child))):
                    continue
                p = box(child)
                if (p and inside(p, page) and abs(rect[0]-p[0]) <= 4
                        and abs(rect[2]-p[2]) <= 5
                        and min(abs(rect[1]+rect[3]-p[1]), abs(p[1]+p[3]-rect[1])) <= 5):
                    popups.append(p)
            if len(popups) != 1:
                return None
            area = popups[0]
        options = []
        for item in children(menu, 40, True):
            if item.get_process_id() != pid or item.get_role().value_nick != "menu-item":
                return None
            flags = states(item)
            if not visible(flags):
                if expanded or "selected" in flags:
                    return None
                continue
            if not {"selectable", "enabled"} <= flags or "editable" in flags:
                return None
            selected = "selected" in flags
            if not expanded and not selected:
                return None
            pos = box(item, document[2])
            # Chrome doesn't move the choices of a closed menu along when the
            # page is laid out again, so their place counts only while it is open.
            if expanded and (not pos or not inside(pos, page) or not inside(pos, area, 2)):
                return None
            label = clean(item.get_name())
            if not label or len(label) > 100:
                return None
            options.append(dict(name=label, box=pos, selected=selected, focused="focused" in flags))
        selected = [item for item in options if item["selected"]]
        if len(selected) != 1 or (expanded and sum(item["focused"] for item in options) != 1):
            return None
        node.clear_cache()
        live = states(node)
        if (not visible(live) or ("expanded" in live) != expanded
                or ("focused" in live) != ("focused" in state)
                or box(node, document[2]) != rect):
            return None
        info = dict(expanded=expanded, selection=selected[0]["name"])
        if expanded:
            info["options"] = options
        return info

    def mail_row(row, page):
        # Only called for the dedicated mail window. Never read a composite
        # row/cell name: it can include hidden text or a nested field value.
        doc, _, factor = document
        area = box(row, factor)
        if not area or not inside(area, page) or not 22 <= area[3] <= 96:
            return
        fields = []
        checks = []
        blocked = []
        budget = 60

        def collect(node, cell, texts, heading=False, depth=0):
            nonlocal budget
            budget -= 1
            if budget < 0 or depth > 7 or node.get_process_id() != pid:
                raise ValueError()
            flags = states(node)
            if not visible(flags):
                return
            role = node.get_role().value_nick
            if "editable" in flags or role in ("password-text", "entry", "text"):
                raise ValueError()
            if (role in ("section", "panel", "heading", "paragraph", "grouping", "label")
                    or (role == "static" and node.get_child_count() > 0)):
                for part in children(node, 16, True):
                    collect(part, cell, texts, heading or role == "heading", depth+1)
                return
            pos = box(node, factor)
            if not pos or not inside(pos, area, 1):
                raise ValueError()
            if role != "static":
                blocked.append(pos)
                if role == "check-box":
                    checks.append(pos)
                return
            if not inside(pos, cell, 1):
                raise ValueError()
            text = clean(node.get_name())
            if not text or re.search(r"\b(?:\d{4,8}|passkey|authenticate|sign.in.code|reset.link|login.code)\b", text, re.I):
                raise ValueError()
            texts.append((text, pos, node, heading))

        for cell in children(row, 18, True):
            cell_state = states(cell)
            if "editable" in cell_state:
                return
            if not visible(cell_state):
                continue
            if cell.get_role().value_nick not in ("table-cell", "row-header", "table-row-header"):
                return
            cell_box = box(cell, factor)
            if not cell_box or not inside(cell_box, area, 1):
                return
            texts = []
            for part in children(cell, 16, True):
                collect(part, cell_box, texts)
            if texts:
                fields.append((cell_box, texts))
        if len(checks) != 1 or len(fields) < 2:
            return
        sender_cell, sender_text = fields[0]
        subject_cell, subject_text = fields[1]
        if (len(sender_text) != 1 or checks[0][0]+checks[0][2] > sender_cell[0]
                or sender_cell[0]+sender_cell[2] > subject_cell[0]+1
                or not any(c.isalpha() for c in sender_text[0][0])):
            return
        # Accept a heading, or a single subject in the unambiguous wide
        # column following sender. A dash-separated preview may follow but
        # is excluded from the name and the hit area.
        heads = [t for t in subject_text if t[3]]
        if len(heads) == 1:
            subject, pos, leaf, _ = heads[0]
        elif (not heads and (len(subject_text) == 1 or (
                  len(subject_text) <= 3 and subject_text[1][0].startswith(("-", "–", "—"))
                  and all(t[1][0] >= subject_text[0][1][0]+subject_text[0][1][2]-1
                          for t in subject_text[1:])))
              and subject_cell[2] >= max(180, area[2]*0.35, sender_cell[2]*1.3)
              and all(c[2] < subject_cell[2] for c, _ in fields[2:])):
            subject, pos, leaf, _ = subject_text[0]
        else:
            return
        name = sender_text[0][0] + " · " + subject
        if (len(name) > 128 or pos[2] < 22 or pos[3] < 10
                or not any(c.isalpha() for c in subject)
                or any(overlap(subject_cell, b) for b in blocked)
                or re.search(r"\b(?:unsubscribe|delete|archive|mark as|forward|reply|send|starred|trash|report spam)\b", name, re.I)):
            return
        # Match the *actual* click midpoint in Chrome's physical coordinate
        # space. Chrome's AX hit test may return a stale result on first call.
        px = round((left + (pos[0]+pos[2]//2-x)*w/width)*factor)
        py = round((top + (pos[1]+pos[3]//2-y)*h/height)*factor)
        doc.get_accessible_at_point(px, py, screen)
        time.sleep(0.006)
        if doc.get_accessible_at_point(px, py, screen) != leaf:
            return
        leaf.clear_cache()
        if (visible(states(leaf)) and box(leaf, factor) == pos
                and clean(leaf.get_name()) == subject and box(row, factor) == area):
            return dict(role="table-row", name=name, box=pos)

    def overlap(a, b):
        return (a[0] < b[0]+b[2] and b[0] < a[0]+a[2]
                and a[1] < b[1]+b[3] and b[1] < a[1]+a[3])

    def link_address(node):
        # Only for the local check of where a link leads. Never shown or sent.
        try:
            uri = node.get_hyperlink().get_uri(0) or ""
        except Exception:
            return ""
        return uri if len(uri) <= 1024 and re.fullmatch(r"[\x21-\x7e]+", uri) else ""

    controls = []
    password = held_back = False
    rest, more = [], 8000  # Words past the limit, only to look for a code in them.
    mail_count = 0
    lines = []
    length = seen = 0
    document = None
    popups = []  # In the page's order.
    held = []  # Their controls, each with the pop-up it is in.
    front, room, looked = [], 1200, 0

    def visit(parent, depth, page=None, popup=None):
        nonlocal document, length, seen, mail_count, password, room, looked, held_back, more
        if depth > 28:
            return
        for node in children(parent, 96):
            if popup:
                # Its own count, so a page that could be read still can.
                looked += 1
                if looked > 320:
                    return
            else:
                seen += 1
                if seen > 640:
                    raise ValueError()
            if node.get_process_id() != pid:
                continue
            role = node.get_role().value_nick
            if role == "password-text" and page and visible(states(node)):
                # That one is there, and nothing else about it.
                password = True
            if (role not in SUPPORTED and not (browser and page and not mail and role in POPUPS)
                    or (browser and not page and role not in PAGE_BRANCHES)):
                continue
            state = states(node)
            if browser and page:
                state = drawn(node, role, state)
            if not visible(state) or ("editable" in state and role not in ("entry", "text")):
                continue
            if role in DOCUMENTS:
                if page:
                    held_back = True  # Embedded frames are separate contexts.
                    continue
                factor = document_scale(node)
                area = box(node, factor)
                if area:
                    if document is not None:
                        raise ValueError()
                    document = (node, area, factor)
                    if scroll:
                        # No Page Up/Down while a field, dialog or the
                        # address bar has focus. Read no label or value.
                        continue
                    if after_page_key:
                        # Chrome coalesces scroll location updates. A read-only
                        # document hit-test requests fresh coordinates. Ignore
                        # the provisional hit, then recheck before traversal.
                        if (not browser or mail or "focused" not in state
                                or "editable" in state):
                            return
                        dx, dy, dw, dh = bounds(node)
                        node.get_accessible_at_point(dx + dw // 2, dy + dh // 2, screen)
                        time.sleep(0.035)
                        check()
                        node.clear_cache()
                        live = states(node)
                        if (not visible(live) or "focused" not in live or "editable" in live
                                or node.get_process_id() != pid or box(node, factor) != area
                                or active() != win or bounds(win) != origin):
                            raise ValueError()
                    visit(node, depth + 1, area)
                continue
            if mail and page and role == "table-row":
                if mail_count >= 16 or parent.get_role().value_nick != "table":
                    continue
                mail_count += 1
                try:
                    entry = mail_row(node, page)
                except ValueError:
                    continue
                if entry and len(controls) < 64:
                    controls.append(entry)
                continue
            if role in POPUPS:
                inner = dict(node=node, role=role, up=popup, modal="modal" in state,
                             box=box(node, document[2]))
                popups.append(inner)
                visit(node, depth + 1, page, inner)
                continue
            if role in CONTAINERS or (role == "label" and node.get_child_count() > 0):
                visit(node, depth + 1, page, popup)
                continue
            if not page and browser:
                continue
            if browser and page:
                role = kind_of(role, state)
                pos = place_of(node, role, state, lambda n: box(n, document[2]))
            else:
                pos = box(node, document[2] if page else 1)
            if not pos:
                continue
            if page:
                a, b, c, d = page
                i, j, k, l = pos
                if i < a or j < b or i+k > a+c or j+l > b+d:
                    continue
            if role in CONTROLS:
                editable = role in ("entry", "text")
                # GTK4 omits ENABLED for active widgets. Require both
                # SENSITIVE and FOCUSABLE in that native Wayland case.
                enabled = "enabled" in state or (not browser and {"sensitive", "focusable"} <= state)
                if not enabled or (editable and ("editable" not in state or "read-only" in state)):
                    continue
                menu_info = None
                if role == "combo-box":
                    menu_info = native_select(node, state, pos, page)
                    if menu_info is None:
                        continue
                # Only the accessibility label. Never descend into a field
                # or query its text, value, attributes, or description.
                raw = node.get_name() or ""
                name = clean(raw)
                if page and not name and re.search(r"\d", raw):
                    held_back = True
                if not name or len(name) > 128:
                    continue
                if popup:
                    if len(held) >= 48:
                        continue
                elif len(controls) - len(held) >= 64:
                    raise ValueError()
                item = dict(role=CONTROLS[role], name=name, box=pos)
                if menu_info:
                    item.update(menu_info)
                if role in ("check-box", "radio-button", "switch") and "indeterminate" not in state:
                    # GTK exposes an unchecked checkbox without CHECKABLE.
                    # Require a sensitive, enabled widget and never infer a
                    # negative value for indeterminate or browser controls.
                    if ("checkable" in state or "checked" in state or
                            (not browser and role == "check-box" and "sensitive" in state)):
                        item["checked"] = "checked" in state
                    if role == "radio-button" and ("selectable" in state or "checked" in item):
                        item["selected"] = "selected" in state or "checked" in state
                if editable:
                    item["editable"] = True
                if "focused" in state:
                    item["focused"] = True
                if role == "link" and browser and not mail:
                    address = link_address(node)
                    if address:
                        item["url"] = address
                controls.append(item)
                if popup:
                    held.append((item, popup))
                if role != "link":
                    continue
            elif not page:
                continue
            else:
                raw = node.get_name() or ""
                name = clean(raw)
                if raw.strip() and not name:
                    held_back = True
                if length >= 1800 and not popup:
                    held_back = held_back or more <= 0
                    if name and more > 0:
                        rest.append(name[:300])
                        more -= len(name)+1
                    continue
            if name and popup:
                # First, and with room of its own: it is what a person sees first.
                line = name[:min(300, max(0, room))]
                if line:
                    front.append(line)
                    room -= len(line)+1
            elif name and page and length < 1800:
                line = name[:min(300, 1800-length)]
                lines.append(line)
                length += len(line)+1

    def on_top():
        """The pop-up that lies over the page, if it does, with what it covers marked."""
        dialogs = [p for p in popups if p["role"] != "notification" and (p["modal"] or p["box"])]
        if not dialogs:
            return None
        # The last one opened is the one a person can use.
        top = next((p for p in reversed(dialogs) if p["modal"]), dialogs[-1])
        inner = []
        for item, popup in held:
            while popup and popup is not top:
                popup = popup["up"]
            if popup:
                inner.append(item)

        def center(c):
            return c["box"][0]+c["box"][2]/2, c["box"][1]+c["box"][3]/2

        def reaches(c):
            i, j = center(c)
            a, b, w, h = top["box"] or (0, 0, 0, 0)
            return top["modal"] or a <= i <= a+w and b <= j <= b+h

        under = [c for c in controls if not any(c is i for i in inner) and reaches(c)]
        if not under:
            return None
        # A page can leave a closed pop-up lying around, so ask what a click on
        # something below it would meet. Chrome first gives its last answer.
        doc, _, factor = document
        i, j = center(under[0])
        px = round((left + (i-x)*w/width)*factor)
        py = round((top_edge + (j-y)*h/height)*factor)
        doc.get_accessible_at_point(px, py, screen)
        for pause in (0.008, 0.02, 0.04):
            time.sleep(pause)
            check()
            hit = doc.get_accessible_at_point(px, py, screen)
            for _ in range(12):
                if hit is None or hit == doc:
                    break
                if hit == top["node"]:
                    for c in under:
                        c["covered"] = True
                    return dict(name=clean(top["node"].get_name())[:128], modal=top["modal"])
                hit = hit.get_parent()
        return None

    visit(win, 0)
    popup = on_top() if popups else None
    if len(controls) > 64:
        # What nobody can press now goes first, then what a pop-up added.
        extra = [c for c in controls if c.get("covered")] if popup else [c for c, _ in held]
        gone = {id(c) for c in extra[64-len(controls):]}
        controls = [c for c in controls if id(c) not in gone]
    lines = front + lines
    if mail_count:
        controls = [c for c in controls if c["role"] != "table-row" or
                    not any(other is not c and overlap(c["box"], other["box"]) for other in controls)]
    if not scroll and not controls and not lines:
        return None
    if active() != win or bounds(win) != origin:
        return None
    if document:
        node, area, factor = document
        node.clear_cache()
        live = states(node)
        if (not visible(live) or box(node, factor) != area or
                (after_page_key and ("focused" not in live or "editable" in live))):
            return None
    if scroll:
        return bool(document and not mail and browser and
                    "focused" in states(node) and "editable" not in states(node))
    check()
    result = dict(controls=controls, content="\n".join(lines))
    if password:
        result["signIn"] = True
    if browser and held_back:
        # Something the page shows was left out here. Then no picture either.
        result["withheld"] = True
    if browser and rest:
        result["rest"] = "\n".join(rest)
    if popup:
        result["popup"] = popup
    host = page_host(document[0]) if browser and document else ""
    if host:
        result["host"] = host
    return result


def main():
    import gi
    gi.require_version("Atspi", "2.0")
    if sys.argv[1] == "--standby":
        # The parent supplies no target or session until the fresh foreground
        # check succeeds. EOF or an incomplete message cannot open a bus.
        import os
        line = sys.stdin.buffer.readline(8193)
        if len(line) > 8192 or not line.endswith(b"\n"):
            return None
        request, env = json.loads(line)
        for key in ("DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
            if key in env:
                os.environ[key] = env[key]
    else:
        request = json.loads(sys.argv[1])
    pid, rect, browser, find_bar, *options = request
    from gi.repository import Atspi
    Atspi.set_timeout(100, 300)
    Atspi.init()
    # GTK4 on Wayland returns (0, 0) for every SCREEN position. WINDOW
    # coordinates are relative to the same frame we verify in Hyprland.
    space = Atspi.CoordType.SCREEN if browser else Atspi.CoordType.WINDOW
    return inspect(Atspi.get_desktop(0), pid, rect, browser, space, find_bar,
                   browser and options == [True], browser and options == ["scroll"],
                   browser and options == ["afterPageKey"])


if __name__ == "__main__":
    import os
    try:
        reply = json.dumps(main())
    except Exception:
        reply = "null"
    # One reply on a pipe is the only output of this short-lived reader.
    # Flush it before closing all descriptors without Python module teardown.
    print(reply, flush=True)
    os._exit(0)

