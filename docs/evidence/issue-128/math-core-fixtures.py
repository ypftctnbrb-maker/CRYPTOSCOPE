"""Generate labeled offline candles with a gap on UTC grids for the TA-Lib oracle."""
from datetime import datetime, timezone
from pathlib import Path
import json
import sys

directory = Path(sys.argv[1])
directory.mkdir(parents=True, exist_ok=True)
start = int(datetime(2024, 1, 1, tzinfo=timezone.utc).timestamp())
for frame, native in [(n, n) for n in (5, 15, 30, 60, 240, 360, 1440, 10080)] + [(360, 60)]:
    step = native * 60
    rows = []
    for i in range(1901):
        if i == 950:
            continue
        center = 37 + (i % 71) * 0.17 + ((i * i) % 67) * 0.03
        rows.append(dict(time=start + step * i, open=center, high=center + 1.3, low=center - 1.2,
                         close=center + (i % 7 - 3) * 0.08, volume=(i % 19) / 29))
    observed_at = datetime.fromtimestamp(start + step * 1901, tz=timezone.utc).isoformat()
    identifier = f"{frame}-{native}"
    capture = dict(source="synthetic", venue="fixture", id=identifier, frame=frame, native=native,
                   raw=rows, observedAt=observed_at)
    (directory / f"{identifier}.json").write_text(json.dumps(capture) + "\n")
