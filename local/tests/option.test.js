"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { discover } = require("../live/option");
function fixture(open = true) {
  const control = {
    role: "combobox",
    box: [100, 200, 140, 32],
    name: "Region",
    expanded: open,
    selection: "East",
  };
  if (open)
    control.options = ["East", "West", "South"].map((name, i) => ({
      name,
      box: [102, 233 + i * 30, 88, 30],
      selected: i === 0,
      focused: i === 0,
    }));
  return { source: "atspi", controls: [control], content: "" };
}
test("exact option discovery only exposes a target in a verified open menu", () => {
  const closed = fixture(false);
  const initial = discover(closed, "Region", "West");
  assert.deepEqual(initial, { state: "closed", control: closed.controls[0] });
  const menu = fixture();
  const discovered = discover(menu, "Region", "WEST", initial.control);
  assert.equal(discovered.state, "open");
  assert.equal(discovered.item, menu.controls[0].options[1]);
  assert.equal(discover(menu, "Region", "We"), null);
  assert.equal(discover(menu, "Region", "East coast"), null);
  assert.equal(discover(menu, "Reg", "West"), null);
  const after = fixture(false);
  Object.assign(after.controls[0], { selection: "West", focused: true });
  assert.deepEqual(discover(after, "Region", "West", initial.control), {
    state: "selected",
    control: after.controls[0],
  });
  after.controls[0].box[0]++;
  assert.equal(discover(after, "Region", "West", initial.control), null);
});
test("untrusted, detached, hidden, ambiguous or focus-lost menus fail closed", () => {
  for (const tamper of [
    (s) => (s.source = "ocr"),
    (s) => s.controls.push({ ...s.controls[0] }),
    (s) => s.controls.push({ role: "textbox", name: "Other", focused: true }),
    (_, c) => (c.editable = true),
    (_, c) => (c.role = "textbox"),
    (_, c) => (c.selection = "West"),
    (_, c) => (c.expanded = false),
    (_, c) => (c.box[0] += 10),
    (_, c) => (c.box[3] = 0),
    (_, c, o) => (o[1].box[1] -= 20),
    (_, c, o) => (o[1].box[1] += 50),
    (_, c, o) => (o[1].box[0] += 120),
    (_, c, o) => (o[0].box[2] = 0),
    (_, c, o) => (o[2].editable = true),
    (_, c, o) => (o[0].focused = false),
    (_, c, o) => (o[1].focused = true),
    (_, c, o) => (o[2].selected = true),
    (_, c, o) => (o[0].selected = false),
    (_, c, o) => (o[2].name = "WEST"),
    (_, c, o) => (o[1].name = "We\u202Est"),
    (_, c, o) => (o[0].focused = !(o[1].focused = true)),
    (_, c, o) => (o.length = 41),
  ]) {
    const s = fixture(),
      c = s.controls[0];
    tamper(s, c, c.options);
    assert.equal(
      discover(s, "Region", "West", fixture(false).controls[0]),
      null,
      String(tamper),
    );
  }
  for (const name of ["\u0001Bad"]) {
    const s = fixture();
    s.controls[0].options[1].name = name;
    assert.equal(discover(s, "Region", name), null);
  }
});
test("reject unreadable choices, stale selections, and ambiguous labels before reading any hidden name", () => {
  execFileSync(
    "/usr/bin/python3",
    [
      "-I",
      "-B",
      "-c",
      String.raw`
import sys,runpy
from types import SimpleNamespace as Obj
read=runpy.run_path(sys.argv[1])["inspect"]
class Node:
    def __init__(self,role,name=None,box=(0,0,800,600),children=(),flags=""):
        self.role,self.name,self.box,self.children=role,name,box,list(children)
        self.flags=set(("enabled showing visible "+flags).split())
    def get_process_id(self): return 42
    def clear_cache(self): pass
    def get_role(self): return Obj(value_nick=self.role)
    def get_state_set(self): return self
    def get_states(self): return [Obj(value_nick=v) for v in self.flags]
    def get_extents(self,_): return Obj(**dict(zip(("x","y","width","height"),self.box)))
    def get_child_count(self):return len(self.children)
    def get_child_at_index(self,i):return self.children[i]
    def get_name(self):
        assert self.name is not None, "unexpected hidden or private label read"
        return self.name
    def get_text(self,*a):raise AssertionError("editable text")
    def get_value(self,*a):raise AssertionError("value")
    def get_attributes(self,*a):raise AssertionError("attributes")
selected=Node("menu-item","East",(100,100,100,10),flags="selectable selected")
hidden=Node("menu-item",None,(100,100,100,10),flags="selectable")
hidden.flags.remove("showing")
menu=Node("menu",children=[selected,hidden])
menu.flags.remove("visible")
combo=Node("combo-box","Region",(100,100,100,30),[menu],"expandable has-popup focusable focused")
private=Node("combo-box",children=[Node("entry")],flags="editable")
custom=Node("combo-box",children=[Node("entry")],flags="expandable has-popup focusable")
box=Node("check-box","Alerts",flags="checkable indeterminate")
radio=Node("radio-button","Day",flags="checkable checked")
doc=Node("document-web",children=[combo,private,custom,box,radio])
win=Node("frame",children=[doc],flags="active")
root=Node("desktop-frame",children=[Node("application",children=[win])])
def snapshot():return read(root,42,[0,0,800,600],True,0)["controls"]
items=snapshot()
assert len(items)==3 and items[0]["selection"]=="East" and "options" not in items[0]
assert "checked" not in items[1] and items[2]["checked"] and items[2]["selected"]
combo.flags.add("expanded")
menu.flags.add("visible")
win.children.append(Node("frame",box=(100,130,100,60)))
selected.box=(100,130,100,30)
selected.flags.add("focused")
assert len(snapshot())==2
hidden.flags.add("showing")
hidden.box=(100,900,100,30)
assert len(snapshot())==2
hidden.box=(100,160,100,30)
hidden.name="West"
assert len(snapshot()[0]["options"])==2
hidden.flags.remove("enabled")
hidden.name=None
assert len(snapshot())==2
`,
      path.join(__dirname, "../live/accessible.py"),
    ],
    { timeout: 2000, env: { PATH: "/usr/bin", HOME: "/nonexistent" } },
  );
});
