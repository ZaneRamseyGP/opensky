"""Reads the web page fields that accessible.py leaves out, for task-loop.py:
date and time fields, sliders, and drop-downs a page draws itself.

It only looks. What a field holds is compared here and never returned, except
where a slider stands and which choice a drop-down shows. What a page says
about itself is data.
"""
import importlib.util
import os
import re

spec = importlib.util.spec_from_file_location(
    "date_fields", os.path.join(os.path.dirname(os.path.abspath(__file__)), "date-fields.py"))
dates = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dates)

DATES = {"date": "date", "time": "time", "datetime-local": "datetime", "month": "month", "week": "week"}
# Which of task-loop.js's kinds each one is. The keys are only used here.
KINDS = {"date-editor": "textbox", "slider": "slider", "typeahead": "textbox", "picker": "combobox", "menu": "combobox"}
WAITS = re.compile(r"^\W*(?:loading|searching|fetching|please wait|one moment|just a moment|working)\b|^[\s.\u2026]*$", re.I)
SEARCH = re.compile(r"\b(?:search|find|look ?up|query|ask)\b", re.I)
MOST = 300  # Choices looked through in one list.
BLANK = "(blank)"
ITEMS = ("list-item", "menu-item", "check-menu-item", "radio-menu-item")


def met(now, was):
    """Whether this is still the field that was seen there, a little larger or smaller."""
    has = lambda b, p: b[0] <= p[0] <= b[0] + b[2] and b[1] <= p[1] <= b[1] + b[3]
    return (abs(now[0] - was[0]) <= 2 and abs(now[1] - was[1]) <= 2 and has(now, (was[0] + was[2] / 2, was[1] + was[3] / 2))
            and all(abs(a - b) <= 160 for a, b in zip(now, was)))


class Fields:
    """One page in one read. The caller gives its own checked ways to look."""

    def __init__(self, base, states, box, text, value, only=()):
        self.only = set(only)  # Names, when just these fields are asked about.
        self.base, self.states, self.box, self.text, self.value = base, states, box, text, value
        self.lists = []
        self.plain = []  # The closed menus left to accessible.py, with their choices.

    @staticmethod
    def more(node):
        try:
            return node.get_attributes() or {}
        except Exception:
            return {}

    @staticmethod
    def kids(node, most=96):
        for i in range(min(most, node.get_child_count())):
            child = node.get_child_at_index(i)
            if child is not None:
                yield child

    def below(self, node, depth=4):
        for child in self.kids(node):
            yield child
            if depth:
                yield from self.below(child, depth - 1)

    def content(self, node):
        try:
            count = self.text.get_character_count(node)
            return self.text.get_text(node, 0, count).replace("\ufffc", " ").strip() if 0 <= count <= 600 else None
        except Exception:
            return None

    def kind(self, node, role, state):
        """What sort of field this is, or nothing when it is left to others."""
        if role == "list-box":
            self.lists.append(node)
            return None
        if "enabled" not in state or "read-only" in state:
            return None
        if role in ("date-editor", "slider"):
            return role
        if role == "combo-box" and "editable" in state:
            return "typeahead"
        more = self.more(node) if role in ("combo-box", "button", "push-button") and "has-popup" in state else {}
        # A plain <select> has its own reader in accessible.py.
        if more.get("tag") == "select" and role == "combo-box":
            if self.only and self.base.clean(node.get_name()) not in self.only:
                return None
            return "menu" if "expanded" in state or self.odd(node) else None
        if more.get("haspopup") == "listbox" and more.get("tag") != "select":
            return "picker"
        return None

    # ---- a <select> that is not a short, plain one ----
    def items(self, node, most=MOST):
        """The choices of a <select>, groups included."""
        found, plain = [], True
        for menu in self.kids(node, 1):
            for child in self.kids(menu, most):
                if child.get_role().value_nick == "menu-item":
                    found.append(child)
                else:
                    plain = False
                    found += [k for k in self.kids(child, most) if k.get_role().value_nick == "menu-item"]
                if len(found) >= most:
                    return found[:most], False
        return found, plain

    def odd(self, node):
        """Whether accessible.py leaves this menu out, or will once it is open."""
        found, plain = self.items(node, 41)
        if not plain or not 2 <= len(found) <= 40:
            return True
        marked, names = 0, []
        for item in found:
            state = self.states(item)
            marked += "selected" in state
            names.append(self.base.clean(item.get_name()))
            if "enabled" not in state or not names[-1]:
                return True
        if marked == 1:
            self.plain.append(dict(name=self.base.clean(node.get_name()), choices=names))
        return marked != 1

    def picked(self, node):
        """The choice a <select> is on. Chrome marks none when a script made it
        or when it can't be chosen, but still gives its place."""
        found = self.items(node)[0]
        marked = [k for k in found if "selected" in self.states(k)]
        if len(marked) != 1:
            place = str(self.more(node).get("posinset", ""))
            marked = [found[int(place) - 1]] if place.isdigit() and 1 <= int(place) <= len(found) else []
        return (self.base.clean(marked[0].get_name()) if marked else "")[:100] or BLANK

    def label(self, node, kind):
        """The field's own name. A drop-down is often called "Size Small", with its value."""
        name = self.base.clean(node.get_name())
        if kind != "picker":
            return name
        shows = self.shows(node)
        if shows and name != shows and name.lower().endswith(shows.lower()):
            return name[:-len(shows)].rstrip(" :,\u2013-").strip() or name
        if shows and name.lower().startswith(shows.lower() + " "):
            return name[len(shows):].strip()
        parts = re.fullmatch(r"([^:]{2,60}): (.+)", name)
        return parts[1] if name == shows and parts else name

    def shows(self, node):
        """The choice a drawn drop-down shows while it is closed."""
        found = self.base.clean(self.content(node) or "")
        if not found:
            found = self.base.clean(" ".join(self.base.clean(k.get_name()) for k in self.below(node, 2)
                                             if k.get_role().value_nick == "static"))
        return found[:100]

    def choice(self, node):
        shows = self.shows(node)
        parts = re.fullmatch(r"([^:]{2,60}): (.+)", shows)
        return parts[2] if parts and self.base.clean(node.get_name()) == shows else shows

    # ---- dates and times ----
    def parts(self, node):
        """The small number boxes of a date field, in the order of the screen."""
        found = []
        for child in self.below(node):
            if child.get_role().value_nick != "spin-button":
                continue
            more = self.more(child)
            try:
                low, high = self.value.get_minimum_value(child), self.value.get_maximum_value(child)
            except Exception:
                return []
            says = str(more.get("valuetext", ""))
            found.append(dict(node=child, low=low, high=high, says=says, hint=str(more.get("placeholder", "")).lower(),
                              name=(child.get_name() or "").lower(), box=self.box(child), state=self.states(child)))
            if len(found) > dates.PARTS:
                return []
        return found

    # ---- drop-downs a page draws ----
    def opened(self, node, pos, state):
        """The list that belongs to this field while it is open."""
        try:
            for relation in node.get_relation_set() or []:
                if relation.get_relation_type().value_nick in ("controller-for", "popup-for", "node-parent-of"):
                    for i in range(relation.get_n_targets()):
                        target = relation.get_target(i)
                        if target is not None and self.base.visible(self.states(target)):
                            if target.get_role().value_nick == "list-box":
                                return target
                            for child in self.below(target):
                                if child.get_role().value_nick == "list-box" and self.base.visible(self.states(child)):
                                    return child
        except Exception:
            pass
        if "expanded" not in state:
            return None
        # Without a link between them, only one that hangs right at the field.
        near = []
        x, y, w, h = pos
        for box in self.lists:
            if not self.base.visible(self.states(box)):
                continue
            spot = self.box(box)
            if spot and spot[0] < x + w and x < spot[0] + spot[2] and (
                    -4 <= spot[1] - y - h <= 60 or -4 <= y - spot[1] - spot[3] <= 60):
                near.append(box)
        return near[0] if len(near) == 1 else None

    def menu(self, node, wanted, state):
        """The choices of a <select>. One is taken with the keyboard, because
        Chrome doesn't say where the choices of a long menu are."""
        names, hits = [], []
        for item in self.items(node)[0]:
            name = self.base.clean(item.get_name())
            if not name or len(name) > 100:
                continue
            flags = self.states(item)
            if " ".join(name.lower().split()) == wanted:
                hits.append(dict(name=name, off="enabled" not in flags, focused="focused" in flags, selected="selected" in flags))
            elif "enabled" not in flags:
                continue
            names.append(name)
        busy = not names or all(WAITS.search(n) for n in names)
        return dict(open="expanded" in state, names=names[:60], count=len(names), hits=hits[:3], busy=busy)

    def choices(self, box, wanted):
        """Every name in an open list, and where the wanted one is."""
        area = self.box(box)
        names, hits, budget = [], [], MOST

        def look(node, depth):
            nonlocal budget
            for child in self.kids(node, MOST):
                budget -= 1
                if budget < 0:
                    return
                role = child.get_role().value_nick
                if role in ITEMS:
                    name = self.base.clean(child.get_name())
                    if not name:
                        name = self.base.clean(" ".join(self.base.clean(k.get_name()) for k in self.below(child, 3)
                                                        if k.get_role().value_nick == "static"))
                    if not name or len(name) > 100:
                        continue
                    if wanted and " ".join(name.lower().split()) == wanted:
                        state, spot = self.states(child), self.box(child)
                        inside = bool(spot and area and spot[1] >= area[1] - 2 and spot[1] + spot[3] <= area[1] + area[3] + 2)
                        hits.append(dict(name=name, box=spot if inside else None, off="enabled" not in state,
                                         selected="selected" in state))
                    names.append(name)
                elif depth and role in ("grouping", "group", "section", "panel", "list", "article"):
                    look(child, depth - 1)

        look(box, 3)
        busy = "busy" in self.states(box) or not names or all(WAITS.search(n) for n in names)
        return names, hits, busy

    # ---- for task-loop.py ----
    def describe(self, node, kind, name, pos, state):
        """One field for the list of controls."""
        if not name or len(name) > 128 or not pos:
            return None
        item = dict(role=KINDS[kind], name=name, box=pos)
        if kind == "date-editor":
            format = DATES.get(self.more(node).get("text-input-type"))
            parts = self.parts(node) if format else []
            order = dates.order(format, parts) if parts else []
            if not order or not parts[0]["box"]:
                return None
            item.update(editable=True, format=format, order=order, aim=parts[0]["box"])
            if any("focused" in p["state"] for p in parts):
                item["focused"] = True
            return item
        if kind == "slider":
            scale = self.scale(node)
            if not scale:
                return None
            item["scale"] = scale
        elif kind in ("picker", "menu"):
            item.update(custom=True, expanded="expanded" in state,
                        selection=self.picked(node) if kind == "menu" else self.choice(node))
            if kind == "menu":
                item["native"] = True
        else:
            item["editable"] = True
            # A list of suggestions from the browser itself needs no choice. One
            # below a search box would start the search, so it is left alone.
            if self.more(node).get("xml-roles") == "combobox" and not self.searches(node, name):
                item["suggests"] = True
        if "focused" in state:
            item["focused"] = True
        return item

    def searches(self, node, name):
        if SEARCH.search(name) or self.more(node).get("text-input-type") == "search":
            return True
        up = node.get_parent()
        for _ in range(12):
            if up is None:
                return False
            if "search" in self.more(up).get("xml-roles", "").split():
                return True
            up = up.get_parent()
        return False

    def scale(self, node):
        try:
            low, now, high = (f(node) for f in (self.value.get_minimum_value, self.value.get_current_value, self.value.get_maximum_value))
            step = self.value.get_minimum_increment(node)
        except Exception:
            return None
        return [low, now, high, max(0, step)] if low < high else None

    def check(self, node, kind, pos, state, want):
        """What task-loop.js asks just before and after it uses the field."""
        expect = want.get("expect")
        if kind == "date-editor":
            format = DATES.get(self.more(node).get("text-input-type"))
            parts = self.parts(node) if format else []
            order = dates.order(format, parts) if parts else []
            if not order:
                return dict(found=False)
            for p in parts:
                p["now"] = self.value.get_current_value(p["node"])
            focus = [i for i, p in enumerate(parts) if "focused" in p["state"]]
            reply = dict(focused=bool(focus), part=focus[0] if len(focus) == 1 else -1)
            if expect is not None:
                reply["match"] = dates.holds(order, parts) == expect
            return reply
        if kind == "slider":
            return dict(scale=self.scale(node))
        wanted = " ".join(str(want.get("option") or "").lower().split())
        reply = dict(expanded="expanded" in state)
        if kind == "menu":
            reply["selection"] = self.picked(node)
            if want.get("option") is not None:
                reply.update(self.menu(node, wanted, state))
            return reply
        if kind == "picker":
            reply["selection"] = self.choice(node)
        elif expect is not None:
            holds = self.content(node)
            also = [t for t in (expect, want.get("also")) if t]
            same = lambda a, b: " ".join(a.lower().split()) == " ".join(b.lower().split())
            reply["match"] = bool(holds) and any(same(holds, t) for t in also) or not holds and self.beside(node, pos, expect)
        if want.get("option") is not None:
            box = self.opened(node, pos, state)
            reply["open"] = box is not None
            if box is not None:
                names, hits, busy = self.choices(box, wanted)
                reply.update(names=names[:60], count=len(names), hits=hits[:3], busy=busy)
        return reply

    def beside(self, node, pos, expect):
        """Some fields empty themselves and show the choice right before them."""
        wanted = " ".join(expect.lower().split())
        up = node
        for _ in range(3):
            up = up.get_parent()
            if up is None:
                return False
            for k in self.below(up, 3):
                if k.get_role().value_nick != "static" or " ".join((k.get_name() or "").lower().split()) != wanted:
                    continue
                spot = self.box(k) if self.base.visible(self.states(k)) else None
                if (spot and pos[1] <= spot[1] + spot[3] / 2 <= pos[1] + pos[3]
                        and spot[0] < pos[0] + pos[2] and spot[0] + spot[2] >= pos[0] - 60):
                    return True
        return False
