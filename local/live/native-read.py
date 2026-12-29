"""Reads the windows of one task. Started once for a task, one line per request.

It only looks. No actions, clicks, keys, clipboard or values: a field's content
is compared here and never returned. Only of a sheet the text of the cells that
were just written, and of a few beside them, is told. The one thing it changes is which text is
selected in a field, and only when asked, in the field that has the focus.

What an app says about itself is data. It can be wrong or unfriendly.

First line in: the session's bus addresses. Then one JSON request a line:
  {"id":1,"do":"read","windows":[{"address","pid","title","rect","front"}],"checks":[...]}
  {"id":2,"do":"wait",...,"from":"<digest>","ms":450}   answers when it changed
  {"id":3,"do":"check","windows":[one],"checks":[{"id","role","name","box","expect"}]}
  {"id":4,"do":"select","windows":[one],"checks":[one]}
  {"id":5,"do":"end",...}   whether the caret stands after all the text of the focused field
  {"id":6,"do":"cells","windows":[one],"at":[x,y] or "B4","rows":3,"wide":2,"end":[3,0]}
        what the cells of a sheet show, from the one at that place on
The caller says which windows, and checks them with the compositor before and
after. This process never picks one itself.
"""
import hashlib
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
    "date_fields", os.path.join(os.path.dirname(os.path.abspath(__file__)), "date-fields.py"))
dates = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dates)
# Things in web pages that can be used although nothing calls them a control.
spec = importlib.util.spec_from_file_location(
    "native_plain", os.path.join(os.path.dirname(os.path.abspath(__file__)), "native-plain.py"))
plain = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plain)

ROLES = """invalid accelerator-label alert animation arrow calendar canvas check-box check-menu-item
 color-chooser column-header combo-box date-editor desktop-icon desktop-frame dial dialog directory-pane
 drawing-area file-chooser filler focus-traversable font-chooser frame glass-pane html-container icon image
 internal-frame label layered-pane list list-item menu menu-bar menu-item option-pane page-tab page-tab-list
 panel password-text popup-menu progress-bar button radio-button radio-menu-item root-pane row-header
 scroll-bar scroll-pane separator slider spin-button split-pane status-bar table table-cell
 table-column-header table-row-header tearoff-menu-item terminal text toggle-button tool-bar tool-tip tree
 tree-table unknown viewport window extended header footer paragraph ruler application autocomplete editbar
 embedded entry chart caption document-frame heading page section redundant-object form link
 input-method-window table-row tree-item document-spreadsheet document-presentation document-text
 document-web document-email comment list-box grouping image-map notification info-bar level-bar title-bar
 block-quote audio video definition article landmark log marquee math rating timer static math-fraction
 math-root subscript superscript description-list description-term description-value footnote
 content-deletion content-insertion mark suggestion push-button-menu switch""".split()
STATES = """invalid active armed busy checked collapsed defunct editable enabled expandable expanded
 focusable focused has-tooltip horizontal iconified modal multi-line multiselectable opaque pressed resizable
 selectable selected sensitive showing single-line stale transient vertical visible manages-descendants
 indeterminate required truncated animated invalid-entry supports-autocompletion selectable-text is-default
 visited checkable has-popup read-only""".split()
KINDS = {**base.CONTROLS, "spin-button": "textbox", "slider": "slider", "menu-item": "menuitem", "date-editor": "textbox",
         "check-menu-item": "menuitem", "radio-menu-item": "menuitem"}
SPOKEN = {"textbox": "field", "combobox": "menu", "menuitem": "menu item", "image": "picture"}
FIELDS = {"textbox", "combobox", "switch", "slider", "calendar"}
WORDS = {"label", "static", "heading", "paragraph", "caption", "table-cell", "list-item", "tree-item",
         "table-column-header", "column-header", "description-term", "description-value", "block-quote",
         "footnote", "mark"}
ROWS = {"list-item", "tree-item", "table-row"}
LISTS = {"list", "list-box", "table", "tree", "tree-table"}
MENUS = {"menu", "popup-menu"}
NOTICES = {"status-bar", "alert", "notification", "info-bar", "log", "marquee"}
DIALOGS = {"dialog", "alert"}
SCROLLERS = {"scroll-pane", "viewport"} | base.DOCUMENTS
# Words are only joined into one line inside the same one of these.
REGIONS = ROWS | LISTS | SCROLLERS | DIALOGS | NOTICES | {"landmark", "split-pane", "tool-bar", "page-tab-list", "form"}
# Nothing below these is ever asked for. For a field that is its content.
CLOSED = {"password-text", "entry", "text", "spin-button", "terminal", "image", "icon", "separator", "scroll-bar",
          "slider", "progress-bar", "level-bar", "document-text", "document-spreadsheet", "document-email"}
SECRET = re.compile(
    base.SENSITIVE.pattern + r"|\b(?:ssn|iban|passport|passphrase|(?:card|account|routing|licen[cs]e|national id)"
    r" (?:number|no\b)|social security|2fa|token|private key|seed phrase)\b", re.I)
# A pin on a map or a board is not a PIN. pins.js has the same rule: only phrases
# that cannot mean a code are taken out before SECRET looks. Any doubt stays with it.
CODELIKE = re.compile(r"\bPIN(?:['’]?s)?\b|(?:\d\W*){3,}")
ABOUT = re.compile(
    r"\b(?:codes?|numbers?|digits?|enter(?:ed|ing)?|typ(?:e|ed|ing)|your|cards?|bank\w*|(?:un)?lock\w*|log(?:ged|ging)?[ -]?(?:in|on)"
    r"|sign(?:ed|ing)?[ -]?(?:in|on)|pass\w*|security|sim|forg[eo]t\w*|incorrect|wrong|confirm\w*|verif\w*|atm|access|secret\w*|otp"
    r"|one[ -]time|pay\w*|cvv|cvc)\b|(?:\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b\W*){3,}", re.I)
VERB = "".join(r"(?<!\b%s )" % w for w in ("a", "the", "new", "this", "that", "set", "with", "by", "use", "of", "my", "and"))
HARMLESS = re.compile(
    VERB + r"\bpin (?:[^\W\d]+ ){0,4}(?:to|on|onto) (?:the |a |an |my |this )?(?:top|map|boards?|side ?bar|task ?bar|tool ?bar|dock"
    r"|start|home|desktop|panel|shelf|wall|profile|list|favou?rites|chat|channel|page|front|screen|corkboard|pinboard|noticeboard)\b"
    r"|\b(?:map|dropped|red|blue|green|yellow|orange|purple|black|white|pink|colou?red|push|drawing|safety|hair|rolling|bowling|enamel"
    r"|lapel|location) pin\b|\bdrop(?:s|ped|ping)? (?:a|the|another|this) pin\b"
    r"|\bpin (?:colou?rs?|icons?|shapes?|styles?|names?|titles?|labels?|board|tabs?|messages?|notes?|chats?|windows?|items?|posts?"
    r"|photos?|pictures?|places?|locations?|here|conversations?|comments?|pages?|widgets?|apps?|files?|folders?)\b"
    r"|\b(?:names?|titles?|labels?|colou?rs?|places?|positions?) (?:of|for) (?:the|this|a|each) pin\b", re.I)
# A button such as "Add pin", in a window that is plainly about a map or a board.
PINNING = re.compile(r"(?:(?:add|new|place|move|show|hide|edit|remove|delete|select|open|next|previous|pin) )?(?:an? |the |this )?pin", re.I)
BOARD = re.compile(r"\b(?:maps?|board|(?:pin|cork|mood|notice)board)\b", re.I)
HIDES = re.compile(r"[•●∙⚫*]+")
PLAIN = {"visible", "showing"}
A, C, T, V, P = ["org.a11y.atspi." + n for n in ("Accessible", "Component", "Text", "Value")] + [
    "org.freedesktop.DBus.Properties"]
ROOT = "/org/a11y/atspi/accessible/root"
KEEP = 400      # Children asked for one by one. Longer lists are looked up by place.
MOST = 1600     # Things in one read.
SHOWN = 160     # Controls in one answer.
FAR = 240       # Rows out of view that are asked for their words.


class Late(Exception):
    pass


class Bus:
    """The accessibility bus. Questions that don't depend on each other go together."""

    def __init__(self, env):
        from gi.repository import Gio, GLib
        self.Gio, self.GLib = Gio, GLib
        address = env.get("AT_SPI_BUS_ADDRESS")
        if not address:
            address = self.open(env["DBUS_SESSION_BUS_ADDRESS"]).call_sync(
                "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress", None, None, 0, 1000).unpack()[0]
        self.bus = self.open(address)
        self.loop = GLib.MainContext.default()
        # Chromium only says which window is in front once somebody has asked to
        # hear about it. This asks. The news itself isn't used.
        self.bus.call_sync("org.a11y.atspi.Registry", "/org/a11y/atspi/registry", "org.a11y.atspi.Registry", "RegisterEvent",
                           GLib.Variant("(sass)", ("window:activate", [], "")), None, 0, 1000)

    def open(self, address):
        if not address.startswith(("unix:path=/", "unix:abstract=")) or ";" in address:
            raise ValueError()
        flags = self.Gio.DBusConnectionFlags
        return self.Gio.DBusConnection.new_for_address_sync(
            address, flags.AUTHENTICATION_CLIENT | flags.MESSAGE_BUS_CONNECTION, None, None)

    def many(self, calls, end):
        """[(owner, path, interface, method, signature, args)] to a list of answers, None where there is none."""
        out = [None] * len(calls)
        left = [len(calls)]

        def done(bus, result, i):
            try:
                out[i] = bus.call_finish(result).unpack()
            except self.GLib.Error:
                pass
            left[0] -= 1

        wait = max(1, int(min(500, (end - time.monotonic()) * 1000)))
        for i, (owner, path, face, method, kind, args) in enumerate(calls):
            self.bus.call(owner, path, face, method, self.GLib.Variant(kind, args) if kind else None,
                          None, 0, wait, None, done, i)
        while left[0]:
            self.loop.iteration(True)
        if time.monotonic() > end:
            raise Late()
        return out


class Node:
    __slots__ = ("key", "role", "states", "name", "count", "raw", "kids", "up", "order", "box", "clip", "f", "off", "shown", "all", "tip")

    def __init__(self, key, up):
        self.key, self.up, self.kids = key, up, []
        self.role, self.states, self.name, self.count = "invalid", frozenset(), "", 0
        self.raw = self.box = self.clip = None
        self.f, self.off, self.shown, self.order, self.all, self.tip = 1, (0, 0), False, 0, 0, ""

    def above(self):
        n = self.up
        while n is not None:
            yield n
            n = n.up

    def below(self):
        """Everything inside, in the order of the tree."""
        stack = self.kids[::-1]
        while stack:
            n = stack.pop()
            yield n
            stack.extend(n.kids[::-1])

    def holds(self, other):
        return self.order <= other.order <= self.all


def tidy(text):
    if not text or len(text) > 4096:
        return ""
    text = " ".join(text.replace("\ufffc", " ").split())
    return "" if any(base.unicodedata.category(c).startswith("C") for c in text) else text


def clean(text, most=300):
    text = tidy(text)
    return "" if hides(text) else text[:most]


UNPIN = False  # Only for the loop that works by sight, see Reader.answer.


def hides(text, board=False):
    """Nothing is held back: the person asked for work in this window."""
    return False


def join(parts):
    """Without repeats: some rows carry their title twice."""
    out = []
    for p in parts:
        if p and p not in out:
            out.append(p)
    return " · ".join(out)


def number(text):
    """The one number in "1,200 mm". None when there are several, or doubt."""
    m = re.fullmatch(r"\D*?([-+−]?\s?\d[\d.,\u202f\u00a0 ]*)(?:\D.*)?", text.strip(), re.S)
    if not m or re.search(r"\d", text.strip()[m.end(1):]):
        return None
    n = re.sub(r"[\s\u202f\u00a0+]", "", m[1]).replace("−", "-").rstrip(".,")
    if re.fullmatch(r"-?\d{1,3}(?:,\d{3})+(?:\.\d+)?", n):
        n = n.replace(",", "")
    elif re.fullmatch(r"-?\d{1,3}(?:\.\d{3}){2,}(?:,\d+)?|-?\d{1,3}(?:\.\d{3})+,\d+", n):
        n = n.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"-?\d+,\d+", n):
        n = n.replace(",", ".")
    try:
        return float(n)
    except ValueError:
        return None


MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()


def clock(text):
    """9:30, 09:30, 9.30 pm or 3pm in minutes. None for anything else."""
    m = re.fullmatch(r"(\d{1,2})(?:[:.](\d{2})(?::00)?)?\s*([ap])?(?:\.?m\.?)?", text.strip().lower())
    if not m or not (m[2] or m[3]) or bool(m[3]) != text.strip().lower().rstrip(".").endswith("m"):
        return None
    hour, minute = int(m[1]), int(m[2] or 0)
    if minute > 59 or hour > (12 if m[3] else 23) or m[3] and not hour:
        return None
    return (hour % 12 + (12 if m[3] == "p" else 0) if m[3] else hour) * 60 + minute


def days(text):
    """Every day these words can mean: two for 3/4/2027."""
    t = re.sub(r"^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+", "", text.strip().lower())
    m = re.fullmatch(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", t)
    if m:
        found = [(int(m[1]), int(m[2]), int(m[3]))]
    elif m := re.fullmatch(r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})", t):
        found = [(int(m[3]), int(m[2]), int(m[1])), (int(m[3]), int(m[1]), int(m[2]))]
    elif m := (re.fullmatch(r"(?P<d>\d{1,2})(?:st|nd|rd|th)?[\s-](?:of )?(?P<m>[a-z]{3,9})\.?,?[\s-](?P<y>\d{4})", t)
               or re.fullmatch(r"(?P<m>[a-z]{3,9})\.?\s(?P<d>\d{1,2})(?:st|nd|rd|th)?,?\s(?P<y>\d{4})", t)):
        if m["m"][:3] not in MONTHS:
            return set()
        found = [(int(m["y"]), MONTHS.index(m["m"][:3]) + 1, int(m["d"]))]
    else:
        return set()
    return {d for d in found if 1 <= d[1] <= 12 and 1 <= d[2] <= 31}


def torn(shows, wanted):
    """Letters are missing in the middle: something else got them while they were typed.
    A value that only ends early was cut by the field itself."""
    a, b = (base.unicodedata.normalize("NFKC", t).strip() for t in (shows, wanted))
    if not len(b) > len(a) >= len(b) / 2 or b.startswith(a) or len(b) > 512:
        return False
    rest = iter(b)
    return all(c in rest for c in a)


def alike(shows, wanted):
    """The same value, written the app's own way: 09:30 for 9:30, or SW1A 1AA for sw1a1aa."""
    a, b = (base.unicodedata.normalize("NFKC", t).strip() for t in (shows, wanted))
    if not a or not b or len(a) > 512:
        return False
    if "".join(a.casefold().split()) == "".join(b.casefold().split()):
        # A code may lose a space. Two words that run into each other lost a letter.
        return not (re.search(r"[^\W\d_]\s+[^\W\d_]", b) and torn(a.casefold(), b.casefold()))
    loose = re.compile(r"[\d\s()/+-]+")
    digits = [re.sub(r"\D", "", t) for t in (a, b)]
    if loose.fullmatch(a) and loose.fullmatch(b) and len(digits[1]) >= 6 and digits[0] == digits[1]:
        return True
    if clock(b) is not None and clock(a) == clock(b):
        return True
    if len(days(b)) == 1:
        return days(b) <= days(a)
    # A number may gain a unit, a currency, zeros or thousands marks. Nothing else.
    plain = re.compile(r"[^\w\s]?\s?[-+−]?\d[\d.,\s]*(?:\s?(?:%|[^\W\d]{1,3}|[$€£¥]))?")
    return bool(plain.fullmatch(a) and plain.fullmatch(b)) and number(a) is not None and number(a) == number(b)


def middle(b):
    return b[0] + b[2] / 2, b[1] + b[3] / 2


def has(b, point):
    return b[0] <= point[0] <= b[0] + b[2] and b[1] <= point[1] <= b[1] + b[3]


def shared(a, b):
    w = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
    h = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
    return w * h if w > 0 and h > 0 else 0


def meet(a, b):
    if a is None or b is None:
        return a or b
    x, y = max(a[0], b[0]), max(a[1], b[1])
    return (x, y, max(0, min(a[0] + a[2], b[0] + b[2]) - x), max(0, min(a[1] + a[3], b[1] + b[3]) - y))


def noted(name, title):
    """A browser puts what a page does into its own name, and not into the title that the desktop
    knows: "Rain - YouTube - Audio playing - Google Chrome"."""
    page, sep, browser = title.rpartition(" - ")
    return bool(sep and page) and name.startswith(page + " - ") and name.endswith(" - " + browser)


class Window:
    """One top-level window of an app, matched to one the compositor knows."""

    def __init__(self, want, top, fit, kit):
        self.want, self.top, self.fit, self.kit = want, top, fit, kit
        self.nodes, self.password, self.secrets, self.partial = [top], False, 0, False
        self.terminal, self.odd = False, False

    def place(self, raw, f=1):
        ox, oy, scale = self.fit
        x, y, _, _ = self.want["rect"]
        return (x + (raw[0] / f - ox) * scale, y + (raw[1] / f - oy) * scale, raw[2] / f * scale, raw[3] / f * scale)


def fit(raw, rect):
    """How a window's own measure sits on the compositor's. None if it can't be this one."""
    x, y, w, h = raw
    _, _, width, height = rect
    if w < 1 or h < 1 or abs(x) > 100000 or abs(y) > 100000:
        return None
    # Some toolkits count the shadow they draw around the window.
    dx, dy = w - width, h - height
    if 0 <= dx <= 160 and 0 <= dy <= 160 and (dx > 3 or dy > 3):
        return x + dx / 2, y + dy / 2, 1
    scale = width / w
    if not 0.25 <= scale <= 4 or abs(scale * h - height) > 3:
        return None
    return x, y, scale


class Reader:
    def __init__(self, bus, clock=time.monotonic, pause=time.sleep):
        self.bus, self.clock, self.pause = bus, clock, pause
        self.end = 0
        self.numbers, self.keys, self.known, self.owners = {}, {}, {}, {}
        self.sheets = {}  # The table of each spreadsheet window.
        self.marks = set()  # Calendars that show which day is chosen.
        self.amounts_too = False
        self.sight = False  # For the loop that works by sight: also what nothing calls a control.
        self.before = {}  # What a field held before words were added. Stays here.

    def many(self, calls):
        if self.clock() > self.end:
            raise Late()
        return self.bus.many(calls, self.end) if calls else []

    def number(self, key):
        """The same thing keeps its number for the whole task."""
        n = self.numbers.setdefault(key, len(self.numbers) + 1)
        self.keys[n] = key
        return n

    # ---- the tree ----
    def facts(self, nodes, where=1):
        calls = []
        for n in nodes:
            calls += [(*n.key, A, "GetRole", "", ()), (*n.key, A, "GetState", "", ()),
                      (*n.key, P, "Get", "(ss)", (A, "Name")), (*n.key, P, "Get", "(ss)", (A, "ChildCount")),
                      (*n.key, C, "GetExtents", "(u)", (where,))]
        got = self.many(calls)
        for i, n in enumerate(nodes):
            role, states, name, count, raw = got[5 * i:5 * i + 5]
            n.role = ROLES[role[0]] if role and role[0] < len(ROLES) else "invalid"
            if states:
                low, high = (list(states[0]) + [0, 0])[:2]
                bits = low | high << 32
                n.states = frozenset(s for k, s in enumerate(STATES) if bits >> k & 1)
            n.name = name[0] if name and isinstance(name[0], str) else ""
            n.count = count[0] if count and isinstance(count[0], int) else 0
            raw = raw[0] if raw else None
            # A page that was never shown can report any number at all.
            n.raw = raw if raw and max(map(abs, raw)) < 200000 and raw[2] >= 0 and raw[3] >= 0 else None
            n.shown = PLAIN <= n.states and not n.states & {"defunct", "iconified", "stale", "invalid"}

    def apps(self, pid):
        """The connections of one process, and the toolkit behind each."""
        if self.owners.get(pid):
            return self.owners[pid]
        got = self.many([("org.a11y.atspi.Registry", ROOT, A, "GetChildren", "", ())])[0]
        roots = [tuple(k) for k in (got[0] if got else [])][:128]
        whose = self.many([("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                            "GetConnectionUnixProcessID", "(s)", (o,)) for o, _ in roots])
        mine = [k for k, p in zip(roots, whose) if p and p[0] == pid]
        face = "org.a11y.atspi.Application"
        kits = self.many([(*k, P, "Get", "(ss)", (face, name)) for k in mine for name in ("ToolkitName", "Version")])
        out = []
        for i, k in enumerate(mine):
            name, version = [str(v[0]) if v else "" for v in kits[2 * i:2 * i + 2]]
            kit = name.lower()
            if kit == "gtk":
                kit = "gtk" + (version[:1] if version[:1] in "34" else "")
            out.append((k, kit))
        self.owners[pid] = out
        return out

    def tops(self, pid):
        found = []
        for key, kit in self.apps(pid):
            root = Node(key, None)
            got = self.many([(*key, A, "GetChildren", "", ())])[0]
            if got is None:
                self.owners.pop(pid, None)
                continue
            nodes = [Node(tuple(k), root) for k in got[0][:64] if k[0] == key[0] and not k[1].endswith("/null")]
            self.facts(nodes)
            for n in nodes:
                n.up = None
            found += [(n, kit) for n in nodes if n.shown]
        return found

    def match(self, wants):
        """Pairs what the compositor shows with what the apps say, or leaves it out."""
        windows, others, popups = [], [], []
        for pid in dict.fromkeys(w["pid"] for w in wants):
            tops = self.tops(pid)
            free = [t for t in tops if t[0].role not in MENUS | {"tool-tip"}]
            mine = sorted((w for w in wants if w["pid"] == pid), key=lambda w: not w.get("front"))
            for exact in (True, False):
                for w in [w for w in mine if not any(x.want is w for x in windows)]:
                    # A title can have changed since. One that says something else is another window.
                    name = lambda t: tidy(t[0].name)
                    alike = lambda t: name(t) == tidy(w["title"]) if exact else (
                        len(tops) == 1 or not name(t) and t[0].role in DIALOGS
                        or t[1] == "chromium" and noted(name(t), tidy(w["title"]))
                        or bool(name(t)) and (name(t) in tidy(w["title"]) or bool(w["title"].strip()) and tidy(w["title"]) in name(t)))
                    hits = [t for t in free if fit(t[0].raw or (0, 0, 0, 0), w["rect"]) and alike(t)]
                    if len(hits) > 1 and w.get("front"):
                        hits = [t for t in hits if "active" in t[0].states]
                    if len(hits) == 1:
                        n, kit = hits[0]
                        free.remove(hits[0])
                        windows.append(Window(w, n, fit(n.raw, w["rect"]), kit))
            for t in tops:
                n = t[0]
                if any(x.top is n for x in windows):
                    continue
                if n.role in MENUS | {"tool-tip"} or not n.name and n.role in ("window", "frame"):
                    popups.append(t)
                else:
                    others.append((pid, n))
        for w in windows:
            # Chromium can be a moment late to say it is in front. The compositor
            # knows, unless another window of that app says otherwise.
            w.active = "active" in w.top.states or bool(w.want.get("front")) and not any(
                "active" in n.states for n in [o.top for o in windows if o is not w and o.want["pid"] == w.want["pid"]]
                + [n for pid, n in others if pid == w.want["pid"]])
        return windows, others, popups

    def grow(self, win, start):
        """Asks for everything under these, one level at a time."""
        level = start
        while level:
            ask = [n for n in level if n.count and self.opens(win, n)]
            long = [n for n in ask if n.count > KEEP]
            got = self.many([(*n.key, A, "GetChildren", "", ()) for n in ask if n.count <= KEEP])
            following = []
            for n, kids in zip([n for n in ask if n.count <= KEEP], got):
                for k in (kids[0] if kids else []):
                    k = tuple(k)
                    # Another process inside this window is not this app.
                    if k[0] == n.key[0] and not k[1].endswith("/null") and k not in win.seen:
                        win.seen.add(k)
                        n.kids.append(Node(k, n))
                following += n.kids
            for n in long:
                following += self.visible_rows(win, n)
            if len(win.nodes) + len(following) > MOST:
                win.partial = True
                following = following[:max(0, MOST - len(win.nodes))]
                keep = set(map(id, following))
                for n in ask:
                    n.kids = [k for k in n.kids if id(k) in keep]
            self.facts(following)
            win.nodes += following
            level = following

    def visible_rows(self, win, n):
        """A list of thousands: only the rows on the screen, found by place."""
        win.partial = True
        if not n.raw:
            return []
        x, y, w, h = meet(n.raw, win.top.raw)
        hit = lambda points: self.many([(*n.key, C, "GetAccessibleAtPoint", "(iiu)", (round(a), round(b), 1))
                                        for a, b in points])
        keys = lambda got: list(dict.fromkeys(tuple(g[0]) for g in got if g and g[0][0] == n.key[0]
                                              and not g[0][1].endswith("/null") and tuple(g[0]) != n.key))
        column = keys(hit([(x + min(60, w / 2), y + d) for d in range(4, int(h), 10)]))
        cells = column
        if n.role != "list" and column:
            places = self.many([(*k, C, "GetExtents", "(u)", (1,)) for k in column])
            heights = [p[0][1] + p[0][3] / 2 for p in places if p]
            across = keys(hit([(x + d, heights[-1]) for d in range(4, int(w), 24)])) if heights else []
            places = self.many([(*k, C, "GetExtents", "(u)", (1,)) for k in across])
            columns = [p[0][0] + min(p[0][2] / 2, 40) for p in places if p][:16]
            cells = keys(hit([(a, b) for b in heights for a in columns]))
        n.kids = [Node(k, n) for k in cells[:KEEP] if k not in win.seen]
        win.seen.update(k.key for k in n.kids)
        return n.kids

    @staticmethod
    def opens(win, n):
        if n.role in CLOSED:
            return False
        if n.shown:
            return True
        # Rows scrolled out of view still say what they are.
        row = next((u for u in [n, *n.above()] if u.role in ROWS), None)
        if row is not None and row.up and row.up.shown and "visible" in row.states and row.up.role != "combo-box":
            if row is n:
                win.far += 1
            return win.far <= FAR
        # A closed menu still says what it holds.
        up = n.up
        return bool(up) and (n.role in MENUS and up.role in ("combo-box", "menu-item", "menu-bar", "menu")
                             or n.role in ("list", "list-box") and up.role == "combo-box" and not up.name == "")

    def strays(self, win):
        """GTK 4 leaves some widgets, such as a whole number row, out of its own tree.
        Its list of everything still has them, and each names what it sits in."""
        got = self.many([(win.top.key[0], "/org/a11y/atspi/cache", "org.a11y.atspi.Cache", "GetItems", "", ())])[0]
        by = {n.key: n for n in win.nodes}
        found = []
        for item in (got[0] if got else [])[:4000]:
            key, up, role, states = tuple(item[0]), tuple(item[2]), item[7], item[9]
            if key in by or key[0] != win.top.key[0] or not 0 < role < len(ROLES):
                continue
            if ROLES[role] not in KINDS and ROLES[role] not in WORDS or not (states and states[0] >> 25 & 1):
                continue
            found.append((key, up))
        chains = [[up] for _, up in found[:40]]
        for _ in range(12):
            open_ = [c for c in chains if c and c[-1] not in by]
            if not open_:
                break
            for c, up in zip(open_, self.many([(*c[-1], P, "Get", "(ss)", (A, "Parent")) for c in open_])):
                if up and tuple(up[0])[1] != ROOT and not up[0][1].endswith("/null"):
                    c.append(tuple(up[0]))
                else:
                    c.clear()
        new = []
        for (key, _), c in zip(found, chains):
            if c and c[-1] in by and not any(k in dict(found) for k in c):
                n = Node(key, by[c[-1]])
                win.seen.add(key)
                new.append(n)
        self.facts(new)
        for n in new:
            n.up.kids.append(n)
            if n.up.role in LISTS:
                n.up.kids.sort(key=lambda k: k.raw[1] if k.raw else 0)
        win.nodes += new
        self.grow(win, new)

    def beyond(self, win, index):
        """Rows of a list on the screen that are scrolled out of view, with the way to them."""
        out = []
        for up in [n for n in win.nodes if n.shown and n.box and any(k.role in ROWS and k.shown for k in n.kids)]:
            rows = [k for k in up.kids if k.role in ROWS]
            shown = [i for i, k in enumerate(rows) if k.shown]
            for i, k in enumerate(rows):
                if k.shown or "visible" not in k.states or not k.states & {"focusable", "selectable"}:
                    continue
                texts = [tidy(w.name) for w in k.below() if w.role in WORDS and "visible" in w.states] or [tidy(k.name)]
                name = clean(join(t for t in texts if t), 128)
                if name and not hides(name):
                    out.append(dict(id=self.number(k.key), win=index, name=name,
                                    away="up" if i < shown[0] else "down"))
        return out

    @staticmethod
    def turned(win):
        """Pages that were turned away stay in the tree and say that they are on the
        screen, but their labels have lost their words. They lie where the open page is."""
        for u in win.nodes:
            pages = [k for k in u.kids if k.shown and k.raw and k.kids]
            if len(pages) < 2:
                continue
            words = {}
            for k in pages:
                inside = list(k.below())
                words[id(k)] = [bool(tidy(n.name)) for n in inside if n.role in ("label", "static")], any(tidy(n.name) for n in inside)
            for k in pages:
                labels, named = words[id(k)]
                if labels and not named and any(o is not k and words[id(o)][1] and shared(o.raw, k.raw) >= 0.6 * k.raw[2] * k.raw[3] for o in pages):
                    k.shown = False

    def build(self, win, popups):
        win.seen, win.far = {win.top.key}, 0
        self.grow(win, [win.top])
        win.main = len(win.nodes)
        for top, _ in popups:
            # A menu reads from where it hangs. Only the rest is new.
            top.up = win.top
            win.top.kids.append(top)
            win.seen.add(top.key)
            win.nodes.append(top)
            self.grow(win, [top])
        if win.kit == "gtk4":
            self.strays(win)
            self.turned(win)
        if win.kit == "gtk3":
            # Its menus are windows of their own. Only this measure starts at the main one.
            loose = [n for n in win.nodes if n.shown and (n.role in MENUS or any(u.role in MENUS for u in n.above()))
                     and not (n.role == "menu" and n.up and n.up.role == "menu-bar")]
            got = self.many([(*n.key, C, "GetExtents", "(u)", (0,)) for n in [win.top] + loose])
            if got[0]:
                a, b = got[0][0][:2]
                for n, r in zip(loose, got[1:]):
                    if r and max(map(abs, r[0])) < 200000:
                        n.raw = (r[0][0] - a + win.top.raw[0], r[0][1] - b + win.top.raw[1], *r[0][2:])
        order = 0
        stack = [win.top]
        while stack:
            n = stack.pop()
            n.order = order
            order += 1
            n.f, n.off = (n.up.f, n.up.off) if n.up else (1, (0, 0))
            # Closed lists have choices that say they are on the screen.
            n.shown = n.shown and (n.up is None or n.up.shown)
            if n.role in base.DOCUMENTS and n.raw and n.up and n.f == 1:
                n.f = self.zoom(win, n)
                if n.f == 1 and win.kit == "chromium":
                    n.f, n.off = self.shifted(win, n)
            n.clip = n.up.clip if n.up else None
            n.box = win.place((n.raw[0] - n.off[0], n.raw[1] - n.off[1], *n.raw[2:]), n.f) if n.raw and n.shown else None
            if n.role in SCROLLERS and n.box:
                n.clip = meet(n.clip, n.box)
            stack.extend(n.kids[::-1])
        for n in reversed(sorted(win.nodes, key=lambda n: n.order)):
            n.all = max([n.order] + [k.all for k in n.kids])

    @staticmethod
    def zoom(win, n):
        # As in accessible.py: a page can be measured in physical pixels.
        (a, b, c, d), (left, top, w, h) = n.raw, win.top.raw
        for f in (2, 3, 4, 1.25, 1.5, 1.75):
            if abs(a - left * f) <= 1 and abs(c - w * f) <= 1 and abs(b + d - (top + h) * f) <= 1:
                return f
        return 1

    @staticmethod
    def shifted(win, n):
        """Under X11, Chromium on a scaled screen counts a page in its own pixels from the
        corner of the screen, and the window around it from its own corner. Only believed
        when the page fills the window to the pixel and the difference is where it stands."""
        (a, b, c, d), (left, top, w, h) = n.raw, win.top.raw
        x, y = win.want["rect"][:2]
        for f in (1, 2, 3, 4, 1.25, 1.5, 1.75):
            dx, dy = a - left * f, b + d - (top + h) * f
            if abs(c - w * f) <= 1 and (abs(dx) > 1 or abs(dy) > 1) and any(
                    abs(dx - x * by) <= 1 and abs(dy - y * by) <= 1 for by in (1, f)):
                return f, (round(dx), round(dy))
        return n.f, (0, 0)

    # ---- what a person would see ----
    @staticmethod
    def kind(n):
        # GTK 3 calls the word in a menu bar a menu.
        if n.role == "toggle-button" and base.kind_of(n.role, n.states) == "switch":
            return "switch"
        if n.role == "menu":
            return "menuitem" if n.name and n.up and n.up.role in ("menu-bar", "menu") else None
        return KINDS.get(n.role)

    @staticmethod
    def in_menu(n):
        """In something that opened over the window."""
        return any(u.role in MENUS or u.role == "combo-box" for u in n.above())

    def describe(self, win):
        rect = tuple(win.want["rect"])
        view = (rect[0], rect[1], rect[2], rect[3])
        native = [n for n in win.nodes if self.kind(n) or n.role in ROWS | {"image", "table-cell"}]
        controls = []

        def inside(n, roles):
            return next((u for u in n.above() if u.role in roles), None)

        for n in win.nodes:
            if n.role == "password-text" and n.shown:
                win.password = True
            if n.role == "terminal" and n.shown:
                win.terminal = True
        for n in native:
            if n.role in ("image", "table-cell") or n.role in ROWS:
                continue
            kind = self.kind(n)
            holder = next((u for u in n.above() if (self.kind(u) or "tab") != "tab" and not (self.sight and u.role == "date-editor")), None)
            if holder is not None and (kind != "menuitem" or holder.role == "combo-box"):
                continue
            state = n.states
            if n.role == "date-editor":
                # Chromium's own. Without its small boxes it can't be used.
                if win.kit != "chromium" or "read-only" in state or not any(k.role == "spin-button" for k in n.below()):
                    continue
            elif kind == "textbox" and ("editable" not in state or "read-only" in state):
                continue
            # By sight its small boxes are pressed, and it is told apart from the rest.
            controls.append(dict(node=n, kind=kind, **(dict(dated=True) if n.role == "date-editor" and self.sight else {})))
        # Rows a person can pick, and pictures inside rows, such as a handle.
        tables = []
        for n in native:
            if inside(n, {"combo-box"}) or not n.shown or not n.box:
                continue
            if n.role in ROWS and n.states & {"focusable", "selectable"}:
                controls.append(dict(node=n, kind="row"))
            elif n.role == "table-cell" and "selectable" in n.states and not inside(n, ROWS):
                # A table without rows of its own: the cells on one line are one, taken by the first.
                line = next((t for t in tables if t["node"].up is n.up
                             and abs(t["node"].box[1] - n.box[1]) <= 2), None)
                if line:
                    line["cells"].append(n)
                else:
                    tables.append(dict(node=n, kind="row", cells=[n]))
            elif n.role == "image" and inside(n, ROWS) and not inside(n, set(KINDS)):
                controls.append(dict(node=n, kind="image"))
        controls += tables
        hidden = [c for c in controls if not c["node"].shown]
        controls = [c for c in controls if c["node"].shown and c["node"].box and min(c["node"].box[2:]) >= 1]
        # Buttons that come up under the pointer: there, hidden, in something small that shows words.
        for c in hidden:
            n = c["node"]
            if c["kind"] in ("menuitem", "tab") or not n.states & {"enabled", "sensitive"} or not n.up.shown:
                continue
            spot = n.up
            while spot.up and spot.box and not self.words_in(spot):
                spot = spot.up
            if spot.box and spot.box[3] <= 160 and spot is not win.top and len(self.words_in(spot)) <= 6:
                c["over"] = spot
                controls.append(c)
        controls.sort(key=lambda c: c["node"].order)
        # Which words belong to a control, and which stand on their own.
        owner = {}
        for c in controls:
            if c["kind"] not in ("row", "tab", "menuitem"):
                for k in c["node"].below():
                    owner.setdefault(id(k), c)
        cells = []
        for n in win.nodes:
            if n.shown and n.box and n.role in WORDS and id(n) not in owner and min(n.box[2:]) >= 1:
                if any(k.shown and (k.role in WORDS or k.role in KINDS) for k in n.below()):
                    continue
                if inside(n, set(KINDS) - {"page-tab"}):
                    continue
                if not tidy(n.name):
                    # Words this reader can't take over, such as ones with hidden marks in them.
                    win.odd = win.odd or bool(n.name.replace("\ufffc", " ").strip())
                    continue
                if any(u.role == "page-tab" and tidy(u.name) == tidy(n.name) for u in n.above()):
                    continue
                cells.append(n)
        if win.kit == "gtk4":
            # A hidden-letters field that isn't called one shows only dots.
            fields = [c for c in controls if c["node"].role == "text" and "multi-line" not in c["node"].states]
            for c, got in zip(fields, self.many([(*c["node"].key, T, "GetText", "(ii)", (0, 4)) for c in fields])):
                if got and HIDES.fullmatch(got[0]):
                    win.password = True
                    controls.remove(c)
        if not self.sight:
            controls = self.calendars(win, controls)
        self.name(win, controls, cells)
        if self.sight:
            plain.add(self, win, controls, cells, TOOLS)
            plain.ordinary(self, win, controls, cells, TOOLS)
        for c in controls if self.sight else []:
            # Where something without a name is, said by the words next to it.
            if not c["name"] and c["node"].box and "near" not in c:
                c["near"] = plain.beside(c["node"], cells, lambda k: tidy(k.name))
        self.amounts(controls)
        return controls, cells, view

    def amounts(self, controls):
        """Whether a field holds anything, and where a slider stands. Never what a field holds."""
        fields = [c for c in controls if c["kind"] == "textbox"]
        sliders = [c for c in controls if c["kind"] == "slider"]
        what = ("MinimumValue", "CurrentValue", "MaximumValue", "MinimumIncrement")
        got = self.many([(*c["node"].key, P, "Get", "(ss)", (T, "CharacterCount")) for c in fields]
                        + [(*c["node"].key, P, "Get", "(ss)", (V, w)) for c in sliders for w in what])
        for c, count in zip(fields, got):
            if count and isinstance(count[0], int):
                c["empty"] = count[0] <= 0
                c["count"] = count[0]
        # How a field writes its date or time. The words themselves stay here.
        dated = [c for c in fields if 4 <= c.get("count", 0) <= 40 and "multi-line" not in c["node"].states]
        for c, shows in zip(dated, self.many([(*c["node"].key, T, "GetText", "(ii)", (0, c["count"])) for c in dated])):
            c["form"] = dates.written(shows[0]) if shows and isinstance(shows[0], str) else ""
        for c in fields:
            if c["node"].role == "date-editor":
                c["parts"] = self.parts([k.key for k in c["node"].below() if k.role == "spin-button"])
                c["format"] = dates.guess(c["parts"])
                c["order"] = dates.order(c["format"], c["parts"]) if c["format"] else []
        got = got[len(fields):]
        if self.amounts_too:
            # "Two more" needs the number that is there.
            boxes = [c for c in fields if c["node"].role == "spin-button" and not c.get("form")]
            for c, now in zip(boxes, self.many([(*c["node"].key, P, "Get", "(ss)", (V, "CurrentValue")) for c in boxes])):
                if now and isinstance(now[0], (int, float)) and abs(now[0]) < 1e6:
                    c["now"] = ("%.2f" % now[0]).rstrip("0").rstrip(".")
        for i, c in enumerate(sliders):
            v = [g[0] if g and isinstance(g[0], (int, float)) else None for g in got[4 * i:4 * i + 4]]
            if None not in v[:3] and v[0] < v[2]:
                c["scale"] = v

    def parts(self, keys):
        """The small number boxes of one date field."""
        if len(keys) > dates.PARTS:
            return []
        nodes = [Node(k, None) for k in keys]
        self.facts(nodes)
        what = ("MinimumValue", "CurrentValue", "MaximumValue")
        got = self.many([q for k in keys for q in (*((*k, P, "Get", "(ss)", (V, w)) for w in what), (*k, A, "GetAttributes", "", ()))])
        out = []
        for i, n in enumerate(nodes):
            low, now, high, more = got[4 * i:4 * i + 4]
            if not (low and now and high) or not n.raw:
                return []
            more = more[0] if more and isinstance(more[0], dict) else {}
            out.append(dict(node=n, low=low[0], now=now[0], high=high[0], name=n.name.lower(), state=n.states,
                            says=str(more.get("valuetext", "")), hint=str(more.get("placeholder", "")).lower()))
        return out

    def calendars(self, win, controls):
        """A month of days is one thing to set, not forty to press. In GTK 4 it can
        also be behind a button that shows the day."""
        text = lambda k: tidy(k.name)
        whole = []
        grids = {}
        for n in win.nodes:
            if n.shown and n.box and n.up and n.role in ("label", "table-cell") and re.fullmatch(r"\d{1,2}", n.name or ""):
                grids.setdefault(id(n.up), [n.up, 0])[1] += 1
        for grid, count in grids.values():
            root = grid.up
            if not 28 <= count <= 60 or root is None:
                continue
            shifts = {}

            def place(k):
                if win.kit != "gtk4":
                    return k.box
                dx, dy = self.shift(k, shifts)
                return (k.box[0] + dx, k.box[1] + dy, *k.box[2:])

            inner = [k for k in root.below() if k.shown and k.box and min(k.box[2:]) >= 1]
            found = dates.calendar(
                [(text(k), place(k), "selected" in k.states) for k in inner if text(k) and (
                    k.role in ("label", "table-cell", "push-button-menu", "button"))
                 and not any(u.role in ("button", "push-button-menu") and root.holds(u) for u in k.above())],
                [place(k) for k in inner if k.role in ("button", "push-button-menu") and k.states & {"enabled", "sensitive"}])
            if found:
                whole.append((root, dict(found, open=True)))
        for c in list(controls):
            n = c["node"]
            if c["kind"] != "button" or win.kit != "gtk4" or not any("has-popup" in k.states for k in [n, *n.below()]):
                continue
            pop = next((w for w in whole if n.holds(w[0])), None)
            shown = [k.name for k in n.below() if k.role == "label" and not (pop and pop[0].holds(k)) and dates.written(k.name)]
            if len(shown) != 1 or len(days(shown[0])) != 1:
                continue
            y, m, d = next(iter(days(shown[0])))
            c.update(kind="calendar", cal=dict(pop[1] if pop else dict(open=False), at=[y, m, d]), fold=True)
            if pop:
                whole.remove(pop)
        for root, cal in whole:
            if cal["day"]:
                self.marks.add(root.key)  # It says which day is chosen, while that one is in view.
            if root.key not in self.marks or any(root.holds(c["node"]) and "focused" in c["node"].states and c["kind"] == "textbox" for c in controls):
                continue  # Nothing here says which day is chosen, so it couldn't be checked.
            controls = [c for c in controls if not root.holds(c["node"]) and c["node"] is not root]
            controls.append(dict(node=root, kind="calendar", cal=dict(cal, at=[*cal["shown"], cal["day"]] if cal["day"] else None)))
        controls.sort(key=lambda c: c["node"].order)
        return controls

    @staticmethod
    def words_in(n):
        return [k for k in n.below() if k.shown and k.role in WORDS and tidy(k.name)
                and not any(u.role in KINDS and u.role != "page-tab" and n.holds(u) for u in k.above())]

    def row_of(self, n):
        """The words beside a control: its row, or the small box it sits in."""
        near = n.box
        for depth, u in enumerate(n.above()):
            if depth > 7 or u.up is None or u.role in base.DOCUMENTS | {"page-tab"}:
                return None, []
            if u.box and u.box[3] > 160:
                return None, []
            words = self.words_in(u)
            if near and u.role not in ROWS:
                words = [w for w in words if w.box and w.box[1] < near[1] + near[3] and near[1] < w.box[1] + w.box[3]]
            if words:
                return (u, words) if len(words) <= 6 else (None, [])
            if u.role in ROWS:
                return u, []
        return None, []

    def name(self, win, controls, cells):
        """Own name, then its label, its description or tooltip, then the words beside it."""
        ask = []
        for c in controls:
            n = c["node"]
            c["own"] = tidy(n.name)
            if c["kind"] == "combobox":
                self.menu(win, c)
            if c["kind"] == "row":
                continue
            if (not plain.letters(c["own"]) or n.role == "spin-button" and win.kit == "gtk4"
                    or c["kind"] == "combobox" and not c.get("value") and win.kit == "chromium"):
                ask.append(c)
        got = self.many([(*c["node"].key, *q) for c in ask for q in (
            (A, "GetRelationSet", "", ()), (P, "Get", "(ss)", (A, "Description")), (A, "GetAttributes", "", ()))])
        by = {n.key: n for n in win.nodes}
        labels = {}
        for i, c in enumerate(ask):
            relations, says, more = got[3 * i:3 * i + 3]
            c["says"] = tidy(says[0]) if says else ""
            more = more[0] if more and isinstance(more[0], dict) else {}
            c["hint"] = tidy(more.get("placeholder-text") or more.get("placeholder") or "")
            c["value"] = c.get("value") or tidy(more.get("valuetext") or "")
            items = c.get("items", [])
            if not c["value"] and items and more.get("setsize") == str(len(items)) and more.get("posinset", "").isdigit():
                # Chrome marks no choice when a script set it, but gives its place.
                c["value"] = dict(enumerate((t for _, t in items), 1)).get(int(more["posinset"]), "")
            for kind, targets in (relations[0] if relations else []):
                if kind == 2:
                    # A GTK 4 menu is "labelled" by its own current value.
                    c["labels"] = [tuple(t) for t in targets if tuple(t) not in by or not c["node"].holds(by[tuple(t)])][:3]
            for k in c.get("labels", []):
                labels[k] = tidy(by[k].name) if k in by else None
        lost = [k for k, v in labels.items() if v is None and k[0] == win.top.key[0]]
        for k, v in zip(lost, self.many([(*k, P, "Get", "(ss)", (A, "Name")) for k in lost])):
            labels[k] = tidy(v[0]) if v else ""
        taken = set(labels)
        for c in controls:
            n, kind = c["node"], c["kind"]
            row, words = self.row_of(n)
            said = [tidy(w.name) for w in words if w.key not in taken or kind in ("button", "image")]
            if row is not None and row.role in ROWS:
                c["row_node"] = row
                said = [s for s in said if not self.counts(row, s)] or ([tidy(row.name)] if tidy(row.name) else [])
            if kind == "row":
                texts = [tidy(k.name) for k in c.get("cells", [])] or [
                    tidy(w.name) for w in self.words_in(n)] or [tidy(n.name)]
                c["own"] = join(t for t in texts if t and not self.counts(n, t))
                c["by"] = "name"
                if not c["own"]:
                    c["own"] = join(tidy(k.name) for k in n.below() if k.shown and k.role in KINDS)
                c["name"] = c["own"]
                continue
            named = join(labels.get(k) or "" for k in c.get("labels", []))
            if named and c["own"].startswith(named) and c["own"] != named:
                c["hint"], c["own"] = c["own"][len(named):].strip(), named
            row_text = join(said)
            line = plain.renaming(n, lambda k: [t for t in (tidy(w.name) for w in self.words_in(k)) if t]) if kind in FIELDS and not c["own"] and not named and n.box else None
            near = line or "" if line or c["own"] or named else self.near(n, cells, controls, taken) if kind in FIELDS else ""
            # "★" says less than the tip "Pin to top".
            sign = c["own"] if c["kind"] in ("button", "tab", "menuitem", "image") and not plain.letters(c["own"]) else ""
            for by_, text in (("name", c["own"] if not sign else ""), ("label", named), ("tooltip", c.get("says")),
                              ("placeholder", c.get("hint")), ("near", near), ("name", sign)):
                if text:
                    c["name"], c["by"] = text, by_
                    break
            else:
                c["name"] = row_text if kind in FIELDS and len(said) == 1 else (
                    f"{SPOKEN.get(kind, kind)} in row {row_text}" if row_text else "")
                c["by"] = "row"
            if row_text and row_text not in c["name"] and row_text != tidy(win.top.name):
                c["row"] = row_text

    @staticmethod
    def counts(row, text):
        """Whether these words are only the row's place in its list."""
        if not re.fullmatch(r"\d{1,4}[.)]?", text) or row.up is None:
            return False
        rows = [k for k in row.up.kids if k.role == row.role]
        return row in rows and int(re.sub(r"\D", "", text)) == rows.index(row) + 1

    @staticmethod
    def near(n, cells, controls, taken):
        """The words to the left on the same line, or right above, with no other control between."""
        if not n.box:
            return ""  # Scrolled out of view, so nothing stands beside it.
        x, y, w, h = n.box
        best = None
        for s in cells:
            if s.key in taken or not s.box:
                continue
            a, b, c, d = s.box
            if b < y + h / 2 < b + d + h / 2 and a + c <= x + 4 and x - a - c <= 240 and abs(b + d / 2 - y - h / 2) <= h / 2:
                gap, line = x - a - c, (a + c, y + h / 2, max(0, x - a - c), 0)
            elif b + d <= y + 6 and y - b - d <= 28 and abs(a - x) <= 40:
                gap, line = 300 + y - b - d, (x + 2, b + d, 0, max(0, y - b - d))
            else:
                continue
            blocked = any(o["node"] is not n and o["node"].box and o["kind"] != "row"
                          and line[0] <= o["node"].box[0] + o["node"].box[2] and o["node"].box[0] <= line[0] + line[2]
                          and line[1] <= o["node"].box[1] + o["node"].box[3] and o["node"].box[1] <= line[1] + line[3]
                          for o in controls)
            if not blocked and (best is None or gap < best[0]):
                best = gap, tidy(s.name)
        return best[1] if best else ""

    def menu(self, win, c):
        """A drop-down's label and its value are told apart. Many toolkits give only the value."""
        n = c["node"]
        items = [k for k in n.below() if k.role in ("menu-item", "list-item")]
        text = lambda k: tidy(k.name) or join(tidy(w.name) for w in k.below() if w.role in WORDS | {"label"})
        # In GTK 4 the closed menu holds one row: the value.
        opened = "expanded" in n.states or any(k.role in MENUS | {"list", "list-box"} and k.shown and k.up is n
                                               and win.kit == "gtk3" for k in n.kids)
        if win.kit == "gtk4":
            pop = next((k for k in n.below() if k.role == "list-box"), None)
            closed = [k for k in n.below() if not (pop and pop.holds(k)) and k.role in WORDS and text(k)]
            items = [k for k in items if pop and pop.holds(k)]
            inner = [text(k) for k in closed if text(k) != c["own"]]
            button = next((tidy(k.name) for k in n.below() if k.role == "toggle-button" and tidy(k.name)), "")
            c["value"] = (inner or [button or ""])[-1]
        c["items"] = [(k, text(k)) for k in items[:60]]
        names = [t for _, t in c["items"] if t]
        chosen = [t for k, t in c["items"] if "selected" in k.states]
        # In GTK the mark follows the arrow keys before anything is chosen.
        if len(chosen) == 1 and not (win.kit == "gtk3" and opened or win.kit == "gtk4" and c.get("value")):
            c["value"] = chosen[0]
        elif not c.get("value") and c["own"] in names:
            c["value"] = c["own"]
        c["open"] = opened
        # The value is not the name, unless the app says the same twice.
        if c["own"] and c["own"] == c.get("value") and win.kit != "chromium":
            c["own"] = ""

    # ---- the answer ----
    def tell(self, win, index, controls, cells, view):
        out, unnamed, rows, linked, dated = [], [], {}, [], []

        def said(text, most):
            # What is left out here is not to be shown in a picture either.
            words = clean(text, most)
            win.secrets += bool(not words and tidy(text))
            return words
        # Plainly about a map or a board, and nothing in it speaks of a code.
        every = [tidy(n.name) for n in win.nodes if n.name]
        board = any(BOARD.search(t) for t in every) and not any(
            CODELIKE.search(t) and re.search(r"\bpin\b", t, re.I) or re.search(r"\bpin\b", t, re.I) and ABOUT.search(t)
            or base.SENSITIVE.search(re.sub(r"\bpin\b", " ", t, flags=re.I)) for t in every) and not win.password
        lines = self.lines(cells, board)
        covers = self.cover(win, controls, view)
        shifts = {}
        for c in controls:
            n, kind = c["node"], c["kind"]
            words = [c["name"], c.get("row", ""), c.get("says", ""), c.get("near", "")]
            if any(hides(w, board) for w in words):
                win.secrets += 1
                continue
            item = dict(id=self.number(n.key), win=index, role=kind)
            name = c["name"][:128]
            if "over" in c:
                item.update(hidden=True, over=self.round(c["over"].box))
            else:
                box = c.get("line") or n.box
                if c.get("spot"):
                    # On the words themselves, not on what lies around them.
                    item["aim"] = self.round(c["spot"])
                if win.kit == "gtk4":
                    dx, dy = self.shift(n, shifts)
                    box = (box[0] + dx, box[1] + dy, *box[2:])
                    if min(dx, dy) <= -4:
                        item["aim"] = self.round(box)  # The place it gives is another one's.
                    elif dx + dy >= 4:
                        # Inside both the place it gives and the one worked out.
                        item["aim"] = self.round(meet(box, n.box)) if box[2] - dx >= 8 and box[3] - dy >= 8 else self.round(box)
                here = middle(box)
                area = meet(n.clip, view)
                if not has(area, here):
                    item["away"] = "down" if here[1] > area[1] + area[3] else "up" if here[1] < area[1] else (
                        "right" if here[0] > area[0] else "left")
                seen = meet(box, view)
                if min(seen[2:]) < 1:
                    seen = box
                item["box"] = self.round(seen)
            state = n.states
            if "plain" in c:
                item["plain"] = c["plain"]
                if c.get("reacts"):
                    item["reacts"] = True
            if c.get("near") and not re.search(r"\w", name):  # Nothing, or only a sign.
                item["near"] = c["near"][:80]
            if c["by"] not in ("name", "label") and name:
                item["by"] = c["by"]
            if c.get("row"):
                item["row"] = c["row"][:160]
            if c.get("hint") and c["by"] != "placeholder":
                item["hint"] = said(c["hint"], 80)
            if not state & {"enabled", "sensitive"}:
                item["disabled"] = True
            if kind == "textbox":
                item["editable"] = True
                if c.get("form"):
                    item["form"] = c["form"]
                    if n.role == "spin-button" and win.kit == "qt":
                        item["parted"] = True
                elif n.role == "spin-button":
                    item["number"] = True
                    if c.get("now"):
                        item["now"] = c["now"]
                if n.role == "date-editor":
                    if not c["order"]:
                        continue
                    place = win.place(c["parts"][0]["node"].raw, n.f)
                    item.update(format=c["format"], order=c["order"], aim=self.round(place))
                    c["empty"] = not dates.holds(c["order"], c["parts"])
                if "multi-line" in state and n.role != "spin-button":
                    item["lines"] = True
                if "empty" in c:
                    item["empty"] = c["empty"]
            if "scale" in c:
                item["scale"] = c["scale"]
            if "cal" in c:
                cal = c["cal"]
                item.update(format="date", cal=dict(
                    open=cal["open"], at=cal["at"], fold=bool(c.get("fold")),
                    **({k: [self.round(b) for b in cal[k]] for k in ("turn", "years", "days")} if cal["open"] else {}),
                    **(dict(shown=cal["shown"]) if cal["open"] else {})))
            if kind in ("checkbox", "radio", "switch") and "indeterminate" not in state:
                item["checked"] = bool(state & {"checked", "pressed"})
            if kind == "menuitem" and "checkable" in state:
                item["checked"] = "checked" in state
            if n.role == "toggle-button":
                item["pressed"] = bool(state & {"pressed", "checked"})
            if kind in ("tab", "radio") or kind == "row" and "selectable" in state:
                item["selected"] = bool(state & {"selected"} or kind == "radio" and "checked" in state)
            if "focused" in state or kind not in ("row", "tab", "menuitem") and any(
                    "focused" in k.states and k.shown for k in n.below()):
                item["focused"] = True
            if kind == "combobox":
                item["expanded"] = c["open"]
                if "editable" in state or any(k.role in ("text", "entry") and "editable" in k.states for k in n.below()):
                    item["typing"] = True
                if said(c.get("value"), 100):
                    item["selection"] = clean(c["value"], 100)
                names = [clean(t, 100) for _, t in c["items"]]
                if any(names):
                    item["choices"] = [t for t in names if t]
                if c["open"]:
                    marks = "focused" if any("focused" in k.states for k, _ in c["items"]) else "selected"
                    item["options"] = []
                    for k, t in c["items"]:
                        if not clean(t, 100):
                            continue
                        option = dict(name=clean(t, 100), selected="selected" in k.states, at=marks in k.states)
                        # Chrome gives an open list the height of nothing.
                        inside = meet(k.up.box, view) if k.box and k.up.box and shared(k.box, k.up.box) else view
                        spot = meet(k.box, inside) if k.box else None
                        if spot and shared(spot, k.box) >= 0.5 * k.box[2] * k.box[3]:
                            option["box"] = self.round(spot)
                        item["options"].append(option)
                    # GTK draws its choices somewhere else than it says.
                    item["placed"] = not win.kit.startswith("gtk")
            elif kind == "menuitem" or "has-popup" in state or n.role == "push-button-menu":
                if "expanded" in state or kind == "menuitem" and any(
                        k.shown and (k.role in MENUS or n.role == "menu") for k in n.kids):
                    item["expanded"] = True
                if kind == "menuitem" and self.in_menu(n):
                    item["placed"] = not win.kit.startswith("gtk")
                names = [clean(k.name, 60) for k in n.below() if k.role.endswith("menu-item")]
                if any(names):
                    item["choices"] = [t for t in names if t][:40]
            if id(c) in covers["under"]:
                item["covered"] = True
            elif id(c) in covers["over"]:
                item["onTop"] = True
            if kind == "row":
                rows.setdefault((id(n.up), c.get("plain")), []).append((n, name))
            if kind == "row" and self.repeats(n, name, controls) or kind == "row" and not name:
                continue
            self.known[item["id"]] = dict(raw_name=n.name, role=n.role, kind=kind, name=name, kit=win.kit, f=n.f,
                                          raw=n.raw, address=win.want["address"], top=win.top.key, inner=[k.key for k in list(n.below())[:12]], over="over" in c,
                                          parts=[p["node"].key for p in c.get("parts", [])],
                                          item=item)
            if c.get("dated"):
                dated.append(dict(item, name=name))
                continue
            if not name:
                unnamed.append(item)
                continue
            out.append(dict(item, name=name))
            if kind == "link":
                linked.append((n, out[-1]))
        if self.links and win.kit == "chromium":
            self.leads(linked)
        lists = []
        for (_, how), found in rows.items():
            found.sort(key=lambda r: (r[0].box[1], r[0].box[0]))
            up = found[0][0].up
            names = [clean(t, 100) for _, t in found]
            if len(names) > 1:
                lists.append(dict(win=index, name=clean(up.name, 80), rows=[t for t in names if t][:60], **({"plain": how} if how else {})))
        notices, tips = self.notices(win)
        info = dict(address=win.want["address"], active=win.active, kit=win.kit, text=lines["said"],
                    notices=notices)
        for key, value in (("tips", tips), ("password", win.password), ("secret", win.secrets + lines["secret"]),
                           ("terminal", win.terminal), ("odd", win.odd or lines["cut"]),
                           ("partial", win.partial), ("covers", covers["what"]), ("scrolls", self.scrolls(win)), ("unread", self.holes(win))):
            if value:
                info[key] = value
        return info, out, unnamed, lists, dated

    @staticmethod
    def round(b):
        x, y = round(b[0]), round(b[1])
        return [x, y, max(1, round(b[0] + b[2]) - x), max(1, round(b[1] + b[3]) - y)]

    links = False

    def leads(self, linked):
        """Where the links of a page lead, and which of them stand in its menu, head or foot.
        The addresses never leave this computer."""
        linked = linked[:150]
        marks = {id(u): u for n, _ in linked for u in n.above() if u.role in ("landmark", "header", "footer")}
        got = self.many([(*n.key, "org.a11y.atspi.Hyperlink", "GetURI", "(i)", (0,)) for n, _ in linked]
                        + [(*u.key, A, "GetAttributes", "", ()) for u in marks.values()])
        kinds = {k: (g[0] if g and isinstance(g[0], dict) else {}).get("xml-roles", "") for k, g in zip(marks, got[len(linked):])}
        for (n, item), uri in zip(linked, got):
            if uri and isinstance(uri[0], str) and len(uri[0]) <= 1024 and re.fullmatch(r"[\x21-\x7e]+", uri[0]):
                item["to"] = uri[0]
            item["nav"] = any(u.role in MENUS | {"menu-bar", "tool-bar", "page-tab-list", "header", "footer"}
                              or re.search(r"navigation|menu|banner|contentinfo|search", kinds.get(id(u), "")) for u in n.above())

    @staticmethod
    def repeats(n, name, controls):
        """A form row that only holds a field of the same name is not another thing to press."""
        return any(c["node"] is not n and n.holds(c["node"]) and c["kind"] in FIELDS | {"checkbox", "radio"}
                   for c in controls)

    def lines(self, cells, board=False):
        """Words as a person reads them: what stands side by side is one line."""
        lines = []
        region = lambda n: next((u for u in n.above() if u.role in REGIONS), None)
        for n in sorted(cells, key=lambda n: (n.box[1] + n.box[3] / 2, n.box[0])):
            if any(u.role in NOTICES and u.role != "alert" for u in n.above()):
                continue
            x, y, w, h = n.box
            if n.clip and not has(n.clip, middle(n.box)):
                continue
            place = region(n)
            for line in reversed(lines[-12:]):
                last = line["cells"][-1]
                a, b, c, d = last.box
                if (line["place"] is place and abs(b + d / 2 - y - h / 2) <= min(d, h) / 2
                        and (last.up is n.up or place is not None and place.role in ROWS or abs(x - a - c) <= 80)):
                    line["cells"].append(n)
                    break
            else:
                lines.append(dict(place=place, cells=[n]))
        # One pane after the other, not line by line across them.
        pane = lambda place: place.up if place is not None and place.role in ROWS else place
        panes = {}
        for line in lines:
            panes.setdefault(id(pane(line["place"])), len(panes))
        lines.sort(key=lambda line: panes[id(pane(line["place"]))])
        said, secret, length, skip, cut = [], 0, 0, False, False
        for line in lines:
            parts = [tidy(n.name) for n in sorted(line["cells"], key=lambda n: n.box[0])]
            text = join(p[:1200] for p in parts)
            if skip and len(parts) <= 2 and not text.endswith(":"):
                # The words right below a lone "Recovery code" are the code.
                skip = False
                secret += 1
                continue
            skip = False
            if hides(text, board):
                secret += 1
                skip = len(parts) == 1 and len(text) <= 60
                continue
            if said and said[-1] == text:
                continue
            if length < 2400 and len(said) < 80:
                # Only the start of a long line is ever sent. All of it is judged.
                said.append(text[:1200])
                length += min(300, len(text))
            cut = cut or said[-1] != text
        return dict(said=said, secret=secret, cut=cut)

    def notices(self, win):
        found, tips = [], []
        for n in win.nodes:
            if n.shown and n.role == "tool-tip":
                tips.append(clean(n.name, 200) or clean(join(tidy(w.name) for w in self.words_in(n)), 200))
            if not n.shown or n.role not in NOTICES or n.up is None or any(u.role in NOTICES for u in n.above() if u.up):
                continue
            words = join(tidy(w.name) for w in self.words_in(n)) or tidy(n.name)
            if clean(words):
                found.append(clean(words, 240))
            elif words:
                win.secrets += 1
        return found[:8], [t for t in tips if t][:4]

    def scrolls(self, win):
        """Which way there is more to see, as the scroll bars say."""
        bars = [n for n in win.nodes if n.role == "scroll-bar" and n.shown and "vertical" in n.states][:6]
        got = self.many([(*n.key, P, "Get", "(ss)", (V, what)) for n in bars
                         for what in ("MinimumValue", "CurrentValue", "MaximumValue")])
        ways = set()
        for i in range(len(bars)):
            low, now, high = [g[0] if g else 0 for g in got[3 * i:3 * i + 3]]
            if now > low + 1:
                ways.add("up")
            if now < high - 1:
                ways.add("down")
        return sorted(ways)

    def holes(self, win):
        """Places in a list where something is drawn that the app doesn't tell about."""
        found = []
        for n in win.nodes:
            rows = [k for k in n.kids if k.role in ROWS and k.box and k.box[3] >= 8]
            if n.role not in LISTS or not n.box or len(rows) < 2 or any(k.box[0] != rows[0].box[0] for k in rows):
                continue
            rows.sort(key=lambda k: k.box[1])
            usual = sorted(k.box[3] for k in rows)[len(rows) // 2]
            at = n.box[1]
            for k in rows:
                gap = (n.box[0], at, n.box[2], k.box[1] - at)
                if gap[3] >= max(24, usual * 0.6) and not any(
                        o.box and o.shown and o is not n and not o.holds(n) and shared(o.box, gap) > 0
                        and o.role in set(KINDS) | WORDS for o in n.below()):
                    found.append(self.round(gap))
                at = max(at, k.box[1] + k.box[3])
        return found[:8]

    @staticmethod
    def shift(n, cache):
        """GTK 4 leaves out the padding of everything around a widget, so it says
        too far left and too high. What is free on one side only is that padding."""
        dx = dy = 0
        child = n
        for u in n.above():
            if u.box is None or child.box is None:
                break
            if id(u) not in cache:
                kids = [k.box for k in u.kids if k.box and k.box[2] >= 1 and k.box[3] >= 1 and k.role != "list-box"]
                sx = sy = 0
                if kids:
                    left = min(b[0] for b in kids) - u.box[0]
                    right = u.box[0] + u.box[2] - max(b[0] + b[2] for b in kids)
                    top = min(b[1] for b in kids) - u.box[1]
                    low = u.box[1] + u.box[3] - max(b[1] + b[3] for b in kids)
                    sx, sy = (right - left) / 2, (low - top) / 2
                    wide, tall = sx > 32, sy > 32
                    # A lot of room is not padding. Then the other side tells.
                    sx, sy = (0 if tall else sy) if wide else sx, (0 if wide else sx) if tall else sy
                cache[id(u)] = max(0, sx), max(0, sy)
            dx, dy = dx + cache[id(u)][0], dy + cache[id(u)][1]
            # The margin of a page counts twice: it stands as far into the box around it as
            # that box stands into its own, and has its full size. So it sticks out.
            if u.up is not None and u.up.box is not None and u.role not in SCROLLERS:
                a, b = child.box[0] - u.box[0], child.box[1] - u.box[1]
                if (max(a, b) >= 4 and min(a, b) >= 0 and abs(child.box[2] - u.box[2]) <= 1
                        and abs(u.box[0] - u.up.box[0] - a) <= 1 and abs(u.box[1] - u.up.box[1] - b) <= 1):
                    dx, dy = dx - a, dy - b
            child = u
        return dx, dy

    def cover(self, win, controls, view):
        """What lies over what. A page's own answer settles the doubtful ones."""
        under, over, what = set(), set(), []
        web = win.kit == "chromium"
        solid = [n for n in win.nodes if n.box and n.up is not None and min(n.box[2:]) >= 4 and (
            n.role in KINDS or n.role in WORDS and tidy(n.name) or n.role in DIALOGS | MENUS | {"notification", "info-bar", "image"}
            or n.role in ("list", "list-box") and any(u.role == "combo-box" for u in n.above()))]
        pages = sorted((n for n in solid if n.role in DIALOGS and "modal" in n.states), key=lambda n: n.order)
        doubts = []
        for c in controls:
            n = c["node"]
            if "over" in c or not n.box or self.in_menu(n):
                continue
            at = middle(n.box)
            # The last one opened is the one a person can use.
            sheet = pages[-1] if pages and not pages[-1].holds(n) and not n.holds(pages[-1]) else None
            if sheet is not None and (web or has(sheet.box, at)):
                under.add(id(c))
                self.note(win, what, sheet, controls, over)
                continue
            for s in solid:
                if s.order < n.order and not web or s.holds(n) or n.holds(s) or not shared(s.box, n.box):
                    continue
                if any(u.role in KINDS and u.role != "page-tab" and u.holds(n) for u in s.above()):
                    continue
                branch = s
                for u in s.above():
                    if u.holds(n):
                        break
                    branch = u
                spot = s.box if has(s.box, at) else branch.box if branch.box and has(branch.box, at) else None
                if spot is None or c["kind"] == "row" and shared(spot, n.box) < 0.6 * n.box[2] * n.box[3]:
                    continue
                if win.kit == "gtk4" and shared(spot, n.box) < 0.6 * n.box[2] * n.box[3]:
                    continue
                menu = s.role in MENUS or self.in_menu(s)
                if web and not menu:
                    doubts.append((c, branch))
                else:
                    under.add(id(c))
                    if not menu:
                        self.note(win, what, branch, controls, over)
                break
        page = next((n for n in win.nodes if n.role in base.DOCUMENTS and n.box), None)
        for c, branch in doubts[:6]:
            if not self.reached(page, c["node"]):
                under.add(id(c))
                self.note(win, what, branch, controls, over)
        return dict(under=under, over=over - under, what=[dict(name=a, text=b, **({"held": True} if c else {})) for _, a, b, c in what[:4]])

    def note(self, win, what, sheet, controls, over):
        if any(w[0] is sheet for w in what):
            return
        words = join(tidy(w.name) for w in self.words_in(sheet)) or tidy(sheet.name)
        # Words that are left out here can be the warning itself.
        held = bool(words and not clean(words) or len(words) > 1200
                    or any(k.shown and k.role in WORDS and k.name.replace("\ufffc", " ").strip() and not tidy(k.name)
                           for k in sheet.below()))
        win.secrets += bool(words and not clean(words))
        what.append((sheet, clean(sheet.name, 80), clean(words, 1200), held))
        over.update(id(c) for c in controls if sheet.holds(c["node"]) and "over" not in c)

    def reached(self, page, n):
        """Chrome looks the point up in its own time and first gives the last answer."""
        x, y = n.raw[0] + n.raw[2] // 2, n.raw[1] + n.raw[3] // 2
        ask = [(*page.key, C, "GetAccessibleAtPoint", "(iiu)", (x, y, 1))]
        mine = {n.key} | {k.key for k in n.below()}
        self.many(ask)
        for rest in (0.008, 0.02, 0.04):
            self.pause(rest)
            got = self.many(ask)[0]
            if got and tuple(got[0]) in mine:
                return True
        return False

    # ---- requests ----
    def read(self, wants, checks=()):
        windows, others, popups = self.match(wants)
        state = dict(windows=[], controls=[], unnamed=[], lists=[], beyond=[], words=[], others=[
            dict(pid=pid, title=clean(n.name, 160), role=n.role, active="active" in n.states, modal="modal" in n.states,
                 size=list(n.raw[2:]) if n.raw else None) for pid, n in others[:8]])
        front = next((w for w in windows if w.want.get("front")), windows[0] if windows else None)
        for i, want in enumerate(wants):
            win = next((w for w in windows if w.want is want), None)
            if win is None:
                state["windows"].append(dict(address=want["address"], missing=True))
                continue
            self.build(win, [p for p in popups if win is front and p[0].key[0] == win.top.key[0]])
            controls, cells, view = self.describe(win)
            info, named, unnamed, lists, dated = self.tell(win, i, controls, cells, view)
            if dated:
                state.setdefault("dates", []).extend(dated)
            if any(o is not win and o.want["pid"] == want["pid"] and ("modal" in o.top.states or o.top.role in DIALOGS
                   and o.active) for o in windows) or any(
                    pid == want["pid"] and "modal" in n.states for pid, n in others):
                info["blocked"] = True
            state["windows"].append(info)
            state["controls"] += named
            state["unnamed"] += unnamed
            state["lists"] += lists
            state["beyond"] += self.beyond(win, i)
            state["words"] += [dict(win=i, text=clean(t, 80), box=self.round(b)) for t, b in getattr(win, "words", []) if clean(t, 80)]
        # Whatever moved or closed while it was read is not a state to act on.
        now = [Node(w.top.key, None) for w in windows]
        self.facts(now)
        for w, n in zip(windows, now):
            if not n.shown or n.raw != w.top.raw or ("active" in n.states) != ("active" in w.top.states):
                return dict(moved=True)
        for key in ("controls", "unnamed"):
            if len(state[key]) > SHOWN:
                state[key].sort(key=lambda c: (c.get("plain") == "text", "away" in c or "over" in c))
                state[key] = sorted(state[key][:SHOWN], key=lambda c: c["win"])
                state["more"] = True
        # Without the numbers given here: a reader that was started again gives others.
        plain = [[{k: v for k, v in c.items() if k not in ("focused", "aim", "id")}
                  for c in state["controls"]],
                 [{k: v for k, v in w.items() if k != "active"} for w in state["windows"]], state["others"]]
        state["digest"] = hashlib.sha256(json.dumps(plain, sort_keys=True).encode()).hexdigest()[:16]
        if checks:
            by = {c["id"]: c for c in state["controls"] + state["unnamed"]}
            state["checks"] = [dict(self.check(wants, c), covered=bool(by.get(c.get("id"), {}).get("covered")))
                               for c in checks]
        return state

    def find(self, wants, check):
        """The very control that was read, still there, in the window in front."""
        known, key = self.known.get(check.get("id")), self.keys.get(check.get("id"))
        want = next((w for w in wants if known and w["address"] == known["address"]), None)
        if want is None or known["over"]:
            return None
        item = known["item"]
        if check.get("role") != known["kind"] or check.get("name") != known["name"] or check.get("box") != item["box"]:
            return None
        win = next((w for w in self.match(wants)[0] if w.want is want and w.top.key == known["top"]), None)
        if win is None:
            return None
        n = Node(key, None)
        inner = [Node(k, None) for k in known["inner"]]
        self.facts([n] + inner)
        if not n.shown or n.role != known["role"] or known["kind"] != "combobox" and n.name != known["raw_name"]:
            return None
        # A press where it was still meets it. Some fields grow when they get the focus.
        if (not n.raw or any(abs(a - b) > 48 * known["f"] for a, b in zip(n.raw, known["raw"]))
                or not has(n.raw, middle(known["raw"])) or not has(known["raw"], middle(n.raw))):
            return None
        return win, n, any("focused" in k.states for k in [n] + inner)

    def content(self, key, most=8000):
        """Only for comparing. Never leaves this process."""
        count = self.many([(*key, P, "Get", "(ss)", (T, "CharacterCount"))])[0]
        if not count or not 0 <= count[0] <= most:
            return None
        got = self.many([(*key, T, "GetText", "(ii)", (0, count[0]))])[0]
        return got[0] if got else None

    def check(self, wants, check):
        got = self.find(wants, check)
        if got is None:
            return dict(found=False)
        win, n, focused = got
        reply = dict(found=True, active=win.active, focused=focused)
        expect = check.get("expect")
        parts = self.known[check["id"]].get("parts")
        if parts:
            now = self.parts(parts)
            order = dates.order(check.get("format"), now) if now and check.get("format") in ("date", "time", "datetime", "month", "week") else []
            at = [i for i, p in enumerate(now) if "focused" in p["state"]]
            reply["part"] = at[0] if len(at) == 1 else -1
            if isinstance(expect, str):
                reply["match"] = bool(order) and dates.holds(order, now) == expect
            return reply
        if not isinstance(expect, str) or KINDS.get(n.role) != "textbox" or "read-only" in n.states:
            return reply
        text = self.content(n.key)
        if check.get("after") is True:
            # Added to what was there, which has to be there still.
            had = self.before.get(check.get("id"))
            text = None if text is None else text.replace("\r\n", "\n").rstrip()
            reply["match"] = bool(text) and text.endswith(expect.strip()) and (
                had is None or text.startswith(had) and text[len(had):].strip() == expect.strip())
            return reply
        if n.role != "spin-button" or dates.written(expect):
            reply["match"] = text is not None and text.replace("\r\n", "\n") == expect
            if not reply["match"] and text and alike(text, expect):
                reply["like"] = True
            elif not reply["match"] and text and torn(text, expect):
                reply["torn"] = True
            return reply
        want = number(expect)
        value = self.many([(*n.key, P, "Get", "(ss)", (V, "CurrentValue"))])[0]
        shows = None if text is None else number(text)
        reply["match"] = want is not None and shows is not None and abs(shows - want) < 1e-6
        if reply["match"] and value and abs(value[0] - want) > 0.0051:
            # Typed, but the app still works with the old number.
            reply.update(match=False, unsettled=True)
        return reply

    def select(self, wants, check):
        """Selects all of the focused field, and says so only if it can be seen."""
        got = self.find(wants, check)
        if got is None:
            return dict(found=False, selected=False)
        win, n, focused = got
        reply = dict(found=True, active=win.active, focused=focused, selected=False)
        if (KINDS.get(n.role) != "textbox" or "editable" not in n.states or "read-only" in n.states
                or not focused or not reply["active"]):
            return reply
        count = self.many([(*n.key, P, "Get", "(ss)", (T, "CharacterCount"))])[0]
        if not count or count[0] < 0:
            return reply
        if count[0] == 0:
            return dict(reply, selected=True, empty=True)
        ask = lambda *q: self.many([(*n.key, T, *q)])[0]

        def whole():
            some = ask("GetNSelections", "", ())
            if not some or some[0] != 1:
                return False
            ends = ask("GetSelection", "(i)", (0,))
            return bool(ends) and sorted(ends) == [0, count[0]]

        for method, kind, args in (("SetSelection", "(iii)", (0, 0, count[0])), ("AddSelection", "(ii)", (0, count[0])),
                                   ("SetSelection", "(iii)", (0, 0, count[0]))):
            if whole():
                break
            ask(method, kind, args)
            for rest in (0, 0.01, 0.03):
                self.pause(rest)
                if whole():
                    break
        now = self.find(wants, check)
        reply["selected"] = bool(now and now[2] and now[0].active and whole())
        return reply

    def last(self, wants, check):
        """Whether the caret is after all the text of the focused field. What was there is
        kept here, to tell later that it still is."""
        got = self.find(wants, check)
        if got is None:
            return dict(found=False, ready=False)
        win, n, focused = got
        reply = dict(found=True, active=win.active, focused=focused, ready=False)
        if (KINDS.get(n.role) != "textbox" or n.role == "spin-button" or "editable" not in n.states or "read-only" in n.states
                or not focused or not win.active):
            return reply
        text = self.content(n.key)
        if text is None:
            return reply
        ask = lambda *q: self.many([(*n.key, T, *q)])[0]
        at = self.many([(*n.key, P, "Get", "(ss)", (T, "CaretOffset"))])[0]
        some = ask("GetNSelections", "", ())
        ends = ask("GetSelection", "(i)", (0,)) if some and some[0] else None
        there = bool(at) and at[0] == len(text) and (not ends or ends[0] == ends[1])
        now = self.find(wants, check)
        reply["ready"] = bool(now and now[2] and now[0].active and there)
        if reply["ready"]:
            self.before[check["id"]] = text.replace("\r\n", "\n").rstrip()
            # "line" when the text needs a new line first, "space" when only a gap.
            reply["gap"] = "" if not text or text[-1:].isspace() else "line" if "multi-line" in n.states else "space"
        return reply

    def sheet(self, win):
        """The table of a spreadsheet window. Kept, since it takes a while to find."""
        kept = self.sheets.get(win.want["address"])
        if kept:
            n = Node(kept, None)
            self.facts([n])
            if n.shown and n.role == "table":
                return kept
        ring, seen = [win.top], 0
        while ring and seen < MOST:
            asked = self.many([(*n.key, A, "GetChildren", "", ()) for n in ring])
            nodes = [Node(tuple(k), None) for got in asked if got for k in got[0][:KEEP] if not k[1].endswith("/null")]
            seen += len(nodes)
            self.facts(nodes)
            for n in nodes:
                if n.shown and n.role == "table":
                    self.sheets[win.want["address"]] = n.key
                    return n.key
            ring = [n for n in nodes if n.shown and n.count and n.role not in
                    LISTS | MENUS | NOTICES | {"menu-bar", "tool-bar", "page-tab-list", "combo-box", "scroll-bar"}]
        return None

    def cells(self, wants, request):
        whole = lambda v, most: isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= most
        at, rows, wide, end = (request.get(k) for k in ("at", "rows", "wide", "end"))
        if not (whole(rows, 60) and whole(wide, 20) and rows and wide and isinstance(end, list) and len(end) == 2 and whole(end[0], 60) and whole(end[1], 20)):
            return dict(error="request")
        win = next(iter(self.match(wants)[0]), None)
        table = win and self.sheet(win)
        if not table:
            return dict(found=False)
        face = "org.a11y.atspi.Table"
        name = at
        if isinstance(at, list) and len(at) == 2 and all(isinstance(v, (int, float)) for v in at):
            ox, oy, scale = win.fit
            x, y, _, _ = win.want["rect"]
            got = self.many([(*table, C, "GetAccessibleAtPoint", "(iiu)", (round((at[0] - x) / scale + ox), round((at[1] - y) / scale + oy), 1))])[0]
            if not got or got[0][1].endswith("/null"):
                return dict(found=False)
            got = self.many([(*got[0], P, "Get", "(ss)", (A, "Name"))])[0]
            name = got[0] if got else ""
        place = re.fullmatch(r"([A-Z]{1,3})([1-9]\d{0,6})", name) if isinstance(name, str) else None
        if not place:
            return dict(found=False)
        left = 0
        for letter in place[1]:
            left = left * 26 + ord(letter) - 64
        left, top = left - 1, int(place[2]) - 1
        block = [(top + r, left + c) for r in range(rows) for c in range(wide)]
        # Beside it, the closest first.
        near = [(r, left + c) for c in range(wide) for r in [*range(top - 1, max(-1, top - 7), -1), *range(top + rows, top + rows + 4)]]
        spots = [*block, *near, (top + end[0], left + end[1])]
        got = self.many([(*table, face, "GetAccessibleAt", "(ii)", spot) for spot in spots])
        if any(not k or k[0][1].endswith("/null") for k in got[:len(block)] + got[-1:]):
            return dict(found=False)
        states = self.many([(*got[-1][0], A, "GetState", "", ())])[0]
        low, high = (list(states[0]) + [0, 0])[:2] if states else (0, 0)
        says = self.many([(*k[0], T, "GetText", "(ii)", (0, -1)) if k else (*table, A, "GetRole", "", ()) for k in got[:-1]])
        text = [t[0][:400] if t and isinstance(t[0], str) else "" for t in says]
        many = len(near) // wide
        return dict(found=True, first=name, caret=bool((low | high << 32) >> STATES.index("focused") & 1),
                    rows=[text[r * wide:(r + 1) * wide] for r in range(rows)],
                    near=[[t for t in text[len(block) + c * many:len(block) + (c + 1) * many] if t.strip()] for c in range(wide)])

    def answer(self, request):
        kind, wants = request.get("do"), request.get("windows")
        if not self.sane(wants) or kind not in ("read", "wait", "check", "select", "end", "cells"):
            return dict(error="request")
        start = self.clock()
        self.end = start + (0.95 if kind != "wait" else 0.95 + min(2000, max(0, request.get("ms", 0))) / 1000)
        checks = [c for c in request.get("checks") or [] if isinstance(c, dict)][:32]
        self.amounts_too = request.get("numbers") is True
        global UNPIN
        self.sight = UNPIN = request.get("sight") is True
        self.links = request.get("links") is True
        if kind == "check":
            state = dict(checks=[self.check(wants, c) for c in checks])
        elif kind == "select":
            state = self.select(wants, checks[0]) if len(checks) == 1 else dict(error="request")
        elif kind == "cells":
            state = self.cells(wants, request)
        elif kind == "end":
            state = self.last(wants, checks[0]) if len(checks) == 1 else dict(error="request")
        else:
            last = start + min(2000, max(0, request.get("ms", 0))) / 1000 if kind == "wait" else start
            while True:
                state = self.read(wants, checks)
                changed = not state.get("moved") and state.get("digest") != request.get("from")
                if kind == "read" and not state.get("moved") or kind == "wait" and changed:
                    break
                if self.clock() >= max(last, start + 0.25 if state.get("moved") else 0):
                    break
                self.pause(0.03)
            if kind == "wait":
                state["changed"] = changed
        state["ms"] = round((self.clock() - start) * 1000)
        return state

    @staticmethod
    def sane(wants):
        whole = lambda v: isinstance(v, int) and not isinstance(v, bool)
        return isinstance(wants, list) and 0 < len(wants) <= 8 and all(
            isinstance(w, dict) and whole(w.get("pid")) and w["pid"] > 0 and isinstance(w.get("title"), str)
            and isinstance(w.get("address"), str) and isinstance(w.get("rect"), list) and len(w["rect"]) == 4
            and all(whole(v) and abs(v) <= 100000 for v in w["rect"]) and min(w["rect"][2:]) > 0 for w in wants)


class TOOLS:
    """What native-plain.py may use."""
    documents, kinds, fields, notices, menus, rows, words = base.DOCUMENTS, KINDS, FIELDS, NOTICES, MENUS, ROWS, WORDS
    tidy, join, meet, middle, has = map(staticmethod, (tidy, join, meet, middle, has))


def main():
    import signal
    # Ends two minutes after the last question, even if the app that started
    # this has gone. A card may wait for an answer that long, not longer.
    signal.alarm(125)
    env = json.loads(sys.stdin.buffer.readline(8193))
    for key in ("DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
        if key in env:
            os.environ[key] = env[key]
    import gi  # noqa: F401
    reader = Reader(Bus(env))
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
        except Late:
            reply = dict(error="slow")
        except Exception:
            # Never what went wrong in words: it could quote the window.
            reply = dict(error="read")
        reply["id"] = request.get("id") if isinstance(request, dict) else None
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    try:
        main()
    finally:
        os._exit(0)
