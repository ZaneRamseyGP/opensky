"use strict";
// The desktop reader, on made-up apps. The real toolkits are checked in the
// private rig by tests/native-tasks/read-check.sh.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const file = path.join(__dirname, "../live/native-read.py");
const { NativeReader } = require("../live/native-read");

const fixture = String.raw`
import sys,runpy,json,time
m=runpy.run_path(sys.argv[1])
ROLES,STATES=m["ROLES"],m["STATES"]
ON="visible showing enabled sensitive "
class N:
    count=0
    def __init__(self,role,name="",box=(0,0,0,0),kids=(),extra="",on=ON,**more):
        N.count+=1
        self.path,self.role,self.name,self.box,self.kids="/n%d"%N.count,role,name,box,list(kids)
        self.flags=set((on+extra).split())
        self.says=more.get("says","")
        self.label=more.get("label")
        self.attrs=more.get("attrs",{})
        self.text=more.get("text")
        self.value=more.get("value")
        self.sel=None
        self.up=None
        for k in self.kids: k.up=self
    def all(self):
        yield self
        for k in self.kids: yield from k.all()
class Fake:
    """Answers what a real app would, and notes every question."""
    def __init__(self,*tops,kit="Qt",version="6",pid=91,stray=()):
        self.root=N("application","app",kids=tops)
        self.kit,self.version,self.pid,self.stray,self.asked,self.hit=kit,version,pid,list(stray),[],None
        self.obeys=True
    def node(self,path):
        for n in list(self.root.all())+[k for s in self.stray for k in s.all()]:
            if n.path==path: return n
    def many(self,calls,end): return [self.one(*c) for c in calls]
    def one(self,owner,path,face,method,kind,args):
        self.asked.append((path,face.split(".")[-1],method,args))
        key=lambda n:(":1.5",n.path)
        if owner.endswith("Registry"): return ([(":1.9","/x"),key(self.root)],)
        if method=="GetConnectionUnixProcessID": return (self.pid if args[0]==":1.5" else 12,)
        assert owner==":1.5","asked another app"
        if method=="GetItems":
            return ([(key(n),key(self.root),key(n.up),0,0,[],n.name,ROLES.index(n.role),"",self.bits(n)) for n in self.stray],)
        n=self.node(path)
        if n is None: return None
        if method=="GetRole": return (ROLES.index(n.role),)
        if method=="GetState": return (self.bits(n),)
        if method=="GetChildren": return ([key(k) for k in n.kids],)
        if method=="GetExtents": return (tuple(n.box),)
        if method=="GetRelationSet": return ([(2,[key(k) for k in n.label])] if n.label else [],)
        if method=="GetAttributes": return (n.attrs,)
        if method=="GetURI": return (n.uri,) if hasattr(n,"uri") else None
        if method=="GetAccessibleAtPoint": return (key(self.hit),) if self.hit else None
        if method=="GetText": return None if n.text is None else (n.text[args[0]:None if args[1]<0 else args[1]],)
        if method=="GetNSelections": return (1 if n.sel else 0,)
        if method=="GetSelection": return n.sel
        if method=="AddSelection":
            if self.obeys: n.sel=(args[0],args[1])
            return (True,)
        if method=="SetSelection":
            if self.obeys and n.sel: n.sel=(args[1],args[2])
            return (True,)
        assert method=="Get",method
        what=args[1]
        if what=="Name": return (n.name,)
        if what=="Description": return (n.says,)
        if what=="ChildCount": return (len(n.kids),)
        if what=="Parent": return (key(n.up),)
        if what=="ToolkitName": return (self.kit,)
        if what=="Version": return (self.version,)
        if what=="CharacterCount": return None if n.text is None else (len(n.text),)
        if what=="CurrentValue": return None if n.value is None else (n.value,)
        if what=="MinimumValue": return (0.0,)
        if what=="MaximumValue": return (getattr(n,"high",100.0),)
        if what=="MinimumIncrement": return (5.0,)
        if what=="CaretOffset": return (n.caret if hasattr(n,"caret") else 0,)
        raise AssertionError(what)
    def bits(self,n):
        b=sum(1<<STATES.index(s) for s in n.flags)
        return [b&0xffffffff,b>>32]
def win(*kids,title="Desk",box=(0,0,800,600),role="frame",extra="active"):
    return N(role,title,box,kids,extra)
def want(title="Desk",rect=(20,30,800,600),front=True,address="0xa"):
    return dict(address=address,pid=91,title=title,rect=list(rect),front=front)
def look(fake,*wants,checks=()):
    r=m["Reader"](fake,pause=lambda s:None)
    fake.reader=r
    return r.answer(dict(do="read",windows=list(wants) or [want()],checks=list(checks)))
def named(s): return {c["name"]:c for c in s["controls"]}
def ask(fake,do,*checks,wants=None):
    return fake.reader.answer(dict(do=do,windows=wants or [want()],checks=list(checks)))
`;
function check(code) {
  const r = spawnSync("/usr/bin/python3", ["-I", "-B", "-c", fixture + "\n" + code, file], {
    env: { PATH: "/usr/bin", HOME: "/nonexistent" },
    timeout: 8000,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
}

test("names come from the control, its label, its tooltip, then the words beside it", () =>
  check(`
label=N("label","Weight",(10,60,50,20))
row=N("filler",box=(0,200,800,40),kids=[N("label","Pier",(10,210,50,20)),
  N("button",box=(700,205,30,30),says="Mark it"),N("button",box=(740,205,30,30))])
f=Fake(win(N("button","Plain",(10,10,80,20)),label,N("spin-button",box=(100,60,80,20),extra="editable",label=[label]),
  N("text",box=(100,100,80,20),extra="editable",attrs={"placeholder-text":"Your town"}),
  N("label","Nickname",(10,140,70,20)),N("text",box=(100,140,80,20),extra="editable"),row,
  N("button",box=(300,400,30,30))))
s=look(f)
got=[(c["role"],c["name"],c.get("by")) for c in s["controls"]]
assert got==[("button","Plain",None),("textbox","Weight",None),("textbox","Your town","placeholder"),
  ("textbox","Nickname","near"),("button","Mark it","tooltip"),("button","button in row Pier","row")],got
assert named(s)["Mark it"]["row"]=="Pier" and named(s)["Weight"]["number"] is True
# What nothing names is said to be there, without a name.
assert [c["box"] for c in s["unnamed"]]==[[320,430,30,30]] and "name" not in s["unnamed"][0]
`));

test("what stands in a field never leaves the reader, words on the window do", () =>
  check(`
f=Fake(win(N("text","Street",(10,10,200,20),extra="editable",text="SECRET-ONE",kids=[N("static","SECRET-TWO",(10,10,90,20))]),
  N("spin-button","Floor",(10,40,200,20),extra="editable",text="777",value=777.0),
  N("password-text","Way in",(10,70,200,20),extra="editable",text="SECRET-THREE"),
  N("text","Recovery code",(10,100,200,20),extra="editable",text="SECRET-FOUR"),
  N("text","Card number",(10,130,200,20),extra="editable",text="SECRET-FIVE"),
  N("terminal","SECRET-SIX",(10,160,200,20)),
  N("filler",box=(0,200,800,30),kids=[N("label","API key",(10,200,60,20)),N("label","SECRET-SEVEN",(80,200,60,20))]),
  N("label","One-time code",(10,240,90,20)),N("label","SECRET-EIGHT",(10,265,90,20)),
  N("label","Fine",(10,300,90,20))),kit="GTK",version="4.1")
s=look(f)
said=json.dumps(s)
assert not any("SECRET-"+n+'"' in said for n in "ONE TWO THREE FOUR FIVE SIX".split()) and "777" not in said,said
assert s["windows"][0]["password"] is True and not s["windows"][0].get("secret"),s["windows"]
assert "SECRET-SEVEN" in said and "Fine" in s["windows"][0]["text"]
password=[n for n in f.root.all() if n.role=="password-text"][0]
assert not [a for a in f.asked if a[0]==password.path and a[1]=="Text"]
# A GTK 4 field can hide its letters without saying so.
s=look(Fake(win(N("text","Way in",(10,70,200,20),extra="editable",text="●●●●")),kit="GTK",version="4.1"))
assert s["windows"][0]["password"] is True and not s["controls"]
`));

test("a date box tells its form and a date field its parts, never the date", () =>
  check(`
def part(name,now,high,says,x):
    n=N("spin-button",name,(x,100,20,20),value=float(now),attrs=dict(valuetext=says)); n.high=float(high); return n
field=N("date-editor","Session day",(100,100,200,20),kids=[N("section",box=(100,100,90,20),kids=[part("Month Month",5,12,"05",100),part("Day Day",9,31,"09",130),part("Year Year",2026,275760,"2026",160)])])
f=Fake(win(field,N("spin-button","Survey",(100,200,200,20),extra="editable",text="17/05/2026",value=0.0)),kit="Chromium")
s=look(f); c=named(s)
assert (c["Session day"]["format"],c["Session day"]["order"],c["Session day"]["empty"])==("date",["month","day","year"],False)
assert c["Survey"]["form"]=="dd/MM/yyyy" and "number" not in c["Survey"]
said=json.dumps(s["controls"])
assert "17" not in said.replace("170","") and "2026" not in said,said
r=ask(f,"check",dict(c["Session day"],expect="2026-05-09"),dict(c["Session day"],expect="2026-09-05"),dict(c["Survey"],expect="17/05/2026"))["checks"]
assert [x["match"] for x in r]==[True,False,True] and r[0]["part"]==-1 and "2026" not in json.dumps(r)
# By sight it stands apart from the controls, and its boxes are still compared.
assert "dates" not in s
s=f.reader.answer(dict(do="read",sight=True,windows=[want()],checks=[])); d=s["dates"][0]
assert "Session day" not in named(s) and (d["name"],d["format"],d["order"])==("Session day","date",["month","day","year"]),s
r=f.reader.answer(dict(do="check",sight=True,windows=[want()],checks=[dict(d,expect="2026-05-09")]))
assert r["checks"][0]["match"] is True
`));
test("a month of days is one control, open or behind its button", () =>
  check(`
def calendar(y,on):
    names=[N("label",d,(100+i*30,y+20,30,20)) for i,d in enumerate("Mon Tue Wed Thu Fri Sat Sun".split())]
    days=[N("table-cell" if on else "label",str(i+1),(100+i%7*30,y+40+i//7*20,30,20),extra="selectable selected" if on==i+1 else "") for i in range(31)]
    rest=[N("label",str(i+1),(100+(31+i)%7*30,y+40+(31+i)//7*20,30,20)) for i in range(11)]
    head=N("panel",box=(100,y,210,20),kids=[N("button","",(100,y,20,20)),N("label","May",(130,y,40,20)),N("label","2026",(180,y,40,20)),N("button","",(290,y,20,20))])
    return N("panel","Paint day",(100,y,210,160),kids=[head,N("panel",box=(100,y+20,210,140),kids=names+days+rest)])
s=look(Fake(win(calendar(100,6))))
assert [(c["role"],c["name"]) for c in s["controls"]]==[("calendar","Paint day")],s["controls"]
cal=s["controls"][0]["cal"]
assert cal["at"]==[2026,5,6] and cal["shown"]==[2026,5] and len(cal["days"])==31 and cal["fold"] is False
# Without a mark on the chosen day nothing could be checked, so it stays as it was.
assert not [c for c in look(Fake(win(calendar(100,0))))["controls"] if c["role"]=="calendar"]
button=lambda kids: N("button","Visit",(100,60,200,20),kids=[N("toggle-button","",(100,60,200,20),extra="has-popup",kids=[N("label","6 May 2026",(100,60,90,20))]),*kids])
s=look(Fake(win(button([])),kit="GTK",version="4.1"))
assert s["controls"][0]["cal"]==dict(open=False,at=[2026,5,6],fold=True)
s=look(Fake(win(button([N("panel",box=(100,90,220,170),kids=[calendar(100,0)])])),kit="GTK",version="4.1"))
assert [c["role"] for c in s["controls"]]==["calendar"] and s["controls"][0]["cal"]["open"] is True
`));

test("comparing says yes or no and nothing else", () =>
  check(`
street=N("text","Street",(10,10,200,20),extra="editable focused",text="12 Quay")
kilos=N("spin-button","Kilos",(10,40,200,20),extra="editable",text="1,200 kg",value=1200.0)
f=Fake(win(street,kilos,N("button","Go",(10,80,50,20),text="Go")))
s=look(f)
c=named(s)
r=ask(f,"check",dict(c["Street"],expect="12 Quay"),dict(c["Street"],expect="12 quay"),dict(c["Kilos"],expect="1200"),
  dict(c["Kilos"],expect="120"),dict(c["Go"],expect="Go"),dict(c["Street"],name="Other"),dict(c["Street"],id=99))["checks"]
base=dict(found=True,active=True,focused=False)
assert r==[dict(base,focused=True,match=True),dict(base,focused=True,match=False,like=True),dict(base,match=True),dict(base,match=False),
  base,dict(found=False),dict(found=False)],r
# Shown, but the app still works with the old number.
kilos.text="1300 kg"
assert ask(f,"check",dict(c["Kilos"],expect="1300"))["checks"]==[dict(base,match=False,unsettled=True)]
# Another control in its place, or the same one somewhere else, is not it.
street.name="Town"
assert ask(f,"check",c["Street"])["checks"]==[dict(found=False)]
street.name="Street"; street.box=(10,30,200,20)
assert ask(f,"check",c["Street"])["checks"]==[dict(found=False)]
# A field that grows a little when it gets the focus still is.
street.box=(10,10,230,20)
assert ask(f,"check",c["Street"])["checks"][0]["found"] is True
number=m["number"]
assert [number(t) for t in ("35","1,200 mm","-4.5 °C","12,5","1.234,5","0 kg","3 of 9","","kg")]==[35,1200,-4.5,12.5,1234.5,0,None,None,None]
`));

test("select all works only in the focused, editable field, and only if it took", () =>
  check(`
street=N("text","Street",(10,10,200,20),extra="editable focused",text="12 Quay")
town=N("text","Town",(10,40,200,20),extra="editable",text="Pier")
f=Fake(win(street,town,N("button","Go",(10,80,50,20),extra="focused")))
c=named(look(f))
assert ask(f,"select",c["Street"])["selected"] is True and street.sel==(0,7)
assert ask(f,"select",c["Town"])["selected"] is False and town.sel is None
assert ask(f,"select",c["Go"])["selected"] is False
street.sel=None; f.obeys=False
assert ask(f,"select",c["Street"])["selected"] is False
f.obeys=True; street.text=""
r=ask(f,"select",c["Street"])
assert r["selected"] and r["empty"]
# Behind another window of the same app, it isn't the field being typed into.
street.text="x"
f.root.kids[0].flags.discard("active")
f.root.kids.append(win(title="Question",box=(0,0,200,90),role="dialog"))
assert ask(f,"select",c["Street"])["selected"] is False
writes={a[2] for a in f.asked}-{"GetRole","GetState","Get","GetExtents","GetChildren","GetRelationSet","GetAttributes",
  "GetConnectionUnixProcessID","GetText","GetNSelections","GetSelection"}
assert writes=={"AddSelection","SetSelection"},writes
`));

test("message boxes, and a new dialog the caller didn't know about", () =>
  check(`
main=win(N("button","Keep",(10,10,80,20)),extra="")
ask_=win(N("label","Keep it?",(10,10,80,20)),N("button","Throw away",(0,60,100,30)),title="Unsaved",box=(0,0,300,90),role="alert",extra="active modal")
f=Fake(main,ask_,kit="gtk",version="3.2")
s=look(f,want(front=False))
assert s["windows"][0]["blocked"] is True and s["windows"][0]["active"] is False
assert s["others"]==[dict(pid=91,title="Unsaved",role="alert",active=True,modal=True,size=[300,90])],s["others"]
s=look(f,want("Unsaved",(200,200,300,90),address="0xb"),want(front=False))
assert s["windows"][0]["text"]==["Keep it?"] and "blocked" not in s["windows"][0] and s["windows"][1]["blocked"]
assert named(s)["Throw away"]["box"]==[200,260,100,30] and named(s)["Throw away"]["win"]==0
`));

test("a value in the app's own form is the same value, and a different one is not", () =>
  check(`
alike=m["alike"]
for a,b in (("09:30","9:30"),("9:30 AM","9:30"),("17:15","5:15 pm"),("SW1A 1AA","sw1a1aa"),("1,250.00","1250"),("£1,250","1,250"),
  ("3 Mar 2027","2027-03-03"),("Wed, 3 March 2027","3 March 2027"),("(020) 7946-0123","020 7946 0123"),("35 mm","35")):
    assert alike(a,b),(a,b)
for a,b in (("09:30","9:31"),("9:30 PM","9:30"),("SW1A 1AB","sw1a1aa"),("1250","125"),("03/04/2028","2027-04-03"),("35","36 mm"),
  ("","x"),("x",""),("Ada","Adam"),("12","1 2 3"),("4 March 2027","2027-03-03")):
    assert not alike(a,b),(a,b)
`));

test("words are added only with the caret after all the text, and the old text has to stay", () =>
  check(`
note=N("text","Notes",(10,10,200,90),extra="editable focused multi-line",text="Water weekly")
f=Fake(win(note)); s=look(f); c=named(s)["Notes"]
assert c["empty"] is False
note.caret=3
assert ask(f,"end",c)["ready"] is False
note.caret=12
r=ask(f,"end",c)
assert r["ready"] is True and r["gap"]=="line" and "Water" not in json.dumps(r),r
go=lambda: ask(f,"check",dict(c,expect="Repot",after=True))["checks"][0]["match"]
note.text="Water weekly\\nRepot"
assert go() is True
note.text="Repot"
assert go() is False
note.text="Water daily\\nRepot"
assert go() is False
note.text="Water weekly"; note.flags.discard("focused")
assert ask(f,"end",c)["ready"] is False
`));

test("terminals, unreadable words and long warnings are told, and sliders say where they stand", () =>
  check(`
s=look(Fake(win(N("terminal","x",(0,0,400,300)),N("button","Go",(0,310,50,20)))))
assert s["windows"][0]["terminal"] is True
s=look(Fake(win(N("label","Go on?\\u202e",(0,0,400,20)),N("button","OK",(0,310,50,20)))))
assert s["windows"][0]["odd"] is True
long="Fine words. "*60+"Everything is deleted."
s=look(Fake(win(N("label",long,(0,0,400,20)),N("slider","Level",(0,310,150,20),value=40.0))))
assert "deleted" in s["windows"][0]["text"][0]
assert named(s)["Level"]["scale"]==[0,40,100,5]
`));

test("a reader that starts again sees the same window, not a change", () =>
  check(`
f=Fake(win(N("button","Go",(0,0,50,20)),N("button","Stop",(60,0,50,20))))
one=look(f)
r=m["Reader"](f,pause=lambda s:None)
for i in range(7): r.number((":1.5","/other%d"%i))
two=r.answer(dict(do="read",windows=[want()],checks=[]))
assert one["digest"]==two["digest"] and one["controls"][0]["id"]!=two["controls"][0]["id"]
`));

test("a window that doesn't match, or can't be told from another, is left out", () =>
  check(`
one=lambda **k: win(N("button","Go",(10,10,80,20)),**k)
missing=[dict(address="0xa",missing=True)]
assert look(Fake(one(box=(0,0,500,300))))["windows"]==missing
assert look(Fake(one(),one()))["windows"]==missing
assert look(Fake(one(title="Something else"),one(title="Third",extra="")))["windows"]==missing
assert look(Fake(one(),pid=44))["windows"]==missing
assert look(Fake(one(),one(extra="")))["controls"]
# A title that changed a moment ago, and a shadow counted as window.
assert look(Fake(one(title="Desk *"),one(title="Third",extra="")))["controls"]
s=look(Fake(win(N("button","Go",(50,60,80,20)),box=(0,0,840,640))))
assert s["controls"][0]["box"]==[50,70,80,20],s
`));

test("drop-downs: label, value, choices, and the highlight while open", () =>
  check(`
label=N("label","Service",(10,10,60,20))
def combo(shown,extra=""):
    rows=[N("list-item",t,(100,40+20*i,200,20),extra=("selected focused" if i==1 else "")) for i,t in enumerate(("Slow","Fast"))]
    return N("combo-box","Fast",(100,10,200,20),label=[label],extra=extra,kids=[N("list",box=(100,40,200,40) if shown else (0,0,0,0),on="visible showing " if shown else "",kids=rows)])
s=look(Fake(win(label,combo(False),N("text","Under",(100,50,200,20),extra="editable focused"))))
c=named(s)
assert c["Service"]["selection"]=="Fast" and c["Service"]["choices"]==["Slow","Fast"] and c["Service"]["expanded"] is False
assert "options" not in c["Service"] and "focused" not in c["Service"] and "covered" not in c["Under"]
s=look(Fake(win(label,combo(True,"expanded"),N("text","Under",(100,50,200,20),extra="editable"))))
c=named(s)
assert [(o["name"],o["at"],o["box"]) for o in c["Service"]["options"]]==[("Slow",False,[120,70,200,20]),("Fast",True,[120,90,200,20])]
assert c["Service"]["placed"] is True
`));

test("a page's pop-up covers what is under it, and the last one opened counts", () =>
  check(`
def page(*over):
    under=N("button","Delete firing",(60,60,160,40))
    d=N("document-web","Kiln",(0,0,800,600),kids=[under,*over])
    return Fake(win(d,title="Kiln"),kit="Chromium",version="1")
sheet=lambda name,button: N("dialog",name,(0,0,800,600),extra="modal",kids=[N("static","May I?",(300,200,90,20)),N("button",button,(300,300,90,30))])
s=look(page(sheet("First","Not now")),want("Kiln"))
c=named(s)
assert c["Delete firing"]["covered"] and c["Not now"]["onTop"] and s["windows"][0]["covers"]==[dict(name="First",text="May I?")]
f=page(sheet("First","Not now"),sheet("Second","Later"))
f.hit=[n for n in f.root.all() if n.name=="Later"][0]
s=look(f,want("Kiln"))
c=named(s)
assert c["Not now"]["covered"] and c["Later"].get("onTop") and "covered" not in c["Later"]
`));

test("only overlapping things on a page are asked about, and its answer counts", () =>
  check(`
under=N("button","Go",(100,100,80,20)); free=N("button","Other",(100,300,80,20))
note=N("static","Tip",(90,90,120,40)); tip=N("section",box=(90,90,120,40),kids=[note])
d=N("document-web","Kiln",(0,0,800,600),kids=[under,free,tip])
f=Fake(win(d,title="Kiln"),kit="Chromium",version="1")
f.hit=note
s=look(f,want("Kiln")); c=named(s)
assert c["Go"]["covered"] and "covered" not in c["Other"]
f.hit=under
f.asked=[]
s=look(f,want("Kiln")); c=named(s)
assert "covered" not in c["Go"] and {a[3][0] for a in f.asked if a[2]=="GetAccessibleAtPoint"}=={140}
`));

test("controls that come up under the pointer say where to point", () =>
  check(`
rows=[N("filler",box=(0,60*i,800,50),kids=[N("label",t,(10,60*i,90,40)),N("button",on="enabled sensitive ",says="Mark it"),
  N("button",on="",says="Not usable")]) for i,t in enumerate(("Pier","Crane"))]
far=N("filler",box=(0,200,800,400),kids=[N("label","A tall page",(10,210,90,20)),N("button","Elsewhere",on="enabled sensitive ")])
s=look(Fake(win(*rows,far)))
assert [(c["name"],c["row"],c["hidden"],c["over"]) for c in s["controls"]]==[
  ("Mark it","Pier",True,[20,30,800,50]),("Mark it","Crane",True,[20,90,800,50])],s["controls"]
assert "box" not in s["controls"][0]
`));

test("rows keep their order, without their place number, and holes are reported", () =>
  check(`
def lists(names,tall=40,skip=0):
    return N("list",box=(0,0,400,skip+tall*len(names)),kids=[N("list-item",box=(0,skip+tall*i,400,tall),extra="selectable",kids=[
      N("label",str(i+1),(10,skip+tall*i,10,20)),N("label",t,(40,skip+tall*i,200,20)),N("image","Handle",(300,skip+tall*i,20,20))]) for i,t in enumerate(names)])
s=look(Fake(win(lists(["Slow","7","Nine"]))))
assert s["lists"]==[dict(win=0,name="",rows=["Slow","7","Nine"])],s["lists"]
assert [c["name"] for c in s["controls"] if c["role"]=="row"]==["Slow","7","Nine"]
assert [c["row"] for c in s["controls"] if c["role"]=="image"]==["Slow","7","Nine"]
assert "unread" not in s["windows"][0]
s=look(Fake(win(lists(["Slow","Nine"],skip=40))))
assert s["windows"][0]["unread"]==[[20,30,400,40]]
`));

test("a GTK 4 widget missing from the tree is found, and not marked as a hole", () =>
  check(`
rows=[N("list-item",t,(0,50+50*i,400,50),extra="focusable",kids=[N("label",t,(10,60+50*i,60,20))]) for i,t in enumerate(("Kilos","Season"))]
box=N("list",box=(0,0,400,150),kids=rows)
lost=N("spin-button","Row spacing",(200,0,200,50),extra="editable focusable",text="7",value=7.0)
row=N("invalid"); row.up=box
lost.up=row
gone=N("button","Closed long ago",(0,0,50,50),on=""); gone.up=box
f=Fake(win(box),kit="GTK",version="4.1",stray=[lost,gone])
find=f.node
f.node=lambda p: row if p==row.path else find(p)
s=look(f)
c=named(s)
assert c["Row spacing"]["number"] and "Closed long ago" not in c and "unread" not in s["windows"][0],s
assert [x["name"] for x in s["controls"]][0]=="Row spacing"
`));

test("GTK 4 places are moved by the padding it leaves out, and give a spot safe either way", () =>
  check(`
bar=N("panel",box=(0,87,234,92),kids=[N("button","Stay",(0,87,87,44)),N("button","Go on",(99,87,87,44))])
s=look(Fake(win(bar,box=(0,0,234,179),role="dialog"),kit="GTK",version="4.1"),want(rect=(700,400,234,179)))
c=named(s)
assert c["Stay"]["box"]==[724,511,87,44] and c["Stay"]["aim"]==[724,511,63,20],c
s=look(Fake(win(bar,box=(0,0,234,179),role="dialog")),want(rect=(700,400,234,179)))
assert named(s)["Stay"]["box"]==[700,487,87,44] and "aim" not in named(s)["Stay"]
`));

test("what scrolled out of sight says which way, and long lists are looked up by place", () =>
  check(`
rows=[N("list-item",f"Line {i}",(0,20*i,400,20),extra="selectable") for i in range(20)]
s=look(Fake(win(N("scroll-pane",box=(0,0,400,200),kids=[N("list",box=(0,0,400,400),kids=rows)]))))
c=named(s)
assert "away" not in c["Line 2"] and c["Line 15"]["away"]=="down" and "Line 15" not in s["windows"][0]["text"]
many=[N("list-item",f"Line {i}",(0,20*i-60000,400,20),extra="selectable") for i in range(6000)]
box=N("list",box=(0,0,400,600),kids=many)
f=Fake(win(box))
by={n.path:n for n in f.root.all()}
f.node=by.get
one=f.one
f.one=lambda owner,path,face,method,kind,args: ((":1.5",many[(args[1]+60000)//20].path),) if method=="GetAccessibleAtPoint" else one(owner,path,face,method,kind,args)
s=look(f)
got=s["lists"][0]["rows"]
assert got[0]=="Line 3000" and len(got)==30 and s["windows"][0]["partial"] is True,(got,s["windows"])
`));

test("words side by side are one line, panes come one after the other", () =>
  check(`
left=N("list",box=(0,0,200,600),kids=[N("list-item",box=(0,40*i,200,40),kids=[N("label",t,(10,40*i,80,20))]) for i,t in enumerate(("Boiler","Attic"))])
right=N("scroll-pane",box=(200,0,600,600),kids=[N("label","16 kg",(400,40,60,20)),N("label","Net weight",(300,40,90,20)),
  N("label","18 kg",(400,0,60,20)),N("label","Gross weight",(300,0,90,20))])
s=look(Fake(win(left,right,N("status-bar","Saved",(0,580,800,20)))))
assert s["windows"][0]["text"]==["Boiler","Attic","Gross weight · 18 kg","Net weight · 16 kg"],s["windows"]
assert s["windows"][0]["notices"]==["Saved"]
`));

test("a window that moves while it is read gives no state, and waiting ends at a change", () =>
  check(`
go=N("button","Go",(10,10,80,20)); w=win(go)
f=Fake(w)
one=f.one
def moving(owner,path,*rest):
    if path==go.path and rest[1]=="GetRole": w.box=(0,0,801,600) if w.box[2]==800 else (0,0,800,600)
    return one(owner,path,*rest)
f.one=moving
clock=[0.0]
r=m["Reader"](f,clock=lambda:clock[0],pause=lambda s:clock.__setitem__(0,clock[0]+s))
assert r.answer(dict(do="read",windows=[want()])).get("moved") is True
f.one=one; w.box=(0,0,800,600)
first=r.answer(dict(do="read",windows=[want()]))
assert r.answer(dict(do="read",windows=[want()]))["digest"]==first["digest"]
ask_=dict(do="wait",windows=[want()],ms=400); ask_["from"]=first["digest"]
s=r.answer(ask_)
assert s["changed"] is False and s["ms"]>=400
seen=[0]
def later(*q):
    if q[3]=="GetRole" and q[1]==go.path:
        seen[0]+=1
        if seen[0]==3: go.name="Done"
    return one(*q)
f.one=later
s=r.answer(ask_)
assert s["changed"] is True and s["ms"]<200 and named(s)["Done"]
for bad in (None,[],[dict(want(),rect=[0,0,0,5])],[dict(want(),pid="91")],[want()]*9):
    assert r.answer(dict(do="read",windows=bad))=={"error":"request"}
assert r.answer(dict(do="press",windows=[want()]))=={"error":"request"}
`));

test("where the links of a page lead is told only when asked for, and which of them stand in a menu", () =>
  check(`
def link(name,y,uri):
    n=N("link",name,(60,y,160,20)); n.uri=uri
    return n
def page():
    menu=N("landmark","",(0,0,800,50),kids=[link("Shop",10,"http://x.test/shop")],attrs={"xml-roles":"navigation"})
    main=N("landmark","",(0,60,800,400),kids=[link("Ann",100,"http://x.test/p/Ann"),link("Odd",140,"http://x.test/a b")],attrs={"xml-roles":"main"})
    return Fake(win(N("document-web","Staff",(0,0,800,600),kids=[menu,main]),title="Staff"),kit="Chromium",version="1")
f=page()
c=named(look(f,want("Staff")))
assert "to" not in c["Ann"] and "nav" not in c["Ann"] and not any(q[2]=="GetURI" for q in f.asked)
c=named(m["Reader"](page(),pause=lambda s:None).answer(dict(do="read",windows=[want("Staff")],checks=[],links=True)))
assert c["Ann"]["to"]=="http://x.test/p/Ann" and c["Ann"]["nav"] is False
assert c["Shop"]["nav"] is True and "to" not in c["Odd"]
`));

test("the reader has no way to act", () => {
  const code = readFileSync(file, "utf8");
  for (const word of [
    "DoAction", "GrabFocus", "SetTextContents", "InsertText", "DeleteText", "SetCurrentValue",
    "ScrollTo", "SelectChild", "GenerateMouseEvent", "CopyText", "PasteText", "subprocess", "socket",
  ])
    assert.ok(!code.includes(word), word);
  assert.deepEqual([...new Set(code.match(/"(?:Add|Set|Remove)[A-Z]\w+"/g))].sort(), ['"AddSelection"', '"SetSelection"']);
});

// ---- the Node side ----
const env = { DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" };
const desk = { address: "0xa", pid: 91, title: "Desk", rect: [20, 30, 800, 600], front: true };
function fakeReader(answer, options = {}) {
  const started = [];
  const launch = (cmd, args, how) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), {
        write(line) {
          const q = JSON.parse(line);
          started.at(-1).lines.push(q);
          if (!q.do) return;
          const r = answer(q);
          if (r !== undefined)
            queueMicrotask(() => child.stdout.emit("data", typeof r === "string" ? r : JSON.stringify({ ...r, id: q.id }) + "\n"));
        },
      }),
      stdout: Object.assign(new EventEmitter(), { setEncoding() {} }),
      kill() {
        child.dead = true;
        queueMicrotask(() => child.emit("close"));
      },
    });
    started.push({ cmd, args, how, child, lines: [] });
    return child;
  };
  return { reader: new NativeReader({ launch, env, ...options }), started };
}
test("one process answers a whole task, and gets the bus but not the display", async () => {
  const { reader, started } = fakeReader(() => ({ windows: [{ address: "0xa" }], controls: [], digest: "0".repeat(16) }));
  await reader.read([desk]);
  await reader.read([desk]);
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].how.env, { PATH: "/usr/bin", HOME: "/nonexistent", LANG: "C.UTF-8" });
  assert.deepEqual(started[0].lines[0], env);
  assert.deepEqual(started[0].args.slice(0, 2), ["-I", "-B"]);
  reader.close();
  assert.equal(started[0].child.dead, true);
});
test("only known facts pass, inside the window", async () => {
  const good = { id: 1, win: 0, role: "button", name: "Go", box: [30, 40, 80, 20], text: "leak", value: "leak" };
  const { reader } = fakeReader(() => ({
    windows: [{ address: "0xa", active: true, kit: "qt", text: ["fine", 7, "bad\u0007"], extra: "leak" }],
    controls: [
      good,
      { ...good, box: [900, 40, 80, 20] },
      { ...good, role: "terminal" },
      { ...good, name: "bad\u202e" },
      { ...good, win: 3 },
      { ...good, box: undefined, hidden: true, over: [30, 40, 80, 20] },
    ],
    checks: [{ found: true, match: true, text: "leak" }],
    others: [{ pid: 91, title: "Question", active: true, modal: true, size: [3, 4], extra: "leak" }],
  }));
  const s = await reader.read([desk]);
  assert.doesNotMatch(JSON.stringify(s), /leak/);
  assert.deepEqual(s.controls, [
    { id: 1, win: 0, address: "0xa", role: "button", name: "Go", box: [30, 40, 80, 20] },
    { id: 1, win: 0, address: "0xa", role: "button", name: "Go", over: [30, 40, 80, 20], hidden: true },
  ]);
  assert.deepEqual(s.windows[0].text, ["fine"]);
  assert.deepEqual(s.checks, [{ found: true, match: true }]);
});
test("the address of a link passes only as one, and is asked for only in long work", async () => {
  const link = { id: 1, win: 0, role: "link", name: "Ann", box: [30, 40, 80, 20], to: "http://x.test/p/Ann", nav: false };
  const { reader, started } = fakeReader(() => ({ windows: [{ address: "0xa" }], controls: [link, { ...link, to: "http://x.test/a b" }, { ...link, role: "button" }] }));
  const s = await reader.read([desk]);
  assert.deepEqual(s.controls.map((c) => [c.to, c.nav]), [["http://x.test/p/Ann", false], [undefined, undefined], [undefined, undefined]]);
  reader.links = true;
  await reader.read([desk]);
  assert.deepEqual(started[0].lines.slice(1).map((q) => q.links), [undefined, true]);
});
test("no answer, a broken answer or another window's answer is no state", async () => {
  for (const answer of [
    () => ({ error: "slow" }),
    () => ({ moved: true }),
    () => "not json\n",
  ]) {
    const { reader } = fakeReader(answer);
    assert.equal(await reader.read([desk]), null);
  }
  const { reader } = fakeReader(() => ({ windows: [{ address: "0xb", text: ["other"] }], controls: [] }));
  assert.deepEqual((await reader.read([desk])).windows, [{ address: "0xa", missing: true }]);
  const nothing = fakeReader(() => ({ checks: [] })).reader;
  assert.equal(await nothing.check([desk], [{ id: 1 }]), null);
  assert.deepEqual(await nothing.selectAll([desk], { id: 1 }), { selected: false, empty: false });
});
test("stopping ends the process at once, and the next task gets a new one", async () => {
  let answer;
  const { reader, started } = fakeReader(() => answer);
  const stop = new AbortController();
  const waiting = reader.read([desk], { signal: stop.signal });
  setImmediate(() => stop.abort());
  await assert.rejects(waiting, { name: "AbortError" });
  assert.equal(started[0].child.dead, true);
  await new Promise(setImmediate);
  answer = { windows: [{ address: "0xa" }], controls: [] };
  assert.ok(await reader.read([desk]));
  assert.equal(started.length, 2);
  reader.close();
});
test("an accessibility bus somewhere else is refused", async () => {
  const { reader, started } = fakeReader(() => ({}), { env: { DBUS_SESSION_BUS_ADDRESS: "tcp:host=example.com" } });
  await assert.rejects(reader.read([desk]), /not on this computer/);
  assert.equal(started.length, 0);
});
test("a number from an earlier reader process means nothing to the next one", async () => {
  const { reader, started } = fakeReader(() => ({ windows: [{ address: "0xa" }], controls: [{ id: 1, win: 0, role: "button", name: "Go", box: [30, 40, 80, 20] }], checks: [{ found: true }] }));
  const [first] = (await reader.read([desk])).controls;
  reader.close();
  const [second] = (await reader.read([desk])).controls;
  assert.notEqual(first.id, second.id);
  const seen = [];
  const write = started[1].child.stdin.write;
  started[1].child.stdin.write = function (text) { seen.push(JSON.parse(text)); return write.call(this, text); };
  await reader.check([desk], [first]);
  await reader.check([desk], [second]);
  assert.deepEqual(seen.map((r) => r.checks[0].id), [0, 1]);
  reader.close();
});
test("the cells of a sheet are told from a place or a name on, and nothing is where no sheet is", () =>
  check(`
rows=[[N("table-cell",chr(65+c)+str(r+1),(100+80*c,100+20*r,80,20),text="r%dc%d"%(r+1,c+1)) for c in range(4)] for r in range(12)]
rows[5][1].flags.add("focused")
table=N("table","Sheet Plan",(100,100,320,240),[c for r in rows for c in r])
f=Fake(win(N("panel","",(0,0,800,600),[N("tool-bar","",(0,0,800,40),[N("table","Styles",(0,0,90,20))]),N("document-spreadsheet","Plan",(0,40,800,560),[table])])))
one=f.one
def more(owner,path,face,method,kind,args):
    if method=="GetAccessibleAt": return ((":1.5",rows[args[0]][args[1]].path),) if args[0]<12 and args[1]<4 else ((":1.5","/org/a11y/atspi/null"),)
    if method=="GetAccessibleAtPoint":
        assert f.node(path) is table
        c,r=(args[0]-100)//80,(args[1]-100)//20
        return ((":1.5",rows[r][c].path),) if 0<=c<4 and 0<=r<12 else ((":1.5","/org/a11y/atspi/null"),)
    return one(owner,path,face,method,kind,args)
f.one=more
look(f)
go=lambda **k: f.reader.answer(dict(do="cells",windows=[want()],**k))
s=go(at=[20+190,30+165],rows=2,wide=2,end=[2,0])
assert s["found"] and s["first"]=="B4" and s["caret"] is True,s
assert s["rows"]==[["r4c2","r4c3"],["r5c2","r5c3"]],s
assert s["near"][0]==["r3c2","r2c2","r1c2","r6c2","r7c2","r8c2","r9c2"],s
s=go(at="B4",rows=1,wide=1,end=[1,0])
assert s["rows"]==[["r4c2"]] and s["caret"] is False
assert go(at="D12",rows=2,wide=1,end=[0,0])["found"] is False
assert go(at=[21,31],rows=1,wide=1,end=[0,0])["found"] is False
assert go(at="B4",rows=999,wide=1,end=[0,0])=={**go(at="B4",rows=999,wide=1,end=[0,0]),"error":"request"}
f=Fake(win(N("button","Plain",(10,10,80,20)))); look(f)
assert f.reader.answer(dict(do="cells",windows=[want()],at="A1",rows=1,wide=1,end=[1,0]))["found"] is False
`));
test("a reply about cells is only taken when it has the shape that was asked for", async () => {
  const ok = { found: true, first: "B4", rows: [["a", "b"]], near: [[], ["c"]], caret: true };
  const ask = async (reply) => { const { reader } = fakeReader(() => reply); const r = await reader.cells(desk, { at: [1, 2], rows: 1, wide: 2, end: [1, 0] }); reader.close(); return r; };
  assert.deepEqual(await ask({ ...ok, more: 1 }), { first: "B4", rows: [["a", "b"]], near: [[], ["c"]], caret: true });
  for (const no of [{ ...ok, found: false }, { ...ok, rows: [["a"]] }, { ...ok, first: "4B" }, { ...ok, near: [[]] }, { ...ok, rows: [["a", 2]] }, { error: "read" }]) assert.equal(await ask(no), null);
});

test("a browser window that plays something is known by its title all the same", () =>
  check(`
f=m["noted"]
assert f("Rain - YouTube - Audio playing - Google Chrome","Rain - YouTube - Google Chrome")
assert not f("Rain - YouTube - Google Chrome - Work","Rain - YouTube - Google Chrome")
assert not f("Snow - YouTube - Audio playing - Google Chrome","Rain - YouTube - Google Chrome")
assert not f("Audio playing - Google Chrome","Google Chrome")
a=win(N("button","Rain on",(10,60,80,30)),title="Rain - YouTube - Audio playing - Chrome")
b=win(N("button","Other",(10,60,80,30)),title="Snow - YouTube - Chrome")
got=look(Fake(a,b,kit="Chromium"),want("Rain - YouTube - Chrome"))
assert [c["name"] for c in got["controls"]]==["Rain on"], got
`));
