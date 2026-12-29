"use strict";
// Date and time fields, sliders and drop-downs that a page draws itself.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const f = require("../live/page-fields");
const now = new Date(2026, 11, 22); // A Tuesday.
const box = [100, 100, 200, 30];
const date = { role: "textbox", name: "Day", box, editable: true, format: "date", order: ["month", "day", "year"], aim: [105, 105, 20, 20] };
const time = { ...date, format: "time", order: ["hour", "minute", "half"] };
const both = { ...date, format: "datetime", order: ["day", "month", "year", "hour", "minute"] };
const slider = { role: "slider", name: "Fog", box, scale: [0, 10, 50, 5] };
const fit = (c, value, ...texts) => f.fit(c, value, texts, now);

test("a date is taken only as somebody gave it, and is shown spelled out", () => {
  assert.deepEqual(fit(date, "2027-03-14", "on 14 March 2027"), { value: "14 March 2027" });
  assert.deepEqual(fit(date, "4 March 2027", "by 3/4/2027"), { value: "4 March 2027", as: "3/4/2027" });
  // Not the model's own idea.
  assert.match(fit(date, "15 March 2027", "on 14 March 2027").bad, /refused and not entered/);
  assert.match(fit(date, "14 March 2028", "on 14 March").bad, /refused/);
  assert.match(fit(date, "soon", "soon").bad, /refused/);
  // Two readings, and nobody settled it.
  assert.match(fit(date, "3/4/2027", "on 3/4/2027").bad, /two different days/);
  assert.match(fit(date, "next friday", "next friday").bad, /two different days/);
});
test("days said from today are worked out here", () => {
  for (const [value, text, day] of [
    ["tomorrow", "tomorrow at noon", "23 December 2026"],
    ["2026-12-23", "tomorrow", "23 December 2026"],
    ["friday", "on friday", "25 December 2026"],
    ["14 March", "14 March", "14 March 2027"],
    ["Dec 30", "Dec 30", "30 December 2026"],
    ["in 3 days", "in 3 days", "25 December 2026"],
  ])
    assert.equal(fit(date, value, text).value, day, value);
  assert.match(fit(date, "2026-12-24", "tomorrow").bad, /refused/);
  assert.match(fit(date, "10 December", "10 decks and 3 marks").bad, /refused/);
  assert.equal(fit(date, "Sept 9", "sept 9").value, "9 September 2027");
});
test("times keep their half of the day", () => {
  assert.deepEqual(fit(time, "9:30 pm", "at 9:30 pm"), { value: "21:30", as: "9:30 pm" });
  assert.match(fit(time, "9:30", "at 9:30 pm").bad, /refused/);
  assert.match(fit(both, "3 May 2027", "3 May 2027").bad, /a date and a time/);
  assert.equal(fit(both, "3 May 2027 08:05", "3 May 2027 08:05").value, "3 May 2027, 08:05");
});
test("sliders take a number that is given, in range and on a step", () => {
  assert.deepEqual(fit(slider, "35", "to 35"), { value: "35" });
  assert.deepEqual(fit(slider, "50", "to its maximum"), { value: "50", as: "maximum" });
  assert.deepEqual(fit(slider, "25", "to 50%"), { value: "25", as: "50%" });
  assert.match(fit(slider, "37", "to 37").bad, /steps of 5/);
  assert.match(fit(slider, "60", "to 60").bad, /only goes from 0 to 50/);
  assert.match(fit(slider, "20", "to 35").bad, /refused/);
  assert.equal(fit({ role: "textbox", name: "Note" }, "x", "y"), null);
});
test("what is typed follows the order of the boxes on the screen", () => {
  assert.deepEqual(f.pieces(date, "4 March 2027"), [{ at: 0, text: "03042027" }]);
  assert.deepEqual(f.pieces(both, "4 March 2027, 21:05"), [{ at: 0, text: "04032027" }, { at: 3, text: "2105" }]);
  assert.deepEqual(f.pieces(time, "00:15"), [{ at: 0, text: "1215a" }]);
  assert.deepEqual(f.pieces({ ...date, format: "week", order: ["week", "year"] }, "week 7, 2027"), [{ at: 0, text: "072027" }]);
  assert.deepEqual(f.pieces({ ...date, format: "month", order: ["named", "year"] }, "June 2027"), [{ at: 0, text: "June" }, { at: 1, text: "2027" }]);
  assert.equal(f.exact(both, "4 March 2027, 21:05"), "2027-03-04 21:05");
});
test("a field with an odd shape is left out, and a drawn menu is listed once", () => {
  const rect = [0, 0, 800, 600];
  const button = { role: "button", name: "Size Small", box };
  const menu = { role: "combobox", name: "Size", box, custom: true, expanded: false, selection: "Small" };
  assert.deepEqual(f.merge([button], [menu], rect), [menu]);
  for (const bad of [
    { ...date, order: ["month", "code"] },
    { ...date, aim: [900, 0, 5, 5] },
    { ...date, format: "secret" },
    { ...slider, scale: [5, 5, 5, 0] },
    { ...slider, scale: [0, "1", 5, 0] },
    { ...menu, expanded: "no" },
    { ...menu, role: "button" },
    { ...menu, box: [0, 0, 900, 20] },
  ])
    assert.deepEqual(f.merge([], [bad], rect), []);
});

// ---- Setting them, on a made-up page ----
function page(reader) {
  const h = { events: [], target: { rect: [0, 0, 800, 600] } };
  h.x = {
    signal: new AbortController().signal,
    target: h.target,
    look: async (want = {}) => ({ found: true, covered: false, ...reader(want, h) }),
    desktop: {
      check: async () => {},
      idle: async () => {},
      exec: async (file, args, s, stdin) => {
        h.events.push(args[0] === "-k" ? args[1] : "type " + stdin);
        h.onKey?.(args[0] === "-k" ? args[1] : stdin);
      },
      async point(t, item, s, click, check) {
        assert.equal(this, h.x.desktop);
        if (!(await check())) throw Object.assign(Error("covered"), { code: "CHANGED" });
        h.events.push("click " + item.name);
        h.onClick?.(item);
      },
    },
  };
  return h;
}
test("a date is typed only once its first box has the focus", async () => {
  let part = -1;
  const h = page(() => ({ part, match: false }));
  await assert.rejects(f.enter(h.x, date, "4 March 2027"), { code: "FIELD" });
  assert.deepEqual(h.events, ["click Day"]);
  h.onClick = () => (part = 0);
  await f.enter(h.x, date, "4 March 2027");
  assert.deepEqual(h.events.slice(1), ["click Day", "type 03042027"]);
});
test("the time after a date gets its own check", async () => {
  let part = 0;
  const h = page(() => ({ part, match: false }));
  h.onKey = (k) => (part = k === "Right" ? 3 : 2);
  await f.enter(h.x, both, "4 March 2027, 21:05");
  assert.deepEqual(h.events, ["type 04032027", "Right", "type 2105"]);
});
test("a covered field is not touched", async () => {
  const h = page(() => ({ covered: true, part: 0, open: false }));
  await assert.rejects(f.enter(h.x, date, "4 March 2027"), { code: "FIELD" });
  await assert.rejects(f.choose(h.x, { role: "combobox", name: "Size", box }, "Large"), { code: "FIELD" });
  assert.deepEqual(h.events, []);
});
test("a real menu is searched, and Enter is pressed only on the exact choice", async () => {
  for (const lands of [true, false]) {
    let open = false, on = "Small", selection = "Small";
    const h = page(() => ({ expanded: open, open, selection, names: ["Small", "Large"], count: 2, busy: false,
      hits: open ? [{ name: "Large", off: false, selected: false, focused: on === "Large" }] : [] }));
    h.onClick = () => (open = true);
    h.onKey = (k) => {
      if (k === "Large" && lands) on = "Large";
      if (k === "Return") (selection = on), (open = false);
      if (k === "Escape") open = false;
    };
    const run = f.choose(h.x, { ...menu, native: true }, "Large");
    if (lands) await run;
    else await assert.rejects(run, { code: "FIELD" });
    assert.deepEqual(h.events, ["click Size", "type Large", lands ? "Return" : "Escape"]);
  }
});
const menu = { role: "combobox", name: "Size", box, custom: true, expanded: false, selection: "Small" };
const hit = (name, more) => ({ name, box: [100, 150, 200, 30], off: false, selected: false, ...more });
test("choices that load late are waited for, and only the exact one is pressed", async () => {
  let open = false, reads = 0, selection = "Small";
  const h = page(() => {
    if (!open) return { expanded: false, open: false, selection };
    if (++reads < 5) return { expanded: true, open: true, selection, names: ["Loading…"], count: 1, hits: [], busy: true };
    return { expanded: true, open: true, selection, names: ["Large", "Extra Large"], count: 2, hits: [hit("Large")], busy: false };
  });
  h.onClick = (item) => {
    if (item.name === "Large") selection = "Large";
    open = item.name === "Size";
  };
  assert.equal(await f.choose(h.x, menu, "Large"), undefined);
  assert.deepEqual(h.events, ["click Size", "click Large"]);
});
test("a choice that isn't there closes the list and is reported", async () => {
  let open = false;
  const h = page(() => ({ expanded: open, open, selection: "Small", names: open ? ["Small", "Big"] : [], count: 2, hits: [], busy: false }));
  h.onClick = () => (open = true);
  h.onKey = (k) => k === "Escape" && (open = false);
  assert.deepEqual(await f.choose(h.x, menu, "Large"), ["Small", "Big"]);
  assert.deepEqual(h.events, ["click Size", "Escape"]);
});
test("a disabled or double choice is never pressed", async () => {
  for (const hits of [[hit("Large", { off: true })], [hit("Large"), hit("Large")]]) {
    let open = false;
    const h = page(() => ({ expanded: open, open, selection: "Small", names: ["Large"], count: 1, hits, busy: false }));
    h.onClick = () => (open = true);
    await assert.rejects(f.choose(h.x, menu, "Large"), { code: "FIELD" });
    assert.deepEqual(h.events, ["click Size", "Escape"]);
  }
});
test("typed words stand when the field offers nothing", async () => {
  const h = page(() => ({ expanded: false, open: false }));
  assert.equal(await f.pick(h.x, { ...menu, role: "textbox" }, "Lynx"), undefined);
  assert.deepEqual(h.events, []);
});

// ---- The reader, on made-up accessibility trees ----
const fixture = String.raw`
import sys,runpy
from types import SimpleNamespace as Obj
read=runpy.run_path(sys.argv[1])['inspect']
class N:
    def __init__(self,role,name="",box=(100,100,60,20),children=(),extra="",text="",value=None,**more):
        self.role,self.name,self.box,self.children,self.parent=role,name,box,list(children),None
        self.text,self.value,self.more,self.links=text,value,{k.replace("_","-"):v for k,v in more.items()},[]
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
    def get_attributes(self): return self.more
    def get_relation_set(self): return self.links
Text=Obj(get_character_count=lambda n: len(n.text), get_text=lambda n,a,b: n.text[a:b])
Value=Obj(get_minimum_value=lambda n:n.value[0],get_current_value=lambda n:n.value[1],get_maximum_value=lambda n:n.value[2],get_minimum_increment=lambda n:n.value[3])
def look(children, *want, on=None):
    doc=N("document-web",box=(0,0,800,600),children=children)
    doc.get_accessible_at_point=lambda *a: on
    desktop=N("desktop-frame",children=[N("application",children=[N("frame",box=(0,0,800,600),children=[doc],extra="active")])])
    return read(desktop,91,[0,0,800,600],list(want),0,Text,Value)
def part(name,low,now,high,says,x,extra=""):
    return N("spin-button",name,(x,100,20,20),extra=extra,value=(low,now,high,1),valuetext=says)
`;
const check = (code) => {
  const r = spawnSync("/usr/bin/python3", ["-I", "-B", "-c", fixture + "\n" + code, path.join(__dirname, "../live/task-loop.py")], {
    env: { PATH: "/usr/bin", HOME: "/nonexistent" }, timeout: 4000, encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
};
test("a date field names its boxes in any language and never tells its value", () =>
  check(`
day=lambda **k: N("date-editor","Visit day",(100,100,200,20),[N("section",children=[part("Tag",1,4,31,"04",100),part("Monat",1,3,12,"03",130,"focused"),part("Jahr",1,2027,9999,"2027",160)])],text_input_type="date",**k)
got=look([day()])
assert got["fields"]==[dict(role="textbox",name="Visit day",box=[100,100,200,20],editable=True,format="date",order=["day","month","year"],aim=[100,100,20,20],focused=True)],got
f=day()
one=look([f],dict(role="textbox",name="Visit day",box=[100,100,200,20],expect="2027-03-04"),on=f)["checks"][0]
assert one["match"] is True and one["part"]==1 and "2027" not in str(one),one
one=look([f],dict(role="textbox",name="Visit day",box=[100,100,200,20],expect="2027-04-03"),on=f)["checks"][0]
assert one["match"] is False
`));
test("a time is read with its half, and a box in doubt leaves the field out", () =>
  check(`
def clock(half): return N("date-editor","Start",(100,100,200,20),[part("Hours",1,12,12,"12",100),part("Minutes",0,15,59,"15",130),part("AM/PM",1,half,2,"x",160)],text_input_type="time")
for half,text in ((1,"00:15"),(2,"12:15")):
    f=clock(half)
    assert look([f],dict(role="textbox",name="Start",box=[100,100,200,20],expect=text),on=f)["checks"][0]["match"] is True
odd=N("date-editor","Start",(100,100,200,20),[part("Hours",1,12,12,"12",100),part("?",0,1,59,"1",130),part("?",0,1,59,"1",140),part("?",0,1,59,"1",150)],text_input_type="time")
assert look([odd])["fields"]==[]
`));
test("a drawn menu keeps its label and value apart", () =>
  check(`
b=N("combo-box","Size Small",(100,100,90,20),text="Small",extra="has-popup",haspopup="listbox",tag="button")
own=N("button","Gate: North",(100,150,90,20),text="Gate: North",extra="has-popup",haspopup="listbox",tag="button")
real=N("combo-box","Floor",(100,200,90,20),extra="has-popup",haspopup="listbox",tag="select")
got=look([b,own,real])["fields"]
assert [(g["name"],g["selection"]) for g in got]==[("Size","Small"),("Gate","North"),("Floor","(blank)")],got
`));
test("a search box is typed into, but its suggestions are never taken", () =>
  check(`
def box(name,x,**k): return N("combo-box",name,(100,x,90,20),extra="editable has-popup",haspopup="listbox",xml_roles="combobox",tag="input",**k)
near=N("landmark",box=(0,180,800,60),children=[box("Town",200)],xml_roles="search")
got=look([box("Animal",100),box("Search the zoo",130),box("Bird",160,text_input_type="search"),near])["fields"]
assert [(g["name"],g.get("suggests")) for g in got]==[("Animal",True),("Search the zoo",None),("Bird",None),("Town",None)],got
`));
test("a real menu is read here only when the plain reader leaves it out", () =>
  check(`
it=lambda t,s="": N("menu-item",t,extra="selectable "+s)
def menu(*items,**k): return N("combo-box","Floor",(100,200,90,20),[N("menu",children=items)],extra="has-popup expandable focusable",haspopup="menu",tag="select",**k)
def one(m):
    got=look([m])["fields"]
    return got and got[0]["selection"]
assert one(menu(it("Low","selected"),it("High")))==[]
assert one(menu(it("Loading…","selected")))=="Loading…"
assert one(menu(*[it("L%d"%i,"selected" if i==44 else "") for i in range(50)]))=="L44"
assert one(menu(N("panel","Cats",children=[it("Lion"),it("Lynx","selected")])))=="Lynx"
assert one(menu(it("","selected"),it("Red")))=="(blank)"
# Chrome marks no choice here, but gives its place.
pick=it("Pick one"); pick.flags.discard("enabled")
assert one(menu(pick,it("Red"),posinset="1",setsize="2"))=="Pick one"
assert one(menu(it("Low"),it("High"),posinset="2",setsize="2"))=="High"
m=menu(pick,it("Red"),posinset="1",setsize="2"); m.flags.add("expanded")
def ask(t): return look([m],dict(role="combobox",name="Floor",box=[100,200,90,20],option=t),on=m)["checks"][0]
assert ask("red")["hits"]==[dict(name="Red",off=False,focused=False,selected=False)] and ask("red")["names"]==["Red"]
assert ask("Pick one")["hits"][0]["off"] is True
`));
test("a hidden checkbox stands where its label is, and a hidden one without words stays out", () =>
  check(`
def tick(role,name,box=(0,0,1,1),extra="checkable",shown=False):
    n=N(role,name,box,extra=extra)
    if not shown: n.flags.discard("showing")
    return n
a=tick("toggle-button","Pump")
label=N("label","",(100,100,120,24),[a,N("section",box=(100,100,40,20))])
b=tick("check-box","Fan",(98,150,1,1),shown=True)
row=N("paragraph","",(100,150,300,24),[b,N("static","Fan",(110,150,40,20))])
c=tick("check-box","Trap",(300,300,80,20))
other=N("paragraph","",(100,300,300,24),[c,N("static","Something else",(110,300,40,20))])
got=look([label,row,other],dict(role="switch",name="Pump",box=[100,100,120,24]),dict(role="checkbox",name="Fan",box=[110,150,40,20]),dict(role="checkbox",name="Trap",box=[300,300,80,20]),on=label)["checks"]
assert got[0]["found"] and not got[0]["covered"],got
assert got[1]["found"] and got[1]["covered"],got
assert got[2]=={"found":False},got
`));
test("only the list at the field counts, and only exact choices in sight have a place", () =>
  check(`
item=lambda t,y: N("list-item",t,(100,y,90,20))
near=N("list-box",box=(100,122,90,40),children=[item("Large",122),item("Extra Large",142),item("Huge",162)])
far=N("list-box",box=(500,400,90,40),children=[item("Large",400)])
b=N("combo-box","Size Small",(100,100,90,20),text="Small",extra="has-popup expanded",haspopup="listbox",tag="button")
def ask(t,*c): return look([b,*c],dict(role="combobox",name="Size",box=[100,100,90,20],option=t),on=b)["checks"][0]
got=ask("large",far,near)
assert got["open"] and got["names"]==["Large","Extra Large","Huge"] and got["hits"][0]["box"]==[100,122,90,20],got
assert ask("Huge",near)["hits"][0]["box"] is None
assert ask("Large",far)["open"] is False
wait=N("list-box",box=(100,122,90,40),children=[item("Loading…",122)])
assert ask("Large",wait)["busy"] is True
`));
