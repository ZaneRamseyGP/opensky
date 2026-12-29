"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { snapshot } = require("../live/accessible");

const fixture = String.raw`
import sys,runpy
from types import SimpleNamespace as Obj
read=runpy.run_path(sys.argv[1])['inspect']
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
doc=N("document-web",box=(0,0,800,600))
win=N("frame",children=[doc],box=(0,0,800,600),extra="active")
app=N("application",children=[win])
desktop=N("desktop-frame",children=[N("application",pid=12),app])
def snapshot(web=True):
    try: return read(desktop,91,[20,30,800,600],web,0)
    except ValueError: return None
`;
function check(code) {
  execFileSync(
    "/usr/bin/python3",
    [
      "-I",
      "-B",
      "-c",
      fixture + "\n" + code,
      path.join(__dirname, "../live/accessible.py"),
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
test("ignores shell, hidden, protected, editable body, foreign PID and off-page controls", () =>
  check(`
hidden=N("button")
hidden.flags.remove("showing")
win.children.extend([N("tool-bar",children=[N("entry",extra="editable")]),N("button")])
doc.children=[
    N("password-text",extra="editable",children=[N("static")]),
    N("section",extra="editable",children=[N("static")]),
    hidden,N("entry",extra="editable read-only"),N("button",pid=55),
    N("link",box=(799,10,10,10)),N("entry","Search mail",extra="editable focused",children=[N("static")]),
    N("static","Visible   message")]
assert snapshot()==dict(controls=[dict(name="Search mail",role="textbox",editable=True,focused=True,box=[40,50,100,20])],content="Visible message",signIn=True)
# Only the site's name is passed on, never the rest of its address.
doc.get_document_attribute_value=lambda key: "https://u:p@Bank.Example.com:8443/in?t=1" if key=="URI" else ""
assert snapshot()["host"]=="bank.example.com"
doc.get_document_attribute_value=lambda key: "https://bank.example.com/in" if key=="DocURL" else None
assert snapshot()["host"]=="bank.example.com"
doc.get_document_attribute_value=lambda key: "file:///home/me/notes.html"
assert "host" not in snapshot()
del doc.get_document_attribute_value
`));
test("Chrome 2x XWayland coordinates use physical page bounds and scaled origin", () =>
  check(`
win.box=(20,30,800,600)
doc.box=(40,160,1600,1100)
doc.children=[N("button","Save",(60,180,160,40)),N("button",box=(60,120,160,40))]
assert snapshot()["controls"]==[dict(name="Save",role="button",box=[30,90,80,20])]
doc.box=(40,160,1600,1000)
assert snapshot() is None
`));
test("browser shell leaves skip state queries while document containers and native controls remain checked", () =>
  check(`
def forbidden():
    raise AssertionError("browser shell state queried")
for role in ("button","page-tab","entry","static"):
    leaf=N(role)
    leaf.get_state_set=forbidden
    win.children.append(leaf)
doc.children=[N("button","Continue")]
win.children[0]=N("label",children=[N("panel",children=[doc])])
assert [item["name"] for item in snapshot()["controls"]]==["Continue"]
win.children = [N("button","App button")]
assert [item["name"] for item in snapshot(False)["controls"]]==["App button"]
`));
test("rejects nonmatching windows, ambiguous active windows, focus or geometry changes", () =>
  check(`
doc.children=[N("button","Save")]
assert snapshot()
win.pid=90
assert snapshot() is None
win.pid=91
app.children.append(N("dialog",extra="active"))
assert snapshot() is None
app.children.pop()
doc.children[0].get_name=lambda:win.flags.remove("active") or "Save"
assert snapshot() is None
win.flags.add("active")
doc.children[0].get_name=lambda:setattr(win,"box",(1,1,800,600)) or "Save"
assert snapshot() is None
`));
test("automatic page scrolling requires a focused document and reads no values", () =>
  check(`
def scroll():
    return read(desktop,91,[20,30,800,600],True,0,False,False,True)
doc.children = [N("entry", extra="editable focused")]
assert not scroll()
doc.children = [N("button")]
doc.flags.add("focused")
assert scroll()
doc.flags.add("editable")
assert not scroll()
`));
test("ordinary apps expose only controls, snippets stay bounded, excessive controls fail closed", () =>
  check(`
win.children=[N("static"),N("button","Print")]
assert snapshot() is None
assert snapshot(False)==dict(controls=[dict(role="button",name="Print",box=[40,50,100,20])],content="")
win.children=[doc]
doc.children=[N("static","z"*700) for _ in range(20)]
assert len(snapshot()["content"])<=1800
doc.children=[N("link","Details") for _ in range(65)]
assert snapshot() is None
`));
const popups = `
def page(*over,at=None,behind=1):
    doc.children=[N("button","Delete %d"%i if i else "Open",box=(40,40,100,20)) for i in range(behind)]+[N("static","Words of the page"),*over]
    asked=[]
    def point(x,y,_):
        asked.append((x,y))
        return at
    doc.get_accessible_at_point=point
    return asked
N.get_parent=lambda self: getattr(self,"up",None)
def family(n,up=None):
    n.up=up
    for k in n.children: family(k,n)
    return n
`;
test("a page's own pop-up is read first and known to cover the page", () =>
  check(`${popups}
ok=N("button","Not now",box=(300,300,80,20))
over=N("dialog","Location",box=(200,200,300,200),extra="modal",children=[N("section",children=[N("static","May I?"),ok])])
family(over,doc)
asked=page(over,at=ok.up)
s=snapshot()
assert s==dict(controls=[dict(name="Open",role="button",box=[60,70,100,20],covered=True),dict(name="Not now",role="button",box=[320,330,80,20])],
  content="May I?\\nWords of the page",popup=dict(name="Location",modal=True)),s
assert asked[0]==(90,50) and len(asked)==2
# One left behind closed, which a click goes through, covers nothing.
asked=page(over,at=doc.children[0])
family(doc)
s=snapshot()
assert "popup" not in s and not any("covered" in c for c in s["controls"]) and len(asked)==4
# An open one that isn't over any control needs no question.
over.flags.remove("modal")
asked=page(over,at=ok)
assert "popup" not in snapshot() and not asked
`));
test("an alert in a page is read, and fields and passwords inside pop-ups stay as protected as outside", () =>
  check(`${popups}
page(N("notification",children=[N("static","Two seats left"),N("button","Undo",box=(300,300,80,20))]),
  N("dialog",box=(200,200,300,200),children=[N("password-text",extra="editable",children=[N("static")]),
    N("entry","Name",box=(210,210,80,20),extra="editable",children=[N("static")]),N("section",extra="editable",children=[N("static")]),
    N("document-web",children=[N("static")])]))
doc.children[-1].name="Join"
s=snapshot()
assert s["content"]=="Two seats left\\nWords of the page" and s["signIn"] is True
assert [c["name"] for c in s["controls"]]==["Open","Undo","Name"]
# Outside a page, and in mail, nothing changes.
win.children=[N("dialog",children=[N("button")]),N("alert",children=[N("button")]),N("button","Print")]
assert [c["name"] for c in snapshot(False)["controls"]]==["Print"]
win.children=[N("dialog",children=[N("button")]),doc]
doc.children=[N("button","Go")]
assert [c["name"] for c in snapshot()["controls"]]==["Go"]
`));
test("a pop-up never makes a readable page unreadable", () =>
  check(`${popups}
over=N("dialog","Pick",box=(200,200,300,200),extra="modal",children=[N("button","Choice %d"%i,box=(300,300,80,20)) for i in range(60)])
family(over,doc)
page(over,at=over,behind=60)
s=snapshot()
names=[c["name"] for c in s["controls"]]
assert len(names)==64 and [n for n in names if n.startswith("Choice")]==["Choice %d"%i for i in range(48)] and names[0]=="Open"
page(over,at=None,behind=60)
names=[c["name"] for c in snapshot()["controls"]]
assert len(names)==64 and names[59]=="Delete 59"
page(over,at=over,behind=65)
assert snapshot() is None
over.children=[N("static","w"*400) for _ in range(90)]
page(over,at=over)
assert len(snapshot()["content"])<=1220
`));
test("malformed and cancelled reads are rejected before starting the helper", async () => {
  assert.equal(
    await snapshot({ pid: 0, address: "0x55", rect: [0, 0, 800, 600] }),
    null,
  );
  await assert.rejects(
    snapshot(
      { pid: 91, address: "0x55", rect: [0, 0, 800, 600] },
      AbortSignal.abort(),
    ),
    { name: "AbortError" },
  );
});
test("Find requires a native child popup, sibling Close control and retained focus", () =>
  check(`
entry=N("entry","Find",extra="focused editable single-line")
close=N("button","Close find bar")
popup=N("frame",children=[N("panel",children=[N("panel",children=[N("panel",children=[entry,close])])])])
def find():
    return read(desktop,91,[20,30,800,600],True,0,True)
doc.children=[popup,N("static")]
assert find() is False
win.children.append(popup)
assert find() is True
close.name="Other"
assert find() is False
close.name="Close find bar"
entry.flags.remove("focused")
assert find() is False
entry.flags.add("focused")
entry.role="password-text"
entry.name=None
assert find() is False
`));

test("a reviewed page refresh ignores the provisional hit and uses screen coordinates at document scale", () =>
  check(`
doc.box=(0,0,1600,1200)
doc.flags.add("focused")
calls=[]
def hit(x,y,space):
    calls.append((x,y,space))
    doc.children[0].name="New viewport"
    return N("password-text")  # no label or value may be read
doc.get_accessible_at_point=hit
doc.children=[N("static","Old viewport")]
assert snapshot()["content"]=="Old viewport" and not calls
result=read(desktop,91,[20,30,800,600],True,0,after_page_key=True)
assert result["content"]=="New viewport" and calls==[(800,600,0)]
`));

test("post-key geometry refresh rejects changed focus, dimensions and foreign processes before reading labels", () =>
  check(`
def page():
    try: return read(desktop,91,[20,30,800,600],True,0,after_page_key=True)
    except ValueError: return None
doc.children=[N("static")]
calls=[]
def hit(*args):
    calls.append(1)
    mode()
doc.get_accessible_at_point=hit
assert page() is None and calls==[]
doc.flags.update(["focused","editable"])
assert page() is None and calls==[]
doc.flags.remove("editable")
for mode in [lambda:doc.flags.remove("focused"), lambda:doc.flags.add("editable"),
             lambda:doc.flags.discard("showing"), lambda:setattr(doc,"pid",200),
             lambda:setattr(doc,"box",(50,0,750,600)),lambda:win.flags.remove("active")]:
    doc.flags={"visible","showing","enabled","focused"}
    doc.box=(0,0,800,600)
    doc.pid=91
    assert page() is None
assert len(calls)==6
`));

test("refresh is limited to normal Chrome documents and never substitutes an OCR result", async () => {
  const { Desktop } = require("../live/browser");
  const original = process.env.DBUS_SESSION_BUS_ADDRESS;
  process.env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent";
  const base = {
    pid: 91,
    rect: [0, 0, 800, 600],
    address: "0xab",
    chrome: true,
    browser: true,
  };
  const seen = [];
  const signal = new AbortController().signal;
  const reader = {
    start(request) {
      seen.push(request.at(-1));
      return { stdout: "null" };
    },
  };
  try {
    for (const opts of [
      {},
      { app: true },
      { browser: false },
      { chrome: false },
    ])
      await snapshot({ ...base, ...opts }, signal, reader, true);
    await snapshot(base, signal, reader);
    assert.deepEqual(seen, ["afterPageKey", true, false, false, false]);
    const desktop = new Desktop({
      tree: { snapshot },
      ocr: async () => {
        throw Error("unexpected capture");
      },
    });
    let checks = 0;
    desktop.check = async () => {
      checks++;
    };
    await assert.rejects(
      desktop.snapshot(base, signal, { prepared: reader, afterPageKey: true }),
      { code: "READ" },
    );
    assert.equal(checks, 2);
    assert.equal(seen.length, 6);
  } finally {
    if (original === undefined) delete process.env.DBUS_SESSION_BUS_ADDRESS;
    else process.env.DBUS_SESSION_BUS_ADDRESS = original;
  }
});
