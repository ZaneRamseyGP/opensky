from pathlib import Path
import sys, time
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'live'))
from tracking import Tracker
import numpy as np
def scene(boxes):
    rgb=np.zeros((640,1280,3),np.uint8)
    for x,y in boxes:rgb[y:y+52,x:x+52]=(50,150,252)
    return rgb
t=Tracker()
assert t.start(scene([(56,70)]),(56,70,52,52))==(56,70,52,52)
assert t.update(scene([])) is None
assert t.update(scene([(100,60),(250,90)])) is None
start=time.monotonic()
for i in range(100):
    assert t.update(scene([(i,2*i)]))==(i,2*i,52,52)
print('Flat control, mean ms',(time.monotonic()-start)*10)
t=Tracker()
a=np.random.default_rng(372).integers(0,255,(70,120,3),dtype=np.uint8)
frame=scene([])
frame[40:110,80:200]=a
assert t.start(frame,(80,40,120,70))==(80,40,120,70)
frame.fill(0)
frame[200:270,468:588]=a
assert t.update(frame)==(468,200,120,70)
frame[40:110,80:200]=a
assert t.update(frame) is None
frame.fill(0)
assert t.update(frame) is None
print("Lost, moved and ambiguous controls passed")

# Scaling a tight selection can leave a thin blended border outside the
# solid-color component. At a screen edge the padding can change sides.
def padded(*origins):
    frame=np.full((128,176,3),(50,62,84),np.uint8)
    for x,y in origins:
        frame[y:y+37,x:x+36]=(74,143,229)
    return frame

for selection in [(48,52,38,38),(46,51,38,38)]:
    t=Tracker()
    assert t.start(padded((48,52)),selection)==selection
    for x in (0,140):
        for y in (0,91):
            assert t.update(padded((x,y)))==(min(x,138),min(y,90),38,38)
    assert t.update(padded((0,0),(140,91))) is None
    assert t.update(padded()) is None
    assert t.update(padded((48,92))) is None  # component itself clipped
    altered=padded((140,91))
    altered[97:122,146:170]=0  # same external contour but a different interior
    assert t.update(altered) is None
print("Flat controls at viewport edges passed")
