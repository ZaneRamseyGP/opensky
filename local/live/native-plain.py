"""Things in a web page or web-based app that a person can press, point at or
drag, but that nothing calls a control: a <div> with a click handler, a row
that can be dragged, a grip made of dots, a card that shows its buttons only
under the pointer. Used by native-read.py, which owns every rule about what may
be read. This only says "here is a line of words and this is its place".

What is found is marked, and judged more strictly than a stated control:
  plain="click"  the page listens for a click there
  plain="text"   only words in a list or card. Whether it does anything is unknown
  plain="drawn"  a picture, a sign or something only drawn, with nothing known but its place
"reacts" says that something around it on the page listens for clicks.

ordinary() does the same for windows that are no page: rows of plain boxes that
can only be dragged, pictures, and places an app draws itself.
"""
import re
import unicodedata

A = "org.a11y.atspi.Action"
BOXES = {"section", "panel", "landmark", "grouping", "unknown", "filler", "article", "static", "label", "list-item",
         "paragraph", "table-cell", "image", "canvas"}
PICTURES = {"image", "icon", "canvas", "drawing-area", "animation"}
# Drawn as a grip: braille dots, stacked dots or lines. Words never count.
GRIP = re.compile(r"[\u2800-\u28ff⋮⋯⁞∷∶፧፨⠿⣿☰≡≣⁝︙┇┋║‖⇅⇵↕⬍:·•.\s]{1,6}")
MOST = 120      # Plain things in one window.
DRAWN = 40      # Pictures and signs among them.
ASK = 260       # Things that are asked whether they listen for a click.
TALL = 170
WIDE = 480      # A picture may be larger than a line.


def letters(text):
    return any(ch.isalnum() for ch in text or "")


def grip(text):
    return bool(text and text.strip() and GRIP.fullmatch(text) and text.strip() not in {".", "·", "•", ":"})


def sign(text):
    """One mark that stands for a button, such as a plus, a cross, a star or an arrow."""
    text = (text or "").strip().replace("\ufe0f", "")
    return 0 < len(text) <= 2 and text not in {"=", "~", "|", "°", "©", "®", "™", "¦"} and all(
        unicodedata.category(c) in {"So", "Sm"} or c in "‹›«»…" for c in text)


def tell(reader, nodes, tools):
    """Reads their tips, from what the app says about them."""
    got = reader.many([(*n.key, "org.freedesktop.DBus.Properties", "Get", "(ss)", ("org.a11y.atspi.Accessible", "Description")) for n in nodes])
    for n, says in zip(nodes, got):
        n.tip = tools.tidy(says[0]) if says and isinstance(says[0], str) else ""


def beside(n, cells, text, most=40):
    """The nearest words, to say where something without a name is."""
    x, y, w, h = n.box
    best = None
    # Words in the same small box belong to it: "Oak shed ▾" over a heading.
    home = n.up
    while home is not None and home.up is not None and home.box and home.box[2] <= w + 8:
        home = home.up
    if home is not None and not (home.box and home.box[3] <= max(60, 2 * h)):
        home = None
    def cell(k):
        up = k.up
        return up.box if up is not None and up.box and len(up.kids) == 1 and up.box[3] <= k.box[3] + 16 else k.box
    own = cell(n)

    def joined(k):
        """Chromium leaves plain boxes out. The parts of one line still touch and are as high."""
        o = cell(k)
        return abs(o[1] - own[1]) <= 3 and abs(o[3] - own[3]) <= 4 and max(own[0] - o[0] - o[2], o[0] - own[0] - own[2]) <= 12
    for k in cells:
        if k is n or not k.box or not letters(text(k)):
            continue
        a, b, c, d = k.box
        across, down = max(a - x - w, x - a - c, 0), max(b - y - h, y - b - d, 0)
        # On the same line it may be further away than above or below, and in the
        # same row anywhere: the dots at the end of a line are about its words.
        if across and down or down > most or across > 4 * most and not (joined(k) or home is not None and home.holds(k)):
            continue
        gap = (0 if joined(k) else across / 3) + down + (0 if home is None or home.holds(k) else most)
        if best is None or gap < best[0]:
            best = gap, text(k)
    return best[1][:80] if best else ""


def renaming(n, words):
    """The rows before and after the one that holds only this field, as when a line of a
    list is being renamed in its place. The words above it are another line's then."""
    def between(before, after):
        side = [words(k)[0][:32] for k in (before, after) if k]
        return "text of the line " + ("between “" + "” and “".join(side) + "”" if len(side) == 2 else ("after" if before else "before") + " “" + side[0] + "”")

    # Lines whose own boxes are left out of the tree: evenly spaced words, a deeper level further in.
    middle = lambda k: k.box[1] + k.box[3] / 2
    if n.up is not None and n.box and not any(k is not n and "editable" in k.states for k in n.up.kids):
        edge = sorted((k for k in n.up.kids if k is n or k.shown and k.box and abs(k.box[0] - n.box[0]) <= 120 and k.box[3] <= 60 and words(k)), key=middle)
        first = last = edge.index(n)
        step = min((abs(middle(k) - middle(n)) for k in (edge[max(0, first - 1)], edge[min(len(edge) - 1, last + 1)]) if k is not n), default=0)
        even = lambda a, b: abs(middle(b) - middle(a) - step) <= 3
        while first and even(edge[first - 1], edge[first]):
            first -= 1
        while last + 1 < len(edge) and even(edge[last], edge[last + 1]):
            last += 1
        if step >= 12 and last - first >= 3:
            at = edge.index(n)
            return between(edge[at - 1] if at > first else None, edge[at + 1] if at < last else None)
    b = n
    for _ in range(4):
        if b.up is None or not b.box or words(b):
            return None
        kids = [k for k in b.up.kids if k.shown and k.box and k.role == b.role
                and abs(k.box[2] - b.box[2]) <= 3 and abs(k.box[3] - b.box[3]) <= 3]
        if len(kids) >= 4 and all(k is b or words(k) and not any("editable" in x.states for x in k.below()) for k in kids):
            at = kids.index(b)
            return between(kids[at - 1] if at else None, kids[at + 1] if at + 1 < len(kids) else None)
        b = b.up
    return None


def alikes(kids):
    """The ones with the same width or height as another."""
    return [k for k in kids if sum(abs(k.box[2] - o.box[2]) <= 3 or abs(k.box[3] - o.box[3]) <= 3 for o in kids) >= 2]


def holds_items(n, words):
    """Whether this box is only a frame around several items of their own, such as a
    row of chips or a menu. Each has room around its words. The lines of a card don't."""
    for u in [n, *n.below()]:
        kids = [k for k in u.kids if k.shown and k.box and k.role in BOXES - {"image", "static", "label", "paragraph"}]
        for role in {k.role for k in kids}:
            own = [(k, words(k)) for k in alikes([k for k in kids if k.role == role])]
            own = [(k, w) for k, w in own if w and k.box[3] - max(x.box[3] for x in w) >= 8]
            if len(own) >= 2 and (u is not n or len(own) == len(kids)):
                return True
    return False


def add(reader, win, controls, cells, tools):
    """Adds what it finds to "controls". "tools" are the helpers of native-read.py."""
    pages = [n for n in win.nodes if n.role in tools.documents and n.box]
    if not pages:
        return
    page = pages[0]
    kinds = set(tools.kinds)
    taken = [c["node"] for c in controls]
    # A box around one of these is a part of a form, no thing of its own.
    fields = [c["node"] for c in controls if c["kind"] in tools.fields | {"checkbox", "radio"}]
    known = set(map(id, taken))
    labels = {k for c in controls for k in c.get("labels", [])}
    listed = {id(c["node"]) for c in controls if c["kind"] == "row"}
    free = {id(n) for n in cells}

    def inner(n):
        """Not inside something that is a control already, or shown for a moment only."""
        return page.holds(n) and not any(
            id(u) in known or u.role in kinds or u.role in tools.notices or u.role in tools.menus or u.role == "tool-tip"
            for u in n.above() if u is not page)

    def words(n):
        return [k for k in (reader.words_in(n) or ([n] if id(n) in free else []))]

    def text(k):
        return tools.tidy(k.name)

    asked = []
    for n in win.nodes:
        if (len(asked) < ASK and n.shown and n.box and id(n) not in known and n.role in BOXES and min(n.box[2:]) >= 6
                and n.box[3] <= (WIDE if n.role in PICTURES else TALL) and inner(n) and (not n.up or n.up.box != n.box or n.role != "static")):
            asked.append(n)
    got = reader.many([(*n.key, A, "GetName", "(i)", (0,)) for n in asked])
    pressed = [n for n, name in zip(asked, got) if name and name[0] == "click"]
    # One listener further up serves everything inside it. Which of these it cares
    # about, nobody says.
    under = {id(n) for n, name in zip(asked, got) if name and name[0] in ("click", "clickAncestor")}
    # The label of a field is pressed through its field.
    pressed = [n for n in pressed if n.role != "label" and n.key not in labels
               and not any(n.holds(t) for t in fields)]
    mine = []
    # What a page says about a picture is what its tip says.
    tell(reader, [n for n in asked if id(n) in under and not letters(text(n)) and not any(letters(text(k)) for k in words(n))], tools)

    def row(node, plain, parts, box=None):
        name = tools.join(text(k) for k in parts if letters(text(k)))
        if not name or len(name) > 200 or len(mine) >= MOST:
            return None
        spot = next((k for k in parts if letters(text(k)) and k.box), node)
        mine.append(dict(node=node, kind="row", plain=plain, own=name, name=name, by="name", cells=parts,
                         line=box or node.box, spot=spot.box, reacts=id(node) in under or any(id(k) in under for k in parts)))
        return mine[-1]

    used = set()
    for n in pressed:
        parts = words(n)
        if any(letters(text(k)) for k in parts):
            if len(parts) <= 6 and not holds_items(n, words) and row(n, "click", parts):
                used.update(map(id, parts))
        elif n.box[2] <= 80 and n.box[3] <= 80 and not any(n.holds(o) and n is not o for o in pressed):
            # A picture that can be pressed. Its tip may say what it does.
            mine.append(dict(node=n, kind="button", plain="click", own="", name=n.tip, by="tooltip" if n.tip else "row"))
            used.update(map(id, parts))

    # Cards or rows that are boxes of their own, next to each other.
    left = [n for n in win.nodes if n.shown and n.box and not any(u.role in kinds or id(u) in listed for u in n.above())]
    for up in left:
        if up.role in kinds or not page.holds(up):
            continue
        kids = [k for k in up.kids if k.shown and k.box and k.role in BOXES - {"image", "canvas", "static", "label", "paragraph"}
                and k.box[3] <= TALL and id(k) not in known and not any(m["node"] is k for m in mine)]
        for role in {k.role for k in kids}:
            alike = [k for k in alikes([k for k in kids if k.role == role]) if not holds_items(k, words)]
            # A menu that hangs out of a card is not part of its words.
            parts = [[w for w in words(k) if id(w) not in used and tools.has(k.box, tools.middle(w.box))] for k in alike]
            if len(alike) < 2 or not all(1 <= len(p) <= 6 for p in parts) or any(
                    any(k.holds(t) for t in fields) for k in alike):
                continue
            for k, p in zip(alike, parts):
                if inner(k) and row(k, "text", p):
                    used.update(map(id, p))
    # Lines of words straight in one box.
    groups = {}
    for n in cells:
        if id(n) in used or n.key in labels or not n.box or not inner(n) or any(
                u.role in {"heading"} | tools.rows for u in [n, *n.above()]):
            continue
        up = n.up
        while up is not None and up.role in tools.words:
            up = up.up
        if up is not None and up.box:
            groups.setdefault(id(up), (up, []))[1].append(n)
    for up, found in groups.values():
        lines = []
        for n in sorted(found, key=lambda n: (n.box[1] + n.box[3] / 2, n.box[0])):
            at = n.box[1] + n.box[3] / 2
            if lines and abs(lines[-1]["at"] - at) <= max(4, min(n.box[3], lines[-1]["tall"]) / 2):
                lines[-1]["cells"].append(n)
            else:
                lines.append(dict(at=at, tall=n.box[3], cells=[n]))
        lines = [line for line in lines if any(letters(text(k)) for k in line["cells"])]
        if len(lines) < 2 or len(lines) > 80:
            continue
        x, w = up.box[0], up.box[2]
        for i, line in enumerate(lines):
            before = (line["at"] - lines[i - 1]["at"]) / 2 if i else None
            after = (lines[i + 1]["at"] - line["at"]) / 2 if i + 1 < len(lines) else None
            half = min(v for v in (before, after) if v is not None)
            half = max(line["tall"] / 2, min(half, 40))
            box = (x, line["at"] - half, w, 2 * half)
            parts = sorted(line["cells"], key=lambda n: n.box[0])
            node = next(k for k in parts if letters(text(k)))
            if row(node, "text", parts, tools.meet(box, up.box)):
                used.update(map(id, parts))
    # Grips and small pictures on such a line belong to it.
    rows = [m for m in mine if m["kind"] == "row"]
    for n in win.nodes:
        if not n.shown or not n.box or id(n) in known or max(n.box[2:]) > 48 or any(id(u) in known for u in n.above()):
            continue
        dots = n.role in tools.words and grip(text(n))
        if not dots and (n.role != "image" or letters(text(n)) and len(text(n)) > 40):
            continue
        at = tools.middle(n.box)
        line = min((m for m in rows if tools.has(m["line"], at)), key=lambda m: m["line"][2] * m["line"][3], default=None)
        if line is None:
            continue
        name = (text(n) if letters(text(n)) else "drag handle" if dots else "picture") + " in row " + line["name"]
        mine.append(dict(node=n, kind="image", plain=line["plain"], own="", name=name, by="row", row=line["name"]))
    # A word of its own on such a page, such as "Save", and the small pictures and
    # signs that no line took.
    for n in cells:
        if (id(n) in under and id(n) not in used and n.key not in labels and inner(n) and n.box[3] <= 48
                and letters(text(n)) and len(text(n)) <= 40 and row(n, "text", [n])):
            used.add(id(n))
    seen = {id(m["node"]) for m in mine} | {id(k) for m in mine for k in m["node"].below() if m["kind"] != "row"}
    drawn(win, [n for n in asked if id(n) in under and id(n) not in seen and inner(n)], mine, cells, tools)
    # Where the words stand, to tell a tip from words that change elsewhere.
    win.words = [(text(n), n.box) for n in cells if letters(text(n)) and len(text(n)) <= 80][:120]
    controls += mine
    controls.sort(key=lambda c: c["node"].order)


def drawn(win, nodes, mine, cells, tools):
    """Small pictures, signs and empty boxes. A box around only one picture counts as the
    picture, because it is what listens, and what has the tip."""
    text = lambda k: tools.tidy(k.name)
    rows = [m for m in mine if m["kind"] == "row"]
    taken, found = set(), []
    for n in nodes:
        inside = [k for k in n.below() if k.shown and k.box and min(k.box[2:]) >= 1]
        if n.role in tools.words and not sign(text(n)):
            continue
        # Nothing in it, or only one picture or sign that fills most of it.
        if any(not (k.role in PICTURES or sign(text(k)) or not k.kids and not text(k) or len(k.kids) == 1) for k in inside):
            continue
        if sum(k.role in PICTURES or bool(sign(text(k))) for k in inside) > 1:
            continue
        w, h = n.box[2:]
        if min(w, h) < 8 or max(w, h) > (WIDE if n.role in PICTURES or n.tip else 80) or any(id(u) in taken for u in n.above()):
            continue
        if w * h > 0.2 * win.top.box[2] * win.top.box[3]:
            continue
        # An empty box that is long and thin is a line or a gap.
        if n.role not in PICTURES and not inside and not text(n) and not n.tip and max(w, h) > 3 * min(w, h):
            continue
        taken.add(id(n))
        found.append(n)
    # What has a tip was meant to be pointed at.
    found.sort(key=lambda n: (not n.tip, n.order))
    for n in found[:DRAWN]:
        own = text(n) or next((text(k) for k in n.below() if text(k)), "")
        at = tools.middle(n.box)
        line = min((m for m in rows if tools.has(m["line"], at)), key=lambda m: m["line"][2] * m["line"][3], default=None)
        place = n.box if n.clip is None else tools.meet(n.clip, n.box)
        if min(place[2:]) < 4:
            continue
        name = own if letters(own) else n.tip or (own + " in row " + line["name"] if own and line else own)
        mine.append(dict(node=n, kind="image", plain="drawn", own=own, name=name, by="name" if letters(own) else "tooltip" if n.tip else "row",
                         **({"row": line["name"]} if line else {}), near=beside(n, cells, text)))


def ordinary(reader, win, controls, cells, tools):
    """The same for a window that is no page. Nothing here says that it can be pressed."""
    if any(n.role in tools.documents or n.role.startswith("document-") for n in win.nodes):
        return
    kinds = set(tools.kinds)
    text = lambda k: tools.tidy(k.name)
    # A row without words is never offered. Its picture can be.
    taken = [c["node"] for c in controls if c["kind"] != "row" or c["name"]]
    fields = [c["node"] for c in controls if c["kind"] in tools.fields | {"checkbox", "radio"}]
    known = set(map(id, taken))
    labels = {k for c in controls for k in c.get("labels", [])}
    rowed = {id(c["node"]) for c in controls if c["kind"] == "row" and c["name"]}
    shut = kinds | tools.menus | tools.notices | {"tool-tip", "scroll-bar", "separator", "terminal", "password-text", "title-bar"}
    free = {id(n) for n in cells}
    mine = []

    def inner(n):
        return not any(u.role in shut or id(u) in known for u in [n, *n.above()])

    def words(n):
        return [k for k in [n, *n.below()] if id(k) in free and letters(text(k))]

    def rows(up, kids, boxes=None):
        """Three or more, or two with a handle: two boxes alike are any two boxes."""
        out = []
        for i, k in enumerate(kids):
            parts = words(k)
            name = tools.join(text(p) for p in parts)
            if not 1 <= len(parts) <= 6 or not name or len(name) > 200 or any(p.key in labels for p in parts):
                return
            if any(id(t) in rowed and tools.has((boxes or {}).get(i) or k.box, tools.middle(t.box)) for t in taken if t.box):
                return  # The app has rows of its own there.
            out.append(dict(node=k, kind="row", plain="text", own=name, name=name, by="name", cells=parts,
                            line=(boxes or {}).get(i) or k.box, spot=parts[0].box))
        if len(mine) + len(out) <= MOST:
            mine.extend(out)

    for up in win.nodes:
        if not up.shown or not up.box or len(up.kids) < 2 or not inner(up):
            continue
        kids = [k for k in up.kids if k.shown and k.box and 14 <= k.box[3] <= TALL and k.box[2] >= 40 and id(k) not in known]
        for role in {k.role for k in kids} & (BOXES | tools.rows) - {"image", "static", "label", "paragraph", "table-cell"}:
            alike = [k for k in alikes([k for k in kids if k.role == role]) if words(k)
                     and not any(k.holds(t) for t in fields)]
            # One after the other, not one over the other as pages are.
            alike.sort(key=lambda k: (k.box[1], k.box[0]))
            if any(b.box[1] < a.box[1] + a.box[3] - 2 and b.box[0] < a.box[0] + a.box[2] - 2 for a, b in zip(alike, alike[1:])):
                continue
            pictures = sum(any(d.role in PICTURES for d in k.below()) for k in alike)
            if len(alike) >= (2 if role in tools.rows or pictures == len(alike) else 3):
                rows(up, alike)
        # Words straight in one box, evenly under each other, as some toolkits give a list.
        straight = sorted((k for k in up.kids if id(k) in free and letters(text(k)) and k.key not in labels), key=lambda k: k.box[1])
        steps = [b.box[1] - a.box[1] for a, b in zip(straight, straight[1:])]
        if len(straight) >= 3 and min(steps) >= 24 and max(steps) - min(steps) <= 3 and max(k.box[0] for k in straight) - min(k.box[0] for k in straight) <= 3:
            half = min(steps) / 2
            rows(up, straight, {i: tools.meet((up.box[0], k.box[1] + k.box[3] / 2 - half, up.box[2], 2 * half), up.box) for i, k in enumerate(straight)})
    looks = []
    for n in win.nodes:
        if (n.shown and n.box and n is not win.top and len(looks) < ASK and min(n.box[2:]) >= 8 and inner(n)
                and (n.role in PICTURES | {"panel", "filler", "unknown", "grouping", "section", "label", "static"})
                and not any(id(u) in rowed for u in n.above())):
            looks.append(n)
    tell(reader, looks, tools)
    drawn(win, looks, mine, cells, tools)
    controls += mine
    controls.sort(key=lambda c: c["node"].order)
