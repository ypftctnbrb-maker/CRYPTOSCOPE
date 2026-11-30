import assert from 'node:assert/strict';
import { searchAssets } from '../assets/venue-catalogue.mjs';

const market = (venue, base, id, type = 'spot') => ({ venue, base, id, type, active: true });
const catalogue = {
  bybit: [{ markets: [market('bybit', 'BTC', 'BTCUSDT'), market('bybit', 'ETH', 'ETHUSDT'),
    market('bybit', 'XRP', 'XRPUSDT'), market('bybit', 'XRP', 'XRP-OTHER'), market('bybit', 'ZZZ', 'ZZZUSDT')] }],
  okx: [{ markets: [market('okx', 'BTC', 'BTC-USDT-SWAP', 'perp'), market('okx', 'ETH', 'ETH-USDT'),
    market('okx', 'XRP', 'XRP-USDT'), market('okx', 'AAA', 'AAA-USDT')] }],
};
const at = '2026-11-30T14:41:53Z';
const caps = { bitcoin: { usd: 100, at }, ethereum: { usd: 70, at }, 'xrp-xrp': { usd: 70, at } };
const all = searchAssets(catalogue, '', { caps }).assets;
assert.deepEqual(all.map(a => a.ticker), ['BTC', 'ETH', 'XRP', 'XRP', 'ZZZ', 'AAA']);
assert.deepEqual(all.slice(0, 3).map(a => a.markets.length), [2, 2, 2]);
assert.equal(all[2].canonicalId, 'xrp-xrp');
assert.equal(all[3].canonicalId, null);
assert.equal(all[3].marketCap, null);
assert.deepEqual(searchAssets(catalogue, 'XRP', { caps }).assets.map(a => a.marketCap?.usd ?? null), [70, null]);
console.log('Asset identity and cap ordering PASS');
