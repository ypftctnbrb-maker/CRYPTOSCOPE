import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchAssets } from '../assets/venue-catalogue.mjs';

const now = Date.UTC(2026, 11, 7);
const at = new Date(now).toISOString();
const pair = (base, type = 'spot', active = true) => ({ venue: 'bybit', type, id: base + 'USDT',
  base, quote: 'USDT', active });
const catalogue = { bybit: [{ markets: [pair('BTC'), pair('BTC', 'perp'), pair('ETH'),
  pair('SOL', 'perp')] }] };
const caps = {
  bitcoin: { usd: 228, priceUsd: 10, at },
  ethereum: { usd: 900, at },
  solana: { usd: 10000, priceUsd: 10, at },
};
const search = (query, values) => searchAssets(catalogue, query, { caps: values, valuedAt: now, limit: Infinity });

test('only identified spot assets with observed USD price and cap, without a count or cap floor', () => {
  assert.deepEqual(search('', caps).assets.map(a => a.key), ['BTC']);
  const updated = { ...caps, ethereum: { usd: 900, priceUsd: 5, at } };
  assert.deepEqual(search('', updated).assets.map(a => a.key), ['ETH', 'BTC']);
  assert.deepEqual(search('bitcoin', updated).assets.map(a => a.key), ['BTC']);
  assert.equal(search('bitcoin', updated).assets[0].markets.length, 2);
  assert.deepEqual(search('ETH', { ...updated, ethereum: { ...updated.ethereum,
    at: new Date(now + 3600000).toISOString() } }).assets, []);
});

test('catalogue refresh checks source aliases, both fields and provider date', async () => {
  const { loadCatalogueValuations } = await import('../assets/asset-live-values.mjs');
  const time = Math.floor(Date.now() / 1000);
  const controller = new AbortController();
  const result = await loadCatalogueValuations([
    { canonicalId: 'xrp-xrp' }, { canonicalId: 'ethereum' }, { canonicalId: 'bitcoin' },
  ], controller.signal, async (url, signal) => {
    assert.equal(signal, controller.signal);
    assert.equal(new URL(url).searchParams.get('ids'), 'ripple,ethereum,bitcoin');
    return { ripple: { usd: 1.13, usd_market_cap: 19, last_updated_at: time },
      ethereum: { usd_market_cap: 20, last_updated_at: time },
      bitcoin: { usd: 1, usd_market_cap: 20, last_updated_at: time + 3600 } };
  });
  assert.deepEqual(result, { 'xrp-xrp': { usd: 19, priceUsd: 1.13, at: new Date(time * 1000).toISOString() } });
});

test('invalid stored USD observations cannot block a valid catalogue refresh', async () => {
  const { mergeCatalogueValuations } = await import('../assets/asset-live-values.mjs');
  const fresh = { usd: 400, priceUsd: 20, at };
  const newer = { ...fresh, usd: 500, at: new Date(now + 5000).toISOString() };
  const stored = {
    bitcoin: { ...newer, at: new Date(now + 3600000).toISOString() },
    ethereum: { ...newer, priceUsd: 0 },
    solana: newer,
  };
  mergeCatalogueValuations(stored, { bitcoin: fresh, ethereum: fresh, solana: fresh }, now);
  assert.deepEqual(search('', stored).assets.map(asset => [asset.key, asset.marketCap]), [
    ['BTC', fresh], ['ETH', fresh],
  ]);
  assert.equal(stored.solana, newer);
});
