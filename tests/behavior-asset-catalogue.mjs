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

test('public catalogue uses confirmed canonical identities with USD caps at or above $1m', () => {
  const catalogue = { okx: scope([btc('okx', 'BTC-USDT'), { ...btc('okx', 'BTC-USDT-SWAP'), type:'perp' },
    { venue:'okx', base:'DOGE', quote:'USDT', id:'DOGE-USDT', type:'spot', active:true },
    { venue:'okx', base:'DOGE', quote:'USDT', id:'DOGE-OTHER', type:'spot', active:true }]) };
  const at = '2026-11-30T14:41:53Z';
  const options = { minCapUsd: 1e6, caps:{bitcoin:{usd:2e6,at},dogecoin:{usd:1e6,at}} };
  const all = searchAssets(catalogue, '', options);
  assert.deepEqual(all.assets.map(asset => asset.canonicalId), ['bitcoin','dogecoin']);
  assert.equal(all.hiddenUnverified, 1);
  assert.equal(searchAssets(catalogue, 'DOGE', options).assets.length, 1);
  assert.equal(searchAssets(catalogue, '', { ...options, offset:1, limit:1 }).assets[0].canonicalId, 'dogecoin');
  assert.equal(searchAssets(catalogue, '', { ...options, minCapUsd:1e6+1 }).total,1);
});

test('a Hyperliquid spot market requires both reviewed native token IDs', async () => {
  const { default: seed } = await import('../assets/venue-catalogue.json', { with: { type: 'json' } });
  const { resolveLogo } = await import('../assets/logo-resolver.mjs');
  const market = seed.catalogue.hyperliquid.find(scope => scope.scope === 'spot').markets
    .find(market => market.id === 'PURR/USDC');
  assert.equal(resolveLogo({ market })?.id, 'purr-2');
  assert.equal(resolveLogo({ market: { ...market, assetIds: ['other', market.assetIds[1]] } }), null);
  assert.equal(resolveLogo({ market: { ...market, assetIds: [market.assetIds[0], 'other'] } }), null);
  assert.equal(resolveLogo({ market: { ...market, assetIds: undefined } }), null);
});

test('price viewport limits visible candles to a readable width', async () => {
  const { initialPriceRange } = await import('../assets/instrument-charts.mjs');
  assert.deepEqual(initialPriceRange(120, 280), { from: 96, to: 121 });
  assert.deepEqual(initialPriceRange(20, 1400), { from: 0, to: 21 });
});

test('backfill prepends only distinct strictly older candles', async () => {
  const { prependPriceBars } = await import('../assets/instrument-charts.mjs');
  const current = [{ time:600 }, { time:900 }];
  assert.deepEqual(prependPriceBars(current, [{ time:300 }, { time:300 }, { time:900 }]), [{ time:300 }, ...current]);
  assert.equal(prependPriceBars(current, [{ time:300 }], 2), current);
});

test('the published seed includes 1000 distinct confirmed assets in stable 50-row pages', async () => {
  const { default: seed } = await import('../assets/venue-catalogue.json', { with: { type: 'json' } });
  const { default: snapshot } = await import('../assets/market-cap-snapshot.json', { with: { type: 'json' } });
  const { default: logos } = await import('../assets/market-logo-index.json', { with: { type: 'json' } });
  const { existsSync } = await import('node:fs');
  const { assets, total } = searchAssets(seed.catalogue, '', { limit: Infinity, caps: snapshot.assets, minCapUsd: 1_000_000 });
  assert.equal(total, 1000, 'confirmed assets');
  assert.equal(Object.keys(snapshot.assets).length, total);
  assert.equal(new Set(assets.map(asset => asset.canonicalId)).size, total);
  assert.ok(assets.every((asset, index) => asset.marketCap.usd >= 1_000_000 &&
    (index === 0 || assets[index - 1].marketCap.usd >= asset.marketCap.usd) &&
    asset.markets.some(market => market.active)));
  const displayed = assets.filter(asset => asset.logo);
  assert.equal(displayed.length, 444, 'confirmed unique catalogue logos');
  assert.deepEqual(new Set(displayed.map(asset => asset.canonicalId)), new Set(Object.keys(logos)));
  assert.equal(assets.find(asset => asset.canonicalId === 'beam-2')?.logo, 'beam-2.svg',
    'the gaming token has its own mark');
  assert.equal(assets.find(asset => asset.canonicalId === 'aave')?.logo, 'aave.svg');
  for (const id of ['connect-token-wct', 'usdtb', 'usds', 'sky']) {
    assert.equal(assets.find(asset => asset.canonicalId === id)?.logo, id + '.png');
    assert.equal(logos[id].emblem, id + '-emblem.svg');
  }
  for (const [id, source] of [['euro-coin', 'MetaMask'], ['saga-2', 'Cosmos Chain Registry contributors'], ['staked-ether', 'Smol'], ['starknet', '0xa3k5 / Token Icons']]) {
    assert.equal(assets.find(asset => asset.canonicalId === id)?.logo, id + '.svg');
    assert.equal(logos[id].attribution, source);
  }
  const { default: aliases } = await import('../scripts/reviewed-package-logo-identities.json', { with: { type: 'json' } });
  for (const [id, alias] of Object.entries(aliases)) {
    const asset = assets.find(asset => asset.canonicalId === id);
    assert.equal(asset?.ticker, alias.symbol, id);
    assert.equal(asset.logo, id + '.svg', id);
    assert.equal(logos[id].identitySource, alias.identitySource, id);
    assert.equal(logos[id].packageSymbol, alias.packageSymbol, id);
  }
  for (const id of ['canton-network', 'story-2', 'nexst', 'pi-network', 'sui', 'cyberconnect', 'usd1-wlfi', 'bitget-token', 'nvidia-xstock', 'paypal-usd']) {
    assert.equal(assets.find(asset => asset.canonicalId === id)?.logo, null, id);
  }
  const marketKeys = assets.flatMap(asset => asset.markets.map(market => [market.venue, market.type, market.id].join(':')));
  assert.equal(new Set(marketKeys).size, marketKeys.length);
  const paged = [];
  for (let offset = 0; offset < total; offset += 50) {
    const page = searchAssets(seed.catalogue, '', { offset, limit: 50, caps: snapshot.assets, minCapUsd: 1_000_000 });
    assert.equal(page.total, total);
    assert.equal(page.assets.length, 50);
    paged.push(...page.assets.map(asset => asset.key));
  }
  assert.deepEqual(paged, assets.map(asset => asset.key));
  for (const asset of displayed) {
    assert.equal(logos[asset.canonicalId]?.file, asset.logo);
    assert.ok(['CC0-1.0', 'MIT', 'ISC', 'CC-BY-4.0'].includes(logos[asset.canonicalId]?.license));
    assert.ok(existsSync(new URL('../assets/market-logos/' + asset.logo, import.meta.url)));
    const emblem = logos[asset.canonicalId]?.emblem;
    assert.equal(emblem, asset.canonicalId + '-emblem.svg');
    assert.ok(existsSync(new URL('../assets/market-logos/' + emblem, import.meta.url)));
  }
});

test('owner stablecoin display filter keeps only canonical USDT and USDC, does not remove pricing markets', () => {
  const market = (base,quote='USDT') => ({venue:'binance',id:base+quote,base,quote,type:'spot',active:true});
  const entries = [['BTC','bitcoin'],['USDC','usd-coin'],['USDT','tether'],['USDE','ethena-usde'],['FDUSD','first-digital-usd'],['U','united-stables'],['USDT0','usdt0'],['USDUC','unstable-coin'],['PAXG','pax-gold'],['RLUSD','ripple-usd']];
  const markets=entries.map(([base])=>market(base,base==='USDT'?'USDC':'USDT'));
  const registry={binance:Object.fromEntries(entries.map(([base,coinId],i)=>[markets[i].id,{base,quote:markets[i].quote,coinId}]))};
  const spread={owner:true,ownerIdentities:registry,limit:Infinity};
  const data={binance:scope(markets)};
  const original=searchAssets(data,'',spread);
  assert.equal(original.total,entries.length);
  const filtered=searchAssets(data,'',{...spread,hideStablecoins:true});
  assert.deepEqual(filtered.assets.map(a=>a.ticker).sort(),['BTC','PAXG','USDC','USDT','USDUC'].sort());
  assert.equal(searchAssets(data,'RLUSD',{...spread,hideStablecoins:true}).total,0);
  const hidden=original.assets.find(a=>a.ticker==='FDUSD');
  assert.equal(searchAssets(data,'',{...spread,hideStablecoins:true,only:new Set([hidden.key])}).total,0);
  assert.equal(filtered.assets.find(a=>a.ticker==='BTC').markets[0].quote,'USDT');
  assert.equal(searchAssets(data,'',spread).total,entries.length);
});

test('stablecoin filtering identifies reviewed native pairs without guessing from ticker', async () => {
  const { hideStablecoinCard } = await import('../assets/venue-catalogue.mjs');
  const native={venue:'hyperliquid',id:'@230',base:'USDH',quote:'USDC',type:'spot',active:true,assetIds:['0x54e00a5988577cb0b0c9ab0cb6ef7f4b','0x6d1e7cde53ba9467b783cb7c530ce054']};
  assert.equal(hideStablecoinCard({markets:[native]},{}),true);
  assert.equal(hideStablecoinCard({markets:[{...native,assetIds:['other','other']}]},{}),false);
  assert.equal(hideStablecoinCard({canonicalId:'binance-bridged-usdc-bnb-smart-chain',markets:[]},{}),true);
  assert.equal(hideStablecoinCard({canonicalId:'usd-coin',markets:[]},{}),false);
});
