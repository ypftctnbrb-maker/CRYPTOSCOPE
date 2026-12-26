"""Compare the production calculations with TA-Lib and independent window/rollup code."""
from collections import defaultdict
from datetime import datetime, timezone
from hashlib import sha256
from itertools import groupby
import json
import math
import os
from pathlib import Path
import subprocess
import sys

import numpy as np
import talib

ROOT = Path(os.environ.get("CRYPTOSCOPE_ORACLE_ROOT", Path(__file__).resolve().parents[3])).resolve()
assert talib.__version__ == "0.6.8", talib.__version__
MONTH = 43200
RTOL = 1e-8
ATOL = 1e-10
SERIES = {
    "sma": [[7, 14, 28, 50, 100, 200]],
    "ema": [[7, 14, 28, 50, 100, 200]],
    "bollinger": [20, 2], "sar": [0.02, 0.2], "volume": [], "mavol": [5, 10],
    "macd": [12, 26, 9], "rsi": [14], "kdj": [9, 3, 3], "atr": [14], "adx": [14],
}
CONFIGS = {"default": SERIES, "min": {**SERIES, "sma": [[2]], "ema": [[2]],
    "bollinger": [2, 0.1], "sar": [0.001, 0.001], "mavol": [2, 3], "macd": [2, 3, 2],
    "rsi": [2], "kdj": [2, 2, 2], "atr": [2], "adx": [2]},
    "max": {**SERIES, "sma": [[500]], "ema": [[500]], "bollinger": [500, 10],
    "sar": [1, 1], "mavol": [499, 500], "macd": [499, 500, 500],
    "rsi": [500], "kdj": [500, 500, 500], "atr": [500], "adx": [500]}}
JS = """
import { indicatorInput } from './assets/technical-indicators.mjs';
import { priceHistory } from './assets/candle-history.mjs';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const { raw, requested, minutes, now, configs } = JSON.parse(input);
const rows = priceHistory(raw, { requested, minutes }, now);
const calculate = indicatorInput(rows, requested);
const values = Object.fromEntries(Object.entries(configs).map(([name, methods]) => [
  name, Object.fromEntries(Object.entries(methods).map(([id, args]) => [
    id, Object.fromEntries(calculate(id, args).map(line => [line.key, line.points.map(p => p.value ?? null)])),
  ]))
]));
const era = requested === 43200 ? 43200 : requested;
const lastRun = rows.length > 910 ? Object.fromEntries([200,891,rows.length].map(length => [
  length, indicatorInput(rows.slice(-length), era)('ema', [[200]])[0]?.points.at(-1)?.value ?? null,
])) : {};
console.log(JSON.stringify({rows, values, lastRun}));
"""


def start_of(stamp, frame):
    if frame == MONTH:
        date = datetime.fromtimestamp(stamp, timezone.utc)
        return int(date.replace(day=1, hour=0, minute=0, second=0, microsecond=0).timestamp())
    anchor = 345600 if frame == 10080 else 0
    return (stamp - anchor) // (frame * 60) * (frame * 60) + anchor


def next_of(stamp, frame):
    if frame != MONTH:
        return stamp + frame * 60
    date = datetime.fromtimestamp(stamp, timezone.utc)
    return int(date.replace(year=date.year + int(date.month == 12), month=date.month % 12 + 1).timestamp())


def own_rollup(raw, frame, native, now):
    current = start_of(now, frame)
    if frame == native:
        return raw
    result = []
    for time, group in groupby(raw, key=lambda row: start_of(row["time"], frame)):
        items = list(group)
        endpoint = next_of(time, frame) if time != current else start_of(now, native) + native * 60
        if [row["time"] for row in items] != list(range(time, endpoint, native * 60)):
            continue
        result.append({"time": time, "open": items[0]["open"], "high": max(row["high"] for row in items),
                       "low": min(row["low"] for row in items), "close": items[-1]["close"],
                       "volume": math.fsum(row["volume"] for row in items)})
    return result


def split(rows, frame):
    seams = [0] + [i for i in range(1, len(rows)) if rows[i]["time"] != next_of(rows[i-1]["time"], frame)] + [len(rows)]
    return [rows[a:b] for a, b in zip(seams, seams[1:]) if a < b]


def reference(rows, name, args):
    high, low, close, volume = (np.array([row[key] for row in rows], dtype=float)
                                for key in ("high", "low", "close", "volume"))
    # TA-Lib uses absolute cutoffs in several paths. Normalize prices to a
    # comparable magnitude, then convert price and price-difference outputs back.
    scale = 100 / np.median(close)
    h, l, c = (arr * scale for arr in (high, low, close))
    if name in {"sma", "ema"}:
        routine = talib.SMA if name == "sma" else talib.EMA
        return {name + str(n): routine(c, n) / scale for n in args[0]}
    if name == "bollinger":
        n, dev = args
        # Center prices for the unstable subtract-two-squares variance in TA-Lib.
        # Cross-check its three outputs against a separate population std window.
        center = c[0]
        bands = [(value + center) / scale for value in talib.BBANDS(c - center, n, dev, dev)]
        if len(c) >= n:
            windows = np.lib.stride_tricks.sliding_window_view(close, n)
            mean, spread = windows.mean(axis=1), windows.std(axis=1) * dev
            np.testing.assert_allclose(np.array(bands)[:, n-1:], [mean + spread, mean, mean - spread],
                                       rtol=RTOL, atol=ATOL)
        return dict(zip(("upper", "middle", "lower"), bands))
    if name == "sar":
        return {"sar": talib.SAR(high, low, *args)}
    if name == "volume":
        return {"volume": volume}
    if name == "mavol":
        return {"mavol" + str(n): np.array([np.nan] * min(n-1, len(volume)) +
                   [math.fsum(volume[i:i+n]) / n for i in range(len(volume)-n+1)]) for n in args}
    if name == "macd":
        return dict(zip(("macd", "signal", "histogram"), [arr/scale for arr in talib.MACD(c, *args)]))
    if name == "rsi":
        return {"rsi": talib.RSI(c, *args)}
    if name == "atr":
        return {"atr": talib.ATR(h, l, c, *args) / scale}
    if name == "adx":
        return {key: function(high, low, close, *args) for key, function in
                zip(("adx", "plus", "minus"), (talib.ADX, talib.PLUS_DI, talib.MINUS_DI))}
    period, kp, dp = args
    k, d = 50.0, 50.0
    out = {key: [np.nan] * min(period-1, len(rows)) for key in ("k", "d", "j")}
    for i in range(period-1, len(rows)):
        top = max(high[i-period+1:i+1])
        bottom = min(low[i-period+1:i+1])
        rsv = 50 if top == bottom else (close[i] - bottom) / (top - bottom) * 100
        k = (k * (kp-1) + rsv) / kp
        d = (d * (dp-1) + k) / dp
        for key, number in zip(out, (k, d, 3*k - 2*d)):
            out[key].append(number)
    return {key: np.array(values) for key, values in out.items()}


def case(source):
    data = json.loads(source.read_text())
    now = int(datetime.fromisoformat(data["observedAt"]).timestamp())
    frame, native = data["frame"], data["native"]
    actual = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", JS],
                        cwd=ROOT, input=json.dumps(dict(raw=data["raw"], requested=frame, minutes=native,
                                                       now=now, configs=CONFIGS)), text=True))
    oracle_rows = own_rollup(data["raw"], frame, native, now)
    assert len(actual["rows"]) == len(oracle_rows)
    for witness, expected in zip(actual["rows"], oracle_rows):
        assert witness["time"] == expected["time"]
        np.testing.assert_allclose([witness[key] for key in ("open", "high", "low", "close", "volume")],
                                   [expected[key] for key in ("open", "high", "low", "close", "volume")], rtol=RTOL, atol=ATOL)
    parts = split(oracle_rows, frame)
    metrics = {}
    failures = []
    for profile, methods in CONFIGS.items():
        checks = metrics[profile] = {}
        for indicator, values in methods.items():
            reference_parts = defaultdict(list)
            for part in parts:
                for key, array in reference(part, indicator, values).items():
                    reference_parts[key].extend(array)
            got = actual["values"][profile][indicator]
            assert got.keys() == reference_parts.keys(), (indicator, got.keys(), reference_parts.keys())
            stat = {"status": "UNAVAILABLE", "valid": 0, "warmup": 0, "maxAbs": 0.0, "maxRel": 0.0, "tracks": {}}
            for key, expected in reference_parts.items():
                expected = np.asarray(expected)
                observed = np.asarray(got[key], dtype=float)
                missing = np.isnan(expected)
                mask_errors = int(np.count_nonzero(np.isnan(observed) != missing))
                count = int(np.count_nonzero(~missing))
                stat["tracks"][key] = {"status": "PASS" if count else "UNAVAILABLE", "valid": count}
                stat["valid"] += count
                stat["warmup"] += int(np.count_nonzero(missing))
                if mask_errors or not np.allclose(observed, expected, rtol=RTOL, atol=ATOL, equal_nan=True):
                    bad = np.flatnonzero(~np.isclose(observed, expected, rtol=RTOL, atol=ATOL, equal_nan=True))[0]
                    failures.append({"profile": profile, "key": key, "at": oracle_rows[bad]["time"],
                                     "actual": float(observed[bad]) if np.isfinite(observed[bad]) else None,
                                     "expected": float(expected[bad]) if np.isfinite(expected[bad]) else None})
                    stat["status"] = "FAIL"
                    stat["tracks"][key]["status"] = "FAIL"
                valid = np.isfinite(expected) & np.isfinite(observed)
                if np.any(valid):
                    delta = np.abs(observed[valid] - expected[valid])
                    stat["maxAbs"] = max(stat["maxAbs"], float(np.max(delta)))
                    stat["maxRel"] = max(stat["maxRel"], float(np.max(delta / np.maximum(ATOL, np.abs(expected[valid])))))
            if stat["status"] != "FAIL" and stat["valid"]:
                stat["status"] = "PASS"
            checks[indicator] = stat
    return {"source": data["source"], "venue": data["venue"], "id": data["id"], "frame": frame, "native": native,
            "observedAt": data["observedAt"], "captureSha256": sha256(source.read_bytes()).hexdigest(),
            "rows": len(oracle_rows), "segments": [len(part) for part in parts], "emaSeedReplays": actual["lastRun"],
            "captureError": data.get("error"), "checks": metrics, "failures": failures}


if __name__ == "__main__":
    print(json.dumps({"talib": talib.__version__, "numpy": np.__version__, "rtol": RTOL, "atol": ATOL}), flush=True)
    errors = 0
    for source in sorted(Path(sys.argv[1]).glob("*.json")):
        try:
            result = case(source)
            errors += len(result["failures"])
        except (AssertionError, ValueError) as error:
            result = {"file": source.name, "status": "FAIL", "error": str(error)}
            errors += 1
        print(json.dumps(result), flush=True)
    sys.exit(1 if errors else 0)
