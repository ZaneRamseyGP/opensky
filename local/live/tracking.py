"""Read-only, user-initialized UI tracking. Never accepts input commands.

Flat controls use connected components. Textured ones use normalized
correlation, with a full-resolution verification of the proposed location.
A lost or ambiguous match has no location.
"""
import cv2
import numpy as np

cv2.setNumThreads(1)

class Tracker:
    def start(self, rgb, box):
        self.x, self.y, self.w, self.h = map(int,box)
        h,w=rgb.shape[:2]
        if self.w < 6 or self.h < 6 or self.x < 0 or self.y < 0 or self.x+self.w>w or self.y+self.h>h:
            raise ValueError('Choose a larger object inside the watched area.')
        self.shape=rgb.shape
        self.template=rgb[self.y:self.y+self.h,self.x:self.x+self.w].copy()
        self.scale=max(.08,min(1.,960/w,720/h))
        # Small targets need enough pixels to disambiguate adjacent controls.
        self.scale=min(1.,max(self.scale,18/min(self.w,self.h)))
        sw,sh=max(1,round(w*self.scale)),max(1,round(h*self.scale))
        self.ssize=(sw,sh)
        self.sx=sw/w
        self.sy=sh/h
        self.small=cv2.resize(self.template,(min(sw,max(1,round(self.w*self.sx))),min(sh,max(1,round(self.h*self.sy)))),interpolation=cv2.INTER_AREA)
        self.textured=bool(self.small.std((0,1)).max()>9.)
        self.color=None
        self.delta=(0,0)
        # A tight selection or one including a little padding can both work.
        sample=self.template[self.h//3:self.h*2//3,self.w//3:self.w*2//3]
        if sample.size and sample.std((0,1)).max()<5:
            c=tuple(map(int,sample[sample.shape[0]//2,sample.shape[1]//2]))
            self.lo=tuple(max(0,v-10) for v in c)
            self.hi=tuple(min(255,v+10) for v in c)
            boxes=self.components(rgb)
            if len(boxes)==1:
                x,y,bw,bh,area=boxes[0]
                if (x<=self.x+self.w//2<x+bw and y<=self.y+self.h//2<y+bh
                        and .55*self.w<=bw<=2*self.w and .55*self.h<=bh<=2*self.h):
                    self.color=c
                    self.delta=(self.x-x,self.y-y)
                    self.spec=(bw,bh,area)
        if self.color is None and not self.textured:
            raise ValueError('Select a single distinct control, including its edges.')
        return self.update(rgb)

    def components(self,rgb):
        mask=cv2.inRange(rgb,self.lo,self.hi)
        found=[]
        for contour in cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
            x,y,w,h=cv2.boundingRect(contour)
            if min(w,h)<5:continue
            area=cv2.contourArea(contour)
            if area<.4*w*h:continue
            found.append((x,y,w,h,area))
            if len(found)>100:return []
        return found

    def verify(self,rgb,x,y):
        if not (0<=x<=self.shape[1]-self.w and 0<=y<=self.shape[0]-self.h):return None
        now=rgb[y:y+self.h,x:x+self.w]
        if cv2.absdiff(now,self.template).mean()>19:return None
        return (int(x),int(y),self.w,self.h)

    def update(self,rgb):
        if rgb.shape!=self.shape:return None
        if self.color is not None:
            candidates=[b for b in self.components(rgb) if all(abs(q/p-1)<.13 for q,p in zip(b[2:],self.spec))]
            if len(candidates)!=1:return None
            x,y,bw,bh,area=candidates[0]
            x,y=x+self.delta[0],y+self.delta[1]
            # Resampling can shift a tight selection's blended edge pixels.
            # Only reposition this padding for an unchanged component, never
            # crop a template or relax verification for a clipped control.
            if (bw,bh,area)==self.spec and 0<=self.w-bw<=2 and 0<=self.h-bh<=2:
                left=min(max(0,x),self.shape[1]-self.w)
                top=min(max(0,y),self.shape[0]-self.h)
                if max(abs(x-left),abs(y-top))<=2:
                    x,y=left,top
            return self.verify(rgb,x,y)
        image=cv2.resize(rgb,self.ssize,interpolation=cv2.INTER_AREA)
        scores=cv2.matchTemplate(image,self.small,cv2.TM_CCOEFF_NORMED)
        _,best,_,(px,py)=cv2.minMaxLoc(scores)
        if best<.70:return None
        dh,dw=self.small.shape[:2]
        scores[max(0,py-dh//2):py+dh//2+1,max(0,px-dw//2):px+dw//2+1]=-1
        if scores.max()>best-.085:return None
        # Refine only a few pixels near the candidate at native resolution.
        margin=int(np.ceil(2/min(self.sx,self.sy)))
        x,y=round(px/self.sx),round(py/self.sy)
        x0,y0=max(0,x-margin),max(0,y-margin)
        roi=rgb[y0:y+self.h+margin,x0:x+self.w+margin]
        if roi.shape[0]<self.h or roi.shape[1]<self.w:return None
        fine=cv2.matchTemplate(roi,self.template,cv2.TM_CCOEFF_NORMED)
        _,peak,_,(dx,dy)=cv2.minMaxLoc(fine)
        if peak<.85:return None
        return self.verify(rgb,x0+dx,y0+dy)
