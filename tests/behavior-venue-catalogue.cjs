'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');

const market = (venue, type, id, base = 'SAME', active = true) => ({ venue, type, id, base, quote: 'USD', active });
const complete = (...markets) => ({ scope: 'spot', status: 'complete', markets });

test('the application loads its own packaged venue catalogue and keeps instrument identity', async () => {
  assert.match(fs.readFileSync('index.html', 'utf8'), /href="\.\/instruments\.html"/);
  const { searchCatalogue } = await import('../assets/venue-catalogue.mjs');
  const venues = ['bybit', 'okx', 'bitfinex', 'hyperliquid', 'mexc'];
  const entries = Object.fromEntries(venues.map(venue => [venue, [complete(market(venue, 'spot', 'pair'))]]));
  entries.hyperliquid[0].markets.push(market('hyperliquid', 'spot', '@129'));
  entries.bybit.push({ ...complete(market('bybit', 'perp', 'pair')), scope: 'linear' });
  assert.equal(searchCatalogue(entries, 'same').total, 7);
  assert.equal(searchCatalogue(entries, '@129').markets[0].venue, 'hyperliquid');
});

test('partial refresh keeps cached coverage and a complete refresh removes deleted instruments', async () => {
  const { reconcileScopes, searchCatalogue } = await import('../assets/venue-catalogue.mjs');
  const oldMarket = market('bybit', 'spot', 'old');
  const newMarket = market('bybit', 'spot', 'new');
  const old = [{ ...complete(oldMarket), retrievedAt: 'old-time' }];
  const partial = reconcileScopes(old, [{ scope: 'spot', status: 'partial', markets: [newMarket] }], 'new-time');
  assert.equal(partial[0].retrievedAt, 'old-time');
  assert.equal(searchCatalogue({ bybit: partial }, 'same').total, 2);
  const refreshed = reconcileScopes(partial, [complete(newMarket)], 'final-time');
  assert.deepEqual(searchCatalogue({ bybit: refreshed }, 'same').markets.map(item => item.id), ['new']);
});

test('a partial spot refresh removes explicitly inactive pairs and keeps unobserved pairs', async () => {
  const { reconcileScopes, searchAssets } = await import('../assets/venue-catalogue.mjs');
  const { inventory } = await import('../assets/venue-discovery.mjs');
  const bitcoin = market('bybit', 'spot', 'BTCUSDT', 'BTC');
  const unobserved = market('bybit', 'spot', 'ETHUSDT', 'ETH');
  const alternative = market('okx', 'spot', 'BTC-USDT', 'BTC');
  const previous = [{ ...complete(bitcoin, unobserved), retrievedAt: '2026-12-16T00:00:00Z' }];
  const unknown = market('bybit', 'spot', 'UNKNOWN', 'UNKNOWN', null);
  const incoming = inventory('spot', [{ ...bitcoin, active: false }, unknown]);
  assert.equal(incoming.status, 'partial');
  const bybit = reconcileScopes(previous, [incoming], '2026-12-17T00:00:00Z');
  const { assets } = searchAssets({ bybit, okx: [complete(alternative)] }, '');
  const btc = assets.find(asset => asset.canonicalId === 'bitcoin');
  const eth = assets.find(asset => asset.canonicalId === 'ethereum');
  assert.deepEqual(btc.markets.map(item => item.id), ['BTC-USDT']);
  assert.deepEqual(eth.markets.map(item => [item.id, item.stale]), [['ETHUSDT', true]]);

  const conflicting = inventory('spot', [bitcoin, { ...bitcoin, active: false }]);
  const cached = reconcileScopes(previous, [conflicting], '2026-12-17T00:00:00Z');
  assert.equal(cached[0].markets.find(item => item.id === bitcoin.id).stale, true);
  const next = reconcileScopes(bybit, [inventory('spot', [bitcoin, unknown])], '2026-12-17T01:00:00Z');
  assert.equal(next[0].markets.find(item => item.id === bitcoin.id).stale, undefined);
});

test('Bybit adapter uses native category and keeps missing metrics distinct from zero', async () => {
  const { bybitAdapter } = await import('../assets/bybit-market.mjs');
  const calls = [];
  const adapter = bybitAdapter({ ...market('bybit', 'perp', 'THINUSD'), inverse: true }, async url => {
    calls.push(new URL(url));
    return { time: 100, result: { list: [{ fundingRate: '0', openInterest: null, fundingRateTimestamp: '97' }] } };
  });
  assert.equal((await adapter.getFunding()).value, 0);
  assert.equal((await adapter.getOI()).value, null);
  assert.ok(calls.every(url => url.searchParams.get('category') === 'inverse' && url.searchParams.get('symbol') === 'THINUSD'));
});
