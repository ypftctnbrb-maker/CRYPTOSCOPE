"""Build per-asset route and metric evidence from the completed issue #128 runs."""
import csv
import gzip
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path


def jsonl(path):
    with path.open() as stream:
        return [json.loads(line) for line in stream]


def latency(values):
    values = sorted(values)
    return {name: values[math.ceil(p * len(values)) - 1] for name, p in
            [('p50Ms', .5), ('p95Ms', .95), ('maxMs', 1)]} if values else {}


def counts(rows):
    observed = Counter(row['status'] for row in rows)
    return {status: observed[status] for status in ('PASS', 'FAIL', 'UNAVAILABLE')}


def best(rows):
    rows = set(rows)
    return next((status for status in ('PASS', 'FAIL', 'UNAVAILABLE')
                 if status in rows), 'UNAVAILABLE')


def produce(work, target):
    baseline = jsonl(work / 'baseline-history.jsonl')
    whole_live = jsonl(work / 'baseline-live.jsonl')
    short_live = jsonl(work / 'green-sustained-live.jsonl')
    retry_live = jsonl(work / 'green-retry-live.jsonl')
    metrics = jsonl(work / 'baseline-metrics.jsonl')
    corrected_cvd = jsonl(work / 'baseline-cvd.jsonl')
    retry_cap = jsonl(work / 'green-retry-cap.jsonl')
    final_cap = jsonl(work / 'green-final-cap.jsonl')
    history_recheck = jsonl(work / 'green-history-recheck.jsonl')
    if not all(rows[-1].get('summary') for rows in
               (baseline, whole_live, short_live, retry_live, metrics, corrected_cvd, retry_cap, final_cap,
                history_recheck)):
        raise ValueError('An audit has no completion marker')

    coverage_file = Path(__file__).resolve().parent.parent / 'issue-126/venue-coverage.tsv.gz'
    with gzip.open(coverage_file, 'rt') as stream:
        coverage = [row for row in csv.DictReader(stream, delimiter='\t') if row['public'] == 'visible']
    identities = {row['asset']: row['ticker'] for row in coverage}
    combinations = {(row['asset'], int(row['minutes'])) for row in coverage}
    if len(identities) != 994 or len(combinations) != 8946:
        raise ValueError('Wrong baseline universe')

    route_rows = defaultdict(list)
    requests = defaultdict(list)
    summaries = {}
    for row in baseline[:-1]:
        venue, transport = row['venue'], row['transport']
        requests[venue, transport].extend(row['requests'])
        for outcome in row['outcomes']:
            route_rows[row['asset'], outcome['minutes'], venue].append((transport, row, outcome))
    summaries['history_requests'] = {
        venue + '.' + transport: {
            'count': len(rows),
            'http': Counter(str(row.get('http', 'none')) for row in rows),
            **latency([row['latencyMs'] for row in rows]),
        } for (venue, transport), rows in sorted(requests.items())
    }
    exposed = defaultdict(list)
    frames = defaultdict(list)
    route_details = []
    source = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site'
    for row in coverage:
        asset, frame, venue = row['asset'], int(row['minutes']), row['venue']
        group = route_rows.get((asset, frame, venue), [])
        if not group and row['rest_status'] in {'history_cors', 'history_needs_transport', 'alternative_not_probed'}:
            raise ValueError(f'Missing actual request for {asset} {frame} {venue}')
        statuses = {}
        for transport, record, outcome in group:
            response = record['requests'][-1] if record['requests'] else {}
            browser = outcome['status']
            if browser == 'PASS' and transport == 'direct' and response.get('cors') not in {'*', source}:
                browser = 'UNAVAILABLE'
            statuses[transport] = browser
            exposed['route.' + transport + '.' + venue].append({'status': browser})
            exposed['upstream.' + transport + '.' + venue].append(outcome)
            role = outcome['role']
            if (venue in {'mexc', 'bitfinex'}) == (transport == 'worker'):
                exposed[role + '.actual_path'].append({'status': browser})
                exposed['v55_status.' + row['rest_status']].append({'status': browser})
                frames[asset, frame].append((browser, outcome['closed']))
            route_details.append((asset, frame, venue, role, transport, outcome['status'], browser,
                                  outcome['closed'], response.get('latencyMs'), response.get('http'),
                                  response.get('cors'), response.get('api'), response.get('at'),
                                  response.get('sha256'), outcome.get('reason')))
        if not statuses:
            route_details.append((asset, frame, venue, row['rest_status'], '', 'UNAVAILABLE',
                                  'UNAVAILABLE', 0, '', '', '', '', '', '', 'no verified candle route'))
    summaries['history_routes'] = {key: counts(values) for key, values in sorted(exposed.items())}

    metric_index = {}
    for row in metrics[:-1] + corrected_cvd[:-1] + retry_cap[:-1] + final_cap[:-1]:
        metric = row.get('metric')
        if not metric:
            continue
        key = metric if metric != 'cvd' else 'cvd_' + row.get('type', 'spot')
        metric_index[row['asset'], key] = row
    live_index = defaultdict(list)
    for row in whole_live[:-1] + retry_live[:-1]:
        live_index[row['asset']].append(row)
    summaries['live_baseline'] = whole_live[-1]['summary']
    summaries['live_sustained'] = short_live[-1]['summary']
    summaries['live_recheck'] = retry_live[-1]['summary']
    summaries['live_recheck_routes'] = counts(retry_live[:-1])
    summaries['live_first_update'] = latency([row['firstReceivedMs'] for row in whole_live[:-1] if row.get('messages')])
    summaries['live_by_venue'] = {
        venue: counts([row for row in whole_live[:-1] if row['venue'] == venue])
        for venue in sorted({row['venue'] for row in whole_live[:-1]})
    }

    metric_names = ('spot_price', 'capitalization', 'cvd_spot', 'cvd_perp', 'oi', 'funding')
    asset_details = []
    for asset, ticker in sorted(identities.items()):
        try:
            results = [metric_index[asset, field]['status'] for field in metric_names]
        except KeyError as err:
            raise ValueError(f'Missing observed metric: {err}') from err
        live = best(row['status'] for row in live_index[asset])
        asset_details.append((asset, ticker, *results, 'UNAVAILABLE', 'UNAVAILABLE', live))
    summaries['metrics'] = {
        field: counts([{'status': row[index]} for row in asset_details])
        for index, field in enumerate((*metric_names, 'oi_spot', 'funding_spot', 'live_5m'), start=2)
    }
    summaries['remaining_live'] = [row[0] for row in asset_details if row[-1] != 'PASS']

    timeframe_details = []
    for asset, frame in sorted(combinations):
        paths = frames[asset, frame]
        result = best([status for status, _ in paths])
        closed = max((count for status, count in paths if status == 'PASS'), default=0)
        timeframe_details.append((asset, frame, result, result, closed))
    summaries['prices_and_volume'] = counts([{'status': row[2]} for row in timeframe_details])
    summaries['timeframes'] = {
        frame: counts([{'status': row[2]} for row in timeframe_details if row[1] == frame])
        for frame in sorted({row[1] for row in timeframe_details})
    }
    summaries['warmup_first_page_upper_bound'] = {
        str(candles): sum(row[4] >= candles for row in timeframe_details)
        for candles in (1, 2, 10, 20, 45, 109, 155, 200, 216, 891)
    }
    summaries['history_run'] = baseline[-1]['summary']
    summaries['history_recheck'] = history_recheck[-1]['summary'] | {
        'outcomes': counts([outcome for row in history_recheck[:-1] for outcome in row['outcomes']]),
    }
    summaries['baseline_capitalization'] = counts([row for row in metrics if row.get('metric') == 'capitalization'])
    summaries['recheck_capitalization'] = counts([row for row in retry_cap if row.get('metric') == 'capitalization'])
    summaries['alias_and_final_capitalization'] = counts([row for row in final_cap if row.get('metric') == 'capitalization'])

    def write_table(name, header, rows):
        content = '\n'.join('\t'.join('' if value is None else str(value).replace('\t', ' ').replace('\n', ' ').replace('\r', ' ')
                                     for value in row) for row in [header, *rows]) + '\n'
        (target / name).write_bytes(gzip.compress(content.encode(), mtime=0))

    write_table('routes.tsv.gz',
                ('asset', 'minutes', 'venue', 'role', 'transport', 'upstream', 'browser_eligible', 'closed',
                 'latency_ms', 'http', 'cors', 'api_code', 'observed_utc', 'response_sha256', 'reason'), route_details)
    write_table('tf-metrics.tsv.gz',
                ('asset', 'minutes', 'ohlc', 'volume', 'closed_first_page_upper_bound'), timeframe_details)
    write_table('asset-metrics.tsv.gz',
                ('asset', 'ticker', *metric_names, 'oi_spot_inapplicable', 'funding_spot_inapplicable', 'live_5m'), asset_details)
    write_table('asset-observations.tsv.gz',
                ('asset', 'metric', 'market_type', 'venue', 'symbol', 'status', 'observed_at',
                 'source_timestamp', 'latest_http', 'latest_latency_ms', 'contributing_venues', 'sources', 'reason'),
                [(asset, metric, row.get('type'), row.get('venue', 'coingecko' if metric == 'capitalization' else None),
                  row.get('symbol'), row['status'],
                  row.get('observedAt', row.get('observed')), row.get('timestamp'),
                  (row.get('requests') or [{}])[-1].get('http'),
                  (row.get('requests') or [{}])[-1].get('latencyMs'), row.get('contributingVenues'),
                  ';'.join(f"{x['venue']}/{x['symbol']}/{x.get('observedMs') or ''}" for x in row.get('values', [])),
                  row.get('reason'))
                 for (asset, metric), row in sorted(metric_index.items())])
    write_table('live-observations.tsv.gz',
                ('run', 'asset', 'venue', 'symbol', 'status', 'start_utc', 'opened_utc', 'end_utc',
                 'first_valid_event_ms', 'last_source_time_ms', 'valid_messages', 'reason'),
                [(run, row['asset'], row['venue'], row['symbol'], row['status'], row['started'], row.get('opened'),
                  row['ended'], row.get('firstReceivedMs'), row.get('lastEventMs'), row['messages'], row.get('reason'))
                 for run, rows in [('catalogue', whole_live), ('sample', short_live), ('recheck', retry_live)]
                 for row in rows[:-1]])
    (target / 'summary.json').write_text(json.dumps(summaries, ensure_ascii=False, indent=2, sort_keys=True) + '\n')


if __name__ == '__main__':
    source, artifacts = map(Path, sys.argv[1:])
    produce(source, artifacts)
