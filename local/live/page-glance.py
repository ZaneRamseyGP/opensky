"""One look at the names on the page behind Opensky's bar, to tell whether a
request is about it. The window does not have to be active, so nothing is
focused for it. Reads the names of controls, the choices of closed menus and
visible lines. Never a field's value. The answer stays on this computer.
"""
import importlib.util
import json
import os
import sys
import time

spec = importlib.util.spec_from_file_location(
    "accessible", os.path.join(os.path.dirname(os.path.abspath(__file__)), "accessible.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
ROLES = {**base.CONTROLS, "spin-button": "textbox", "date-editor": "textbox", "slider": "textbox"}


def glance(desktop, pid, title):
    deadline = time.monotonic() + 0.45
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

    found = []
    for i in range(min(128, desktop.get_child_count())):
        app = desktop.get_child_at_index(i)
        if app is None or app.get_process_id() != pid:
            continue
        for win in children(app, 64):
            if (win.get_role().value_nick in base.WINDOWS and win.get_name() == title
                    and base.visible(states(win))):
                found.append(win)
    if len(found) != 1:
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

    find(found[0], 0)
    if len(documents) != 1:
        return None
    controls, lines, length, sign_in = [], [], 0, False

    def visit(parent, depth):
        nonlocal length, sign_in
        for node in children(parent, 96):
            role = node.get_role().value_nick
            if role in base.DOCUMENTS:
                continue
            state = base.drawn(node, role, states(node))
            if not base.visible(state):
                continue
            role = base.kind_of(role, state)
            if role == "password-text":
                sign_in = True
                continue
            if role in ROLES:
                name = base.clean(node.get_name())
                if not name or len(name) > 128 or len(controls) >= 96:
                    continue
                item = dict(role=ROLES[role], name=name)
                if role == "combo-box" and node.get_child_count() == 1:
                    menu = node.get_child_at_index(0)
                    if menu is not None and menu.get_role().value_nick == "menu":
                        item["choices"] = [c for c in (base.clean(o.get_name()) for o in children(menu, 40)) if c]
                controls.append(item)
            elif role in base.PAGE_BRANCHES or role in base.POPUPS:
                if depth < 28:
                    visit(node, depth + 1)
            elif role == "static" and length < 4000:
                line = base.clean(node.get_name())[:300]
                if line:
                    lines.append(line)
                    length += len(line)

    # A large page is told as far as it was read.
    partial = False
    try:
        visit(documents[0], 0)
    except TimeoutError:
        partial = True
    found = dict(controls=controls, lines=lines, signIn=sign_in, partial=partial)
    host = base.page_host(documents[0])
    if host:
        found["host"] = host
    return found


def main():
    import gi
    gi.require_version("Atspi", "2.0")
    line = sys.stdin.buffer.readline(8193)
    if len(line) > 8192 or not line.endswith(b"\n"):
        return None
    (pid, title), env = json.loads(line)
    for key in ("DBUS_SESSION_BUS_ADDRESS", "AT_SPI_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
        if key in env:
            os.environ[key] = env[key]
    from gi.repository import Atspi
    Atspi.set_timeout(100, 300)
    Atspi.init()
    return glance(Atspi.get_desktop(0), pid, title)


if __name__ == "__main__":
    try:
        reply = json.dumps(main())
    except Exception:
        reply = "null"
    print(reply, flush=True)
    os._exit(0)
