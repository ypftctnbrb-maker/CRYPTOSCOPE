"""Independent Decimal witnesses for the numeric surface used in the dashboard."""
from decimal import Decimal, localcontext
from pathlib import Path
import json
import math
import subprocess

root = Path(__file__).resolve().parents[3]
fixture = {
    "trades": [
        {"id": "a", "time": 100, "quantity": "1000000000000000", "price": "10", "side": "Buy"},
        {"id": "b", "time": 101, "quantity": "0.1", "price": "10", "side": "Buy"},
        {"id": "c", "time": 102, "quantity": "1000000000000000", "price": "10", "side": "Sell"},
        {"id": "d", "time": 200, "quantity": "9", "price": "10", "side": "Buy"},
    ],
    "open": "100.25",
    "close": "99.125",
    "funding": "-0.000125",
    "oi": 0,
}
js = """
import { aggregateCvd } from './assets/numeric-cvd.mjs';
import { candleChangePercent } from './assets/candle-history.mjs';
import { derivativeObservation, snapshot } from './assets/public-market.mjs';
const f = JSON.parse(process.argv[1]);
const trades = f.trades.map(row => ({ ...row, quantity: Number(row.quantity), price: Number(row.price) }));
const market = { venue: 'bitfinex', type: 'spot', base: 'BTC', quote: 'USD' };
const input = { market, snapshot: snapshot('fixture', 'BTC', [...trades, trades[1]], 'trades') };
const asOf = 2000000;
const read = (kind, value, unit, timestamp, source = 'fixture', timestampKind = 'source') =>
  derivativeObservation(kind, { source, value, unit, timestamp, timestampKind }, 'fixture', asOf);
const open = Number(f.open), close = Number(f.close);
console.log(JSON.stringify({
  cvd: aggregateCvd([input], 'spot', 100, 200).value,
  missingCvd: aggregateCvd([input], 'spot', 110, 120).value,
  move: candleChangePercent({ time: 1, high: open, low: close, open, close, volume: 0 }),
  funding: read('funding', Number(f.funding), 'ratio', asOf),
  oi: read('oi', f.oi, 'BTC', asOf - 900001, 'fixture', 'received'),
  toleratedFunding: read('funding', Number(f.funding), 'ratio', asOf + 1000),
  future: read('funding', Number(f.funding), 'ratio', asOf + 1001),
  wrongSource: read('oi', 0, 'BTC', asOf, 'other'),
  noUnit: read('oi', 0, '', asOf),
  missingOi: read('oi', null, 'BTC', asOf),
}));
"""
actual = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", js, json.dumps(fixture)],
                                            cwd=root, text=True))
with localcontext() as context:
    context.prec = 60
    opening, closing = Decimal(fixture["open"]), Decimal(fixture["close"])
    expected = {
        "cvd": str(sum(Decimal(row["quantity"]) * Decimal(row["price"]) *
                       (1 if row["side"] == "Buy" else -1)
                       for row in fixture["trades"] if 100 <= row["time"] < 200)),
        "move": str((closing - opening) / opening * 100),
        "fundingPercent": str(Decimal(fixture["funding"]) * 100),
        "oi": 0,
    }
assert actual["cvd"] == float(expected["cvd"])
assert math.isclose(actual["move"], float(expected["move"]), abs_tol=1e-12, rel_tol=1e-12)
assert actual["funding"]["value"] == float(expected["fundingPercent"])
assert actual["funding"]["unit"] == "%" and actual["funding"]["status"] == "observed"
assert actual["toleratedFunding"] == {**actual["funding"],
    "timestamp": actual["funding"]["timestamp"] + 1000}
assert actual["oi"]["value"] == expected["oi"] and actual["oi"]["status"] == "stale"
assert actual["oi"]["timestampKind"] == "received"
assert all(actual[key] is None for key in ("missingCvd", "future", "wrongSource", "noUnit", "missingOi"))
print(json.dumps(dict(source="synthetic", numericTolerance=1e-12, expected=expected, actual=actual)))
