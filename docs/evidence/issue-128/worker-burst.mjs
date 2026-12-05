import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createPreviewWorker } from '../../../scripts/preview-market-worker.mjs';

const levels = [1, 10, 100, 1000];
const fixture = [[1796478000000, '10', '12', '9', '11', '5']];
const url = 'https://cryptoscope-profile.test/market-data/mexc/klines?symbol=BTCUSDT&interval=5m&limit=120';
globalThis.fetch = () => { throw Error('Offline fixture attempted a network request'); };

async function measure(clients, scenario) {
  let upstreamCalls = 0;
  const worker = createPreviewWorker({}, { mexc: ['BTCUSDT'] }, () => {
    upstreamCalls++;
    return Response.json(fixture);
  }, { noMarketData: scenario === 'restricted' });
  if (scenario === 'warm') {
    const response = await worker.fetch(new Request(url));
    assert.deepEqual(await response.json(), fixture);
    upstreamCalls = 0;
  }
  const started = performance.now();
  const results = await Promise.all(Array.from({ length: clients }, async () => {
    const response = await worker.fetch(new Request(url));
    const body = await response.json();
    if (response.status === 200) assert.deepEqual(body, fixture);
    if (response.status === 429) assert.ok(Number(response.headers.get('retry-after')) > 0);
    if (response.status === 404) assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, localMs: performance.now() - started };
  }));
  const statuses = Object.fromEntries([200, 429, 404].map(status =>
    [status, results.filter(result => result.status === status).length]));
  assert.equal(Object.values(statuses).reduce((sum, count) => sum + count), clients);
  if (scenario === 'restricted') assert.equal(statuses[404], clients);
  if (scenario === 'warm') assert.equal(statuses[200], clients);
  if (scenario === 'cold') {
    assert.equal(upstreamCalls, statuses[200]);
    assert.ok(statuses[200] > 0);
    if (clients >= 10) assert.ok(statuses[429] > 0);
  } else assert.equal(upstreamCalls, 0);
  const times = results.map(result => result.localMs).sort((a, b) => a - b);
  return { scenario, clients, workerInvocations: clients, upstreamCalls, statuses,
    localBatchP95Ms: Number(times[Math.ceil(clients * 0.95) - 1].toFixed(2)) };
}

for (const clients of levels) {
  for (const scenario of ['restricted', 'warm', 'cold']) {
    console.log(JSON.stringify(await measure(clients, scenario)));
  }
}
