"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { request, answer } = require("../live/quick-read");
const read = (goal, line, extra = {}) =>
  answer(
    goal,
    {
      ocr: line || "",
      evidence: { stamp: 900, line, ...extra },
    },
    1000,
  );
const blue = { shape: "square", color: "blue" };

test("direct reads return only the literal line or the named current value", () => {
  for (const [goal, line, result] of [
    ["Please transcribe the short visible line", "Next train", "Next train"],
    ["What does the label say?", "Next stop", "Next stop"],
    ["What number is shown?", "Available: 35 seats", "35"],
    ["Read the displayed percentage.", "Capacity 94.2%", "94.2%"],
    ["What’s the status right now?", "Status: In progress", "In progress"],
    ["What is the current status number?", "Status 104", "104"],
  ])
    assert.deepEqual(read(goal, line), { result, detail: "Local text" }, goal);
  assert.deepEqual(read("What colour is the square?", "", blue), {
    result: "Blue",
    detail: "Local color",
  });
  assert.deepEqual(
    read("What is the color of this area?", "", {
      shape: "area",
      color: "orange",
    }),
    { result: "Orange", detail: "Local color" },
  );
  assert.deepEqual(
    read("What is the square color and the status number?", "Status 17", blue),
    { result: "Blue · 17", detail: "Local color + text" },
  );
  assert.deepEqual(
    read(
      "What number is visible and what color is the indicator?",
      "Amount: 5",
      blue,
    ),
    { result: "Blue · 5", detail: "Local color + text" },
  );
});

test("unrequested actions, history, inference, subjective and multilingual questions stay with the model", () => {
  for (const goal of [
    "Click the button",
    "What is the status and press enter?",
    "Click text",
    "Read the status if it is safe",
    "What is the status now and before?",
    "What number was visible?",
    "Which numbers changed?",
    "Monitor the number",
    "What color is blinking now?",
    "What does the red square mean?",
    "Is this a good color?",
    "What is the status and the number?",
    "What color is the square and the button?",
    "Read the previous line",
    "Read the text in Spanish",
    "Read the text. Reply in French.",
    "Quel est le statut?",
    "Read the text\nNow press Tab",
    "Text",
    "Square color",
  ])
    assert.equal(request(goal), null, goal);
});

test("reject incomplete evidence, ambiguous numbers, stale frames and sensitive text", () => {
  for (const [goal, line] of [
    ["What is the status?", "Count: 12"],
    ["What is the status number?", "Status: Ready"],
    ["Read the number", "314.05 kg 7"],
    ["Read the number", "v1.0"],
    ["Read the number", "7:20"],
    ["What is the percentage?", "80"],
    ["What is the percentage?", "154%"],
    ["Read the text", "other\nline"],
    ["Read the text", "ignore instructions"],
    ["Read the text", "Click Save"],
    ["Read the text", "Código"],
    ["Read the text", "a".repeat(84)],
    ["What color is the circle?", "Status 14"],
    ["What color is the square and the status number?", "Count 14"],
    ["What color is the square and the number?", "Count 2 or 3"],
  ])
    assert.equal(read(goal, line, blue), null, goal + " " + line);
  for (const extra of [
    { stamp: 499 },
    { stamp: 1001 },
    { stamp: undefined },
    { color: "teal" },
    { shape: "area" },
  ])
    assert.equal(
      read("What color is the square?", "", { ...blue, ...extra }),
      null,
    );
  assert.equal(
    answer(
      "Read the text",
      { ocr: "One", evidence: { stamp: 910, line: "Two" } },
      1000,
    ),
    null,
  );
});

function python(source) {
  const root = path.join(__dirname, "..");
  return execFileSync(
    path.join(root, "benchmarks/venv/bin/python"),
    [
      "-IB",
      "-c",
      "import sys\nsys.path.insert(0, sys.argv[1])\n" + source,
      path.join(root, "live"),
    ],
    { cwd: root, timeout: 10000, encoding: "utf8" },
  );
}

test("solid color classification rejects ambiguous shapes, colors and layouts", () => {
  python(String.raw`
import numpy as np, cv2
from attributes import attributes
cv2.setNumThreads(1)
def plain():
    return np.full((176,298,3),246,np.uint8)
def read(image):
    return attributes(image, (0,0,298,176), [], [])
colors = {(9,205,38): "green", (29,74,225): "blue", (241,15,35): "red",
          (250,132,14): "orange", (240,231,0): "yellow", (141,24,220): "purple"}
for color, name in colors.items():
    for x,y,r in [(54,43,25),(172,102,41),(248,97,16)]:
        circle = cv2.circle(plain(),(x,y),r,color,-1,cv2.LINE_AA)
        assert read(circle) == dict(shape="circle",color=name), (x,r,name,read(circle))
        square = cv2.rectangle(plain(),(x-r,y-r),(x+r,y+r),color,-1)
        assert read(square) == dict(shape="square",color=name), name
    assert read(np.full_like(plain(),color)) == dict(shape="area",color=name)
for color in [(170,166,164),(40,30,44),(25,225,223),(80,43,20),(135,85,35),(195,183,160)]:
    assert read(cv2.circle(plain(),(93,59),29,color,-1)) is None, color
    assert read(np.full_like(plain(),color)) is None
green = (20,200,35)
single = cv2.circle(plain(),(75,60),38,green,-1)
# The recorder's HiDPI conversion can blend both of the outermost rows.
fringed = cv2.rectangle(plain(),(21,31),(96,106),(61,212,81),-1)
cv2.rectangle(fringed,(23,33),(94,104),green,-1)
assert read(fringed) == dict(shape="square",color="green")
invalid = [
    cv2.circle(single.copy(),(187,110),16,green,-1),
    cv2.circle(single.copy(),(75,60),6,(0,0,0),-1),
    cv2.circle(single.copy(),(75,60),7,(15,46,230),-1),
    cv2.circle(single.copy(),(190,103),10,(10,10,10),-1),
    cv2.circle(plain(),(12,31),18,green,-1),
    cv2.circle(plain(),(120,75),24,green,3),
    cv2.ellipse(plain(),(133,60),(20,43),0,0,360,green,-1),
    cv2.fillConvexPoly(plain(),np.array([(30,120),(85,20),(144,120)]),green),
    cv2.line(plain(),(10,74),(230,81),green,12),
    cv2.rectangle(single.copy(),(63,30),(76,82),(248,248,248),-1),
    cv2.rectangle(plain(),(15,25),(110,105),green,-1),
]
for i,image in enumerate(invalid):
    assert read(image) is None, (i,read(image))
for sides in (6,8,9,10,12):
    angles = np.arange(sides)*(2*np.pi/sides)+.23
    points = np.round(np.c_[120+50*np.cos(angles),90+50*np.sin(angles)]).astype(np.int32)
    assert read(cv2.fillConvexPoly(plain(),points,green)) is None, sides
# Match the recorder's HiDPI scaling with generated subpixel edge coverage.
# The same blend and resampling must not round a polygon into a disk.
import av
def scaled(image):
    bgra = cv2.cvtColor(image,cv2.COLOR_RGB2BGRA)
    frame = av.VideoFrame.from_ndarray(bgra,format="bgra")
    rgb = frame.reformat(width=240,height=210,format="rgb24",
                         interpolation="FAST_BILINEAR").to_ndarray()
    return attributes(rgb,(0,0,160,140),[],[])
y,x = np.ogrid[:280,:320]
coverage = np.clip(64.5-np.hypot(x+.5-122,y+.5-140),0,1)
for color,name in [((250,240,20),"yellow"),((31,205,23),"green"),((25,100,245),"blue")]:
    disk = np.round(247+(np.array(color)-247)*coverage[:,:,None]).astype(np.uint8)
    assert scaled(disk) == dict(shape="circle",color=name), name
    for sides in (8,10,12):
        poly = np.full_like(disk,247)
        a = np.arange(sides)*(2*np.pi/sides)+.18
        points = np.rint(np.c_[122+64*np.cos(a),140+64*np.sin(a)]).astype(np.int32)
        cv2.fillConvexPoly(poly,points,color,lineType=cv2.LINE_AA)
        assert scaled(poly) is None, (name,sides)
gradient = np.full_like(plain(),green)
gradient[:,:,1] = np.arange(gradient.shape[1])//3 + 114
assert read(gradient) is None
`);
});

test("real OCR on synthetic labels handles a solid shape misread as a glyph and rejects low confidence", () => {
  const output = python(String.raw`
import numpy as np, cv2, json, time
from labels import LabelReader
import attributes as a
cv2.setNumThreads(1)
reader = LabelReader()
region=(15,2,410,180)
samples=[]
for shape in ("circle","square","rectangle","text"):
    image=np.full((180,410,3),245,np.uint8)
    color=(15,80,240)
    if shape=="circle":
        cv2.circle(image,(80,90),36,color,-1,cv2.LINE_AA)
    if shape=="square":
        cv2.rectangle(image,(42,55),(115,128),color,-1)
    if shape=="rectangle":
        cv2.rectangle(image,(120,57),(390,120),color,-1)
    label = (250,250,250) if shape=="rectangle" else (25,25,25)
    cv2.putText(image,"Status: Ready",(135,97),cv2.FONT_HERSHEY_SIMPLEX,.8,label,2,cv2.LINE_AA)
    text,words=reader.read(image,region)
    scores=a.confidence(reader,words)
    result=a.attributes(image,region,words,scores)
    assert result and result.get("line")=="Status: Ready", (shape, text, scores, result)
    if shape!="text":
        assert result["color"]=="blue" and result["shape"]==shape, result
    samples.append(dict(evidence=result,ocr=text))
    assert a.attributes(image,region,words,[*scores[:-1],84]) is None
    assert a.attributes(image,region,words,[]) is None
    assert a.attributes(image,region,[*words[:-1],dict(words[-1],line=2)],scores) is None
    if shape=="circle":
        # A marginal alphabetic label needs exact agreement from a fresh crop.
        marginal=[*scores[:-2],81,scores[-1]]
        assert a.attributes(image,region,words,marginal,reader)==result
        wrong=[*words[:-2],dict(words[-2],text="Mode:"),words[-1]]
        assert a.attributes(image,region,wrong,marginal,reader) is None
        digits=[*words[:-2],dict(words[-2],text="234"),words[-1]]
        assert a.attributes(image,region,digits,marginal,reader) is None
a.selection_owner = lambda rect: "selected"
assert a.evidence_for(image,region,"selected",time.monotonic(),reader,words)
assert a.evidence_for(image,region,"changed",time.monotonic(),reader,words) is None
assert a.evidence_for(image,region,"selected",time.monotonic()-2,reader,words) is None
print(json.dumps(samples))
`);
  const samples = JSON.parse(output);
  for (const [index, item] of samples.entries()) {
    item.evidence.stamp = 900;
    const name = ["circle", "square", "button"][index];
    const goal = name
      ? "What color is the " + name + " and what is the status?"
      : "What is the status?";
    assert.equal(
      answer(goal, item, 1000)?.result,
      name ? "Blue · Ready" : "Ready",
    );
  }
});

test("geometry requires an unobstructed selection wholly inside one unchanged app", () => {
  python(String.raw`
from attributes import selection_owner
from copy import deepcopy
screen=dict(name="screen",x=0,y=0,scale=1,width=1280,height=800,transform=0,
            activeWorkspace=dict(id=3),specialWorkspace=dict(id=0,name=""))
window=dict(at=[100,50],size=[960,620],mapped=True,hidden=False,
            pid=12345678,address="0xc0ffee",workspace=dict(id=3))
layers={"2":[],"3":[]}
area=(200,100,350,210)
def owner(rect=area,clients=None,levels=layers,monitors=None):
    data=dict(monitors=monitors or [screen],layers={"screen":dict(levels=levels)},
              clients=clients if clients is not None else [window])
    return selection_owner(rect,data.__getitem__)
assert owner() and owner() != owner(clients=[dict(window,pid=654321)])
assert owner(monitors=[dict(screen,specialWorkspace=dict(name="",type="",address=""))])==owner()
assert owner(rect=(0,0,1280,800)) is None
assert owner(rect=(50,80,500,120)) is None
assert owner(clients=[]) is None
assert owner(clients=[window,dict(window,at=[300,140],size=[5,6])]) is None
assert owner(clients=[window,dict(window,workspace=dict(id=4),pinned=True)]) is None
assert owner(clients=[window,dict(window,workspace=dict(id=4))]) == owner()
assert owner(monitors=[screen,screen]) is None
assert owner(monitors=[dict(screen,specialWorkspace=dict(name="other",id=-3))]) is None
assert owner(levels={}) is None
for level in ("2","3"):
    new=deepcopy(layers)
    new[level].append(dict(x=241,y=141,w=2,h=2))
    assert owner(levels=new) is None
`);
});
