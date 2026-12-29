"""Synthetic controls for a model-only accuracy and speed check."""
from PIL import Image,ImageDraw,ImageFont
import subprocess as sp,os,json
from pathlib import Path
assert os.environ.get('HOME')=='/sandbox' and not Path('/dev/input').exists()
family=sp.check_output(['fc-match','-f','%{file}','sans']).decode()
font=lambda size: ImageFont.truetype(family,size)
folder=Path('/tmp')
fixtures=[]
for i,(title,buttons,which,angle,dark) in enumerate([
   ('Audio settings',['Cancel','Apply','Save'],2,0,True),
   ('Appearance',['Reset','Preview','Cancel'],1,1,False),
   ('File manager',['Open','Back','New folder'],0,2,True),
   ('Preferences',['Back','Skip','Continue'],2,1,False),
   ('Downloads',['Retry','Cancel','Details'],0,0,True),
   ('Accessibility',['Restore','Close','Save'],1,2,False),
]):
   im=Image.new('RGB',(1728,1117),'#191e2c')
   g=ImageDraw.Draw(im)
   white='#f4f5fb'
   g.rectangle((0,0,1727,35),fill='#0e1423')
   g.text((40,16),'1     2     3     4     5',anchor='lm',font=font(15),fill=white)
   g.text((900,16),'Tuesday   14:00',anchor='mm',font=font(16),fill=white)
   g.rounded_rectangle((1264,100,1700,615),radius=15,fill='#10171e')
   g.text((1290,128),'Opensky Live',anchor='lm',fill=white,font=font(20))
   g.text((1290,215),'Checking the screen',anchor='lm',fill=white,font=font(13))
   g.rounded_rectangle((1560,550,1680,588),radius=8,fill='#51809d')
   g.text((1620,569),'Choose area',anchor='mm',fill=white,font=font(14))
   x,y,w,h=[(240,220,730,500),(496,310,660,494),(55,100,1024,786)][angle]
   bg='#202532' if dark else white
   color=white if dark else '#172339'
   g.rounded_rectangle((x,y,x+w,y+h),radius=16,fill=bg,outline='#596272',width=2)
   g.text((x+35,y+33),title,anchor='lm',fill=color,font=font(23))
   g.line((x+2,y+70,x+w-2,y+70),fill='#606c7b')
   g.text((x+34,y+125),'Settings for this computer',anchor='lm',fill=color,font=font(19))
   g.text((x+34,y+172),'Current profile',anchor='lm',fill=color,font=font(16))
   g.text((x+230,y+172),'Default',anchor='lm',fill=color,font=font(16))
   bw=106 if angle!=2 else 124
   for idx,t in enumerate(buttons):
       cx=x+w-90-(2-idx)*(bw+15)
       cy=y+h-51
       b=(cx-bw//2,cy-19,cx+bw//2,cy+19)
       g.rounded_rectangle(b,radius=7,fill=('#325995' if idx==2 else '#475269'))
       g.text((cx,cy),t,anchor='mm',font=font(16),fill=white)
       if which==idx:box=b
   im.save(folder/f'fixture{i}.png')
   fixtures.append(dict(path=str(folder/f'fixture{i}.png'),label=buttons[which],area=[x,y,w,h],box=box))
print(json.dumps(fixtures))
