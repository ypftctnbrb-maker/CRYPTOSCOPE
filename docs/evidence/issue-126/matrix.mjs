import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { chartTimeframes } from '../../../assets/candle-history.mjs';
import { spotChartExclusions } from '../../../assets/spot-chart-exclusions.mjs';

const [auditPath, censusPath, destination, supplementPath] = process.argv.slice(2);
if (!destination) throw new Error('Usage: matrix.mjs <audit.jsonl> <census.jsonl> <output-directory> [supplement.jsonl]');
const lines = name => readFileSync(name, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const audit = lines(auditPath);
const supplement = supplementPath ? lines(supplementPath) : [];
const census = lines(censusPath);
const summary = audit.at(-1).summary;
if (census.length !== 1000 || summary?.assets !== 1000) throw new Error('Expected a complete audit of the initial 1000 assets');
const venues = ['bybit', 'okx', 'bitfinex', 'hyperliquid', 'mexc'];
const results = new Map();
for (const row of [...audit, ...supplement]) {
  for (const outcome of row.outcomes ?? []) {
    results.set([row.asset, row.venue, outcome.minutes].join('|'), {
      ...outcome, symbol: row.symbol, native: row.native, http: row.requests.at(-1)?.http,
      at: row.requests.at(-1)?.at, api: row.requests.at(-1)?.api, hash: row.requests.at(-1)?.sha256,
    });
  }
}
const ledger = ['asset\tticker\tminutes\tvenue\tpublic\tlive_spot_binding\trest_status\tsymbol\tnative\trows\tclosed\tlatest_utc_s\thttp\tapi\tobserved_utc\tresponse_sha256'];
const overview = ['asset\tticker\tcap_usd\tpublic\tconfirmed_venues\tframes_with_history\tframes_without_history'];
const stats = { assets: census.length, excluded: 0, framesAvailable: 0, framesUnverified: 0, nativeRequests: summary.requestCounts,
  sourceStatus: {}, unavailable: [] };
for (const [venue, count] of Object.entries(supplement.at(-1)?.summary?.requestCounts ?? {})) stats.nativeRequests[venue] += count;
for (const row of census) {
  const excluded = Object.hasOwn(spotChartExclusions, row.asset);
  if (excluded) stats.excluded++;
  const active = venues.filter(venue => row.venues[venue].status === 'confirmed');
  const missing = [];
  for (const timeframe of chartTimeframes) {
    const hasHistory = venues.some(venue => results.get([row.asset, venue, timeframe].join('|'))?.rows > 0);
    if (!hasHistory) missing.push(timeframe);
    if (!excluded) {
      if (hasHistory) stats.framesAvailable++;
      else {
        stats.framesUnverified++;
        stats.unavailable.push([row.asset, timeframe]);
      }
    }
    for (const venue of venues) {
      const binding = row.venues[venue];
      const record = results.get([row.asset, venue, timeframe].join('|'));
      const state = record?.status ?? (binding.active.length ? 'alternative_not_probed' : binding.status);
      stats.sourceStatus[state] = (stats.sourceStatus[state] ?? 0) + 1;
      ledger.push([row.asset, row.ticker, timeframe, venue, excluded ? 'excluded' : 'visible',
        binding.status, state, record?.symbol ?? binding.active.map(market => market.id).join(','),
        record?.native, record?.rows, record?.closed, record?.latest, record?.http, record?.api, record?.at, record?.hash].join('\t'));
    }
  }
  overview.push([row.asset, row.ticker, row.capUsd, excluded ? 'excluded' : 'visible', active.join(','),
    chartTimeframes.length - missing.length, missing.join(',') || '-'].join('\t'));
}
writeFileSync(join(destination, 'venue-coverage.tsv.gz'), gzipSync(ledger.join('\n') + '\n'));
writeFileSync(join(destination, 'asset-coverage.tsv'), overview.join('\n') + '\n');
writeFileSync(join(destination, 'coverage-summary.json'), JSON.stringify(stats, null, 2) + '\n');
console.log(JSON.stringify(stats));
