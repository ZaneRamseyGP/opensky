"""Dates and times in fields and calendars, for page-fields.py and native-read.py.

Pure functions. They get what a reader has already looked up, and compare or
describe it. They look nothing up themselves.
"""
import re

MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
LONG = "january february march april may june july august september october november december".split()
PARTS = 8


def order(format, parts):
    """Which small number box of a date field is which: a list of names, or
    nothing when any is in doubt. A part is dict(name, high, says, hint)."""
    words = (("year", r"year"), ("month", r"month"), ("day", r"day"), ("week", r"week"), ("hour", r"hours?"),
             ("minute", r"minutes?"), ("second", r"seconds?"), ("half", r"am/pm"))
    out = [next((k for k, w in words if re.match(rf"{w}\b", p["name"])), None) for p in parts]
    count = dict(date=3, datetime=3, month=2, week=2).get(format, 0)
    for i, p in enumerate(parts):
        if out[i]:
            continue
        # In other languages the names differ, but not what the boxes take.
        if i < count:
            if p["high"] >= 1000:
                out[i] = "year"
            elif format == "week":
                out[i] = "week"
            elif format == "month" or p["high"] == 12 and all(q["high"] != 12 for q in parts[:3] if q is not p):
                out[i] = "month"
            elif 12 < p["high"] <= 31:
                out[i] = "day"
        elif p["high"] == 2:
            out[i] = "half"
        else:
            clock = [j for j, q in enumerate(parts) if j >= count and q["high"] != 2]
            out[i] = ("hour", "minute", "second")[clock.index(i)] if clock.index(i) < 3 else None

    # A month that is spelled out takes letters, not digits.
    def spelled(p):
        return re.search(r"[^\W\d]", p["says"]) or len(p["hint"]) > 4

    out = ["named" if k == "month" and spelled(p) else k for k, p in zip(out, parts)]
    have = {"month" if k == "named" else k for k in out}
    need = dict(date={"year", "month", "day"}, month={"year", "month"}, week={"year", "week"}, time={"hour", "minute"},
                datetime={"year", "month", "day", "hour", "minute"})[format]
    more = {"second", "half"} if "hour" in need else set()
    if None in out or len(have) != len(out) or not need <= have <= need | more:
        return []
    return out


def guess(parts):
    """What a date field takes, where only its boxes tell."""
    highs = [p["high"] for p in parts]
    year = [h for h in highs if h >= 1000]
    if not year:
        return "time" if len(parts) >= 2 else None
    if len(parts) == 2:
        return "week" if 53 in highs or 52 in highs else "month"
    return "date" if len(parts) == 3 else "datetime"


def holds(order, parts):
    """What the boxes say, such as 2027-09-12 21:30. Empty when any is."""
    got = {}
    for k, p in zip(order, parts):
        # Chromium says "0" for a box without a value, and "00" for a real nought.
        spelled = k in ("half", "named")
        digits = re.sub(r"\D", "", p["says"])
        if spelled and not p["now"] or not spelled and (not digits or p["says"] == "0"):
            return ""
        got["month" if k == "named" else k] = int(p["now"]) if spelled else int(digits)
    hour = got.get("hour")
    if hour is not None and "half" in got:
        hour = hour % 12 + (12 if got["half"] == 2 else 0)
    day = ""
    if "year" in got:
        day = "%04d" % got["year"] + ("-W%02d" % got["week"] if "week" in got else "-%02d" % got["month"])
        if "day" in got:
            day += "-%02d" % got["day"]
    clock = "" if hour is None else "%02d:%02d" % (hour, got["minute"])
    if got.get("second"):
        clock += ":%02d" % got["second"]
    return " ".join(s for s in (day, clock) if s)


def month(word):
    w = word.strip(" .").lower()
    return LONG.index(w) + 1 if w in LONG else MONTHS.index(w) + 1 if w in MONTHS else 0


def full(word):
    # "May" can be either. The whole name is never wrong to a person.
    return "MMM" if len(word) == 3 and word.lower() != "may" else "MMMM"


def written(text):
    """How a field writes its date or time, never which one: "dd/MM/yyyy",
    "d MMMM yyyy, HH:mm". Day and month are "xx" when they can't be told apart."""
    t = text.strip()
    if not 4 <= len(t) <= 40:
        return ""
    clock = ""
    m = re.search(r"(?:^|(?P<gap>,? |T))(?P<h>\d{1,2}):[0-5]\d(?P<s>:[0-5]\d)?(?P<half> ?[AaPp][Mm])?$", t)
    if m:
        if int(m["h"]) > (12 if m["half"] else 23):
            return ""
        hour = ("h" if m["half"] else "H") * len(m["h"])
        half = m["half"] or ""
        clock = hour + ":mm" + (":ss" if m["s"] else "") + (" " if half[:1] == " " else "") + (
            "" if not half else "AP" if half.strip().isupper() else "ap")
        if m.start() == 0:
            return clock
        clock = m["gap"] + clock
        t = t[:m.start()]
    d = r"\d{1,2}"
    if m := re.fullmatch(rf"(\d{{4}})([-/.])({d})\2({d})", t):
        if not (1 <= int(m[3]) <= 12 and 1 <= int(m[4]) <= 31):
            return ""
        short = len(m[3]) == 1 or len(m[4]) == 1
        return "yyyy" + m[2] + ("M" if short else "MM") + m[2] + ("d" if short else "dd") + clock
    if m := re.fullmatch(rf"({d})([-/. ])({d})\2(\d{{4}})", t):
        a, b = int(m[1]), int(m[3])
        if not (1 <= a <= 31 and 1 <= b <= 31 and min(a, b) <= 12):
            return ""
        first, second = ("d", "M") if a > 12 else ("M", "d") if b > 12 else ("x", "x")
        return first * len(m[1]) + m[2] + second * len(m[3]) + m[2] + "yyyy" + clock
    if m := re.fullmatch(rf"({d})([ -])([^\W\d]{{3,9}})(\.?,?)\2(\d{{4}})", t):
        return "d" * len(m[1]) + m[2] + full(m[3]) + m[4] + m[2] + "yyyy" + clock if month(m[3]) else ""
    if m := re.fullmatch(rf"([^\W\d]{{3,9}}) ({d})(,?) (\d{{4}})", t):
        return full(m[1]) + " " + "d" * len(m[2]) + m[3] + " yyyy" + clock if month(m[1]) else ""
    return ""


def calendar(cells, buttons):
    """A month of days as a person sees it. A cell is (text, box, selected), a
    button is a box. Nothing unless all of it is certain."""
    middle = lambda b: (b[0] + b[2] / 2, b[1] + b[3] / 2)
    level = lambda a, b: abs(middle(a)[1] - middle(b)[1]) <= max(a[3], b[3]) / 2
    names = [c for c in cells if re.fullmatch(r"[^\W\d]{1,4}\.?", c[0]) and not month(c[0])]
    names += [c for c in cells if re.fullmatch(r"[^\W\d]{1,4}\.?", c[0]) and month(c[0])]
    week = next((row for c in names for row in [[k for k in names if level(k[1], c[1])]] if len(row) == 7), None)
    if not week:
        return None
    top = min(c[1][1] for c in week)
    columns = [c[1] for c in week]
    days = [c for c in cells if re.fullmatch(r"\d{1,2}", c[0]) and c[1][1] > top
            and any(b[0] <= middle(c[1])[0] <= b[0] + b[2] for b in columns)]
    days.sort(key=lambda c: (round(middle(c[1])[1] / max(4, c[1][3] / 2)), c[1][0]))
    first = next((i for i, c in enumerate(days) if int(c[0]) == 1), None)
    if first is None:
        return None
    run = []
    for c in days[first:]:
        if int(c[0]) != len(run) + 1:
            break
        run.append(c)
    head = [c for c in cells if middle(c[1])[1] < top]
    months = [c for c in head if month(c[0])]
    years = [c for c in head if re.fullmatch(r"[12]\d{3}", c[0])]
    both = [c for c in head if (m := re.fullmatch(r"([^\W\d]{3,9})\.?,? ([12]\d{3})", c[0])) and month(m[1])]
    if len(both) == 1 and not months and not years:
        word, year = both[0][0].replace(",", "").split()
        months, years = [(word, both[0][1])], [(year, both[0][1])]
    if len(run) < 28 or len(months) != 1 or len(years) != 1:
        return None
    # Arrows stand right beside what they turn. One pair beside both turns months.
    at_month, at_year = months[0][1], years[0][1]
    # A month or year that is a button itself is no arrow.
    row = sorted((b for b in buttons if middle(b)[1] < top and b[2] <= 80
                  and all(not (o[0] <= middle(b)[0] <= o[0] + o[2] and level(o, b)) for o in (at_month, at_year))),
                 key=lambda b: b[0])

    def beside(spot, others):
        left = [b for b in row if b[0] + b[2] <= spot[0] + 4 and level(b, spot)]
        right = [b for b in row if b[0] >= spot[0] + spot[2] - 4 and level(b, spot)]
        a, b = left[-1] if left else None, right[0] if right else None
        clear = lambda k: k and all(not (min(k[0], spot[0]) < middle(o)[0] < max(k[0], spot[0])) for o in others)
        return [a if clear(a) else None, b if clear(b) else None]

    if at_month == at_year:
        turn, years_turn = beside(at_month, []), [None, None]
    else:
        turn, years_turn = beside(at_month, [at_year]), beside(at_year, [at_month])
        if None in turn and None in years_turn:
            wide = (min(at_month[0], at_year[0]), at_month[1],
                    max(at_month[0] + at_month[2], at_year[0] + at_year[2]) - min(at_month[0], at_year[0]), at_month[3])
            turn, years_turn = beside(wide, []), [None, None]
    if None in turn:
        return None
    here = [i + 1 for i, c in enumerate(run) if c[2]]
    return dict(shown=[int(years[0][0]), month(months[0][0])], day=here[0] if len(here) == 1 else 0,
                turn=turn, years=years_turn if None not in years_turn else [], days=[c[1] for c in run])
