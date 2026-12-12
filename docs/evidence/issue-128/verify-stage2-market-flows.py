"""Read-only stage 2 check. Raw executions stay out of the evidence."""
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ORIGIN = "https://cryptoscope.test"
MATRIX = [("bybit", "BTCUSDT"), ("bybit", "ETHUSDT"), ("hyperliquid", "BTC"), ("hyperliquid", "ETH")]
SCRIPT = """
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bybitAdapter } from './assets/bybit-market.mjs';
import { hyperliquidAdapter } from './assets/hyperliquid-market.mjs';
import { createMarketSourceController } from './assets/market-source-controller.mjs';
import { marketFlowSpec, recentTradeObservation } from './assets/market-flow-normalization.mjs';
const { venue, symbol, payload, expected, now } = JSON.parse(readFileSync(0, 'utf8'));
const bybit = venue === 'bybit';
const base = symbol.slice(0, 3);
const market = { venue, id: symbol, type: bybit ? 'spot' : 'perp', base, quote: bybit ? 'USDT' : null };
const adapter = (bybit ? bybitAdapter : hyperliquidAdapter)(market, async () => payload);
const snapshot = await adapter.getTrades();
const spec = marketFlowSpec(market, 'recent_trades', now, adapter.volumeUnit);
const controller = createMarketSourceController({ now: () => now });
const record = await controller.fetch({ spec, load: async () => recentTradeObservation(spec, snapshot, adapter.source) });
assert.equal(record.status, 'partial');
assert.deepEqual(record.coverageIntervals, []);
assert.deepEqual([record.value.count, record.value.observedStart, record.value.observedEnd], expected);
console.log(JSON.stringify({ market: market.type, unit: record.unit, count: record.value.count,
  observedSpanMs: record.value.observedEnd - record.value.observedStart, asOf: record.asOf,
  coverageIntervals: record.coverageIntervals, status: record.status, reconciled: true }));
"""


def probe(venue, symbol):
    bybit = venue == "bybit"
    if bybit:
        params = urlencode(dict(category="spot", symbol=symbol, limit=60))
        url, data = "https://api.bybit.com/v5/market/recent-trade?" + params, None
    else:
        url, data = "https://api.hyperliquid.xyz/info", json.dumps(dict(type="recentTrades", coin=symbol)).encode()
    try:
        req = Request(url, data=data, headers={"Origin": ORIGIN, **({"Content-Type": "application/json"} if data else {})})
        with urlopen(req, timeout=12) as response:
            payload = json.loads(response.read(256_000))
            cors = response.headers.get("Access-Control-Allow-Origin")
            status = response.status
    except HTTPError as error:
        return dict(venue=venue, symbol=symbol, http=error.code)
    rows = payload["result"]["list"] if bybit else payload
    now = int(time.time() * 1000)
    ids, time_field = ("execId", "time") if bybit else ("tid", "time")
    observed = {row[ids]: int(row[time_field]) for row in rows if now - 300_000 <= int(row[time_field]) < now}
    if not observed:
        return dict(venue=venue, symbol=symbol, http=status, cors=cors, count=0, status="unavailable")
    expected = [len(observed), min(observed.values()), max(observed.values())]
    run = subprocess.run(["node", "--input-type=module", "-e", SCRIPT], check=True, text=True,
                         input=json.dumps(dict(venue=venue, symbol=symbol, payload=payload,
                                               expected=expected, now=now)), capture_output=True)
    return dict(venue=venue, symbol=symbol, http=status, cors=cors, responseCount=len(rows), **json.loads(run.stdout))


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=4) as pool:
        print(json.dumps(list(pool.map(lambda pair: probe(*pair), MATRIX)), indent=2))
