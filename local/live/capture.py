"""Selected-area live OCR or short memory-only H.264 clips on Hyprland / Sway."""
import argparse
import base64
from collections import deque
from dimensions import text_size
import ctypes as C
import io
import json
import math
import os
import re
import signal
import subprocess as sp
import sys
import threading
import time

os.environ.update(OMP_THREAD_LIMIT='1', OPENBLAS_NUM_THREADS='1')
clock = time.monotonic
recorder = None
changed = threading.Event()
# One producer, one consumer. Keep direction and generation together, including
# while the capture loop is busy with an earlier OCR pass.
requests = deque(maxlen=1)
queue = deque(maxlen=8)
stopping = threading.Event()


def send(kind, **fields):
    print(json.dumps(dict(type=kind, **fields), separators=(',', ':')), flush=True)


def stop(*_):
    stopping.set()
    # A damage-driven recorder may be waiting indefinitely in Wayland.
    if recorder is not None and recorder.poll() is None:
        recorder.kill()
        recorder.wait(timeout=1)
    os._exit(0)


def controls():
    direction = None
    for line in sys.stdin.buffer:
        match = re.fullmatch(rb'(current|latest|timeline|refresh)(?: ([0-9]{1,16}))?', line.strip())
        if not match:
            continue
        command, generation = match.groups()
        if command != b'refresh':
            direction = command
        requests.append((direction, int(generation or 0)))
        changed.set()
    stop()


def parse_rect(region):
    match = re.fullmatch(r'(-?[0-9]{1,6}),(-?[0-9]{1,6}) ([1-9][0-9]{0,4})x([1-9][0-9]{0,4})', region)
    if not match:
        raise ValueError('Select a rectangular screen region.')
    x, y, w, h = map(int, match.groups())
    if min(w, h) < 4 or max(w, h) > 16384:
        raise ValueError('Select a region at least 4 pixels on each side.')
    return x, y, w, h


def geometry(region, desktop=False):
    x, y, w, h = parse_rect(region)
    # wf-recorder may otherwise fall back to an entire output.
    if os.getenv('SWAYSOCK'):
        rows = json.loads(sp.check_output(['/usr/bin/swaymsg', '-r', '-t', 'get_outputs'], timeout=2))
        boxes = [row['rect'] for row in rows if row['active']]
    elif os.getenv('HYPRLAND_INSTANCE_SIGNATURE'):
        rows = json.loads(sp.check_output(['/usr/bin/hyprctl', '-j', 'monitors'], timeout=2))
        boxes = []
        for row in rows:
            if row.get('disabled'):
                continue
            width, height = row['width'], row['height']
            if row.get('transform', 0) % 2:
                width, height = height, width
            boxes.append(dict(x=row['x'], y=row['y'], width=round(width/row['scale']),
                              height=round(height/row['scale'])))
    else:
        raise ValueError('Unable to verify this display. Use Hyprland or Sway.')
    if desktop and (len(boxes) != 1 or boxes[0] != dict(x=x, y=y, width=w, height=h)):
        raise ValueError('Display changed. Choose the display again.')
    if not any(b['x'] <= x and b['y'] <= y and x+w <= b['x']+b['width']
               and y+h <= b['y']+b['height'] for b in boxes):
        raise ValueError('Keep the selected region entirely inside one display.')
    return x, y, w, h


def filters(region, w, h, overlays):
    # The controller supplies only the rectangular areas occupied by Opensky
    # and the panel edge. Remove them before comparing or analyzing frames.
    result = [f'scale={w}:{h}:flags=fast_bilinear']
    if overlays is not None:
        _, _, lw, lh = parse_rect(region)
        boxes = json.loads(overlays)
        if not isinstance(boxes, list) or not 1 <= len(boxes) <= 12:
            raise ValueError('Cannot verify display overlays.')
        for box in boxes:
            if not isinstance(box, list) or len(box) != 4 or not all(type(v) is int for v in box):
                raise ValueError('Invalid display overlay.')
            left, top, right, bottom = box
            if not (0 <= left < right <= lw and 0 <= top < bottom <= lh):
                raise ValueError('Display overlay is outside this monitor.')
            x, y = left*w//lw, top*h//lh
            width, height = math.ceil(right*w/lw)-x, math.ceil(bottom*h/lh)-y
            result.append(f'drawbox=x={x}:y={y}:w={width}:h={height}:color=0x151a20:t=fill')
    return ','.join(result)


def start(region, w, h, overlays):
    global recorder
    parent = os.getpid()
    prctl = C.CDLL(None).prctl

    def tie_to_parent():
        if prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != parent:
            os._exit(1)

    # Launch before creating threads. Keep stderr and stdout away from the
    # binary stream. FFmpeg scales the actual physical buffer to a known size.
    chain = filters(region, w, h, overlays)
    r, wfd = os.pipe()
    binary = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'recorder', 'wf-recorder')
    args = [binary, '--no-dmabuf', '-g', region,
            '-F', chain, '-c', 'rawvideo',
            '-m', 'rawvideo', '-x', 'rgb24', '-f', f'pipe:{wfd}']
    try:
        recorder = sp.Popen(args, stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.PIPE,
                            pass_fds=(wfd,), preexec_fn=tie_to_parent)
    finally:
        os.close(wfd)
    threading.Thread(target=controls, daemon=True).start()
    return os.fdopen(r, 'rb')


def ingest(reader, region, w, h):
    try:
        for line in recorder.stderr:
            if line.startswith(b'selected region '):
                if line.strip() != ('selected region ' + region).encode():
                    break
                # Keep draining codec diagnostics without copying them to the app.
                threading.Thread(target=lambda: deque(recorder.stderr, maxlen=0), daemon=True).start()
                size = 3*w*h
                prev = None
                while True:
                    raw = reader.read(size)
                    if len(raw) != size:
                        break
                    if raw != prev:
                        queue.append((clock(), raw))
                        changed.set()
                        prev = raw
                break
    finally:
        if not stopping.is_set():
            queue.append(None)
            changed.set()


def encode(samples, w, h, now, ocr_text, generation=0, evidence=None):
    out = io.BytesIO()
    with av.open(out, 'w', format='mp4') as mp4:
        track = mp4.add_stream('libx264', rate=2)
        track.cctx.width, track.cctx.height = w, h
        track.cctx.pix_fmt = 'yuv420p'
        track.cctx.options = dict(preset='ultrafast', tune='zerolatency', crf='16', threads='1')
        for _, image in samples:
            frame = av.VideoFrame.from_ndarray(image, format='rgb24')
            for packet in track.encode(frame):
                mp4.mux(packet)
        for packet in track.encode():
            mp4.mux(packet)
    send('video', generation=generation, data=base64.b64encode(out.getvalue()).decode('ascii'),
         ocr=ocr_text[:1500], mime='video/mp4', frames=len(samples), width=w, height=h,
         evidence=None if queue or requests else evidence,
         fps=2, duration_ms=500*len(samples), elapsed_ms=round((now-samples[0][0])*1000),
         sample_times_ms=[round(t*1000) for t,_ in samples])


class Tracking:
    def __init__(self, region, target, w, h):
        from tracking import Tracker
        self.tracker = Tracker()
        self.x, self.y, lw, lh = region
        self.sx, self.sy = w/lw, h/lh
        tx, ty, tw, th = target
        left, top = round((tx-self.x)*self.sx), round((ty-self.y)*self.sy)
        width = round((tx+tw-self.x)*self.sx)-left
        height = round((ty+th-self.y)*self.sy)-top
        if min(width,height)<2:
            raise ValueError('Select a larger tracking target.')
        self.box = (left,top,width,height)
        self.first = True
        self.last = None
        self.target = target

    def update(self, image):
        if self.first:
            found = self.tracker.start(image, self.box)
            logical = self.target if found is not None else None
        else:
            box = self.tracker.update(image)
            logical = None
            if box is not None:
                x,y,w,h = map(float,box)
                left, top = round(x/self.sx), round(y/self.sy)
                logical = (self.x+left, self.y+top,
                           round((x+w)/self.sx)-left, round((y+h)/self.sy)-top)
        if self.first or logical != self.last:
            send('track', box=logical, initial=self.first)
        self.first = False
        self.last = logical


def foreground_image(reference, rect):
    """Use visible pixels inside the most recently focused app for OCR.

    The video still covers the display. Avoid making a desktop wallpaper or
    adjacent window part of the current application's text reading.
    """
    def query(key):
        return json.loads(sp.check_output(
            ['/usr/bin/hyprctl', '-j', key], timeout=.4, stderr=sp.DEVNULL))

    try:
        active = query('activeworkspace')['id']
        candidates = [c for c in query('clients')
                      if c.get('mapped') and not c.get('hidden')
                      and c['pid'] != os.getppid() and c['workspace']['id'] == active
                      and c.get('focusHistoryID', -1) >= 0]
        if not candidates:
            return None
        window = min(candidates, key=lambda c: c['focusHistoryID'])
        left, top = window['at']
        width, height = window['size']
        x, y, rw, rh = rect
        h, w = reference.shape[:2]
        l = max(0, math.ceil((left-x)*w/rw))
        t = max(0, math.ceil((top-y)*h/rh))
        r = min(w, (left+width-x)*w//rw)
        b = min(h, (top+height-y)*h//rh)
        if r-l >= 24 and b-t >= 12:
            bounds=(max(x,left),max(y,top),min(x+rw,left+width)-max(x,left),
                    min(y+rh,top+height)-max(y,top))
            identity=[window['pid'], window['address'], active, left, top, width, height]
            return reference[t:b,l:r], bounds, identity
    except (OSError, ValueError, KeyError, TypeError, sp.SubprocessError):
        pass
    return None


def samples(history, now, direction):
    # Preserve the history for a later comparison even while looking only at
    # the newest state. A damaged frame persists until the next visual change.
    while len(history) > 1 and history[1][0] <= now - .5:
        history.popleft()
    seq = list(history)
    if direction == b'latest':
        seq = [seq[-1]]
    elif direction == b'current':
        seq = [p for p in seq if p[0] >= now - .10] or [seq[-1]]
    seq[0] = (max(seq[0][0], now - .5), seq[0][1])
    if len(seq) > 4:
        seq = [seq[round(i * (len(seq) - 1) / 3)] for i in range(4)]
    if len(seq) == 1:
        seq = [(now, seq[-1][1])] * 2
    elif len(seq) == 2:
        seq = [seq[0], seq[0], seq[1], (now, seq[1][1])]
    elif len(seq) == 3:
        seq.append((now, seq[-1][1]))
    return seq


def process(mode, w, h, tracking, rect, desktop=False, direction=b'timeline', selected=None):
    ocr = None
    if mode in ('text','guide'):
        from labels import LabelReader
        ocr = LabelReader()
    if mode=='guide':
        # Keep readable glyphs in a higher-resolution reference. Only encode
        # the smaller visual view for inference. The reference never leaves RAM.
        factor=min(1,(448 if desktop else 320)/max(w,h))
        vw,vh=(max(4,2*round(d*factor/2)) for d in (w,h))
        reference=None
    last_words = None
    last_text = None
    last_owner = None
    generation = last_reading = 0
    history = deque(maxlen=48)
    next_clip = 0
    ready = dirty = False
    deadline = clock()+8
    while True:
        timeout = max(0, deadline-clock()) if not ready else None
        if dirty:
            timeout = max(0, next_clip-clock())
        changed.wait(timeout)
        changed.clear()
        if not ready and not queue:
            if clock() >= deadline:
                raise RuntimeError('No frames arrived. Select an area on one display.')
            continue
        while queue:
            item = queue.popleft()
            if item is None:
                raise RuntimeError('The selected display stream stopped. Select the area again.')
            t, raw = item
            if not ready:
                ready = True
                send('ready', width=w, height=h)
            image = np.frombuffer(raw, np.uint8).reshape(h, w, 3)
            if tracking:
                tracking.update(image)
            elif mode == 'text':
                text, words = ocr.read(image,rect)
                if text != last_text or words != last_words:
                    send('text', text=text, words=words)
                    last_text, last_words = text, words
                if len(queue) > 4:
                    while len(queue) > 2:
                        queue.popleft()
                if requests:
                    break
            else:
                reference=image
                history.append((t,cv2.resize(image,(vw,vh),interpolation=cv2.INTER_AREA)))
                dirty = True
                if not next_clip:
                    next_clip = t if direction == b'latest' else t + .12
                if clock() >= next_clip and not queue:
                    break
        if requests:
            requested, generation = requests.popleft()
            if tracking:
                send('track',box=tracking.last,initial=False)
            elif mode == 'text':
                send('text', text=last_text or '', words=last_words or [])
                if queue:
                    changed.set()
            else:
                direction = requested or direction
                # A new view may have been painted just before the user spoke,
                # while its damage is still in the recorder. Give an unchanged
                # selection two display ticks before reusing its last image.
                settle = selected and direction == b'latest' and not dirty
                dirty = True
                next_clip = clock() + .034 if settle else 0
        if dirty and clock() >= next_clip:
            now = clock()
            seq = samples(history, now, direction)
            owner = None
            if desktop:
                focus = foreground_image(reference, rect)
                if focus is None:
                    ocr_text,words='',[]
                else:
                    crop,bounds,owner = focus
                    ocr_text,words = ocr.read(crop,bounds)
            else:
                ocr_text,words=ocr.read(reference,rect)
            # A new direction arrived during OCR. Its event is pending; don't
            # spend time encoding the superseded clip.
            if requests:
                continue
            if (generation != last_reading or ocr_text != last_text or
                    words != last_words or owner != last_owner):
                send('reading', text=ocr_text[:1500], words=words, owner=owner, generation=generation)
                last_text,last_words,last_owner=ocr_text,words,owner
                last_reading = generation
            evidence = None
            if (selected and not desktop and direction == b'latest' and
                    not queue and not requests):
                from attributes import evidence_for
                evidence = evidence_for(reference, rect, selected, history[-1][0], ocr, words)
            if requests:
                continue
            encode(seq, vw, vh, now, ocr_text, generation, evidence)
            dirty = False
            next_clip = now + (.5 if direction == b'timeline' else .30)
            if queue:
                changed.set()


def main():
    global np, cv2, av
    p = argparse.ArgumentParser()
    p.add_argument('--region', required=True)
    p.add_argument('--target')
    sampling = p.add_mutually_exclusive_group()
    sampling.add_argument('--current', action='store_true')
    sampling.add_argument('--latest', action='store_true')
    p.add_argument('--desktop-overlays')
    p.add_argument('--mode', choices=('text','guide','track'), required=True)
    args = p.parse_args()
    direction = b'latest' if args.latest else b'current' if args.current else b'timeline'
    region = args.region.strip()
    desktop = args.desktop_overlays is not None
    if desktop and args.mode != 'guide':
        raise ValueError('Choose an area for Text or Track.')
    x, y, lw, lh = rect = geometry(region, desktop)
    if args.mode == 'track':
        tx, ty, tw, th = target = parse_rect((args.target or '').strip())
        if not (x <= tx and y <= ty and tx+tw <= x+lw and ty+th <= y+lh):
            raise ValueError('Select the tracking target entirely inside the watched area.')
        scale = min(1,960/max(lw,lh))
    elif args.mode == 'guide':
        scale = min(1.5,1152/lw,768/lh)
    else:
        scale = None
    w,h = text_size(lw,lh) if scale is None else [max(4, 2*round(d*scale/2)) for d in (lw,lh)]
    selected = None
    if args.mode == 'guide' and not desktop:
        from attributes import selection_owner
        selected = selection_owner(rect)
    reader = start(region, w, h, args.desktop_overlays)
    threading.Thread(target=ingest, args=(reader,region,w,h), daemon=True).start()
    import numpy as np
    import cv2
    cv2.setNumThreads(1)
    if args.mode=='guide':
        import av
    tracking = Tracking(rect,target,w,h) if args.mode=='track' else None
    process(args.mode, w, h, tracking, rect, desktop, direction, selected)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        main()
    except BrokenPipeError:
        stop()
    except Exception as exc:
        if recorder is not None and recorder.poll() is None:
            recorder.kill()
            recorder.wait()
        send('error', text=str(exc))
        sys.exit(1)
