"use strict";
// The page check before an approved step, on made-up accessibility trees.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fixture = String.raw`
import sys,runpy
from types import SimpleNamespace as Obj
read=runpy.run_path(sys.argv[1])['inspect']
class N:
    def __init__(self,role,name="",box=(0,0,800,600),children=(),extra=""):
        self.role,self.name,self.box,self.children,self.parent=role,name,box,list(children),None
        self.flags=set(("visible showing enabled "+extra).split())
        for c in self.children: c.parent=self
    def clear_cache(self): pass
    def get_process_id(self): return 91
    def get_role(self): return Obj(value_nick=self.role)
    def get_state_set(self): return self
    def get_states(self): return [Obj(value_nick=s) for s in self.flags]
    def get_extents(self,_): return Obj(**dict(zip(("x","y","width","height"),self.box)))
    def get_child_count(self): return len(self.children)
    def get_child_at_index(self,i): return self.children[i]
    def get_name(self): return self.name
    def get_parent(self): return self.parent
def look(children, hit):
    doc=N("document-web",children=children)
    doc.get_accessible_at_point=lambda *a: hit
    desktop=N("desktop-frame",children=[N("application",children=[N("frame",children=[doc],extra="active")])])
    want=[dict(role="button",name=n.name,box=list(n.box)) for n in (save,close)]
    return read(desktop,91,[0,0,800,600],want,0,None)["checks"]
save=N("button","Save",(300,300,80,20))
close=N("button","Close",(500,200,80,20))
`;
const check = (code) => {
  const r = spawnSync(
    "/usr/bin/python3",
    ["-I", "-B", "-c", fixture + "\n" + code, path.join(__dirname, "../live/task-loop.py")],
    { env: { PATH: "/usr/bin", HOME: "/nonexistent" }, timeout: 4000, encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
};
test("a button inside what covers the control is on top", () =>
  check(`
note=N("static","Cookies",(200,190,300,20))
banner=N("section",box=(190,180,420,200),children=[note,close])
a,b=look([save,banner],note)
assert a["covered"] and b["onTop"] is True
`));
test("a Close button elsewhere on the page is not", () =>
  check(`
note=N("static","Tip",(290,290,120,40))
tip=N("section",box=(280,280,140,60),children=[note])
# Next to it.
a,b=look([save,tip,close],note)
assert a["covered"] and b["onTop"] is False
# In the same part of the page as the tip, which does not reach the control.
rest=N("section",box=(480,100,300,150),children=[tip,close])
a,b=look([save,rest],note)
assert a["covered"] and b["onTop"] is False
`));
test("nothing is on top of a free control, or when the page can't say", () =>
  check(`
a,b=look([save,close],save)
assert not a["covered"] and "onTop" not in b
a,b=look([save,close],None)
assert a["covered"] and "onTop" not in b
`));
