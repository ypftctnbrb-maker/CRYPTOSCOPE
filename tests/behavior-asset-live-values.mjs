import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createAssetValues, liveSpotMarkets, presentedQuote, readAssetValuations } from '../assets/asset-live-values.mjs';
import { searchAssets } from '../assets/venue-catalogue.mjs';

const now = 1796400000000;
const geckoRow = (usd, cap, milliseconds) => ({ usd, usd_market_cap: cap, last_updated_at: milliseconds / 1000 });

for (const offset of [900, 1000, 1001, 1500, -60_001]) {
  test('selected spot quote admission at offset ' + offset + ' ms', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
    let rendered;
    const market = { venue: 'bitfinex', id: 'BTCUSD', type: 'spot', quote: 'USD', active: true };
    const values = createAssetValues({
      loadQuote: async () => ({ source: 'Bitfinex spot', price: 42, timestamp: Date.now() + offset }),
      render: state => { rendered = state; },
    });
    try {
      values.select({ key: 'BTC', markets: [market] });
      t.mock.timers.tick(350);
      await Promise.resolve();
      assert.equal(rendered.checkingQuote, false);
      if (offset < -60_000 || offset > 1000) assert.equal(rendered.quote, null);
      else assert.deepEqual([rendered.quote.value, rendered.quote.at, rendered.quote.stale],
        [42, now + 350 + offset, false]);
    } finally {
      values.stop();
    }
  });
}

test('an older spot quote does not prevent a newer quote from a fallback venue', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const markets = [
    { venue: 'okx', id: 'BTC-USD', type: 'spot', quote: 'USD', active: true },
    { venue: 'bitfinex', id: 'BTCUSD', type: 'spot', quote: 'USD', active: true },
  ];
  const calls = [];
  let state;
  const values = createAssetValues({
    loadQuote: async market => {
      calls.push(market.venue);
      if (market === markets[0]) return calls.length === 1
        ? { source: 'OKX spot', price: 42, timestamp: now }
        : { source: 'OKX spot', price: 39, timestamp: now - 1000 };
      return { source: 'Bitfinex spot', price: 44, timestamp: Date.now() };
    },
    render: next => { state = next; },
  });
  try {
    values.select({ key: 'BTC', markets });
    t.mock.timers.tick(350);
    await Promise.resolve();
    assert.equal(state.quote.value, 42);
    t.mock.timers.tick(12000);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, ['okx', 'okx', 'bitfinex']);
    assert.deepEqual([state.quote.value, state.quote.source, state.quote.pair], [44, 'Bitfinex spot', 'BTCUSD']);
  } finally {
    values.stop();
  }
});

test('reselecting an asset adopts a newer catalogue cap and keeps live provenance on a timestamp tie', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const bitcoin = { key: 'BTC', canonicalId: 'bitcoin', verified: true, markets: [] };
  const withCap = (usd, at) => ({ ...bitcoin, marketCap: { usd, at: new Date(at).toISOString() } });
  let state;
  const values = createAssetValues({
    loadCap: async () => ({ bitcoin: geckoRow(42, 100, now - 1000) }),
    render: next => { state = next; },
  });
  const reselect = asset => {
    values.select({ key: 'ETH', markets: [] });
    values.select(asset);
  };
  try {
    values.select(bitcoin);
    t.mock.timers.tick(450);
    await Promise.resolve();
    assert.equal(state.cap.source, 'CoinGecko');
    reselect(withCap(90, now - 1000));
    assert.deepEqual([state.cap.value, state.cap.source], [100, 'CoinGecko']);
    reselect(withCap(110, now));
    assert.deepEqual([state.cap.value, state.cap.at, state.cap.source], [110, now, 'CoinGecko · snapshot']);
    reselect(withCap(95, now - 2000));
    assert.equal(state.cap.value, 110);
    values.select(withCap(120, now + 1000));
    assert.deepEqual([state.cap.value, state.cap.at, state.cap.source], [120, now + 1000, 'CoinGecko · snapshot']);
    values.select(withCap(119, now));
    assert.equal(state.cap.value, 120);
  } finally {
    values.stop();
  }
});

test('use a matching stable ID and source timestamp, leaving invalid cap absent', () => {
  const data = { pepe: geckoRow(0.000003, 1.2e9, now), bitcoin: geckoRow(51000, 1e12, now),
    tether: geckoRow(0.98, 1e11, now - 1000), 'usd-coin': geckoRow(1, 1e11, now + 31000),
    'zero-cap': geckoRow(0.123, 0, now), 'no-date': { usd_market_cap: 5000 } };
  const { cap, rates } = readAssetValuations(data, 'pepe', now);
  assert.deepEqual(cap, { value: 1.2e9, at: now });
  assert.equal(rates.USDT.value, 0.98);
  assert.equal(rates.USDC, undefined);
  for (const id of ['PEPE', 'zero-cap', 'no-date', '__proto__']) {
    assert.equal(readAssetValuations(data, id, now).cap, null);
  }
});

test('convert with a fresh USD rate, preserve the native unit when absent or stale', () => {
  const raw = { unit: 'USDT', value: 25, at: now, source: 'spot', pair: 'TOKENUSDT' };
  const rate = { at: now - 1000, value: 0.98 };
  const converted = presentedQuote(raw, { USDT: rate }, now);
  assert.equal(converted.approximate, true);
  assert.equal(converted.value, 24.5);
  assert.equal(converted.unit, 'USD');
  assert.equal(converted.fxAt, rate.at);
  assert.equal(converted.source, raw.source);
  assert.equal(presentedQuote(raw, {}, now).unit, 'USDT');
  assert.equal(presentedQuote(raw, { USDT: rate }, now + 300000).unit, 'USDT');
  assert.equal(presentedQuote(raw, {}, now + 61000).stale, true);
  assert.equal(presentedQuote({ ...raw, unit: 'USD' }, {}, now).approximate, false);
  assert.equal(presentedQuote({ ...raw, unit: 'EUR' }, {}, now).unit, 'EUR');
});

test('catalogue snapshot has unique verified USD valuations and native active spot bindings', () => {
  const read = name => JSON.parse(readFileSync(new URL('../assets/' + name + '.json', import.meta.url)));
  const { catalogue } = read('venue-catalogue');
  const { assets: caps, verifiedAt } = read('market-cap-snapshot');
  const output = searchAssets(catalogue, '', { caps, valuedAt: Date.parse(verifiedAt), limit: Infinity });
  assert.ok(output.total > 0);
  assert.equal(new Set(output.assets.map(asset => asset.canonicalId)).size, output.total);
  for (const asset of output.assets) {
    assert.ok(asset.verified && Object.hasOwn(caps, asset.canonicalId), asset.key);
    const markets = liveSpotMarkets(asset);
    assert.ok(markets.length > 0 && markets.length <= 5, asset.key);
    for (const market of markets) {
      assert.equal(market.type, 'spot');
      assert.equal(market.active, true);
      assert.ok(catalogue[market.venue].some(scope => scope.markets.some(row =>
        row.id === market.id && row.base === market.base && row.quote === market.quote && row.active === true)), asset.key);
    }
  }
});
