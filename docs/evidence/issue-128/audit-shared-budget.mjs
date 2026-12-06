import assert from 'node:assert/strict';
import { createPreviewWorker } from '../../../scripts/preview-market-worker.mjs';

const venues = {
  mexc: { pair: 'BTCUSDT', candle: [1796478000000, '10', '11', '9', '10', '1'] },
  bitfinex: { pair: 'BTCUSD', candle: [1796478000000, 10, 10, 11, 9, 1] },
};

function simulateAdmission(venue, count, scenario) {
  const { pair, candle } = venues[venue];
  const request = new Request('https://preview.test/market-data/' + venue +
    '/klines?symbol=' + pair + '&interval=5m&limit=120');
  let providerCalls = 0;
  let permit = true;
  // Synchronous model of a serialized authority for one venue in one slot.
  const call = () => {
    if (scenario === 'unavailable') return new Response(null, { status: 503 });
    if (scenario === 'shared' && !permit) {
      return new Response(null, { status: 429, headers: { 'Retry-After': '30' } });
    }
    permit = false;
    providerCalls++;
    return Response.json([candle]);
  };
  return Promise.all(Array.from({ length: count }, () =>
    createPreviewWorker({}, { [venue]: [pair] }, call).fetch(request)))
    .then(responses => {
      const statuses = {};
      for (const response of responses) {
        statuses[response.status] = (statuses[response.status] ?? 0) + 1;
      }
      assert.equal(providerCalls, { separate: count, shared: 1, unavailable: 0 }[scenario]);
      assert.equal(statuses[200] ?? 0, providerCalls);
      assert.equal(statuses[429] ?? 0, scenario === 'shared' ? count - 1 : 0);
      assert.equal(statuses[502] ?? 0, scenario === 'unavailable' ? count : 0);
      return { venue, count, scenario, providerCalls, statuses };
    });
}

for (const venue of Object.keys(venues)) {
  for (const count of [1, 10, 100, 1000]) {
    for (const scenario of ['separate', 'shared', 'unavailable']) {
      console.log(JSON.stringify(await simulateAdmission(venue, count, scenario)));
    }
  }
}
