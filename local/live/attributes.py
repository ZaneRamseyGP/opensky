"""Local evidence for a small, unobstructed video selection.

Neither geometry nor window metadata accompany a returned answer. Unrecognized
layouts are left to the normal local video interpreter.
"""
import ctypes as C
import json
import os
import subprocess
import time
from functools import lru_cache

import cv2
import numpy as np


def _inside(a, b):
    x, y, w, h = a
    l, t, width, height = b
    return l <= x and t <= y and x + w <= l + width and y + h <= t + height


def _touches(a, b):
    x, y, w, h = a
    l, t, width, height = b
    if min(width, height) <= 0:
        raise ValueError("Uncertain geometry")
    return x < l + width and l < x + w and y < t + height and t < y + h


def _query(kind):
    return json.loads(subprocess.check_output(
        ['/usr/bin/hyprctl', '-j', kind], timeout=.18, stderr=subprocess.DEVNULL))


def selection_owner(area, query=_query):
    """Check the actual selected rectangle, including layers above applications."""
    try:
        if query is _query and (os.environ.get('SWAYSOCK') or
                                not os.environ.get('HYPRLAND_INSTANCE_SIGNATURE')):
            return None
        screens = [m for m in query('monitors') if not m.get('disabled')]
        if len(screens) != 1:
            return None
        screen = screens[0]
        special = screen['specialWorkspace']
        if (screen['transform'] or special['name'] or special.get('id') or
                special.get('address')):
            return None
        bounds = (screen['x'], screen['y'], screen['width'] / screen['scale'],
                  screen['height'] / screen['scale'])
        if not _inside(area, bounds) or area[2]*area[3] >= .85*bounds[2]*bounds[3]:
            return None
        workspace = screen['activeWorkspace']['id']
        if type(workspace) is not int or workspace <= 0:
            return None
        levels = query('layers')[screen['name']]['levels']
        for level in ('2', '3'):
            if not isinstance(levels[level], list):
                return None
            for layer in levels[level]:
                if _touches(area, [layer[k] for k in ('x', 'y', 'w', 'h')]):
                    return None
        owner = None
        for win in query('clients'):
            if not win['mapped'] or win['hidden'] or win.get('visible') is False:
                continue
            if not win.get('pinned') and 0 < win['workspace']['id'] != workspace:
                continue
            box = (*win['at'], *win['size'])
            if not _touches(area, box):
                continue
            if (owner or win['workspace']['id'] != workspace or not _inside(area, box) or
                    win['pid'] <= 0 or
                    win['pid'] == os.getppid() or not win['address']):
                return None
            owner = (workspace, win['pid'], win['address'], box)
        return owner
    except (OSError, ValueError, KeyError, TypeError, ZeroDivisionError,
            subprocess.SubprocessError):
        return None


@lru_cache(maxsize=1)
def _tesseract():
    lib = C.CDLL('libtesseract.so.5')
    lib.TessBaseAPIAllWordConfidences.argtypes = [C.c_void_p]
    lib.TessBaseAPIAllWordConfidences.restype = C.POINTER(C.c_int)
    lib.TessDeleteIntArray.argtypes = [C.POINTER(C.c_int)]
    lib.TessDeleteIntArray.restype = None
    return lib


def confidence(reader, words):
    """Inspect the OCR pass just completed. Its confidence array ends at -1."""
    if not reader.handle or not 1 <= len(words) <= 11:
        return []
    lib = _tesseract()
    scores = lib.TessBaseAPIAllWordConfidences(reader.handle)
    if not scores:
        return []
    try:
        result = []
        for i in range(len(words)):
            if not 0 <= scores[i] <= 100:
                return []
            result.append(scores[i])
        return result if scores[len(words)] == -1 else []
    finally:
        lib.TessDeleteIntArray(scores)


def _hue(rgb):
    h, s, v = cv2.cvtColor(np.uint8([[rgb]]), cv2.COLOR_RGB2HSV)[0, 0]
    if s < 135 or v < 110:
        return None
    # Keep gaps between neighboring names and avoid dark tones like brown.
    for name, low, high in (
        ('red', -5, 5), ('orange', 11, 20), ('yellow', 25, 34),
        ('green', 48, 73), ('blue', 103, 123), ('purple', 132, 146),
        ('pink', 160, 172),
    ):
        if low <= (int(h) if h < 175 else int(h)-180) <= high:
            if name in ('orange', 'yellow', 'pink') and v < 180:
                return None
            return name
    return None


def _solid(rgb, mask):
    # Uniformity is measured in RGB, avoiding hue-wrap errors around red.
    # Scaling a HiDPI Wayland surface introduces a two-pixel fringe. Verify
    # the interior separately from the boundary used to recognize its shape.
    core = cv2.erode(mask, np.ones((5, 5), np.uint8))
    if cv2.countNonZero(core) < 100:
        return None
    mean, deviation = cv2.meanStdDev(rgb, mask=core)
    if deviation.max() > 6:
        return None
    center = tuple(round(float(x)) for x in mean.ravel())
    same = cv2.inRange(rgb, tuple(x-18 for x in center), tuple(x+18 for x in center))
    if cv2.countNonZero(cv2.bitwise_and(core, cv2.bitwise_not(same))) > 4:
        return None
    return _hue(center)


def _indicator(rgb, mask, box, ink):
    x, y, w, h = box
    height, width = mask.shape
    if (min(w, h) < 16 or min(x, y, width-x-w, height-y-h) < 2 or
            w*h < .005*width*height):
        return None
    region = mask[y:y+h, x:x+w]
    ratio = w/h
    fill = cv2.countNonZero(region)/(w*h)
    if .94 <= ratio <= 1.06 and fill >= .98:
        shape = 'square'
        interior = region[2:-2, 2:-2]
        if not np.all(interior):
            return None
    elif .94 <= ratio <= 1.06 and .73 <= fill <= .82:
        # A polygon or a disk with a hole can have the right fill fraction.
        # Require one outline and a radius consistent to subpixel precision.
        contours = cv2.findContours(region, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]
        if len(contours) != 1:
            return None
        contour = contours[0]
        moments = cv2.moments(contour)
        if not moments['m00']:
            return None
        center = (moments['m10']/moments['m00'], moments['m01']/moments['m00'])
        radii = np.linalg.norm(contour[:,0] - center, axis=1)
        # On neutral backgrounds edge chroma approximates how much of each
        # boundary pixel the fill covers. Correct the radial spread by that
        # fraction. Opaque outlines get a constant offset, leaving it unchanged.
        edge = rgb[y+contour[:,0,1], x+contour[:,0,0]]
        chroma = np.ptp(edge, axis=1)
        coverage = chroma / float(chroma.max())
        if radii.std() > .43 or np.ptp(radii + coverage) > 1.8:
            return None
        if min(w, h) >= 42 and len(cv2.approxPolyDP(contour, .9, True)) <= 12:
            return None
        shape = 'circle'
    elif 1.4 <= ratio <= 6 and fill >= .72:
        # A button may have one centered, high-confidence label. Color
        # must otherwise fill the entire interior, with no unexplained holes.
        inside = cv2.bitwise_or(region, ink[y:y+h, x:x+w])
        if not np.all(inside[2:-2, 2:-2]) or cv2.countNonZero(inside) < .98*w*h:
            return None
        shape = 'rectangle'
    else:
        return None
    color = _solid(rgb, cv2.bitwise_and(mask, cv2.bitwise_not(ink)))
    return {'shape': shape, 'color': color} if color else None


def _confirm_line(rgb, ink, reader, expected):
    """Read the isolated line when nearby graphics disturbed segmentation."""
    if reader is None:
        return False
    x, y, w, h = cv2.boundingRect(ink)
    crop = rgb[max(0,y-5):y+h+5, max(0,x-5):x+w+5]
    line, words = reader.read(crop)
    scores = confidence(reader, words)
    return line == expected and bool(scores) and min(scores) >= 85


def attributes(rgb, area, words, scores, reader=None):
    """One plain line, one clear indicator, or both on a neutral background."""
    h, w = rgb.shape[:2]
    if (min(h, w) < 16 or rgb.dtype != np.uint8 or rgb.shape != (h, w, 3)
            or len(words) != len(scores)):
        return None
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    mask = cv2.inRange(hsv, (0, 95, 70), (179, 255, 255))
    if cv2.countNonZero(mask) == w*h and not words:
        color = _solid(rgb, mask)
        return {'color': color, 'shape': 'area'} if color else None

    contours = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    if len(contours) > 1:  # A second indicator, even of the same hue, is ambiguous.
        return None
    box = cv2.boundingRect(contours[0]) if contours else None
    ink = np.zeros((h, w), dtype=np.uint8)
    line = []
    recheck = False
    ax, ay, aw, ah = area
    for word, score in zip(words, scores):
        x, y, bw, bh = word['box']
        l, t = (x-ax)*w//aw, (y-ay)*h//ah
        r, b = (x+bw-ax)*w//aw, (y+bh-ay)*h//ah
        bounds = (l, t, r-l, b-t)
        # OCR can interpret the solid graphic itself as a glyph. Only exclude
        # an exact geometric match, and still verify the graphic independently.
        if box and all(abs(a-c) <= 3 for a,c in zip(bounds,box)):
            continue
        if not 75 <= score <= 100 or min(l, t, w-r, h-b) < 2 or b-t < 9:
            return None
        if score < 85:
            if not box or any(c.isdigit() for c in word['text']):
                return None
            recheck = True
        if box and _touches(bounds, box):
            if not (_inside(bounds, box) and box[2] >= 1.4*box[3] and
                    abs((t+b)/2-box[1]-box[3]/2) < .24*box[3]):
                return None
        line.append(word)
        ink[t-2:b+2, l-2:r+2] = 255

    result = {}
    if box:
        indicator = _indicator(rgb, mask, box, ink)
        if not indicator:
            return None
        result.update(indicator)
    if line:
        if len(line) > 10 or any(wd['line'] != line[0]['line'] for wd in line):
            return None
        result['line'] = ' '.join(wd['text'] for wd in line)
    # Verify the background itself after removing the recognized content.
    cover = cv2.dilate(mask, np.ones((5, 5), np.uint8))
    remaining = cv2.bitwise_not(cv2.bitwise_or(cover, ink))
    if not result or cv2.countNonZero(remaining) < .10*h*w:
        return None
    background, spread = cv2.meanStdDev(rgb, mask=remaining)
    base = tuple(round(float(x)) for x in background.ravel())
    if spread.max() > 6 or max(base)-min(base) > 30:
        return None
    same = cv2.inRange(rgb, tuple(x-22 for x in base), tuple(x+22 for x in base))
    if cv2.countNonZero(cv2.bitwise_and(remaining, cv2.bitwise_not(same))) > 6:
        return None
    if recheck and not _confirm_line(rgb, ink, reader, result['line']):
        return None
    return result


def evidence_for(rgb, area, owner, stamp, reader, words):
    """Fail closed if a sample aged out in OCR or its window is now covered."""
    if not owner or not 0 <= time.monotonic() - stamp <= .5:
        return None
    try:
        info = attributes(rgb, area, words, confidence(reader, words), reader)
        if info and owner == selection_owner(area):
            return dict(info, stamp=int(stamp*1000))
    except (OSError, AttributeError, KeyError, ValueError, TypeError, cv2.error):
        # A missing OCR capability must leave the ordinary clip usable.
        pass
    return None
