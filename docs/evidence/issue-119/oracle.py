"""Compare values and warm-up masks against TA-Lib and independent calculations."""
import json
from pathlib import Path
from subprocess import check_output
import numpy as np
import talib

root = Path(__file__).resolve().parents[3]
assert talib.__version__ == "0.6.8", talib.__version__
methods = {"sma": [[7, 14, 28, 50, 100, 200]], "ema": [[7, 14, 28, 50, 100, 200]], "bollinger": [20, 2],
           "rsi": [14], "macd": [12, 26, 9], "atr": [14], "adx": [14], "volume": [],
           "sar": [0.02, 0.2], "kdj": [9, 3, 3], "mavol": [5, 10]}
compare = '''
import { indicatorSeries } from './assets/technical-indicators.mjs';
const { rows, methods } = JSON.parse(await new Promise((resolve, reject) => {
  let input = '';
  process.stdin.setEncoding('utf8').on('data', part => { input += part; });
  process.stdin.on('end', () => resolve(input)).on('error', reject);
}));
const answer = {};
for (const [name, args] of Object.entries(methods)) {
  for (const series of indicatorSeries(rows, 5, name, args)) {
    answer[series.key] = series.points.map(point => point.value ?? null);
  }
}
console.log(JSON.stringify(answer));
'''
rng = np.random.default_rng(520115)
cases = {}
for name in ["volatile", "flat", "tiny", "trend"]:
    if name == "flat":
        close = np.full(302, 50.0)
        spread = np.zeros(302)
    elif name == "trend":
        close = np.linspace(120, 620, 302)
        spread = np.full(302, 0.01)
    else:
        close = 200 + np.cumsum(rng.normal(0, 3, 302))
        spread = rng.uniform(0.05, 5, 302)
    if name == "tiny":
        close *= 1e-8
        spread *= 1e-8
    high, low = close + spread, close - spread
    volume = rng.uniform(0, 2000, 302)
    volume[16] = 0
    rows = [dict(time=1700000100 + i*300, open=float(c), high=float(h), low=float(l), close=float(c), volume=float(v))
            for i, (c, h, l, v) in enumerate(zip(close, high, low, volume))]
    # TA-Lib uses fixed absolute epsilon cutoffs in BBANDS/DI. Normalize
    # the tiny-price case for the reference only, then restore price units.
    scale = 1e8 if name == "tiny" else 1
    close, high, low = close * scale, high * scale, low * scale
    expect = {}
    for n in [7, 14, 28, 50, 100, 200]:
        expect["sma"+str(n)], expect["ema"+str(n)] = talib.SMA(close, n), talib.EMA(close, n)
    expect["upper"], expect["middle"], expect["lower"] = talib.BBANDS(close, 20, 2, 2)
    expect["macd"], expect["signal"], expect["histogram"] = talib.MACD(close, 12, 26, 9)
    expect["atr"] = talib.ATR(high, low, close, 14)
    expect["rsi"] = talib.RSI(close, 14)
    expect["adx"], expect["plus"], expect["minus"] = [
        fn(high, low, close, 14) for fn in [talib.ADX, talib.PLUS_DI, talib.MINUS_DI]]
    expect["volume"] = volume
    expect["sar"] = talib.SAR(high, low, 0.02, 0.2)
    for n in [5, 10]:
        expect["mavol"+str(n)] = talib.SMA(volume, n)
    windows_high = np.lib.stride_tricks.sliding_window_view(high, 9).max(axis=1)
    windows_low = np.lib.stride_tricks.sliding_window_view(low, 9).min(axis=1)
    rsv = np.divide(100 * (close[8:] - windows_low), windows_high - windows_low,
                    out=np.full(len(windows_high), 50.0), where=windows_high != windows_low)
    k, d = [50.0], [50.0]
    for raw in rsv:
        k.append((2 * k[-1] + raw) / 3)
        d.append((2 * d[-1] + k[-1]) / 3)
    expect["k"] = np.r_[np.full(8, np.nan), k[1:]]
    expect["d"] = np.r_[np.full(8, np.nan), d[1:]]
    expect["j"] = 3 * expect["k"] - 2 * expect["d"]
    for label in expect:
        if label not in {"rsi", "adx", "plus", "minus", "volume", "mavol5", "mavol10", "k", "d", "j"}:
            expect[label] = expect[label] / scale
    answer = json.loads(check_output(["node", "--input-type=module", "-e", compare],
                                     input=json.dumps(dict(rows=rows, methods=methods)), text=True, cwd=root))
    assert answer.keys() == expect.keys()
    count = 0
    for key, expected in expect.items():
        actual = np.array(answer[key], dtype=float)
        np.testing.assert_array_equal(np.isnan(actual), np.isnan(expected), err_msg=f"{name} {key} warm-up")
        np.testing.assert_allclose(actual, expected, rtol=1e-8, atol=1e-10, equal_nan=True, err_msg=f"{name} {key}")
        count += int(np.isfinite(actual).sum())
    cases[name] = count

print(json.dumps(dict(talib=talib.__version__, numpy=np.__version__, relative=1e-8, absolute=1e-10, values=cases)))
