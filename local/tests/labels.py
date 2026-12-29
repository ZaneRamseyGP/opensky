"""Run benchmarks/venv/bin/python -B tests/labels.py from opensky-local."""
from pathlib import Path
import statistics
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'live'))
from labels import LabelReader, match_label
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sans = "/usr/share/fonts/liberation/LiberationSans-Regular.ttf"
mono = "/usr/share/fonts/TTF/JetBrainsMonoNerdFont-Regular.ttf"
reader = LabelReader()


def settings(scale, dark):
    bg, fg = ("#12161c", "#eef2f8") if dark else ("#fafbfd", "#151920")
    img = Image.new("RGB", (round(620*scale), round(320*scale)), bg)
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(sans, round(18*scale))
    def put(x, y, text, color=fg):
        draw.text((round(x*scale), round(y*scale)), text, fill=color, font=font)
    put(24,20,"Audio Settings")
    put(24,75,"Microphone")
    put(24,124,"Speaker")
    put(425,75,"Default")
    put(425,124,"Default")
    put(24,180,"Volume: 75%")
    put(240,249,"Cancel")
    draw.rounded_rectangle(tuple(round(c*scale) for c in (387,239,570,285)),radius=round(6*scale),fill="#1761bc")
    put(420,249,"Save changes","white")
    return np.asarray(img)


def check_settings():
    for scale in [1, 1.5, 2]:
        for dark in [False, True]:
            image = settings(scale, dark)
            text, words = reader.read(image, (-340,80,620,320))
            print(scale, dark, repr(text), flush=True)
            for label, x, y in [("Audio Settings",24,20),("Microphone",24,75),
                                ("Speaker",24,124),("Cancel",240,249),
                                ("Save changes",420,249),("Volume: 75%",24,180)]:
                box = match_label(words, label)
                assert box and abs(box[0]+340-x)<6 and abs(box[1]-80-y)<12, (label,box,words)
            assert len([w for w in words if w["text"]=="Default"])==2
            for label in ["Default", "Save change", "SAVE", "Volume", "75", "Save\nchanges", "", "Speaker Default"]:
                assert match_label(words,label) is None, label


def check_toolbar():
    for s in (1,1.5,2):
        image = Image.new('RGB',(int(460*s),int(62*s)),'white')
        draw = ImageDraw.Draw(image)
        labels = [(10,'Cancel'),(165,'Save'),(320,'Apply')]
        for x,token in labels:
            draw.rounded_rectangle(tuple(int(k*s) for k in (x,8,x+127,53)),7,fill='#145dc1')
            draw.text((int((x+26)*s),int(19*s)),token,fill='white',
                      font=ImageFont.truetype(sans,int(18*s)))
        text,words = reader.read(np.asarray(image),(0,0,460,62))
        print("toolbar",s,repr(text))
        for x,token in labels:
            box = match_label(words,token)
            assert box and x < box[0] < x+127
        assert match_label(words,"Save Apply") is None


def check_terminal():
    latencies=[]
    for i in range(16):
        img=Image.new("RGB",(640,64),"#161b26")
        line=f"Status: Passed {20+i}"
        ImageDraw.Draw(img).text((24,11),line,font=ImageFont.truetype(mono,32),fill="white")
        rgb=np.asarray(img)
        start=time.monotonic_ns()
        text,words=reader.read(rgb)
        latencies.append((time.monotonic_ns()-start)/1e6)
        assert text==line, text
        assert match_label(words,"Status:") and match_label(words,line)
        assert match_label(words,"Status") is None
    print("median terminal ms",round(statistics.median(latencies),2))
    assert reader.read(np.zeros((64,640,3),np.uint8))==("",[])


try:
    check_terminal()
    check_settings()
    check_toolbar()
finally:
    reader.close()
