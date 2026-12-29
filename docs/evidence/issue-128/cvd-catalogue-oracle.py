"""Check the executed-trade window against an independent Decimal calculation."""
from decimal import Decimal, localcontext
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[3]
END = 1796601600000
FRAMES = (5, 15, 30, 60, 240, 360, 1440, 10080)

js = """
import { windowCvd } from './assets/numeric-cvd.mjs';
const { windows, end, rows } = JSON.parse(process.argv[1]);
const trades = rows.map(row => ({ ...row, quantity: Number(row.quantity), price: Number(row.price) }));
const market = { venue: 'bitfinex', type: 'spot', id: 'BTCUSD', base: 'BTC', quote: 'USD' };
const output = windows.map(start => windowCvd([{ market, snapshot: {
  trades, unit: 'BTC', coverage: { start, end },
} }], 'spot', start, end));
console.log(JSON.stringify(output));
"""

windows = [END - minutes * 60_000 for minutes in FRAMES]
rows = [
    {"id": f"a-{i}-{side}", "time": start + jitter, "quantity": str(i * 10 + index) + ".013",
     "price": "0.031", "side": side}
    for i, start in enumerate(windows, 1)
    for index, (side, jitter) in enumerate((("Buy", 0), ("Sell", -1)), 1)
]
rows += [rows[5], {"id": "end", "time": END, "quantity": "99", "price": "99", "side": "Buy"}]
rows.reverse()
proc = subprocess.run(["node", "--input-type=module", "-e", js, json.dumps(
    {"windows": windows, "end": END, "rows": rows})], check=True, capture_output=True, text=True, cwd=ROOT)
actual = json.loads(proc.stdout)
with localcontext() as context:
    context.prec = 80
    for minutes, start, result in zip(FRAMES, windows, actual, strict=True):
        unique = {row["id"]: row for row in rows if start <= row["time"] < END}
        expected = sum((Decimal(row["quantity"]) * Decimal(row["price"]) *
                        (1 if row["side"] == "Buy" else -1) for row in unique.values()), Decimal(0))
        assert result["status"] == "complete", result
        assert Decimal(str(result["value"])) == expected, (minutes, result, expected)
        print(json.dumps({"source": "synthetic", "minutes": minutes, "start": start, "end": END,
                          "expectedUsd": str(expected), "actualUsd": result["value"]}))
