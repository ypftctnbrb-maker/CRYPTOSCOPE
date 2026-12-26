"""Reconcile one closed UTC minute against REST and a verified daily archive.

Run explicitly where Binance market-data read access is authorized. The script
keeps exchange responses in memory and fails closed on HTTP or integrity errors.
"""
import csv
import hashlib
import io
import json
import re
import sys
import subprocess
import time
from datetime import datetime, timezone
from decimal import Decimal
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zipfile import ZipFile

ORIGIN = "https://cryptoscope.test"
API = "https://data-api.binance.vision/api/v3"
ARCHIVES = "https://data.binance.vision/data/spot/daily/klines"
MINUTE = 60_000


def download(url, limit):
    with urlopen(Request(url, headers={"Origin": ORIGIN}), timeout=15) as response:
        data = response.read(limit + 1)
        assert len(data) <= limit, "Response exceeded limit"
        return data, response.headers.get("Access-Control-Allow-Origin")


def api(endpoint, **params):
    data, cors = download(f"{API}/{endpoint}?{urlencode(params)}", 512 * 1024)
    return json.loads(data), cors


def archive_day(symbol, day):
    assert re.fullmatch(r"[A-Z0-9]{2,20}USDT", symbol) and datetime.strptime(str(day), "%Y-%m-%d")
    stem = f"{symbol}-1m-{day}"
    url = f"{ARCHIVES}/{symbol}/1m/{stem}.zip"
    checksum, _ = download(url + ".CHECKSUM", 512)
    expected, filename = checksum.decode("ascii").split()
    assert filename == stem + ".zip"
    data, cors = download(url, 1024 * 1024)
    assert hashlib.sha256(data).hexdigest() == expected, "Invalid archive checksum"
    with ZipFile(io.BytesIO(data)) as archive:
        entry = archive.getinfo(stem + ".csv")
        assert entry.file_size <= 1024 * 1024
        with io.TextIOWrapper(archive.open(entry), encoding="ascii") as stream:
            rows = [row for row in csv.reader(stream) if row and row[0].isdigit()]
    return rows, cors


def reconcile(symbol, start):
    end = start + MINUTE
    timestamp = datetime.fromtimestamp(start / 1000, timezone.utc)
    assert start % MINUTE == 0
    rows, candles_cors = api("klines", symbol=symbol, interval="1m", startTime=start, endTime=end - 1, limit=1)
    minute, = rows
    assert minute[0] == start and minute[6] == end - 1
    archived, archive_cors = archive_day(symbol, timestamp.date())
    scale = 1000 if timestamp.year >= 2025 else 1
    archive_minute, = (row for row in archived if int(row[0]) == start * scale)
    assert int(archive_minute[6]) == end * scale - 1
    assert [Decimal(archive_minute[i]) for i in (7, 8, 10)] == [Decimal(minute[i]) for i in (7, 8, 10)]

    batch, trades_cors = api("aggTrades", symbol=symbol, startTime=start, endTime=end - 1, limit=1000)
    trades = {}
    for _ in range(10):
        for trade in batch:
            if start <= trade["T"] < end:
                previous = trades.setdefault(trade["a"], trade)
                assert previous == trade, "Conflicting aggregate ID"
        if len(batch) < 1000 or any(trade["T"] >= end for trade in batch):
            break
        cursor = max(trade["a"] for trade in batch) + 1
        batch, _ = api("aggTrades", symbol=symbol, fromId=cursor, limit=1000)
    else:
        raise ValueError("Unable to certify the minute within the request limit")
    ordered = sorted(trades.values(), key=lambda t: t["f"])
    assert all(left["l"] + 1 == right["f"] for left, right in zip(ordered, ordered[1:])), "Trade ID gap"
    assert sum(t["l"] - t["f"] + 1 for t in ordered) == minute[8]
    buy = sum(Decimal(t["p"]) * Decimal(t["q"]) for t in ordered if t["m"] is False)
    sell = sum(Decimal(t["p"]) * Decimal(t["q"]) for t in ordered if t["m"] is True)
    assert buy + sell == Decimal(minute[7]) and buy == Decimal(minute[10])
    return {"symbol": symbol, "minuteUTC": timestamp.isoformat(), "archiveChecksumVerified": True,
            "archiveTimestampUnit": "us" if scale == 1000 else "ms", "aggregates": len(ordered),
            "executions": minute[8], "decimalBuySellDeltaAgree": True,
            "cors": {"klines": candles_cors, "aggTrades": trades_cors, "archive": archive_cors}}


def latest_windows(symbol, periods=(5, 15, 30, 60, 240, 360, 1440, 10080)):
    """Download one week once, verify all windows against production JS and discard rows."""
    observed = int(time.time() * 1000)
    # Use the last published closed minute, allowing an in-flight provider rollover.
    latest, cors = api("klines", symbol=symbol, interval="1m", limit=5)
    end = max(row[6] + 1 for row in latest if row[6] < observed)
    start = end - max(periods) * MINUTE
    rows = []
    for cursor in range(start, end, 1000 * MINUTE):
        until = min(cursor + 1000 * MINUTE, end)
        batch, _ = api("klines", symbol=symbol, interval="1m", startTime=cursor,
                       endTime=until - 1, limit=(until - cursor) // MINUTE)
        rows.extend(batch)
    assert len(rows) == max(periods)
    assert all(row[0] == start + index * MINUTE and row[6] == row[0] + MINUTE - 1
               for index, row in enumerate(rows))
    js = """
      import fs from 'node:fs';
      import { binanceMinute } from './assets/binance-cvd.mjs';
      import { windowCvd } from './assets/numeric-cvd.mjs';
      const { rows, periods, end, symbol } = JSON.parse(fs.readFileSync(0, 'utf8'));
      const market = { id: symbol, base: symbol.slice(0, -4), quote: 'USDT', venue: 'binance', type: 'spot' };
      const snapshot = { unit: 'USDT', minutes: rows.map(row => binanceMinute(row)) };
      console.log(JSON.stringify(periods.map(n => windowCvd([{ market, snapshot }], 'spot',
        end - n * 60000, end, { quote: 'USDT', candidates: 2, progressive: true, flows: true, details: true }))));
    """
    code = subprocess.run(["node", "--input-type=module", "-e", js],
                          input=json.dumps({"rows": rows, "periods": periods, "end": end, "symbol": symbol}),
                          text=True, capture_output=True, check=True)
    computed = json.loads(code.stdout, parse_float=Decimal)
    results = []
    for minutes, result in zip(periods, computed, strict=True):
        sample = rows[-minutes:]
        total = sum(Decimal(row[7]) for row in sample)
        buy = sum(Decimal(row[10]) for row in sample)
        sell = total - buy
        assert result["status"] == "confirmed"
        assert result["trades"] == sum(row[8] for row in sample)
        for field, expected in (("buy", buy), ("sell", sell), ("total", total), ("value", buy - sell)):
            assert abs(result[field] - expected) <= max(abs(expected), 1) * Decimal("1e-15"), field
        if total:
            assert abs(result["buyShare"] - buy / total) <= Decimal("1e-15")
            assert abs(result["sellShare"] - sell / total) <= Decimal("1e-15")
        results.append({"minutes": minutes, "executions": result["trades"], "decimalAgreement": True})
    return {"symbol": symbol, "latestClosedUTC": datetime.fromtimestamp(end / 1000, timezone.utc).isoformat(),
            "lagSeconds": (observed - end) // 1000, "cors": cors, "windows": results}


if __name__ == "__main__":
    if sys.argv[1] == "--windows":
        print(json.dumps(latest_windows(sys.argv[2])))
    elif sys.argv[1] == "--short":
        print(json.dumps(latest_windows(sys.argv[2], (5, 15, 30))))
    elif sys.argv[1] == "--archive-day":
        print(json.dumps(archive_day(sys.argv[2], sys.argv[3])[0]))
    else:
        print(json.dumps(reconcile(sys.argv[1], int(sys.argv[2]))))
