"""The tabs of browser windows, also of those on a workspace that nobody sees.

Asked with [pid, ...], answers [{"pid", "title", "tabs": [[name, selected], ...]}, ...]. With a second
word, [pid, title of the window, number of the tab], it brings that tab up by the browser's own
action for it, without a key or the pointer, and answers whether it was taken.
Never goes into a page: only the frame of the browser itself is read."""
import json
import re
import sys
import time

LIMIT = 1.0
MEMORY = re.compile(r" - Memory usage - .*$")
SKIP = {"document-web", "document-frame", "menu-bar", "tool-bar", "embedded", "internal-frame"}


def strips(node, end, depth=0):
    if depth > 14 or time.monotonic() > end:
        return
    for i in range(min(node.get_child_count(), 80)):
        child = node.get_child_at_index(i)
        if child is None:
            continue
        role = child.get_role().value_nick
        if role == "page-tab-list":
            yield child
        elif role not in SKIP:
            yield from strips(child, end, depth + 1)


def tabs(strip, end, depth=0):
    for i in range(min(strip.get_child_count(), 80)):
        if time.monotonic() > end:
            return
        tab = strip.get_child_at_index(i)
        if tab is None:
            continue
        role = tab.get_role().value_nick
        if role == "page-tab":
            state = {s.value_nick for s in tab.get_state_set().get_states()}
            name = MEMORY.sub("", " ".join((tab.get_name() or "").split()))
            yield [name[:200], "selected" in state], tab
        elif depth < 3:  # Groups of tabs, and the panels that some browsers put around them.
            yield from tabs(tab, end, depth + 1)


def frames(root, pids):
    end = time.monotonic() + LIMIT
    for i in range(root.get_child_count()):
        app = root.get_child_at_index(i)
        if app is None or app.get_process_id() not in pids:
            continue
        for j in range(app.get_child_count()):
            frame = app.get_child_at_index(j)
            if frame is None or frame.get_role().value_nick != "frame":
                continue
            for strip in strips(frame, end):
                got = list(tabs(strip, end))
                if got:
                    yield app.get_process_id(), frame.get_name() or "", got
                    break


def read(root, pids):
    return [{"pid": pid, "title": title, "tabs": [t for t, _ in got]} for pid, title, got in frames(root, pids)]


def pick(root, pid, title, number):
    for _, name, got in frames(root, {pid}):
        if name != title or not 0 < number <= len(got):
            continue
        tab = got[number - 1][1]
        action = tab.get_action_iface()
        for i in range(tab.get_n_actions() if action else 0):
            if tab.get_action_name(i).lower() in ("press", "click", "select", "activate", "dodefault", "switch"):
                return bool(tab.do_action(i))
        strip = tab.get_parent().get_selection_iface()
        return bool(strip and tab.get_parent().select_child(tab.get_index_in_parent()))
    return False


if __name__ == "__main__":
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
    Atspi.init()
    Atspi.set_timeout(400, 800)
    root = Atspi.get_desktop(0)
    if len(sys.argv) > 2:
        print(json.dumps(pick(root, *json.loads(sys.argv[2]))))
    else:
        print(json.dumps(read(root, set(json.loads(sys.argv[1])))))
