#!/usr/bin/python
"""Run five fresh sessions per scale and write one JSON record per attempt."""
import json
from pathlib import Path
import statistics
import subprocess
import sys

directory = Path(__file__).resolve().parent
rounds = 5
output = directory / "measurements.jsonl"
receipt = "Sent one click to the reviewed target. Check the app for the result."

def summary(rows):
    for scale in (1, 2):
        batch = [row for row in rows if row["scale"] == scale]
        good = [row for row in batch if row["pass"]]
        print("Scale", scale, "passed", len(good), "of", len(batch), flush=True)
        if not good:
            continue
        def metrics(name, samples):
            print(name, "median", round(statistics.median(samples), 2), "range", min(samples), max(samples))
        for name in ("commandVisible", "commandWait", "pointVisible", "pointWait", "reviewWait"):
            metrics(name, [row[name] for row in good])
        for stage in ("mousedown", "final"):
            for key in ("wall", "excludingReviewWait", "excludingAllVisibleReview"):
                metrics(stage+"."+key, [row[stage][key] for row in good])
        print("Offsets", [row["hit"] for row in good])


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--summary"]):
        raise SystemExit("Use series.py or series.py --summary")
    if sys.argv[1:] == ["--summary"]:
        rows = [json.loads(line) for line in output.read_text().splitlines()]
    else:
        rows = []
        for number in range(1, rounds + 1):
            for scale in (2, 1):
                run = subprocess.run([str(directory / "run.sh"), str(scale)], cwd=directory, text=True,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
                values = [json.loads(line[12:]) for line in run.stdout.splitlines() if line.startswith("RESULT_JSON ")]
                record = {"trial":number, "scale":scale, "pass":False, "exit":run.returncode}
                denied = [line for line in run.stdout.splitlines() if line.startswith("FETCH_DENIED ")]
                if run.returncode == 0 and len(values) == 1 and not denied:
                    item = values[0]
                    assert item["scale"] == scale and item["logical"] == [1280,800]
                    assert item["physical"] == [1280*scale,800*scale]
                    assert item["prompt"] == "click the green square" and item["finalText"] == receipt
                    assert max(map(abs,item["hit"])) <= 5 and item["pointWait"] >= 400
                    assert len(item["provider"]) == item["providerRequests"] == 0
                    assert item["mode"] == "geometry-no-fetch" and item["warmRequests"] == 1
                    assert item["requiredDwell"] == 400
                    assert max(map(abs,item["hitVsProposal"])) <= 5
                    x, y = item["proposal"]
                    assert abs(x*1.28-134) <= 5 and abs(y*.8-234) <= 5
                    assert item["mouseEvent"]["trusted"] is True
                    assert item["mouseEvent"] == {
                        "type": "mousedown", "trusted": True, "target": "t", "button": 0,
                        "count": 1, "received": 1,
                    }
                    record.update(item)
                    record["pass"] = True
                else:
                    print(run.stdout[-1800:], flush=True)
                    record["denied"] = denied
                    record["failure"] = [line for line in run.stdout.splitlines() if line.startswith("FAILED")]
                print(number,scale,record["pass"],record.get("mousedown"),record.get("final"),flush=True)
                rows.append(record)
                output.write_text("".join(json.dumps(row,separators=(",",":"))+"\n" for row in rows))
    assert all(not r["pass"] or (r["mode"]=="geometry-no-fetch" and r["providerRequests"]==0 and r["warmRequests"]==1) for r in rows)
    summary(rows)
    assert len(rows) == 2 * rounds and all(row["pass"] for row in rows)
