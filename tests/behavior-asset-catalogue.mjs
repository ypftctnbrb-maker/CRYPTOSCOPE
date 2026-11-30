import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchAssets, rankAssetSources } from '../assets/venue-catalogue.mjs';
import { groupCvdBars } from '../assets/instrument-charts.mjs';

const btc = (venue, id, stale = false) => ({ venue,id,base:'BTC',quote:'USDT',type:'spot',active:true,stale });
const scope = markets => [{ scope:'spot', status:'complete', retrievedAt:'2026-11-28T07:00:00Z', markets }];
test('verified IDs are grouped and other equal tickers stay separate', () => {
  const catalogue = { bybit:scope([btc('bybit','BTCUSDT',true), {...btc('bybit','ABCUSDT'),base:'ABC'}]),
    okx:scope([btc('okx','BTC-USDT'),{...btc('okx','ABC-USDT'),base:'ABC'},btc('okx','BTC-OTHER')]) };
  const verified = searchAssets(catalogue,'бик').assets;
  assert.equal(verified.length,0);
  const [bitcoin] = searchAssets(catalogue,'биткоин').assets;
  assert.equal(bitcoin.markets.length,2);
  assert.equal(searchAssets(catalogue,'ABC').total,2);
  assert.equal(searchAssets(catalogue,'BTC').total,2);
  assert.deepEqual(rankAssetSources(bitcoin).map(x=>x.venue),['okx','bybit']);
});
test('CVD rollups preserve extrema and split same-bucket resets instead of joining them',()=>{
  const b = (time, segment, open, high, low, close)=>({time,segment,open,high,low,close});
  assert.deepEqual(groupCvdBars([b(0,1,0,4,-1,2),b(300000,1,2,6,1,3),b(600000,2,0,2,-3,-1)],15),
    [b(0,2,0,2,-3,-1)]);
  assert.deepEqual(groupCvdBars([b(0,1,0,4,-1,2),b(300000,1,2,6,1,3)],15),[b(0,1,0,6,-1,3)]);
});

test('search exposes spot-only, perpetual-only and mixed coverage without merging unverified tickers', () => {
  const catalogue = {
    bybit: scope([btc('bybit', 'BTCUSDT'), { ...btc('bybit', 'SPOTUSDT'), base: 'SPOT' }]),
    okx: [{ ...scope([])[0], scope: 'perp', markets: [
      { ...btc('okx', 'BTC-USDT-SWAP'), type: 'perp' },
      { ...btc('okx', 'DERIV-USDT-SWAP'), base: 'DERIV', type: 'perp' },
      { ...btc('okx', 'SPOT-USDT-SWAP'), base: 'SPOT', type: 'perp' },
    ] }],
  };
  assert.deepEqual(searchAssets(catalogue, 'BTC').assets.map(asset => asset.marketTypes), [['spot', 'perp']]);
  assert.deepEqual(searchAssets(catalogue, 'DERIV').assets.map(asset => asset.marketTypes), [['perp']]);
  assert.deepEqual(searchAssets(catalogue, 'SPOT').assets.map(asset => asset.marketTypes), [['spot'], ['perp']]);
  assert.equal(rankAssetSources(searchAssets(catalogue, 'DERIV').assets[0], 'spot').length, 0);
});

test('discovery distinguishes dated and perpetual contracts at both providers', async () => {
  const { venues } = await import('../assets/venue-discovery-sources.mjs');
  const bybit = await venues.bybit(async url => {
    const category = new URL(url).searchParams.get('category');
    const list = category === 'linear' ? ['LinearPerpetual', 'LinearFutures'].map(contractType => ({
      symbol: contractType, baseCoin: 'BTC', quoteCoin: 'USDT', status: 'Trading', contractType,
    })) : [];
    return { retCode: 0, result: { list } };
  });
  assert.deepEqual(bybit.find(scope => scope.scope === 'linear').markets.map(market => market.type), ['perp', 'futures']);
  const okx = await venues.okx(async url => {
    const kind = new URL(url).searchParams.get('instType');
    return { code: '0', data: [{ instId: 'BTC-USDT-' + kind, state: 'live' }] };
  });
  assert.deepEqual(okx.flatMap(scope => scope.markets.map(market => market.type)), ['spot', 'perp', 'futures']);
});

test('the base asset shares its local logo across verified BTC quote pairs', () => {
  const catalogue = {
    okx: scope([btc('okx', 'BTC-USDT')]),
    bybit: scope([btc('bybit', 'BTCUSDT')]),
    bitfinex: scope([{ ...btc('bitfinex', 'BTCUSD'), quote: 'USD' }]),
  };
  const { assets } = searchAssets(catalogue, 'BTC');
  assert.equal(assets.length, 1);
  assert.equal(assets[0].logo, 'bitcoin.svg');
  assert.equal(assets[0].markets.length, 3);
});

test('Dogecoin logo is assigned only to reviewed spot markets', () => {
  const market = { venue: 'okx', type: 'spot', id: 'DOGE-USDT', base: 'DOGE', quote: 'USDT', active: true };
  const catalogue = { okx: scope([market, { ...market, id: 'DOGE-OTHER' }]) };
  const { assets } = searchAssets(catalogue, 'DOGE');
  assert.equal(assets.find(asset => asset.canonicalId === 'dogecoin')?.logo, 'dogecoin.svg');
  assert.equal(assets.find(asset => !asset.canonicalId)?.logo, null);
});
