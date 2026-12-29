"""The windows of one task as text, and the few things that can be done to what
has a name in them. For all-text.js. Started once for a task, one line a request.

What an app says about itself is data. The caller picks the windows, and checks
them with the compositor before and after. Nothing here chooses anything: each
step names one thing, and is only done when exactly that is there.

First line in: the session's bus addresses. Then one JSON request a line:
  {"id":1,"do":"texts","windows":[...]}                 what they hold
  {"id":2,"do":"press",...,"kind","name","nth","ms"}    a link, button or tab, and what the window shows then
  {"id":3,"do":"after",...,"from":"<digest>","ms"}      once it shows something else, and that stays
  {"id":4,"do":"focus",...,"name","nth","value"}        gives a field the keyboard, unless it holds the value
  {"id":5,"do":"holds",...,"name","nth","value","ms"}   whether a field holds it now
  {"id":6,"do":"choose",...,"name","nth","value"}       a choice of a menu, or a tick on or off
  {"id":7,"do":"edit",...,"edits":[{"line","was","text","new"}]}  whole lines of a text
  {"id":8,"do":"end",...,"line","was"}                  the caret to the end of a paragraph
  {"id":8,"do":"file",...}                              the file it shows, and when that was written
  {"id":8,"do":"cell",...,"at":"B4"}                    the caret of a sheet
  {"id":8,"do":"chosen",...,"word":"oak"}               what is selected in a text, and where that word stands
  {"id":9,"do":"rows",...,"at","rows","wide"}           what cells hold
  {"id":9,"do":"show",...,"name"}, {"do":"scroll","way","times"}   brings a part of the page into view
  {"id":9,"do":"links",...}, {"do":"follow","at","to"}  where the links of a page lead, and a press on one of them
  {"id":9,"do":"bar",...,"take"}                        the address field of a browser: has it the keyboard, and what stands in it
"""
import hashlib
import importlib.util
import json
import os
import re
import stat
import sys
import time

spec = importlib.util.spec_from_file_location(
    "native_read", os.path.join(os.path.dirname(os.path.abspath(__file__)), "native-read.py"))
nr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nr)
A, C, T, P, Node = nr.A, nr.C, nr.T, nr.P, nr.Node
LONGEST = 6500  # ms, for a page that is slow
# Links that do something when they are opened. They are pressed only as a step of their own.
RISKY = re.compile(r"(?<![a-z])(log-?_?(out|off)|sign-?_?(out|off)|delete|remove|unsubscribe|cancel|buy|purchase|checkout|pay|order-now|confirm|approve|decline|accept|send|submit|download|export)(?![a-z])", re.I)
WAITING = re.compile(r"^(\.{2,5}|…)$|^(loading|please wait|one moment)\b[\s.…]*$|^loading\b.{0,30}(\.\.\.|…)$", re.I)
ACTION, EDIT, TABLE = ["org.a11y.atspi." + n for n in ("Action", "EditableText", "Table")]
SPONSOR = re.compile(r"(sponsored|ad|promoted|gesponsert|anzeige|patrocinado|sponsorisé|sponsorizzato|gesponsord|my ad cent(er|re)|why this ad\??|about this ad)( ?[·•:].*)?$", re.I)
YOUNG = 0.8     # Seconds in which a question of the browser takes no press.
NONE = "/org/a11y/atspi/null"
MOST = 4000     # Things in one window.
LONG = 9000     # Letters of one window in one answer.
ROOM = (60, 16)  # Rows and columns of a sheet that are looked at.
PRESS = {"link": "link", "button": "button", "push-button": "button", "push-button-menu": "button", "page-tab": "tab"}
FIELD = {"entry": "field", "text": "field", "spin-button": "field", "date-editor": "field", "password-text": "field"}
TICK = {"check-box": "tick", "radio-button": "choice", "switch": "tick", "toggle-button": "tick"}
BLOCK = {"section", "paragraph", "static", "heading", "panel", "list-item", "label"}
ITEM = {"menu-item", "check-menu-item", "radio-menu-item"}
QUIET = {"scroll-bar", "separator", "menu-bar", "tool-tip", "filler-", "icon", "image", "progress-bar"}
flat = lambda s: " ".join(str(s or "").replace("\ufffc", " ").split())
LINES = re.compile(r"\r\n|[\n\u2029\u2028]")


class Page:
    """The lines of one window, and what in them has a name."""

    def __init__(self):
        self.lines, self.now, self.things, self.count, self.last = [], [], [], {}, ""
        self.words, self.open, self.unseen, self.slit = [], None, False, False

    def put(self, words):
        if words:
            self.now.append(words)

    def tick(self, kind, name, node, on, off, sure=None):
        """A tick. One without a name of its own gets the words behind it, else those before it.
        In the window of an app the place on the screen has said it (sure), or nobody can."""
        if sure is not None:
            name = name if sure else "unclear"
            return self.put(f"[{kind} {self.thing(kind, name, node, value=on, sure=sure)} = {on}{off}]")
        self.now.append("")
        self.open = (len(self.now) - 1, kind, node, on, off)
        if name:
            self.named(name)

    def named(self, name):
        if self.open:
            (at, kind, node, on, off), self.open = self.open, None
            self.now[at] = f"[{kind} {self.thing(kind, name, node, value=on)} = {on}{off}]"

    def end(self, lead=""):
        self.named(self.last)
        line = " ".join(self.now).strip()
        self.now = []
        line = re.sub(r"^[•◦▪‣·]\s+", "", line)
        if line and line not in "•◦▪‣·-":
            self.lines.append(lead + line)

    def thing(self, kind, name, node, **more):
        n = self.count[(kind, name)] = self.count.get((kind, name), 0) + 1
        if kind in ("field", "menu", "tick") and "showing" not in node.states:
            more["away"] = True
        self.things.append(dict(kind=kind, name=name, nth=n, node=node, line=len(self.lines), **more))
        return name + (f" #{n}" if n > 1 else "")


class Texts(nr.Reader):
    def __init__(self, *args, **more):
        super().__init__(*args, **more)
        self.kept = {}  # What each window held when it was last read.
        self.asks = {}  # When a question of the browser was first seen over its page.

    def tree(self, roots, closed=()):
        """Everything shown below these. Answers whether that was all."""
        level, seen, total, whole = list(roots), {n.key for n in roots}, 0, True
        while level:
            ask = [n for n in level if n.count and n.count <= 1500 and (n.role not in closed or n.up is not None and (n.up.role == "combo-box" or n.role != "document-spreadsheet" and any(u.role == "document-web" for u in n.above())))]
            whole = whole and all(n.count <= 1500 for n in level)
            got = self.many([(*n.key, A, "GetChildren", "", ()) for n in ask])
            following = []
            for n, kids in zip(ask, got):
                for k in (kids[0] if kids else []):
                    k = tuple(k)
                    if k[1] != NONE and k not in seen:
                        seen.add(k)
                        n.kids.append(Node(k, n))
                following += n.kids
            total += len(following)
            if total > MOST:
                return False
            self.facts(following)
            level = following
        return whole

    def text_of(self, nodes):
        got = self.many([(*n.key, T, "GetText", "(ii)", (0, -1)) for n in nodes])
        return [g[0].replace("\ufffc", "") if g and isinstance(g[0], str) else "" for g in got]

    # ---- one window ----
    def window(self, win):
        got = self.whole(win)
        self.kept[win.want["address"]] = got
        if win.kit == "chromium" and got["kind"] == "window":
            was = self.asks.get(win.want["address"])
            if not was or was[0] != got["digest"]:
                self.asks[win.want["address"]] = (got["digest"], self.clock())
        else:
            self.asks.pop(win.want["address"], None)
        return got

    def whole(self, win):
        """dict(kind, lines, things, whole) for a window of match()."""
        table = self.sheet(win) if win.kit != "chromium" and re.search(r"calc|sheet|gnumeric", str(win.want.get("class")) + " " + win.want["title"], re.I) else None
        if table:
            return self.table(win, table)
        whole = self.tree([win.top], {"menu-bar", "menu", "popup-menu", "document-spreadsheet"})
        if win.kit != "chromium":
            self.upright(win.top)
        if win.kit == "gtk3":
            self.mark([n for n in win.top.below() if n.role == "combo-box"])
        every = [win.top, *win.top.below()]
        shown = lambda n: n.shown
        pages = [n for n in every if n.role in ("document-web", "document-frame") and shown(n) and not any(u.role in ("document-web", "document-frame") for u in n.above())]
        if win.kit == "chromium" and pages:
            page = max(pages, key=lambda n: n.raw[2] * n.raw[3] if n.raw else 0)
            inside = {n.key for n in page.below()}
            slips = sum(n.role == "page-tab" and n.key not in inside for n in every)
            return dict(self.page(page), whole=whole, kind="page", slips=slips)
        papers = [n for n in every if n.role == "document-text" and shown(n)]
        if papers:
            return dict(self.paper(papers[0]), whole=False, kind="document")
        texts = [n for n in every if n.role in ("text", "entry") and shown(n) and "editable" in n.states]
        large = [n for n in texts if n.raw and n.raw[3] >= 90]
        if len(large) == 1:
            n = large[0]
            lines = LINES.split(self.text_of([n])[0])
            return dict(kind="text", whole=True, lines=lines, things=[], text=n, digest=self.digest(lines))
        return dict(self.page(win.top, self.labels(win.top) if win.kit != "chromium" else None), whole=whole, kind="window", kit=win.kit)

    def mark(self, menus):
        """GTK 3 doesn't say of a choice that it is the one of now. The menu says which it is."""
        got = self.many([(*n.key, "org.a11y.atspi.Selection", "GetSelectedChild", "(i)", (0,)) for n in menus])
        for n, now in zip(menus, got):
            for k in n.below():
                if k.role in ("menu-item", "list-item"):
                    k.states = frozenset(k.states - {"selected"} | ({"selected"} if now and now[0] and tuple(now[0]) == tuple(k.key) else set()))

    @staticmethod
    def upright(top):
        """Some apps tell what is in a window from the bottom to the top. How it stands on the
        screen counts."""
        def way(kids):
            on = back = 0
            for a, b in zip(kids, kids[1:]):
                if not a.raw or not b.raw or not a.shown or not b.shown or min(*a.raw[2:], *b.raw[2:]) <= 0:
                    continue
                (x, y, w, h), (c, d, e, f) = a.raw, b.raw
                if y + h <= d + 1 or (abs(y - d) < max(h, f) and x + w <= c + 1):
                    on += 1
                elif d + f <= y + 1 or (abs(y - d) < max(h, f) and c + e <= x + 1):
                    back += 1
            return on, back
        nodes = [n for n in [top, *top.below()] if len(n.kids) > 1]
        ways = [way(n.kids) for n in nodes]
        if sum(b for _, b in ways) <= sum(o for o, _ in ways):
            return
        for n, (on, back) in zip(nodes, ways):
            if back <= on:
                continue
            # Row by row. What says no place, such as what is scrolled away, stays behind the one
            # before it in the tree read backwards; before the first that says one, in front of it.
            kids, spots = n.kids[::-1], {}
            placed = [i for i, k in enumerate(kids) if k.raw and k.raw[3] > 0]
            x, y, w, h = kids[placed[0]].raw
            last = (x - 10**6, y, w, h)
            for i, k in enumerate(kids):
                if i in placed:
                    last = k.raw
                elif i > placed[-1]:
                    last = (10**6, *last[1:])
                spots[id(k)] = last
            rows = []
            for k in sorted(kids, key=lambda k: spots[id(k)][1] + spots[id(k)][3] / 2):
                x, y, w, h = spots[id(k)]
                if rows and y + h / 2 < rows[-1][0]:
                    rows[-1][1].append(k)
                else:
                    rows.append((y + h, [k]))
            n.kids[:] = [k for _, row in rows for k in sorted(row, key=lambda k: spots[id(k)][0])]

    def labels(self, top):
        """What the fields of an app are called: id -> words, or None where nobody can say. The
        name the app gives, then the words it says belong to the field, then the words that stand
        right beside it or over it. Never only what was read before it."""
        every = [n for n in top.below() if n.shown]
        there = [n for n in top.below() if "visible" in n.states and "defunct" not in n.states]
        fields = [n for n in there if n.role in FIELD or n.role == "combo-box"]
        ticks = [n for n in there if n.role in TICK and not any(u.role == "combo-box" for u in n.above())]
        words = [n for n in every if n.role in ("static", "label") and re.search(r"\w", flat(n.name)) and n.raw and min(n.raw[2:]) > 0]
        inside = {id(k) for f in [*fields, *ticks] for k in f.below()}
        words = [n for n in words if id(n) not in inside]
        says = self.many([(*n.key, A, "GetRelationSet", "", ()) for n in [*fields, *ticks]])
        ties = {id(f): [tuple(t) for kind, to in (s[0] if s else []) if kind == 2 for t in to][:3] for f, s in zip([*fields, *ticks], says)}
        lost = list(dict.fromkeys(k for ks in ties.values() for k in ks))
        names = {k: flat(v[0]) if v and isinstance(v[0], str) else "" for k, v in zip(lost, self.many([(*k, P, "Get", "(ss)", (A, "Name")) for k in lost]))}
        def ticked(n):
            """Words right behind a tick are the tick's, not the name of a field below them."""
            a, b, _, d = n.raw
            return any(-2 <= a - t.raw[0] - t.raw[2] <= 24 and min(b + d, t.raw[1] + t.raw[3]) - max(b, t.raw[1]) > 0.5 * min(d, t.raw[3]) for t in ticks if t.shown and t.raw and min(t.raw[2:]) > 0)
        ways = {}  # Which box -> whether the words of a field are always told right before it there.
        out, taken = {}, {}  # taken: the words that name a field -> whether they stand over it
        for f in fields:
            choices = {flat(k.name) for k in f.below()} if f.role == "combo-box" else set()
            own = [flat(f.name), " ".join(names[k] for k in ties[id(f)] if k not in {n.key for n in f.below()})]
            name = next((s for s in own if re.search(r"\w", s) and s not in choices), None)
            if name is None and f.raw and f.shown:
                x, y, w, h = f.raw
                row = [(x - a - c, n) for n in words for a, b, c, d in [n.raw] if a + c <= x + 2 and min(y + h, b + d) - max(y, b) > 0.5 * min(h, d)]
                over = [(y - b - d, n) for n in words for a, b, c, d in [n.raw] if -2 <= y - b - d <= 40 and min(x + w, a + c) > max(x, a) and not ticked(n)]
                near = min(row, key=lambda t: t[0], default=None) or min(over, key=lambda t: t[0], default=None)
                name = near and flat(near[1].name)
                if near:
                    taken[id(near[1])] = taken.get(id(near[1])) or not row
                    ways.setdefault(id(f.up), []).append(self.led_by(f) is near[1])
            out[id(f)] = name or None
        # What is scrolled away says no place. What is seen of the same box shows how it is told.
        for f in fields:
            if out[id(f)] is None and not f.shown:
                way, lead = ways.get(id(f.up), []), self.led_by(f)
                if len(way) > 1 and all(way) and lead is not None:
                    out[id(f)] = flat(lead.name)
        for t in ticks:
            own = [flat(t.name), flat(" ".join(k.name for k in t.below() if k.role in ("static", "label"))), " ".join(names[k] for k in ties[id(t)])]
            out[id(t)] = next((s for s in own if re.search(r"\w", s)), None)
        out.update(self.beside([t for t in ticks if not out[id(t)] and t.shown], [n for n in every if n.role in FIELD or n.role in TICK or n.role in PRESS or n.role in ("combo-box", "slider")],
                               [n for n in words if n.key not in lost], taken))
        return out

    @staticmethod
    def led_by(f):
        """The words told right before this field in the same box."""
        i = next((i for i, k in enumerate(f.up.kids) if k is f), 0) if f.up is not None else 0
        lead = f.up.kids[i - 1] if i else None
        return lead if lead is not None and lead.role in ("static", "label") and re.search(r"\w", flat(lead.name)) else None

    @staticmethod
    def beside(ticks, controls, words, taken):
        """What ticks without a name are called: id -> words, or None. The words stand at their left
        or at their right; which of the two, a whole row has to show, else the rows that do."""
        def level(n, m):
            (_, y, _, h), (_, b, _, d) = n.raw, m.raw
            return min(y + h, b + d) - max(y, b) > 0.5 * min(h, d)

        def next_to(t, right):
            x, _, w, _ = t.raw
            gap = (lambda n: n.raw[0] - x - w) if right else (lambda n: x - n.raw[0] - n.raw[2])
            row = [n for n in words if gap(n) >= -2 and level(t, n) and not (right if taken.get(id(n)) is False else id(n) in taken)]
            near = min(row, key=gap, default=None)
            if near is None or any(c is not t and c.raw and min(c.raw[2:]) > 0 and level(t, c) and -2 <= gap(c) < gap(near) for c in controls):
                return None
            # Two lines of words beside one tick: the upper one is its name.
            a, _, c, _ = near.raw
            return min((n for n in row if n.raw[0] < a + c and a < n.raw[0] + n.raw[2]), key=lambda n: n.raw[1])

        rows, found = [], {}
        for t in sorted((t for t in ticks if t.raw and min(t.raw[2:]) > 0), key=lambda t: t.raw[1]):
            if rows and level(rows[-1][0], t):
                rows[-1].append(t)
            else:
                rows.append([t])
        sides = []
        for row in rows:
            can = [[next_to(t, right) for t in row] for right in (False, True)]
            sides.append((row, can, [i for i in (0, 1) if None not in can[i]]))
        clear = {fit[0] for _, _, fit in sides if len(fit) == 1}
        for row, can, fit in sides:
            side = fit[0] if len(fit) == 1 else next(iter(clear)) if len(fit) == 2 and len(clear) == 1 else None
            if side is not None:
                found.update((id(t), n) for t, n in zip(row, can[side]))
        used = [id(n) for n in found.values()]
        return {id(t): flat(found[id(t)].name) if id(t) in found and used.count(id(found[id(t)])) == 1 else None for t in ticks}

    @staticmethod
    def digest(lines):
        return hashlib.sha1("\n".join(lines).encode("utf8", "replace")).hexdigest()[:16]

    def paper(self, top):
        nodes = [n for n in top.below() if n.role in ("paragraph", "heading") and n.name is not None]
        lines = self.text_of(nodes)
        return dict(lines=lines, things=[], paragraphs=nodes, digest=self.digest(lines))

    def page(self, top, called=None):
        every = [top, *top.below()]
        fields = [n for n in every if n.role in FIELD and n.role != "password-text"]
        held = dict(zip(map(id, fields), self.text_of(fields)))
        dates = {id(n): self.date(n) for n in fields if n.role == "date-editor"}
        p = Page()

        def words(n):
            return flat(n.name) or flat(" ".join(k.name for k in n.below() if k.role == "static"))

        left = top.raw[0] if top.raw else 0

        def unseen(n, p):
            """Words that nobody sees: far out at the left, or cut off by a box that is next to
            nothing. What is only scrolled away, also in a list of its own, has no such box."""
            x, _, w, h = n.raw or (left, 0, 99, 99)
            p.slit = p.slit or n.raw is not None and min(w, h) <= 6 and bool(n.kids)
            return p.unseen or w > 0 and x + w < left - 1000 or p.slit and "showing" not in n.states and max(w, h) > 0

        def below(n, p):
            kids, was = n.kids, p.unseen
            for i, k in enumerate(kids):
                # Something else with words lies right over it.
                p.unseen = was or k.raw is not None and any(over(k, o) for o in kids[i + 1:i + 5])
                walk(k, p)
            p.unseen = was

        def over(k, o):
            if not o.raw or k.role not in BLOCK or o.role not in BLOCK:
                return False
            (x, y, w, h), (a, b, c, d) = k.raw, o.raw
            wide, high = min(x + w, a + c) - max(x, a), min(y + h, b + d) - max(y, b)
            return w * h > 0 and wide > 0 and high > 0 and wide * high > 0.9 * w * h and d < 9 * h and any(q.role == "static" and flat(q.name) for q in [o, *o.below()])

        def walk(n, p):
            was, slit = p.unseen, p.slit
            p.unseen = unseen(n, p)
            step(n, p)
            p.unseen, p.slit = was, slit

        def step(n, p):
            r, s = n.role, n.states
            if "visible" not in s or "defunct" in s or r in QUIET:
                return
            if r == "static" or r == "label" and not n.kids:
                if n.name == "\n":
                    return p.end()
                text = flat(n.name)
                if p.unseen:
                    return
                if text:
                    p.named(text)
                    # The ":" between two fields is the name of neither.
                    if re.search(r"\w", text):
                        p.last = text
                    p.words.append((text, n))
                return p.put(text)
            off = "" if "sensitive" in s or "enabled" in s else ", greyed"
            if r in PRESS and not (r == "page-tab" and n.kids and any(k.role in FIELD for k in n.below())):
                name = words(n)
                return p.put(f"[{PRESS[r]} {p.thing(PRESS[r], name, n)}{off}]") if name else None
            # An entry of a list or a menu that opened in the page. A list of plain words is none.
            if r in ITEM or r == "list-item" and (n.up is not None and n.up.role == "list-box" or not n.kids):
                name = words(n)
                if name and not p.unseen:
                    p.end()
                    p.put(f"[choice {p.thing('choice', name, n, value='on' if s & {'selected', 'checked'} else 'off')}{off}]")
                    p.end()
                return
            sure = called is None or bool(called.get(id(n)))
            if r in FIELD:
                name = (called or {}).get(id(n)) or flat(n.name) or p.last
                value = "(hidden)" if r == "password-text" else flat(held.get(id(n)))
                how, date = "", dates.get(id(n))
                if date:
                    value, how = date["value"], f' ({date["how"]})'
                return p.put(f'[field {p.thing("field", name, n, value=value, sure=sure)} = "{value[:300]}"{how}{off}]')
            if r == "combo-box":
                name = (called or {}).get(id(n)) or flat(n.name) or p.last
                items = [k for k in n.below() if k.role in ("menu-item", "list-item")]
                now = next((flat(k.name) for k in items if "selected" in k.states), "")
                choices = [flat(k.name) for k in items]
                # A GTK 4 menu bears the name of its choice of now.
                if called and not now and flat(n.name) and (flat(n.name) in choices or not items):
                    now = flat(n.name)
                return p.put(f'[menu {p.thing("menu", name, n, choices=items, value=now, sure=sure)} = "{now}"' + (": " + " / ".join(choices[:40]) if choices else "") + f"{off}]")
            if r in TICK:
                name = (called or {}).get(id(n)) or flat(n.name) or words(n)
                p.named(p.last)
                return p.tick(TICK[r], name, n, "on" if "checked" in s or "pressed" in s else "off", off, None if called is None else sure)
            if r == "table-row":
                p.end()
                cells, first = [], len(p.things)
                for k in n.kids:
                    q = Page()
                    q.things, q.count, q.words, q.unseen, q.slit = p.things, p.count, p.words, p.unseen, p.slit
                    below(k, q)
                    q.end()
                    cells.append(" / ".join(q.lines))
                p.now = [" | ".join(cells)] if any(cells) else []
                for t in p.things[first:]:
                    t["line"] = len(p.lines)
                p.last = next((c for c in cells if c), "")
                return p.end()
            p.end()
            below(n, p)
            p.end("# " if r == "heading" else "- " if r == "list-item" else "")

        walk(top, p)
        p.end()
        self.rows(p)
        return dict(lines=p.lines, things=p.things, words=p.words, digest=self.digest(p.lines), at=top.key, busy="busy" in top.states)

    @staticmethod
    def rows(p):
        """What tells a thing from another of the same name: the words of its line, or of the lines
        before it. Neither numbers of ours nor what a field holds count."""
        bare = lambda l: re.sub(r' = (?:"[^"]*"|on|off)(?:: [^\]]*)?|, greyed(?=\])| #\d+(?=\]| =|: )', "", l)
        many, seen = {}, {}
        for t in p.things:
            many[t["kind"], t["name"]] = many.get((t["kind"], t["name"]), 0) + 1
        for t in p.things:
            t["many"] = many[t["kind"], t["name"]]
            if t["many"] < 2:
                continue
            i = min(t["line"], len(p.lines) - 1)
            row, own = bare(p.lines[i]) if i >= 0 else "", f'[{t["kind"]} {t["name"]}]'
            for j in range(i - 1, max(-1, i - 4), -1):
                if re.search(r"\w", row.replace(own, "")):
                    break
                row = bare(p.lines[j]) + "\n" + row
            # The same words twice: which of them it is.
            n = seen[t["kind"], t["name"], row] = seen.get((t["kind"], t["name"], row), 0) + 1
            t["row"] = row + (f"\n{n}" if n > 1 else "")

    # ---- a sheet ----
    def block(self, table, rows, wide):
        spots = [(r, c) for r in range(*rows) for c in range(*wide)]
        got = self.many([(*table, TABLE, "GetAccessibleAt", "(ii)", s) for s in spots])
        keys = [tuple(g[0]) if g and g[0][1] != NONE else None for g in got]
        says = self.many([(*(k or table), T, "GetText", "(ii)", (0, -1)) for k in keys])
        return {s: t[0] for s, k, t in zip(spots, keys, says) if k and t and isinstance(t[0], str) and t[0].strip()}

    def table(self, win, table):
        full, top = {}, 0
        while top < 300:
            more = self.block(table, (top, top + ROOM[0]), (0, ROOM[1]))
            full.update(more)
            top += ROOM[0]
            # A gap of twenty rows is the end of it.
            if max((r for r, _ in more), default=-1) < top - 20:
                break
        high = max((r for r, _ in full), default=-1) + 1
        wide = max((c for _, c in full), default=-1) + 1
        letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        lines = ["  | " + " | ".join(letters[:wide])] if wide else ["(empty)"]
        for r in range(high):
            row = [flat(full.get((r, c), "")) for c in range(wide)]
            if any(row):
                lines.append(f"{r + 1} | " + " | ".join(row))
        self.tree([win.top], {"menu-bar", "menu", "popup-menu", "document-spreadsheet", "tool-bar"})
        p, tabs = Page(), []
        for n in win.top.below():
            if n.role == "page-tab" and n.up.role == "page-tab-list" and n.shown and flat(n.name):
                tabs.append((flat(n.name), "selected" in n.states))
                p.thing("tab", flat(n.name), n)
        cells = {letters[c] + str(r + 1): v for (r, c), v in full.items()}
        return dict(kind="sheet", cells=cells, lines=lines, things=p.things, whole=high < 300 and wide < ROOM[1], tabs=tabs, digest=self.digest(lines + [str(tabs)]), table=table)

    # ---- the requests ----
    def one(self, wants):
        self.owners.pop(wants[0]["pid"], None) if not self.owners.get(wants[0]["pid"]) else None
        found, frames, at = self.match(wants)[0], self.__dict__.setdefault("frames", {}), wants[0]["address"]
        if not found and at in frames:
            # Another page has another title. It is the same window all the same: it was this one
            # when both said the same.
            same = [n for n, _ in self.tops(wants[0]["pid"]) if n.key == frames[at] and n.name]
            found = same and self.match([dict(wants[0], title=same[0].name)])[0]
        if found:
            frames[at] = found[0].top.key
        return found[0] if found else None

    def told(self, address, got, start=0, room=LONG):
        lines, size, whole = [], 0, got["whole"]
        for l in got["lines"][start:]:
            size += len(l) + 1
            if size > room:
                whole = False
                break
            lines.append(l[:2000])
        return dict(address=address, kind=got["kind"], lines=lines, start=start, more=start + len(lines) < len(got["lines"]), whole=whole, digest=got["digest"],
                    **({"tabs": got["tabs"]} if got.get("tabs") else {}),
                    **({"cells": got["cells"]} if "cells" in got else {}),
                    **({"words": list(dict.fromkeys(t for t, _ in got["words"] if len(t) <= 80))[:600]} if got.get("words") and got["kind"] == "page" else {}),
                    things=[{k: v for k, v in t.items() if k in ("kind", "name", "nth", "value", "many", "row", "away") or k == "sure" and not v} | ({"choices": [flat(k.name) for k in t["choices"]][:60]} if "choices" in t else {}) for t in got["things"][:600]])

    def answer(self, request):
        kind, wants = request.get("do"), request.get("windows")
        if not self.sane(wants) or kind != "texts" and len(wants) != 1:
            return dict(error="request")
        start = self.clock()
        self.end = start + 1.5 + min(LONGEST, max(0, request.get("ms", 0))) / 1000
        go = getattr(self, "do_" + str(kind), None)
        state = go(wants, request) if go else dict(error="request")
        state["ms"] = round((self.clock() - start) * 1000)
        return state

    def do_texts(self, wants, request):
        out = []
        for win in self.match(wants)[0]:
            t0 = self.clock()
            got = self.window(win)
            told = self.told(win.want["address"], got, max(0, request.get("start", 0)), min(20000, request.get("room", LONG)))
            if request.get("places") and win.kit != "chromium":
                # Where the ticks are on the screen, for the way that works by sight.
                for t, whole in zip(told["things"], got["things"]):
                    n = whole.get("node")
                    if t["kind"] in ("tick", "choice") and n is not None and n.shown and n.raw and min(n.raw[2:]) > 0:
                        t["box"] = self.round(win.place(n.raw))
            out.append(dict(told, took=round((self.clock() - t0) * 1000)))
        return dict(windows=out)

    def thing(self, wants, request, kinds=None):
        """What has this name in the window: as it was last read if it is still that, else read anew."""
        name, nth, address = request.get("name"), request.get("nth", 1), wants[0]["address"]

        def find(got):
            hits = [t for t in got["things"] if t["name"] == name and (not kinds or t["kind"] in kinds)]
            if request.get("rows") is not None:
                # One of several: the one with the row that the model was shown, wherever it is now.
                fit = [t for t in hits if t.get("row") in request["rows"] or len(hits) == 1 and t["many"] < 2 and self.alone(got, t) in request["rows"]]
                return fit[0] if len(fit) == 1 else None
            return next((t for t in hits if t["nth"] == nth), None) if len({t["kind"] for t in hits}) < 2 else (hits[nth - 1] if nth <= len(hits) else None)

        got = self.kept.get(address) if request.get("same") else None
        if got:
            t = find(got)
            if t:
                was, n = (t["node"].name, t["node"].role), Node(t["node"].key, None)
                self.facts([n])
                if (n.name, n.role) == was and "defunct" not in n.states and n.shown:
                    return got, t, n.states
        win = self.one(wants)
        if not win:
            return None, None, None
        got = self.window(win)
        t = find(got)
        return got, t, t and t["node"].states

    @staticmethod
    def alone(got, t):
        """The row of a thing that is the only one of its name by now."""
        p = Page()
        p.lines, p.things = got["lines"], [dict(t), dict(t)]
        Texts.rows(p)
        return p.things[0]["row"]

    @staticmethod
    def off(states):
        return "sensitive" not in states and "enabled" not in states

    def still(self, node):
        """Whether the words around it are the same in this very moment. A list may move at any time."""
        top, words = node, []
        for _ in range(4):
            if top.up is None:
                break
            top = top.up
            words = [n for n in top.below() if n.role in ("static", "label") and flat(n.name) and node not in n.above()]
            if words:
                break
        now = [Node(n.key, None) for n in [node, *words[:40]]]
        self.facts(now)
        return all(a.name == b.name and "defunct" not in a.states for a, b in zip(now, [node, *words[:40]]))

    def plain(self, wants, name):
        """Words of a page that react to a press, such as the choice of a menu that the page made
        itself. Only when they stand there once. The page says itself what reacts."""
        win = self.one(wants)
        got = self.window(win) if win else None
        hits = [n for text, n in (got or {}).get("words", []) if text == name]
        if len(hits) != 1 or got["kind"] != "page":
            return None, None, None
        chain = [hits[0], *hits[0].above()][:4]
        says = self.many([(*n.key, ACTION, "GetName", "(i)", (0,)) for n in chain])
        for n, a in zip(chain, says):
            if a and re.fullmatch(r"click|press|activate|open|jump|select|toggle", str(a[0]), re.I):
                return got, dict(kind="text", name=name, nth=1, node=n, words=hits[0]), n.states
        return None, None, None

    def do_press(self, wants, request):
        got, t, states = self.plain(wants, request.get("name")) if request.get("text") else self.thing(wants, request, {"link", "button", "tab", "tick", "choice"})
        if not t:
            return dict(found=False)
        if self.off(states):
            return dict(found=True, greyed=True)
        node = t["node"]
        if t["kind"] == "link" and got["kind"] == "page":
            # A link to the page it stands on changes nothing: no need to wait for that long.
            to, here = self.many([(*node.key, "org.a11y.atspi.Hyperlink", "GetURI", "(i)", (0,)),
                                  (*got["at"], "org.a11y.atspi.Document", "GetAttributes", "", ())])
            to, here = str(to[0] or "") if to else "", str(here[0].get("URI")) if here else ""
            if request.get("page") and (not re.match(r"(https?|file):", to) or RISKY.search(re.sub(r"^\w+://[^/]*", "", to))):
                return dict(found=True, risky=True)
            request = dict(request, here=here)
            if to and to == here:
                request = dict(request, ms=min(400, request.get("ms", 0)))
            elif to.split("#")[0] == here.split("#")[0]:
                request = dict(request, ms=min(1600, request.get("ms", 0)))
            elif re.match(r"https?:", to):
                request = dict(request, leaves=got["at"])
        if request.get("rows") is not None and not self.still(node):
            return dict(found=False)
        if request.get("text") and request.get("where"):
            # Plain words mostly react by where the hand presses: an entry in the cell of a day, when
            # the cell takes a press too. So the hand does it, where they can be seen.
            win, n = self.one(wants), self.fresh(t["words"])
            # A page can be measured in the points of the screen, a window never is.
            doc = [u for u in t["words"].above() if u.role in ("document-web", "document-frame")][-1:]
            f, (dx, dy) = 1, (0, 0)
            if win and doc and doc[0].raw:
                f = self.zoom(win, doc[0])
                if f == 1:
                    f, (dx, dy) = self.shifted(win, doc[0])
                # Nobody knows its measure when it doesn't fit into its window. Then not with the hand.
                (a, b, c, d), (left, top, wide, high) = doc[0].raw, win.top.raw
                if (f, dx, dy) == (1, 0, 0) and (a < left - 1 or b < top - 1 or a + c > left + wide + 1 or b + d > top + high + 1):
                    doc = None
            box = win and doc and n.raw and min(n.raw[2:]) > 2 and self.round(win.place((n.raw[0] - dx, n.raw[1] - dy, *n.raw[2:]), f))
            x, y, w, h = wants[0]["rect"]
            if "showing" in n.states and box and box[0] >= x and box[1] >= y and box[0] + box[2] <= x + w and box[1] + box[3] <= y + h:
                return dict(found=True, box=box, digest=got["digest"], lines=got["lines"])
        ask = self.asks.get(wants[0]["address"])
        if ask:
            # The browser passes over a press on a question that has only just come up.
            self.pause(max(0, min(YOUNG, ask[1] + YOUNG - self.clock())))
            request = dict(request, ms=min(2500, request.get("ms", 0)))
        # In an app a window that closes or comes up is the change, too.
        tops = got["kind"] == "window" and self.fronts(wants) or None
        done = self.many([(*node.key, ACTION, "DoAction", "(i)", (0,))])[0]
        if not (done and done[0]) and t["kind"] == "tab":
            at = node.up.kids.index(node)
            done = self.many([(*node.up.key, "org.a11y.atspi.Selection", "SelectChild", "(i)", (at,))])[0]
        if not (done and done[0]):
            return dict(found=True, done=False)
        self.sheets.pop(wants[0]["address"], None)
        then = self.do_after(wants, dict(request, **{"from": got["digest"], "was": got["lines"], "tops": tops}))
        now = self.kept.get(wants[0]["address"]) or {}
        return dict(then, found=True, done=True, digest=got["digest"], slip=now.get("slips", 0) > got.get("slips", 0))

    def fronts(self, wants):
        """The windows of this app that are open now."""
        return {n.key for n, _ in self.tops(wants[0]["pid"]) if n.role not in nr.MENUS | {"tool-tip"}}

    def do_after(self, wants, request):
        """Waits until the window shows something else than before, and that stays for a moment."""
        end = self.clock() + min(LONGEST, max(0, request.get("ms", 0))) / 1000
        before, last, address, calm = request.get("from"), None, wants[0]["address"], 0
        # What says "loading" only counts when it came with this change: some pages always say so.
        was, tops, other = set(request.get("was") or ()), request.get("tops"), 0
        # A link to another page. A large page takes long to read, and as long as the old one is there
        # nothing is learned from it: only its address is asked for.
        if request.get("leaves"):
            stop = min(end, self.clock() + 1.5)
            while self.clock() < stop:
                now = self.many([(*request["leaves"], "org.a11y.atspi.Document", "GetAttributes", "", ())])[0]
                if not now or str(now[0].get("URI")) != request.get("here"):
                    break
                self.pause(0.03)
        while True:
            begun = self.clock()
            if tops:
                other = other + 1 if self.fronts(wants) != tops else 0
                if other > 2:
                    win = self.one(wants)
                    got = self.window(win) if win else None
                    return dict(changed=True, window=got and self.told(address, got))
            win = self.one(wants)
            got = self.window(win) if win else None
            calm = calm + 1 if got and last and last["digest"] == got["digest"] else 0
            if got and got["digest"] != before and got["lines"] and calm > 1 and not got.get("busy") and not any(WAITING.search(l) and l not in was for l in got["lines"][:60]):
                return dict(changed=True, window=self.told(address, got))
            # Nothing comes after this step: the page that the link leads to is there, and that is enough.
            if request.get("brief") and request.get("here") and got and got.get("at") and got["lines"] and got["digest"] != before:
                now = self.many([(*got["at"], "org.a11y.atspi.Document", "GetAttributes", "", ())])[0]
                if now and str(now[0].get("URI") or request["here"]).split("#")[0] != request["here"].split("#")[0]:
                    return dict(changed=True, window=self.told(address, got))
            last = got
            # Nor is a reading begun that would end too late: nobody would wait for its answer.
            if self.clock() + (self.clock() - begun) > end:
                return dict(changed=bool(got and got["digest"] != before), window=got and self.told(address, got))
            self.pause(0.025)

    # ---- dates and times ----
    PARTS = {"year": "Y", "month": "M", "day": "D", "hours": "h", "minutes": "m", "seconds": "s", "am/pm": "a"}

    def date(self, n):
        """What a date field of a page holds, from its parts, and how to write it. None when its
        parts have other names, such as in another language."""
        spins = [k for k in n.below() if k.role == "spin-button"]
        # Chrome puts the name of the field behind that of each part: "Month First day".
        names = [flat(k.name).lower().partition(" ") for k in spins]
        kinds = [self.PARTS.get(first) for first, _, _ in names]
        have = set(kinds)
        if not spins or None in have or len(have) < len(kinds) or len({rest for *_, rest in names}) > 1 or not (have == {"Y", "M", "D"} or have in ({"h", "m"}, {"h", "m", "a"}) or {"Y", "M", "D", "h", "m"} <= have) or "s" in have:
            return None
        got = self.many([(*k.key, P, "Get", "(ss)", ("org.a11y.atspi.Value", "CurrentValue")) for k in spins])
        v = {k: int(g[0]) if g and isinstance(g[0], (int, float)) else 0 for k, g in zip(kinds, got)}
        out, how = [], []
        if "Y" in v:
            out.append(f'{v["Y"]:04}-{v["M"]:02}-{v["D"]:02}' if v["Y"] and v["M"] and v["D"] else "")
            how.append("YYYY-MM-DD")
        if "h" in v:
            hour = v["h"] % 12 + (12 if v["a"] == 2 else 0) if "a" in v else v["h"]
            out.append("" if v.get("a") == 0 or not (v["h"] or v["m"]) else f'{hour:02}:{v["m"]:02}')
            how.append("HH:MM")
        return dict(value=" ".join(out).strip(), how=" ".join(how), kinds=kinds, spins=spins)

    @staticmethod
    def parts(kinds, value):
        """What to type into each part, or None when the value isn't written like one."""
        day = re.search(r"(?<!\d)(\d{4})-(\d\d?)-(\d\d?)(?!\d)", value)
        time_ = re.search(r"(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?!\d)", value)
        if ("Y" in kinds) != bool(day) or ("h" in kinds) != bool(time_):
            return None
        out = {}
        if day:
            out.update(Y=day[1], M=f"{int(day[2]):02}", D=f"{int(day[3]):02}")
        if time_:
            hour = int(time_[1])
            out.update(h=f"{(hour + 11) % 12 + 1 if 'a' in kinds else hour:02}", m=time_[2], a="PM" if hour > 11 else "AM")
        return [out[k] for k in kinds]

    def do_part(self, wants, request):
        """The keyboard to one part of a date."""
        got, t, states = self.thing(wants, dict(request, same=True), {"field"})
        spins = [k for k in t["node"].below() if k.role == "spin-button"] if t else []
        if not 0 <= request.get("part", -1) < len(spins):
            return dict(found=False)
        n = spins[request["part"]]
        self.many([(*n.key, C, "GrabFocus", "", ())])
        for _ in range(15):
            if "focused" in self.fresh(n).states:
                got = self.many([(*n.key, P, "Get", "(ss)", ("org.a11y.atspi.Value", "CurrentValue"))])[0]
                return dict(found=True, focused=True, now=int(got[0]) if got and isinstance(got[0], (int, float)) else 0)
            self.pause(0.02)
        return dict(found=True, focused=False)

    # ---- fields ----
    @staticmethod
    def same(shows, wanted):
        return flat(shows) == flat(wanted) or bool(flat(shows)) and nr.alike(flat(shows), flat(wanted))

    @staticmethod
    def written(date, request):
        """The value as date() would tell it."""
        day = re.search(r"(\d{4})-(\d\d?)-(\d\d?)", str(request.get("value"))) if "Y" in date["kinds"] else None
        time_ = re.search(r"(?<![\d:])(\d\d?):(\d\d)", str(request.get("value"))) if "h" in date["kinds"] else None
        return " ".join(([f"{day[1]}-{int(day[2]):02}-{int(day[3]):02}"] if day else []) + ([f"{int(time_[1]):02}:{time_[2]}"] if time_ else []))

    def do_focus(self, wants, request):
        got, t, states = self.thing(wants, request, {"field"})
        if not t:
            return dict(found=False)
        if self.off(states) or "read-only" in states:
            return dict(found=True, greyed=True)
        n = t["node"]
        if n.role == "date-editor":
            date = self.date(n)
            type_ = self.parts(date["kinds"], str(request.get("value"))) if date else None
            if not type_:
                return dict(found=True, odd=True, how=date and date["how"])
            return dict(found=True, holds=True) if date["value"] == self.written(date, request) else dict(found=True, parts=type_)
        now = self.text_of([n])[0]
        if flat(now) == flat(request.get("value")):
            return dict(found=True, holds=True)
        if got.get("kit") == "gtk4":
            # GTK 4 gives nobody the keyboard from outside, but takes the text itself.
            put = self.many([(*n.key, EDIT, "SetTextContents", "(s)", (str(request.get("value")),))])[0]
            if put and put[0]:
                return dict(found=True, put=True)
        self.many([(*n.key, C, "GrabFocus", "", ())])
        for _ in range(12):
            m = Node(n.key, None)
            self.facts([m])
            if "focused" in m.states:
                marked = not now
                if now:
                    # What is typed then goes over all of it.
                    self.many([(*n.key, T, "AddSelection", "(ii)", (0, len(now)))])
                    for _ in range(5):
                        got = self.many([(*n.key, T, "GetSelection", "(i)", (0,))])[0]
                        marked = bool(got) and tuple(got) == (0, len(now))
                        if marked:
                            break
                        self.pause(0.01)
                return dict(found=True, focused=True, marked=marked)
            self.pause(0.02)
        return dict(found=True, focused=False)

    def lay(self, node, down):
        """Moves the page until this stands at its top, "down" points below it: a page may keep a bar there."""
        self.many([(*node.key, C, "ScrollTo", "(u)", (2,))])
        if down:
            self.many([(*node.key, C, "ScrollToPoint", "(uii)", (1, 0, down))])
        self.pause(0.05)

    def do_show(self, wants, request):
        """A heading, an entry or words of the page, brought to where they can be seen."""
        win, name = self.one(wants), flat(request.get("name")).lower()
        got = self.window(win) if win else None
        if not got or got["kind"] != "page" or not name:
            return dict(found=False)
        pages = [n for n in win.top.below() if n.role in ("document-web", "document-frame") and n.shown]
        page = max(pages, key=lambda n: n.raw[2] * n.raw[3] if n.raw else 0) if pages else None
        words = [(flat(n.name).lower(), n) for n in (page.below() if page else ()) if n.name and n.raw and n.raw[3] > 0]
        head = lambda n: n.role == "heading" or any(u.role == "heading" for u in list(n.above())[:2])
        hits = [n for text, n in words if text == name and head(n)] or [n for text, n in words if re.sub(r"^\d[\d,.]* | ?\(\d+\)$", "", text) == name and head(n)] \
            or [n for text, n in words if name in text and head(n)] or [n for text, n in words if text == name] or [n for text, n in words if name in text and len(text) < 400]
        if not hits:
            return dict(found=False)
        self.lay(hits[0], 90)
        now = Node(hits[0].key, None)
        self.facts([now])
        return dict(found=True, name=flat(hits[0].name)[:120], shown=bool(now.raw and win.top.raw and win.top.raw[1] <= now.raw[1] <= win.top.raw[1] + win.top.raw[3]))

    def do_scroll(self, wants, request):
        """On by so many screens, or to an end of the page."""
        way = request.get("way")
        for _ in range(max(1, min(10, request.get("times") or 1)) if way in ("down", "up") else 1):
            win = self.one(wants)
            got = self.window(win) if win else None
            if not got or got["kind"] != "page" or not win.top.raw:
                return dict(found=False)
            pages = [n for n in win.top.below() if n.role in ("document-web", "document-frame") and n.shown]
            page = max(pages, key=lambda n: n.raw[2] * n.raw[3] if n.raw else 0) if pages else None
            all = [n for n in (page.below() if page else ()) if n.raw and n.raw[2] > 2 and n.raw[3] > 2]
            if not all:
                return dict(found=False)
            top, high = win.top.raw[1], win.top.raw[3]
            low = sorted(all, key=lambda n: n.raw[1])
            if way in ("end", "top"):
                self.many([(*(low[-1] if way == "end" else low[0]).key, C, "ScrollTo", "(u)", (3 if way == "end" else 2,))])
            else:
                past = [n for n in low if n.raw[1] >= top + high - 60] if way == "down" else [n for n in low if n.raw[1] <= top - high + 160]
                aim = past[0] if way == "down" and past else past[-1] if past else low[-1] if way == "down" else low[0]
                self.many([(*aim.key, C, "ScrollTo", "(u)", (2,))])
                self.lay(aim, 90)
            self.pause(0.15)
        return dict(found=True)

    def do_links(self, wants, request):
        """Where the links of the page lead, in the order they are read."""
        win = self.one(wants)
        got = self.window(win) if win else None
        if not got or got["kind"] != "page":
            return dict(found=False)
        links = [t for t in got["things"] if t["kind"] == "link"][:600]
        # What is paid for says so in a word of its own, inside the same card.
        paid, titled = set(), lambda k: any(h.role == "heading" for h in [*list(k.above())[:3], *k.below()])
        for n in win.top.below():
            if n.role in ("static", "label", "text", "section", "paragraph", "button", "push-button") and SPONSOR.match(flat(n.name)):
                card = None
                for up in n.above():
                    inside = [k for k in up.below() if k.role == "link"]
                    if up.role in ("document-web", "document-frame") or len({flat(k.name) for k in inside if titled(k)}) > 1:
                        break
                    card = inside
                paid.update(k.key for k in card or [])
        leads = self.many([(*t["node"].key, "org.a11y.atspi.Hyperlink", "GetURI", "(i)", (0,)) for t in links])
        self.linked = [(t, str(to[0])) for t, to in zip(links, leads) if to and re.match(r"https?:", str(to[0] or ""))]
        return dict(found=True, whole=got["whole"], links=[dict(name=t["name"][:300], to=to[:1500], **({"paid": True} if t["node"].key in paid else {})) for t, to in self.linked])

    def do_follow(self, wants, request):
        """Presses the link with this number of the last list, if it is still the same one."""
        at = request.get("at")
        if not isinstance(at, int) or not 0 <= at < len(getattr(self, "linked", [])) or not self.one(wants):
            return dict(found=False)
        t, to = self.linked[at]
        now = Node(t["node"].key, None)
        self.facts([now])
        if "defunct" in now.states or flat(now.name) != flat(t["node"].name) or to != request.get("to"):
            return dict(found=False)
        done = self.many([(*now.key, ACTION, "DoAction", "(i)", (0,))])[0]
        return dict(found=True, done=bool(done and done[0]))

    def do_bar(self, wants, request):
        """The field for addresses, outside of the page. "take": it gets the keyboard, and what
        stands in it is marked, so that the next letters go over it."""
        win = self.one(wants)
        if not win:
            return dict(found=False)
        win.top.kids = []
        self.tree([win.top], {"document-web", "document-frame"})
        all = [n for n in win.top.below() if n.role in ("entry", "text", "combo-box") and "editable" in n.states and n.shown and n.raw and min(n.raw[2:]) > 0 and not any(u.role in ("document-web", "document-frame") for u in n.above())]
        if not all:
            return dict(found=False)
        # The bar for searching in the page lies below it, and is not as wide.
        n = max(all, key=lambda n: n.raw[2])
        if request.get("take"):
            self.many([(*n.key, C, "GrabFocus", "", ())])
        for _ in range(25 if request.get("take") else 1):
            m = Node(n.key, None)
            self.facts([m])
            if "focused" in m.states:
                break
            self.pause(0.02)
        else:
            return dict(found=True, focused=False)
        if "focused" not in m.states:
            return dict(found=True, focused=False)
        now = self.text_of([n])[0]
        if request.get("take") and now:
            self.many([(*n.key, T, "AddSelection", "(ii)", (0, len(now)))])
        return dict(found=True, focused=True, now=flat(now)[:2000])

    def do_holds(self, wants, request):
        end = self.clock() + min(2000, request.get("ms", 400)) / 1000
        got, t, _ = self.thing(wants, dict(request, same=True), {"field"})
        while t:
            now = self.text_of([t["node"]])[0]
            if t["node"].role == "date-editor":
                date = self.date(t["node"])
                now = date["value"] if date else ""
                if date and now == self.written(date, request):
                    return dict(found=True, holds=True)
            elif t["node"].role == "password-text" and len(now) == len(str(request.get("value"))) and now:
                return dict(found=True, holds=True)  # Only dots are told, one for each sign.
            elif self.same(now, request.get("value")):
                return dict(found=True, holds=True)
            if self.clock() > end:
                return dict(found=True, holds=False, now=flat(now)[:200])
            self.pause(0.02)
        return dict(found=False)

    def do_choose(self, wants, request):
        got, t, states = self.thing(wants, request, {"menu", "tick", "choice"})
        if not t:
            return dict(found=False)
        if self.off(states):
            return dict(found=True, greyed=True)
        want, n = str(request.get("value")), t["node"]
        if t["kind"] == "menu":
            low = lambda x: flat(x).lower()
            hits = [k for k in t["choices"] if flat(k.name) == flat(want)] or [k for k in t["choices"] if low(k.name) == low(want)]
            if not t["choices"] and got.get("kit") == "gtk4":
                return self.drop(wants, n, want)
            if len(hits) != 1:
                return dict(found=True, choices=[flat(k.name) for k in t["choices"]][:60], none=not hits)
            if t["value"] == flat(hits[0].name):
                return dict(found=True, done=True)
            bears = flat(n.name) == t["value"]
            target, is_now = hits[0], lambda: "selected" in (self.chosen(n, hits[0]) if got.get("kit") == "gtk3" else self.fresh(hits[0])).states or bears and flat(self.fresh(n).name) == flat(hits[0].name)
        else:
            on = want.strip().lower() in ("on", "yes", "true", "1", "ticked", "checked")
            if (t["value"] == "on") == on and not request.get("same"):
                return dict(found=True, done=True)
            now = lambda: bool({"checked", "pressed", "selected"} & self.fresh(n).states)
            if now() == on:
                return dict(found=True, done=True)
            target, is_now = n, lambda: now() == on
        did = self.many([(*target.key, ACTION, "DoAction", "(i)", (0,))])[0]
        if not (did and did[0]) and got.get("kit") == "gtk4":
            return dict(found=True, done=False, deaf=True)
        for _ in range(25):
            if is_now():
                return dict(found=True, done=True)
            self.pause(0.02)
        return dict(found=True, done=False)

    def drop(self, wants, n, want):
        """A menu of GTK 4 tells its choices only when it is open. It is opened here. "down": how
        often the arrow has to be pressed to get to the choice, before Enter."""
        if flat(n.name) == flat(want):
            return dict(found=True, done=True)
        knob = next((k for k in n.below() if k.role == "toggle-button"), None)
        if not knob or not (self.many([(*knob.key, ACTION, "DoAction", "(i)", (0,))])[0] or [0])[0]:
            return dict(found=True, done=False)
        names, before = [], None
        for _ in range(30):
            self.pause(0.03)
            m = self.fresh(n)
            self.tree([m])
            items = {k.key: k for k in m.below() if k.role == "list-item" and k.shown and k.raw}
            items = sorted(items.values(), key=lambda k: k.raw[1])
            names = [flat(k.name) or flat(next((x.name for x in k.below() if x.role in ("label", "static") and flat(x.name)), "")) for k in items]
            on = [i for i, k in enumerate(items) if "focused" in k.states]
            if names and all(names) and len(on) == 1 and names == before:
                break
            before = names
        else:
            return dict(found=True, open=True, choices=[x for x in names if x][:60])
        hits = [i for i, x in enumerate(names) if x == flat(want)] or [i for i, x in enumerate(names) if x.lower() == flat(want).lower()]
        if len(hits) != 1:
            return dict(found=True, open=True, choices=names[:60])
        return dict(found=True, open=True, down=hits[0] - on[0])

    def do_bears(self, wants, request):
        """Whether a menu shows this choice by now."""
        end = self.clock() + 1
        while True:
            got, t, _ = self.thing(wants, request, {"menu"})
            if t and flat(t["value"]).lower() == flat(request.get("value")).lower():
                return dict(found=True, done=True)
            if self.clock() > end:
                return dict(found=bool(t), done=False)
            self.pause(0.04)

    def chosen(self, menu, n):
        m, box = self.fresh(n), Node(menu.key, None)
        box.kids = [m]
        self.mark([box])
        return m

    def fresh(self, n):
        m = Node(n.key, None)
        self.facts([m])
        return m

    # ---- a text ----
    def do_edit(self, wants, request):
        """Each edit names a line by its number now, and what stands there. "text": what it
        shall be. "new": lines that come after it. From the last line to the first, so that
        the numbers stay right. Only what differs is touched, so the look of it stays."""
        win = self.one(wants)
        got = win and self.window(win)
        if not got or got["kind"] not in ("text", "document"):
            return dict(found=False)
        edits = sorted(request.get("edits") or [], key=lambda e: -e["line"])
        lines = got["lines"]
        for e in edits:
            if not 0 <= e["line"] < len(lines) or lines[e["line"]].rstrip() != e["was"].rstrip():
                return dict(found=True, moved=e["line"])
        want = list(lines)
        for e in edits:
            i = e["line"]
            want[i:i + 1] = [e["text"] if e.get("text") is not None else want[i], *(e.get("new") or [])]
        paper = got["kind"] == "document"
        # Qt and the office count in UTF-16. Qt takes the length in that too, and fills up with
        # zeros what is missing; the others take bytes.
        wide = paper or win.kit == "qt"
        size = lambda t: len(t.encode("utf-16-le")) // 2 if wide else len(t)
        long = lambda t: size(t) if win.kit == "qt" else len(t.encode())
        for e in edits:
            i, now = e["line"], lines[e["line"]]
            text, new = e.get("text"), e.get("new") or []
            if paper:
                key, base_at = got["paragraphs"][i].key, 0
            else:
                key = got["text"].key
                base_at = sum(size(l) + 1 for l in lines[:i])
            if new:
                add = "".join("\n" + l for l in new)
                self.many([(*key, EDIT, "InsertText", "(isi)", (base_at + size(now), add, long(add)))])
            if text is not None and text != now:
                a = len(os.path.commonprefix([now, text]))
                b = len(os.path.commonprefix([now[a:][::-1], text[a:][::-1]]))
                gone, put = now[a:len(now) - b], text[a:len(text) - b]
                if put:
                    self.many([(*key, EDIT, "InsertText", "(isi)", (base_at + size(now[:a]), put, long(put)))])
                if gone:
                    at = base_at + size(now[:a]) + size(put)
                    self.many([(*key, EDIT, "DeleteText", "(ii)", (at, at + size(gone)))])
        end = self.clock() + 0.6
        tidy = lambda ls: [l.rstrip() for l in "\n".join(ls).rstrip().split("\n")]
        while True:
            self.pause(0.02)
            # A document is read from its window on: new paragraphs are new objects.
            now = self.whole(self.one(wants) or win)["lines"] if paper else LINES.split(self.text_of([got["text"]])[0])
            if tidy(now) == tidy(want):
                return dict(found=True, done=True, window=self.told(wants[0]["address"], self.window(self.one(wants) or win)))
            if self.clock() > end:
                return dict(found=True, done=False, window=self.told(wants[0]["address"], self.window(self.one(wants) or win)))

    def do_end(self, wants, request):
        """The caret behind the last sign of one paragraph of a document, for a new one after it."""
        win = self.one(wants)
        got = win and self.window(win)
        i = request.get("line", -1)
        if not got or got["kind"] != "document" or not 0 <= i < len(got["lines"]) or got["lines"][i].rstrip() != str(request.get("was")).rstrip():
            return dict(found=False)
        key = got["paragraphs"][i].key
        count = self.many([(*key, P, "Get", "(ss)", (T, "CharacterCount"))])[0]
        many = int(count[0]) if count else 0
        self.many([(*key, C, "GrabFocus", "", ()), (*key, T, "SetCaretOffset", "(i)", (many,))])
        for _ in range(20):
            at = self.many([(*key, P, "Get", "(ss)", (T, "CaretOffset"))])[0]
            if at and at[0] == many:
                return dict(found=True, there=True)
            self.pause(0.02)
        return dict(found=True, there=False)

    def do_chosen(self, wants, request):
        """What is selected in a document or a text, and where the words "word" stand in it.
        Only looks. Fields of a page, a sheet or a window with several fields: found is False."""
        win = self.one(wants)
        got = win and self.window(win)
        if not got or got["kind"] not in ("document", "text"):
            return dict(found=False)
        paper = got["kind"] == "document"
        nodes = got["paragraphs"] if paper else [got["text"]]
        sheet = next((n for n in win.top.below() if n.role == "document-text" and n.shown), None) if paper else got["text"]
        wide = paper or win.kit == "qt"
        size = lambda t: len(t.encode("utf-16-le")) // 2 if wide else len(t)
        many = self.many([(*n.key, T, "GetNSelections", "", ()) for n in nodes])
        ends = self.many([(*n.key, T, "GetSelection", "(i)", (0,)) for n, m in zip(nodes, many) if m and m[0]])
        held = [n for n, m in zip(nodes, many) if m and m[0]]
        spans = [(n, *e) for n, e in zip(held, ends) if e and e[0] != e[1]]
        words = self.many([(*n.key, T, "GetText", "(ii)", (min(a, b), max(a, b))) for n, a, b in spans])
        out = dict(found=True, told=any(m is not None for m in many), chosen="\n".join(w[0] for w in words if w)[:2000], lines=got["lines"] if sum(map(len, got["lines"])) < 200000 else [],
                   box=self.round(win.place(sheet.raw)) if sheet is not None and sheet.raw else None)
        word, spots = str(request.get("word") or ""), []
        if word:
            texts = got["lines"] if paper else ["\n".join(got["lines"])]
            for n, t in zip(nodes, texts):
                for m in re.finditer(r"(?<!\w)" + re.escape(word) + r"(?!\w)", t, re.I):
                    spots.append((n, size(t[:m.start()]), size(t[:m.end()])))
            boxes = self.many([(*n.key, T, "GetRangeExtents", "(iiu)", (a, b, 1)) for n, a, b in spots[:20]])
            out["spots"] = [self.round(win.place(b)) for b in boxes if b and b[2] > 0 and b[3] > 0]
        return out

    # ---- saving ----
    def do_file(self, wants, request):
        """The file that a window shows, and when it was last written. Only its name, size and
        time are looked at. It is found among those the program has open or was started with."""
        pid, title, out = wants[0]["pid"], wants[0]["title"], {}
        paths = set(request.get("known") or [])
        try:
            for f in os.listdir(f"/proc/{pid}/fd"):
                try:
                    paths.add(os.readlink(f"/proc/{pid}/fd/{f}"))
                except OSError:
                    pass
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                here = os.readlink(f"/proc/{pid}/cwd")
                paths |= {os.path.join(here, a.decode("utf8", "replace").removeprefix("file://")) for a in f.read().split(b"\0")[1:] if a and not a.startswith(b"-")}
        except OSError:
            pass
        for p in sorted(paths):
            name = os.path.basename(p)
            if len(name) > 2 and p.startswith("/") and re.search(r"(?<![\w.-])" + re.escape(name) + r"(?![\w-])", title):
                try:
                    s = os.stat(p)
                    if stat.S_ISREG(s.st_mode):
                        out[p] = f"{s.st_mtime_ns} {s.st_size} {s.st_ino}"
                except OSError:
                    pass
        return dict(files=out)

    # ---- cells ----
    def spot(self, at):
        m = re.fullmatch(r"([A-Z]{1,2})([1-9]\d{0,5})", str(at))
        if not m:
            return None
        c = 0
        for l in m[1]:
            c = c * 26 + ord(l) - 64
        return int(m[2]) - 1, c - 1

    def the_table(self, wants):
        got = self.kept.get(wants[0]["address"])
        if got and got.get("table"):
            return got["table"]
        win = self.one(wants)
        return self.sheet(win) if win else None

    def do_cell(self, wants, request):
        table, spot = self.the_table(wants), self.spot(request.get("at"))
        got = table and spot and self.many([(*table, TABLE, "GetAccessibleAt", "(ii)", spot)])[0]
        if not got or got[0][1] == NONE:
            return dict(found=False)
        n = Node(tuple(got[0]), None)
        end = self.clock() + min(3000, request.get("ms", 600)) / 1000
        if not request.get("look"):
            self.many([(*n.key, C, "GrabFocus", "", ())])
        while True:
            if "focused" in self.fresh(n).states:
                return dict(found=True, focused=True)
            if self.clock() > end:
                return dict(found=True, focused=False)
            self.pause(0.015)

    def do_rows(self, wants, request):
        table, spot = self.the_table(wants), self.spot(request.get("at"))
        rows, wide = min(60, request.get("rows", 1)), min(20, request.get("wide", 1))
        if not table or not spot:
            return dict(found=False)
        full = self.block(table, (spot[0], spot[0] + rows), (spot[1], spot[1] + wide))
        out = dict(found=True, rows=[[full.get((spot[0] + r, spot[1] + c), "") for c in range(wide)] for r in range(rows)])
        if request.get("formulas"):
            # The office tells it as an attribute of the cell, not always whole.
            cells = [g and g[0] for g in self.many([(*table, TABLE, "GetAccessibleAt", "(ii)", (spot[0], spot[1] + c)) for c in range(wide)])]
            says = self.many([(*(tuple(k) if k else table), A, "GetAttributes", "", ()) for k in cells])
            out["formulas"] = [str((k and k[1] != NONE and s and isinstance(s[0], dict) and s[0].get("Formula")) or "") for k, s in zip(cells, says)]
        return out


def main():
    import signal
    signal.alarm(125)
    env = json.loads(sys.stdin.buffer.readline(8193))
    for key in ("DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
        if key in env:
            os.environ[key] = env[key]
    reader = Texts(nr.Bus(env))
    print('{"ready":true}', flush=True)
    while True:
        line = sys.stdin.buffer.readline(65537)
        if not line.endswith(b"\n") or len(line) > 65536:
            return
        signal.alarm(125)
        request = {}
        try:
            request = json.loads(line)
            reply = reader.answer(request)
        except nr.Late:
            reply = dict(error="slow")
        except Exception as e:
            reply = dict(error="read", **({"why": repr(e)[:300], "line": e.__traceback__.tb_lineno} if os.environ.get("OPENSKY_PRIVATE_LAB") == "yes" else {}))
            if os.environ.get("OPENSKY_PRIVATE_LAB") == "yes":
                import traceback
                traceback.print_exc()
        reply["id"] = request.get("id") if isinstance(request, dict) else None
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    try:
        main()
    finally:
        os._exit(0)
