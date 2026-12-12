"""Create deterministic boundary vectors and chart readouts from captured rows."""

from datetime import datetime, timezone
from decimal import Decimal
import json
from pathlib import Path
import sys

import numpy as np

from oracle import SERIES, reference


def numeric_fixtures(destination):
    destination.mkdir(exist_ok=True)
    initial = 1700000100
    for profile in ["flat-zero", "ordinary", "wide-volume", "gap"]:
        rows = []
        for index in range(1400):
            point = 700 + np.sin(index / 51) * 100 + index / 4
            time = initial + (index + (2 if profile == "gap" and index >= 500 else 0)) * 300
            if profile == "flat-zero":
                rows.append(dict(time=time, open=12, high=12, low=12, close=12, volume=0))
            else:
                volume = float(100 + np.cos(index / 100) * 20)
                if profile == "wide-volume":
                    volume = 1e16 if index == 0 else 1
                rows.append(dict(time=time, open=float(point - 0.1), high=float(point + 1),
                                 low=float(point - 1), close=float(point), volume=volume))
        payload = {"raw": rows, "frame": 5, "native": 5, "id": profile, "source": "deterministic fixture",
                   "venue": "fixture", "observedAt": datetime.fromtimestamp(rows[-1]["time"] + 1, timezone.utc).isoformat()}
        (destination / (profile + ".json")).write_text(json.dumps(payload))


def crosshair_fixture(source, destination):
    data = json.loads(source.read_text())
    rows = data["rows"]
    assert data["frame"] == data["native"] == 5
    assert len(rows) >= 920 and all(b["time"] - a["time"] == 300 for a, b in zip(rows, rows[1:]))
    original = rows[-1]
    close = original["close"] * 1.001
    revision = dict(original, close=close, high=max(close, original["high"]), volume=original["volume"] + 1)

    def values(samples, index):
        expected = {indicator: {key: float(series[index]) for key, series in reference(samples, indicator, args).items()}
                    for indicator, args in SERIES.items()}
        # Chart labels compare exact strings. A binary SMA just below a decimal tie
        # can round differently from the exact mean of the exchange prices.
        end = len(samples) + index + 1
        for period in SERIES["sma"][0]:
            window = samples[end - period:end]
            expected["sma"][f"sma{period}"] = float(sum(Decimal(str(row["close"])) for row in window) / period)
        return expected

    expected = {"capture": {key: data[key] for key in ["venue", "id", "observedAt", "source"]}, "rows": rows,
                "hover": {"time": rows[-10]["time"], "values": values(rows, -10)},
                "last": {"time": original["time"], "values": values(rows, -1)},
                "revision": {"bar": revision, "values": values(rows[:-1] + [revision], -1)}}
    destination.write_text(json.dumps(expected, allow_nan=False))


if sys.argv[1] == "numeric":
    numeric_fixtures(Path(sys.argv[2]))
else:
    crosshair_fixture(Path(sys.argv[2]), Path(sys.argv[3]))
