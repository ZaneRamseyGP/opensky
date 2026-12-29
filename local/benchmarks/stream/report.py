"""Summarize monotonic synthetic stream timings. This does not score model text."""
import json, math, statistics, sys
from pathlib import Path

def stats(values):
    values = sorted(values)
    if not values:
        return None
    return dict(n=len(values), median=round(statistics.median(values), 3),
                p95=round(values[math.ceil(.95*len(values))-1], 3),
                max=round(values[-1], 3))

def summarize(path):
    records = [json.loads(line) for line in Path(path).read_text().splitlines()]
    changes = {r['id']:r for r in records if r['type']=='change'}
    frames = [r for r in records if r['type']=='frame']
    first = {}
    for r in frames:
        if r['id'] in changes:
            first.setdefault(r['id'], r['t_ns'])
    clicks = [r for r in records if r['type']=='click']
    hits = [r for r in clicks if r['hit']]
    transients = [i for i,r in changes.items() if (r.get('duration_ms') or 999)<=150]
    missed = [i for i in changes if i not in first]
    return dict(path=str(path), status=records[-1].get('status') if records else None,
                changes=len(changes), frames=len(frames), missed=missed,
                transient_ids=transients, missed_transients=[i for i in transients if i in missed],
                frame_interval_ms=stats((b['t_ns']-a['t_ns'])/1e6 for a,b in zip(frames,frames[1:])),
                draw_to_capture_ms=stats((t-changes[i]['t_ns'])/1e6 for i,t in first.items()),
                hits=len(hits), misses=len(clicks)-len(hits),
                hit_rate=len(hits)/len(clicks) if clicks else None,
                draw_to_click_ms=stats((r['t_ns']-changes[r['id']]['t_ns'])/1e6 for r in clicks),
                capture_to_click_ms=stats((r['t_ns']-first[r['id']])/1e6 for r in clicks if r['id'] in first),
                draw_to_hit_ms=stats((r['t_ns']-changes[r['id']]['t_ns'])/1e6 for r in hits),
                capture_to_hit_ms=stats((r['t_ns']-first[r['id']])/1e6 for r in hits if r['id'] in first))

if __name__ == '__main__':
    for path in sys.argv[1:]:
        print(json.dumps(summarize(path), indent=2))
