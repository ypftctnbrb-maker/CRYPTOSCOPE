#!/usr/bin/env python3
"""Resume a public CoinGecko and exchange spot snapshot in a local directory."""
import argparse
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import json
from pathlib import Path
import subprocess
import tempfile
import time


def valid(name, data):
    if name.startswith(('cap.', 'coins-list.')):
        return isinstance(data, list)
    if name == 'official.bitfinex.json':
        return isinstance(data, list) and bool(data) and isinstance(data[0], list)
    if not isinstance(data, dict):
        return False
    if not name.startswith('official.'):
        return isinstance(data.get('tickers'), list)
    if name == 'official.bybit.json':
        result = data.get('result') or {}
        return data.get('retCode') == 0 and bool(result.get('list')) and not result.get('nextPageCursor')
    if name == 'official.okx.json':
        return data.get('code') == '0' and bool(data.get('data'))
    return bool(data.get('symbols'))


def retry_delay(headers, attempt):
    value = next((h.split(':', 1)[1].strip() for h in reversed(headers.splitlines())
                  if h.lower().startswith('retry-after:')), None)
    if value:
        try:
            if value.isdecimal():
                return max(1, int(value))
            return max(1, (parsedate_to_datetime(value) - datetime.now(timezone.utc)).total_seconds())
        except (ValueError, TypeError):
            pass
    return 45 * 2 ** attempt


def collect(out, name, url):
    target = out / name
    if target.exists():
        try:
            data = json.loads(target.read_text())
            if valid(name, data):
                print('reuse', name, flush=True)
                return data
        except (OSError, ValueError):
            pass
    for attempt in range(3):
        with tempfile.TemporaryDirectory(dir=out) as work:
            headers, body = Path(work) / 'headers', Path(work) / 'body'
            run = subprocess.run(['curl', '--silent', '--show-error', '--max-time', '20',
                                  '--dump-header', str(headers), '--output', str(body),
                                  '--write-out', '%{http_code} %{time_total}', url],
                                 check=False, capture_output=True, text=True)
            status, _, elapsed = run.stdout.partition(' ')
            print(name, 'HTTP', status, elapsed + 's', flush=True)
            if run.returncode == 0 and status == '200':
                data = json.loads(body.read_text())
                if valid(name, data):
                    body.replace(target)
                    time.sleep(6)
                    return data
            if status != '429':
                raise RuntimeError(f'{name}: HTTP {status}, curl exit {run.returncode}; invalid or unavailable response')
            delay = retry_delay(headers.read_text(), attempt)
            if attempt == 2 or delay > 120:
                raise RuntimeError(f'{name}: HTTP 429; retry after {delay:.0f}s in a later run using this checkpoint')
            print(name, 'rate limited; waiting', round(delay), 'seconds', flush=True)
            time.sleep(delay)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    parser.add_argument('--cap-pages', type=int, default=3)
    parser.add_argument('--ticker-pages', type=int, default=5)
    args = parser.parse_args()
    if not 1 <= args.cap_pages <= 60 or not 1 <= args.ticker_pages <= 40:
        parser.error('page counts must be positive and bounded')
    generator = Path(__file__).with_name('build-catalogue-batch.cjs')
    endpoints = subprocess.check_output(['node', str(generator), '--endpoints'], text=True)
    sources = dict(line.split(' ', 1) for line in endpoints.splitlines())
    args.out.mkdir(parents=True, exist_ok=True)
    for name, url in sources.items():
        if '.1.json' not in name:
            collect(args.out, name, url)
    exhausted = set()
    for page in range(1, max(args.cap_pages, args.ticker_pages) + 1):
        for name, url in sources.items():
            is_cap = name.startswith('cap.')
            if (not name.endswith('.1.json') or name in exhausted
                    or page > (args.cap_pages if is_cap else args.ticker_pages)):
                continue
            data = collect(args.out, name.replace('.1.json', f'.{page}.json'), url[:-1] + str(page))
            if not (data if is_cap else data['tickers']):
                exhausted.add(name)


if __name__ == '__main__':
    main()
