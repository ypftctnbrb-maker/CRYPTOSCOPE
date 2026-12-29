"""Public read-only OI/funding verification. Report schema checks without raw market values."""
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ORIGIN = "https://cryptoscope.test"
BYBIT = "https://api.bybit.com/v5/market/"
HL = "https://api.hyperliquid.xyz/info"


def read(url, params=None, body=None):
    url += "?" + urlencode(params) if params else ""
    req = Request(url, data=json.dumps(body).encode() if body else None,
                  headers={"Origin": ORIGIN, **({"Content-Type": "application/json"} if body else {})})
    with urlopen(req, timeout=12) as response:
        raw = response.read(750001)
        assert len(raw) <= 750000
        return json.loads(raw), response.headers.get("Access-Control-Allow-Origin")


def get(name):
    calls = {
        "linear": (BYBIT + "open-interest", dict(category="linear", symbol="BTCUSDT", intervalTime="5min", limit=1), None),
        "inverse": (BYBIT + "open-interest", dict(category="inverse", symbol="BTCUSD", intervalTime="5min", limit=1), None),
        "funding": (BYBIT + "funding/history", dict(category="linear", symbol="BTCUSDT", limit=2), None),
        "contract": (BYBIT + "instruments-info", dict(category="linear", symbol="BTCUSDT"), None),
        "context": (HL, None, dict(type="metaAndAssetCtxs")),
        "history": (HL, None, dict(type="fundingHistory", coin="BTC", startTime=int(time.time() * 1000) - 14400000)),
    }
    return name, read(*calls[name])


JAVASCRIPT = """
import { readFileSync } from 'node:fs';
import { bybitAdapter } from './assets/bybit-market.mjs';
import { hyperliquidAdapter } from './assets/hyperliquid-market.mjs';
import { derivativeSpec, marketDerivativeObservation } from './assets/market-flow-normalization.mjs';
import { createMarketSourceController } from './assets/market-source-controller.mjs';
const inputs = JSON.parse(readFileSync(0, 'utf8'));
const markets = [{ venue:'bybit', type:'perp', id:'BTCUSDT', base:'BTC', quote:'USDT' },
  { venue:'bybit', type:'perp', id:'BTCUSD', base:'BTC', quote:'USD', inverse:true },
  { venue:'hyperliquid', type:'perp', id:'BTC', base:'BTC', quote:null }];
const adapter = market => market.venue === 'hyperliquid'
  ? hyperliquidAdapter(market, async () => inputs.context)
  : bybitAdapter(market, async url => url.includes('/funding/') ? inputs.funding : market.inverse ? inputs.inverse : inputs.linear);
const controller = createMarketSourceController();
async function check(market) {
  const source = adapter(market);
  const read = (metric, method) => {
    const spec = derivativeSpec(market, metric, Date.now());
    return controller.fetch({ spec, load: async signal =>
      marketDerivativeObservation(spec, await method(signal), source.source, Date.now()) });
  };
  return Promise.all([read('oi', source.getOI), ...(market.inverse ? [] : [read('funding', source.getFunding)])]);
}
console.log(JSON.stringify(await Promise.all(markets.map(check))));
"""


def audit():
    with ThreadPoolExecutor(max_workers=6) as pool:
        data = dict(pool.map(get, ["linear", "inverse", "funding", "contract", "context", "history"]))
    payload = {key: value[0] for key, value in data.items()}
    assert all(payload[key]["retCode"] == 0 for key in ("linear", "inverse", "funding", "contract"))
    bybit_rows = sorted(payload["funding"]["result"]["list"], key=lambda row: int(row["fundingRateTimestamp"]), reverse=True)
    latest, preceding = bybit_rows
    bybit_period = int(latest["fundingRateTimestamp"]) - int(preceding["fundingRateTimestamp"])
    assert bybit_period == int(payload["contract"]["result"]["list"][0]["fundingInterval"]) * 60000
    _, context = payload["context"]
    native_pos = next(i for i, row in enumerate(payload["context"][0]["universe"]) if row["name"] == "BTC")
    hyperliquid = context[native_pos]
    settle_times = sorted(row["time"] for row in payload["history"] if row["coin"] == "BTC")
    assert len(settle_times) >= 3
    jitter = [b - a - 3600000 for a, b in zip(settle_times, settle_times[1:])]
    assert all(abs(value) < 1000 for value in jitter)
    run = subprocess.run(["node", "--input-type=module", "-e", JAVASCRIPT], check=True, text=True,
                         input=json.dumps(payload), capture_output=True)
    result = json.loads(run.stdout, parse_float=Decimal)
    expected = [[Decimal(payload["linear"]["result"]["list"][0]["openInterest"]), Decimal(latest["fundingRate"]) * 100],
                [Decimal(payload["inverse"]["result"]["list"][0]["openInterest"])],
                [Decimal(hyperliquid["openInterest"]), Decimal(hyperliquid["funding"]) * 100]]
    for records, reference in zip(result, expected, strict=True):
        for record, value in zip(records, reference, strict=True):
            assert record["status"] == "healthy", (record["status"], record["error"])
            assert abs(record["value"] - value) <= max(abs(value), 1) * Decimal("1e-14")
            del record["value"]
    assert [group[0]["unit"] for group in result] == ["BTC", "USD", "BTC"]
    assert result[0][1]["derivative"]["intervalMs"] == bybit_period
    assert result[2][1]["derivative"] == {"timestampKind": "received", "fundingKind": "indicative", "intervalMs": 3600000}
    return {"measurements": result, "decimalAgreement": True, "bybitIntervalMinutes": bybit_period // 60000,
            "hyperliquidSettlementJitterMs": jitter, "cors": {key: value[1] for key, value in data.items()}}


if __name__ == "__main__":
    print(json.dumps(audit(), indent=2))
