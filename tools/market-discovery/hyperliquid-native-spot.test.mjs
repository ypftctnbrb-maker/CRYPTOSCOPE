import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readNativeSpot } from './hyperliquid-native-spot.mjs';

const fixture = {
  tokens: [
    { index: 0, name: 'USDC', tokenId: 'fixture-usdc', szDecimals: 8 },
    { index: 1, name: 'PURR', tokenId: 'fixture-purr', szDecimals: 0 },
    { index: 150, name: 'HYPE', tokenId: 'fixture-hype', szDecimals: 2 },
    { index: 151, name: 'UBTC', tokenId: 'fixture-ubtc', szDecimals: 5 },
  ],
  universe: [
    { index: 0, name: 'PURR/USDC', tokens: [1, 0] },
    { index: 107, name: '@107', tokens: [150, 0] },
    { index: 107, name: '@107', tokens: [150, 0] },
    { index: 112, name: '@112', tokens: [151, 0] },
    { index: 120, name: '@120', tokens: [151, 0], isDelisted: true },
  ],
};
const requests = [];
let reply = fixture;
let status = 200;
const server = createServer(async (request, response) => {
  const body = [];
  for await (const chunk of request) body.push(chunk);
  requests.push([request.method, request.url, JSON.parse(Buffer.concat(body))]);
  response.writeHead(status, { 'Content-Type': 'application/json', Location: '/other' });
  response.end(JSON.stringify(reply));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const { port } = server.address();

try {
  const { catalogue, ...profile } = await readNativeSpot({ port });
  assert.deepEqual(requests, [['POST', '/info', { type: 'spotMeta' }]]);
  assert.equal(catalogue.status, 'complete');
  assert.equal(catalogue.duplicateCount, 1);
  assert.equal(catalogue.inactiveCount, 1);
  assert.deepEqual(catalogue.markets.map(({ type, id, base, quote, assetIds }) => [type, id, base, quote, assetIds]), [
    ['spot', 'PURR/USDC', 'PURR', 'USDC', ['fixture-purr', 'fixture-usdc']],
    ['spot', '@107', 'HYPE', 'USDC', ['fixture-hype', 'fixture-usdc']],
    ['spot', '@112', 'UBTC', 'USDC', ['fixture-ubtc', 'fixture-usdc']],
  ]);
  assert.equal(catalogue.markets[1].provenance.url, `http://127.0.0.1:${port}/info`);
  assert.equal(catalogue.markets[1].precision.amount, 2);
  for (const metric of ['price', 'ohlcv', 'trades', 'cvd', 'marketCap', 'openInterest', 'funding']) {
    assert.equal(profile[metric], null);
  }

  const conflicting = { index: 107, name: '@107', tokens: [151, 0] };
  reply = { ...fixture, universe: [...fixture.universe, conflicting] };
  const badIdentity = await readNativeSpot({ port });
  assert.equal(badIdentity.catalogue.status, 'unavailable');
  assert.match(badIdentity.catalogue.error, /Conflicting local spot market ID/);
  assert.deepEqual(badIdentity.catalogue.markets, []);

  reply = { ...fixture, universe: [{ ...conflicting, tokens: [149, 0] }] };
  assert.equal((await readNativeSpot({ port })).catalogue.status, 'unavailable');

  status = 307;
  assert.match((await readNativeSpot({ port })).catalogue.error, /HTTP 307/);
  assert.equal(requests.length, 4);
  assert.ok(requests.every(([, path]) => path === '/info'));
} finally {
  server.close();
  await once(server, 'close');
}

assert.equal((await readNativeSpot({ port })).catalogue.status, 'unavailable');
console.log('Hyperliquid native spot: local HTTP only, market identities, partial metrics and failure handling verified with fixtures');
