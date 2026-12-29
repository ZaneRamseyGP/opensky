"use strict";
// How fields and calendars show a date, and how a new one is written there.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const f = require("../live/page-fields");
const now = new Date(2026, 11, 22);
const check = (code) => {
  const r = spawnSync("/usr/bin/python3", ["-I", "-B", "-c", "import sys,runpy\nd=runpy.run_path(sys.argv[1])\n" + code, path.join(__dirname, "../live/date-fields.py")], {
    env: { PATH: "/usr/bin", HOME: "/nonexistent" }, timeout: 4000, encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
};
test("a field tells how it writes a date, never which one", () =>
  check(`
w=d["written"]
for text,form in {"2026-05-01":"yyyy-MM-dd","17/05/2026":"dd/MM/yyyy","5/17/2026":"M/dd/yyyy","02/05/2026":"xx/xx/yyyy","1 May 2026":"d MMMM yyyy","1 Jun 2026":"d MMM yyyy",
  "3 June 2026, 07:15":"d MMMM yyyy, HH:mm","June 3, 2026":"MMMM d, yyyy","08:00":"HH:mm","9:30 pm":"h:mm ap","2026-05-03 07:15":"yyyy-MM-dd HH:mm",
  "hello":"","12":"","2026":"","1220":"","45:99":"","99/99/2026":"","Room 12:30b":"","3 Foo 2026":"","555-01-2026":"", "13:30 PM":""}.items():
    assert w(text)==form,(text,w(text))
`));
test("a new date is written the way the field writes it", () => {
  const fit = (form, value, ...texts) => f.fit({ role: "textbox", name: "Day", form, address: "0x1" }, value, texts, now);
  assert.deepEqual(fit("yyyy-MM-dd", "3 June 2027", "to 3 June 2027"), { value: "2027-06-03", as: "3 June 2027" });
  assert.deepEqual(fit("yyyy-MM-dd", "2027-06-03", "to 3 June 2027"), { value: "2027-06-03", as: "3 June 2027" });
  assert.deepEqual(fit("d MMMM yyyy, HH:mm", "2026-08-05 06:50", "5 August 2026 06:50").value, "5 August 2026, 06:50");
  assert.equal(fit("HH:mm", "9:30", "at 9:30").value, "09:30");
  assert.equal(fit("h:mm AP", "14:40", "at 14:40").value, "2:40 PM");
  assert.equal(fit("dd/MM/yyyy", "tomorrow", "tomorrow").value, "23/12/2026");
  // Its order can't be told, unless both readings are the same day.
  assert.match(fit("xx/xx/yyyy", "3 June 2027", "3 June 2027").bad, /day first or month first/);
  assert.equal(fit("xx/xx/yyyy", "6 June 2027", "6 June 2027").value, "06/06/2027");
  assert.equal(fit("xx/xx/yyyy", "03/06/2027", "to 03/06/2027").bad !== undefined, true);
  // Not a date at all, or not one that was given.
  assert.equal(fit("yyyy-MM-dd", "to be decided", "to be decided"), null);
  assert.match(fit("yyyy-MM-dd", "2027-06-04", "3 June 2027").bad, /refused/);
});
const month = String.raw`
def grid(first,count,x=100,y=100,w=30,h=20,before=0):
    cells=[(n,(x+i*w,y,w,h),False) for i,n in enumerate("Mon Tue Wed Thu Fri Sat Sun".split())]
    nums=[str(31-first+i+1) for i in range(first)]+[str(i+1) for i in range(count)]
    nums+=[str(i+1) for i in range(42-len(nums))]
    for i,n in enumerate(nums): cells.append((n,(x+i%7*w,y+h*(1+i//7),w,h),i==first+5))
    return cells
cal=d["calendar"]
`;
test("a calendar gives its month, its days and its arrows", () =>
  check(month + `
head=[("May",(160,70,40,20),False),("2026",(260,70,40,20),False)]
arrows=[(130,70,20,20),(205,70,20,20),(235,70,20,20),(305,70,20,20)]
c=cal(grid(4,31)+head,arrows)
assert c["shown"]==[2026,5] and c["day"]==6 and len(c["days"])==31
assert c["days"][0]==(100+4*30,120,30,20)
assert c["turn"]==[arrows[0],arrows[1]] and c["years"]==[arrows[2],arrows[3]],c
# One pair of arrows at the ends of the line. The month and year are buttons too.
two=[("May",(180,70,40,20),False),("2026",(220,70,40,20),False)]
ends=[(100,70,20,20),(290,70,20,20)]
c=cal(grid(4,31)+two,ends+[(180,70,40,20),(220,70,40,20)])
assert c["turn"]==ends and c["years"]==[],c
c=cal(grid(4,31)+[("May 2026",(180,70,80,20),False)],ends)
assert c["shown"]==[2026,5] and c["turn"]==ends
`));
test("anything in doubt is no calendar", () =>
  check(month + `
head=[("May",(160,70,40,20),False),("2026",(260,70,40,20),False)]
arrows=[(130,70,20,20),(305,70,20,20)]
assert cal(grid(4,31)+head,[]) is None
assert cal(grid(4,31)+head[:1],arrows) is None
assert cal(grid(4,31)+head+[("June",(400,70,40,20),False)],arrows) is None
assert cal([c for c in grid(4,31) if c[0]!="17"]+head,arrows) is None
assert cal([(str(i),(100+i%7*30,100+i//7*20,30,20),False) for i in range(1,43)]+head,arrows) is None
`));
const box = [100, 100, 200, 200];
const spot = (n) => [100 + n, 100, 5, 5];
const cal = (more) => ({ open: true, at: [2026, 5, 6], fold: false, shown: [2026, 5], turn: [spot(0), spot(10)], years: [], days: Array.from({ length: 31 }, (_, i) => spot(20 + i)), ...more });
test("a calendar with an odd shape is refused", () => {
  const fits = (b) => Array.isArray(b) && b[0] >= 100;
  const c = { role: "calendar", format: "date" };
  assert.ok(f.dated({ ...c, cal: cal() }, fits));
  assert.ok(f.dated({ ...c, cal: { open: false, at: [2026, 5, 6] } }, fits));
  for (const bad of [cal({ days: [] }), cal({ turn: [spot(0)] }), cal({ shown: [2026] }), cal({ at: ["x", 1, 1] }), cal({ years: [[0, 0, 1, 1], spot(1)] }), undefined])
    assert.equal(f.dated({ ...c, cal: bad }, fits), null);
  assert.equal(f.dated({ role: "calendar", format: "time", cal: cal() }, fits), null);
});

// ---- Turning one, in a made-up window ----
const { calendar } = require("../live/native-dates");
function desk(state, { stuck = false } = {}) {
  const h = { presses: [] };
  const item = { id: 1, role: "calendar", name: "Paint day", format: "date", box, cal: state };
  const kit = { hands: { still: async () => {}, own: async () => {} }, reader: { read: async () => ({ controls: [{ ...item, cal: { ...state } }], unnamed: [] }) } };
  h.run = (value) =>
    calendar({
      kit, target: {}, item, signal: new AbortController().signal, windows: async () => [],
      changed: () => { throw Error("changed"); },
      key: async (k, t, name) => { h.presses.push(name); state.open = false; },
      until: async (look) => { for (let i = 0; i < 3; i++) { const r = await look(); if (r) return r; } return null; },
      reach: async (k, t, i, s, { look }) => {
        await look();
        const n = i.aim[0] - 100;
        h.presses.push(n >= 20 ? n - 19 : n ? "next" : i.aim === box ? "open" : "back");
        if (i.aim === box) return (state.open = true);
        if (stuck) return;
        if (n >= 20) state.at = [...state.shown, n - 19];
        else {
          const m = state.shown[0] * 12 + state.shown[1] - 1 + (n ? 1 : -1);
          state.shown = [Math.floor(m / 12), (m % 12) + 1];
        }
      },
    }, value);
  return h;
}
test("a calendar is turned to the month and only that day is pressed", async () => {
  const h = desk(cal());
  assert.deepEqual(await h.run("9 July 2026"), { ok: true });
  assert.deepEqual(h.presses, ["next", "next", 9]);
  const back = desk(cal());
  assert.deepEqual(await back.run("30 April 2026"), { ok: true });
  assert.deepEqual(back.presses, ["back", 30]);
  assert.deepEqual(await desk(cal()).run("6 May 2026"), { ok: true, already: true });
});
test("a Qt date box gets its digits part by part, twice when the month was too short", async () => {
  const { parts } = require("../live/native-dates");
  for (const [rounds, form, focused, ok] of [[1, "dd/MM/yyyy", true, true], [2, "dd/MM/yyyy", true, true], [3, "dd/MM/yyyy", true, false], [1, "d MMMM yyyy", true, false], [1, "dd/MM/yyyy", false, false]]) {
    const sent = [];
    const kit = { hands: { still: async () => {}, own: async () => {} }, desktop: { check: async () => {}, exec: async (f, a, s, text) => sent.push(text) } };
    const r = await parts({
      kit, target: {}, item: { form }, signal: null, reach: async () => sent.push("click"),
      key: async (k, t, name) => sent.push(name),
      same: async (k, t, i, s, expect) => ({ focused, active: true, match: !!expect && sent.filter((x) => /^\d+$/.test(x)).length >= rounds }),
      until: async (look) => (await look()) || null,
    }, "31/03/2028");
    assert.equal(r.ok, ok);
    assert.deepEqual(sent, !focused ? ["click"] : form[1] !== "d" ? [] : Array(Math.min(2, rounds)).fill(["Home", "Up", "31032028"]).flat());
  }
});
test("one behind a button is opened and closed again", async () => {
  const h = desk(cal({ open: false, fold: true }));
  assert.deepEqual(await h.run("9 May 2026"), { ok: true });
  assert.deepEqual(h.presses.slice(1), [9, "Escape"]);
});
test("a calendar that doesn't turn, or doesn't take the day, is never called done", async () => {
  const h = desk(cal(), { stuck: true });
  assert.deepEqual(await h.run("9 July 2026"), { ok: false, why: "range" });
  assert.deepEqual(h.presses, ["next"]);
  assert.deepEqual(await desk(cal(), { stuck: true }).run("9 May 2026"), { ok: false, why: "value" });
});
