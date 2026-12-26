"""Flatten a JSONL oracle run to source × interval × configuration × series."""
import csv
import json
from pathlib import Path
import sys

records = [json.loads(line) for line in Path(sys.argv[1]).read_text().splitlines()]
writer = csv.writer(sys.stdout, lineterminator="\n")
writer.writerow(["venue", "market", "timeframe_min", "native_min", "observed_at", "rows", "profile",
                 "indicator", "series", "status", "numeric_points", "indicator_max_abs", "indicator_max_rel"])
for case in sorted((row for row in records if "checks" in row), key=lambda row: (row["venue"], row["frame"])):
    prefix = [case[key] for key in ("venue", "id", "frame", "native", "observedAt", "rows")]
    for profile, indicators in case["checks"].items():
        for indicator, aggregate in indicators.items():
            for series, stats in aggregate["tracks"].items():
                writer.writerow([*prefix, profile, indicator, series, stats["status"], stats["valid"],
                                 aggregate["maxAbs"], aggregate["maxRel"]])
