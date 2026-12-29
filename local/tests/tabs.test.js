"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { tabs } = require("../live/tabs");

const fixture = String.raw`
import sys,runpy
from types import SimpleNamespace as Obj
read=runpy.run_path(sys.argv[1])['read']
class N:
    def __init__(self,role,name=None,box=(20,20,100,20),children=(),extra="",pid=91):
        self.role,self.name,self.box,self.children,self.pid=role,name,box,list(children),pid
        self.flags=set(("visible showing enabled "+extra).split())
    def clear_cache(self): pass
    def get_process_id(self): return self.pid
    def get_role(self): return Obj(value_nick=self.role)
    def get_state_set(self): return self
    def get_states(self): return [Obj(value_nick=s) for s in self.flags]
    def get_extents(self,_): return Obj(**dict(zip(("x","y","width","height"),self.box)))
    def get_child_count(self): return len(self.children)
    def get_child_at_index(self,i): return self.children[i]
    def get_name(self):
        assert self.name is not None,"forbidden label read on "+self.role
        return self.name
    def get_text(self,*a): raise AssertionError("field read")
    def get_value(self,*a): raise AssertionError("value read")
    def get_attributes(self,*a): raise AssertionError("attribute read")
first=N("page-tab","First",box=(28,0,256,41),extra="selected")
second=N("page-tab","Second",box=(266,0,256,41))
strip=N("page-tab-list",box=(28,0,494,41),children=[first,second])
shell=N("panel",children=[strip])
class Forbidden(N):
    def get_child_count(self): raise AssertionError("forbidden surface")
win=N("frame","First - Google Chrome",children=[shell,Forbidden("document-web"),Forbidden("entry",extra="editable"),Forbidden("tool-bar")],box=(0,0,800,600),extra="active")
app=N("application",children=[win,Forbidden("frame")])
desktop=N("desktop-frame",children=[Forbidden("application",pid=15),app])
def lookup():
    try:return read(desktop,91,[20,30,800,600],0)
    except ValueError:return None
`;
function check(code) {
  execFileSync(
    "/usr/bin/python3",
    [
      "-I",
      "-B",
      "-c",
      fixture + "\n" + code,
      path.join(__dirname, "../live/tabs.py"),
    ],
    {
      env: {
        PATH: "/usr/bin",
        HOME: "/nonexistent",
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent",
      },
      timeout: 2000,
    },
  );
}

test("native strip only, logical Wayland and scaled XWayland", () =>
  check(`
assert lookup()==[dict(name="First",role="tab",box=[48,30,256,41],selected=True),dict(name="Second",role="tab",box=[286,30,256,41],selected=False)]
for n in (win,strip,first,second):
    x,y,w,h=n.box
    n.box=(2*(x+20),2*(y+30),2*w,2*h)
assert lookup()[1]["box"]==[286,30,256,41]
`));
test("Chrome memory annotations must follow the exact active title", () =>
  check(`
first.name="First - Memory usage - 25.2 MB"
assert lookup()[0]["name"]=="First"
first.name="First - Memory usage - 738 KB"
assert lookup()[0]["name"]=="First"
second.name="Second - Memory usage - 1.7 GB"
assert lookup()[1]["name"]==second.name
first.name="First - Memory usage - 25.2 MB"
win.name=first.name+" - Google Chrome"
assert lookup()[0]["name"]==first.name
`));
test("a changed title, added text or malformed memory label still stops a tab switch", () =>
  check(`
for label in ("First mate - Memory usage - 25 MB", "First - Memory usage - 25.0 MB X",
              "First - Memory usage - 125MB", "First - Memory usage - 1.2 MB - Memory usage - 1.0 MB",
              "First - Other data - 25 MB", "First - Memory usage - 2000", "Another tab"):
    first.name=label
    assert lookup() is None
first.name="First - Memory usage - 22 MB"
win.name="Fir - Google Chrome"
assert lookup() is None
`));
test("private, unfocused, mismatched PID or ambiguous windows never read labels", () =>
  check(`
first.name=None
win.name="First - Google Chrome (Incognito)"
assert lookup() is None
win.name="First - Google Chrome"
win.flags.remove("active")
assert lookup() is None
win.flags.add("active")
app.pid=62
assert lookup() is None
app.pid=91
app.children.append(N("dialog",extra="active"))
assert lookup() is None
`));
test("rejects ambiguous strips, stale selection, hidden and misplaced tabs", () =>
  check(`
second.flags.add("selected")
assert lookup() is None
second.flags.remove("selected")
shell.children.append(strip)
assert lookup() is None
shell.children.pop()
second.flags.remove("showing")
second.name=None
assert len(lookup())==1
second.flags.add("showing")
second.box=(266,88,256,41)
assert lookup() is None
second.box=(266,0,256,41)
second.name="Second"
def move():
    second.box=(265,0,256,41)
    return "Second"
second.get_name=move
assert lookup() is None
`));
test("rejects close buttons near midpoint and narrow tabs", () =>
  check(`
second.children.append(N("button",box=(380,6,28,28)))
assert lookup() is None
second.children[0].box=(480,6,28,28)
assert lookup()
second.box=(266,0,53,41)
assert lookup() is None
`));
test("non-browser, private, app and cancelled requests stop early", async () => {
  const target = {
    pid: 40,
    chrome: true,
    rect: [0, 0, 800, 600],
    title: "First - Google Chrome",
  };
  for (const change of [
    { app: true },
    { chrome: false },
    { title: "First - Google Chrome (Incognito)" },
    { title: "Password manager - Google Chrome" },
  ])
    assert.equal(await tabs({ ...target, ...change }), null);
  await assert.rejects(tabs(target, AbortSignal.abort()), {
    name: "AbortError",
  });
});
