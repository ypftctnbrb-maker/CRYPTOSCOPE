import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hyperliquidNativeCvdCatalogue } from '../assets/venue-discovery-sources.mjs';
import { binanceOwnerCatalogue, createBinanceOwnerRequest, isBinanceOwnerSpot, binanceCvdAdapter, asterOwnerCatalogue, asterCvdAdapter, createAsterOwnerRequest, isAsterOwnerMarket } from '../assets/binance-cvd.mjs';
import { searchAssets } from '../assets/venue-catalogue.mjs';
import { hyperliquidAdapter } from '../assets/hyperliquid-market.mjs';
import { windowCvd } from '../assets/numeric-cvd.mjs';
import { createPreviewWorker, ownerCvdConnectPolicy } from '../scripts/preview-market-worker.mjs';
const token = (index, name) => ({ index, name, tokenId: 'native-' + index, szDecimals: 2 });
const base = { tokens: [token(0,'USDC'),token(1,'PURR'),token(2,'HYPE'), token(3,'UBTC'), token(4,'USDT0')],
  universe: [{index:0,name:'PURR/USDC',tokens:[1,0]}, {index:107,name:'@107',tokens:[2,0]},
    {index:107,name:'@107',tokens:[2,0]}, {index:142,name:'@142',tokens:[3,0]}, {index:207,name:'@207',tokens:[2,4]},
    {index:208,name:'@208',tokens:[2,0]}] };
const meta = { universe:[{name:'BTC',szDecimals:5},{name:'HYPE',szDecimals:2}] };
const now = Date.UTC(2026,11,22,18,0,0);
const getCatalogue = (spot = base) => hyperliquidNativeCvdCatalogue(async (url, body) => {
  assert.equal(url,'https://api.hyperliquid.xyz/info');
  assert.ok(['spotMeta','meta'].includes(body.type));
  assert.deepEqual(Object.keys(body), ['type']);
  return body.type === 'spotMeta' ? spot : meta;
});
test('native owner CVD uses unique USDC spot token identity and native perp only',async()=>{
  const {hyperliquid:[spot,perp]} = await getCatalogue();
  assert.equal(spot.status,'complete');
  assert.deepEqual(spot.markets.map(m=>[m.id,m.base,m.quote]),[['PURR/USDC','PURR','USDC'],['@107','HYPE','USDC'],['@142','UBTC','USDC']]);
  assert.deepEqual(perp.markets.map(m=>[m.id,m.type,m.quote,m.settle]),[['BTC','perp','USDT','USDC'],['HYPE','perp','USDC','USDC']]);
  const {hyperliquid:[invalid]} = await getCatalogue({...base,universe:[...base.universe,{index:107,name:'@107',tokens:[3,0]}]});
  assert.equal(invalid.status,'unavailable');
  assert.deepEqual(invalid.markets,[]);
});
test('owner CVD computes actual taker-side samples, without fabricating coverage',async()=>{
  const {hyperliquid:[spot,perp]}=await getCatalogue();
  for(const market of [spot.markets[1],perp.markets[0]]){
    const rows=[{coin:market.id,tid:1,time:now-1000,px:'12.3',sz:'0.2',side:'B'},
      {coin:market.id,tid:2,time:now-350000,px:'10',sz:'0.1',side:'A'},
      {coin:market.id,tid:1,time:now-1000,px:'12.3',sz:'0.2',side:'B'},
      {coin:'OTHER',tid:3,time:now-1000,px:'1000',sz:'1',side:'B'}];
    const snapshot=await hyperliquidAdapter(market,async(url,signal,body)=>{
      assert.deepEqual(body,{type:'recentTrades',coin:market.id}); return rows;
    }).getTrades();
    const sample=duration=>windowCvd([{market,snapshot}],market.type,now-duration*60000,now,{quote:market.quote,flows:true,details:true,progressive:true,candidates:1});
    assert.deepEqual([sample(5).status,sample(5).buy,sample(5).sell,sample(5).value,sample(5).trades],['partial',2.46,0,2.46,1]);
    assert.deepEqual([sample(15).status,sample(15).buy,sample(15).sell,sample(15).value,sample(15).trades],['partial',2.46,1,1.46,2]);
  }
});
test('owner private profile opens only approved direct public origins, never server market relay', async()=>{
  const worker=createPreviewWorker({'index.html':['text/html',false,'PGgxPkNW RDwvaDE+'.replace(/ /g,''),'"test"']},{},()=>{throw Error('No relay allowed')},{noMarketData:true,ownerCvd:true});
  const html=await worker.fetch(new Request('https://example.test/'));
  function checkPolicy(response, connections) {
    const directives = response.headers.get('content-security-policy').split(';').map(v => v.trim()).filter(Boolean);
    assert.deepEqual(directives.sort(), [
      "default-src 'none'", "script-src 'self'", "img-src 'self'", "style-src 'self' 'unsafe-inline'",
      "base-uri 'none'", "object-src 'none'", "form-action 'none'", connections,
      "frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com",
    ].sort());
  }
  checkPolicy(html, ownerCvdConnectPolicy);
  assert.match(ownerCvdConnectPolicy,/https:\/\/data-api\.binance\.vision/);
  for (const host of ['https://fapi.binance.com','https://sapi.asterdex.com','https://fapi.asterdex.com','https://api.alternative.me']) assert.ok(ownerCvdConnectPolicy.includes(host));
  assert.ok(!ownerCvdConnectPolicy.split(' ').includes('https://api.binance.com'));
  assert.doesNotMatch(ownerCvdConnectPolicy,/data\.binance\.vision|bybit|okx|mexc|bitfinex/);
  const isolated=createPreviewWorker({'index.html':['text/html',false,'PGgxPkNW RDwvaDE+'.replace(/ /g,''),'"test"']},{},()=>{throw Error('No relay allowed')},{noMarketData:true});
  checkPolicy(await isolated.fetch(new Request('https://example.test/')), "connect-src 'self'");
  for(const path of ['/market-data/valuation?asset=bitcoin','/market-data/bitfinex/klines','/assets/venue-catalogue.json']) assert.equal((await worker.fetch(new Request('https://example.test'+path))).status,404);
});

test('owner Binance catalogue uses active native USDT spot IDs; no unreviewed ticker joins',async()=>{
  const row=base=>({baseAsset:base,quoteAsset:'USDT',symbol:base+'USDT',status:'TRADING',isSpotTradingAllowed:true});
  const result=await binanceOwnerCatalogue(async url=>{
    assert.equal(url,'https://data-api.binance.vision/api/v3/exchangeInfo?permissions=SPOT');
    return {symbols:[row('BTC'),row('ETH'),row('HYPE'),row('BTC'),
      {...row('SOL'),status:'BREAK'},{...row('DOGE'),isSpotTradingAllowed:false},
      {...row('BAD'),symbol:'WRONGUSDT'},{...row('USDC'),quoteAsset:'USD'}]};
  });
  const markets=result.binance[0].markets;
  assert.deepEqual(markets.map(m=>m.id),['BTCUSDT','ETHUSDT','HYPEUSDT']);
  assert.ok(markets.every(isBinanceOwnerSpot));
  const hyper=await getCatalogue();
  const assets=searchAssets({...hyper,...result},'',{limit:Infinity}).assets;
  assert.equal(assets.find(a=>a.key==='BTC').markets.length,2);
  assert.equal(assets.filter(a=>a.ticker==='HYPE').length,3); // unreviewed spot/perp IDs stay distinct
  const market=markets[0], end=now, start=end-300000;
  const adapter=binanceCvdAdapter(market,async url=>{
    const params=new URL(url).searchParams;
    assert.equal(params.get('symbol'),'BTCUSDT');
    return Array.from({length:5},(_,i)=>[start+i*60000,1,1,1,1,'4',start+(i+1)*60000-1,'10',3,'2','6','0']);
  },undefined,{now:()=>end});
  const snapshot=await adapter.getMinutes(start,end);
  const c=windowCvd([{market,snapshot}],'spot',start,end,{candidates:1,quote:'USDT',flows:true,details:true,progressive:true});
  assert.deepEqual([c.status,c.buy,c.sell,c.value,c.trades],['complete',30,20,10,15]);
});
test('owner Binance only uses fixed public routes and does not retry denial',async()=>{
  let count=0; const get=createBinanceOwnerRequest(async()=>{count++;throw Object.assign(Error('denied'),{status:451});});
  await assert.rejects(get('https://api.binance.com/api/v3/klines'),/Unapproved/);
  await assert.rejects(get('https://data-api.binance.vision/api/v3/klines'),/denied/);
  await assert.rejects(get('https://data-api.binance.vision/api/v3/ticker/price'),/denied/);
  assert.equal(count,1);
});

test('Aster native USDT spot and linear crypto perp are separate; exact closed-minute CVD',async()=>{
  const row=base=>({baseAsset:base,quoteAsset:'USDT',symbol:base+'USDT',status:'TRADING',symbolType:0,
    contractType:'PERPETUAL',marginAsset:'USDT',underlyingType:'COIN',underlyingSubType:['Top']});
  const result=await asterOwnerCatalogue(async url=>{
    assert.match(url,/^https:\/\/[sf]api\.asterdex\.com\/[a-z]+\/v3\/exchangeInfo$/);
    return {symbols:[row('BTC'),row('ETH'),{...row('AAPL'),symbolType:1},
      {...row('XAU'),symbolType:1},{...row('SOL'),status:'SETTLING'},row('TEST') ]};
  });
  const markets=result.aster.flatMap(s=>s.markets);
  assert.deepEqual(markets.map(m=>[m.type,m.id]),[['spot','BTCUSDT'],['spot','ETHUSDT'],['perp','BTCUSDT'],['perp','ETHUSDT']]);
  assert.ok(markets.every(isAsterOwnerMarket));
  for (const market of markets.filter(m=>m.id==='BTCUSDT')) {
    const start=now-300000;
    const adapter=asterCvdAdapter(market,async url=>{
      const target=new URL(url);
      assert.equal(target.host,market.type==='spot'?'sapi.asterdex.com':'fapi.asterdex.com');
      return Array.from({length:5},(_,i)=>[start+i*60000,1,1,1,1,'4',start+(i+1)*60000-1,'10',3,'2','6','0']);
    },{now:()=>now});
    const snapshot=await adapter.getMinutes(start,now);
    assert.equal(snapshot.source,'Aster '+market.type+' · BTCUSDT');
    const c=windowCvd([{market,snapshot}],market.type,start,now,{candidates:1,quote:'USDT',flows:true,details:true,progressive:true});
    assert.deepEqual([c.status,c.buy,c.sell,c.value,c.trades],['complete',30,20,10,15]);
  }
  let requests=0;
  const get=createAsterOwnerRequest(async()=>{requests++;throw Object.assign(Error('denied'),{status:403});});
  await assert.rejects(get('https://fapi.asterdex.com/fapi/v3/order'),/Unapproved/);
  await assert.rejects(get('https://fapi.asterdex.com/fapi/v3/klines'),/denied/);
  await assert.rejects(get('https://fapi.asterdex.com/fapi/v3/ticker/price'),/denied/);
  assert.equal(requests,1);
});

test('owner CVD matrix shares an aligned cutoff, exact source flows and distinct periods',async()=>{
  const {windowCvdMatrix,cvdTimeframes}=await import('../assets/numeric-cvd.mjs');
  const min=60000, end=now, oneDay=1440, oneWeek=10080;
  const bins=(duration,resolution,buy,sell)=>Array.from({length:duration/resolution},(_,i)=>({
    time:end-duration*min+i*resolution*min,buy,sell,count:2,...(resolution===60&&{resolution:60*min}),
  }));
  const binance={venue:'binance',base:'BTC',type:'spot',quote:'USDT'};
  const aster={...binance,venue:'aster'};
  const hyper={...binance,venue:'hyperliquid'};
  const wrapped=(market,minutes)=>({market,snapshot:{unit:market.quote,minutes}});
  const short=[wrapped(binance,bins(oneDay,1,'10.1','2.1')),wrapped(aster,bins(oneDay,1,'3.2','4.2'))];
  const weekly=[wrapped(binance,bins(oneWeek,60,'606','126')),wrapped(aster,bins(oneWeek,60,'192','252'))];
  const observed={market:hyper,snapshot:{unit:'USDT',trades:[{id:'a',time:end-1,quantity:100,side:'Sell'}]}};
  const foreign=wrapped({...aster,quote:'USDC'},bins(oneDay,1,'999','0'));
  const perp=wrapped({...aster,type:'perp'},bins(oneDay,1,'999','0'));
  const matrix=windowCvdMatrix([...short,observed,foreign,perp],[...weekly,observed], 'spot',end+1234,{quote:'USDT',candidates:3});
  assert.deepEqual(matrix.map(row=>row.minutes),cvdTimeframes);
  for(const row of matrix){
    assert.equal(row.end,end);
    assert.equal(row.start,end-row.minutes*min);
    const c=row.result;
    assert.deepEqual([c.status,c.complete,c.value],['confirmed',2,7*row.minutes]);
    assert.ok(Math.abs(c.buy - 13.3*row.minutes)<1e-8);
    assert.ok(Math.abs(c.sell - 6.3*row.minutes)<1e-8);
    // Hyperliquid's observed executions are processed and reported separately;
    // they are not added as if a full interval had been received.
    const partial=c.sourceCoverage.find(s=>s.venue==='hyperliquid');
    assert.deepEqual([partial.complete,partial.value,partial.sell],[false,-100,100]);
  }
  const empty=windowCvdMatrix([],[],'spot',end,{quote:'USDT',candidates:2});
  assert.ok(empty.every(row=>row.result.value===null&&row.result.status==='unavailable'));
  const zero=windowCvdMatrix([wrapped(binance,bins(oneDay,1,'0','0'))],
    [wrapped(binance,bins(oneWeek,60,'0','0'))],'spot',end,{quote:'USDT',candidates:1});
  assert.ok(zero.every(row=>row.result.status==='complete'&&row.result.value===0));
  const missingWeek=windowCvdMatrix(short,[],'spot',end,{quote:'USDT',candidates:2});
  assert.ok(missingWeek.slice(0,7).every(row=>row.result.status==='complete'));
  assert.equal(missingWeek[7].result.status,'unavailable');
});

test('owner CVD does not present the same incomplete recent trades as eight window totals',async()=>{
  const {windowCvdMatrix}=await import('../assets/numeric-cvd.mjs');
  const market={venue:'hyperliquid',id:'@107',base:'HYPE',quote:'USDC',type:'spot'};
  const snapshot={unit:'USDC',trades:[
    {id:'a',time:now-120000,quantity:125,side:'Buy'},
    {id:'b',time:now-60000,quantity:25,side:'Sell'},
  ]};
  const source={market,snapshot};
  const matrix=windowCvdMatrix([source],[source],'spot',now,{quote:'USDC',candidates:1});
  assert.equal(matrix.length,8);
  for(const {result} of matrix){
    assert.deepEqual([result.status,result.value,result.buy,result.sell,result.complete],['partial',null,null,null,0]);
    assert.deepEqual([result.sourceCoverage[0].value,result.sourceCoverage[0].trades],[100,2]);
  }
});

test('owner chart uses native OHLCV for Binance and Aster, without touching CVD or mixing markets',async()=>{
  const {ownerKlineAdapter}=await import('../assets/binance-cvd.mjs');
  const {candlePlan, candleBucket, shiftCandle, chartTimeframes,normalizeHistory}=await import('../assets/candle-history.mjs');
  const spot={venue:'binance',type:'spot',base:'BTC',quote:'USDT',id:'BTCUSDT',active:true};
  const markets=[spot,{...spot,venue:'aster'},{...spot,venue:'aster',type:'perp',linear:true,settle:'USDT'}];
  for(const market of markets) {
    for(const frame of chartTimeframes){
      const plan=candlePlan(market.venue,market.type,frame);
      assert.equal(plan.minutes,frame);
      const chart=ownerKlineAdapter(market,async url=>{
        const target=new URL(url), query=target.searchParams;
        assert.equal(target.host,market.venue==='binance'?'data-api.binance.vision':market.type==='spot'?'sapi.asterdex.com':'fapi.asterdex.com');
        assert.equal(query.get('symbol'),market.id); assert.equal(query.get('interval'),plan.interval);
        const t=candleBucket(Math.floor(Number(query.get('endTime'))/1000),frame);
        return [[t*1000,'10','13','9','12','2',shiftCandle(t,frame)*1000-1,'20',3,'1','10','0']];
      },{now:()=>now});
      const result=await chart.getCandles(undefined,frame);
      assert.equal(result.unit,'BTC'); assert.equal(result.transport,'rest'); assert.equal(result.candles.length,1);
      assert.deepEqual(result.candles.map(({open,high,low,close,volume})=>[open,high,low,close,volume]),[[10,13,9,12,2]]);
      const before=result.candles[0].time;
      assert.ok((await chart.getOlderCandles(before,undefined,frame)).every(c=>c.time<before));
      assert.equal(normalizeHistory(result.candles,frame,now/1000).length,1);
    }
  }
  assert.throws(()=>ownerKlineAdapter({...spot,active:false}),/Unsupported/);
});

test('owner catalogue restores spot cards and local artwork without joining markets by ticker',async()=>{
  const {resolveGraphicLogo}=await import('../assets/logo-resolver.mjs');
  const doge={venue:'binance',type:'spot',base:'DOGE',quote:'USDT',id:'DOGEUSDT',active:true};
  const scope=markets=>[{scope:'spot',markets,retrievedAt:new Date(now).toISOString()}];
  const cat={binance:scope([doge]),aster:scope([{...doge,venue:'aster'},{...doge,venue:'aster',base:'ETH',id:'ETHUSDT',type:'perp'}])};
  const {assets,total}=searchAssets(cat,'',{owner:true,limit:Infinity});
  assert.equal(total,1);
  assert.ok(assets.every(a=>a.ticker==='DOGE'&&a.logo==='dogecoin.svg'&&a.graphicLogo&&!a.canonicalId&&a.markets.length===1));
  assert.equal(resolveGraphicLogo('DOGE').emblem,'dogecoin-emblem.svg');
  assert.equal(resolveGraphicLogo('NOT-A-KNOWN-TICKER'),null);
});

test('owner capitalization orders every page by real USD cap, unknown last, without ticker joins',async()=>{
  const {ownerValuationIds,loadOwnerCapitalizations}=await import('../assets/owner-capitalization.mjs');
  const spot=(venue,id,base,quote='USDT',assetIds)=>({venue,id,base,quote,active:true,type:'spot',...(assetIds&&{assetIds})});
  const scope=markets=>[{scope:'spot',markets,retrievedAt:new Date(now).toISOString()}];
  const cat={binance:scope([spot('binance','DOGEUSDT','DOGE'),spot('binance','BTCUSDT','BTC'),spot('binance','AAAUSDT','AAA')]),
    aster:scope([spot('aster','DOGEUSDT','DOGE'),spot('aster','ETHUSDT','ETH')]),
    hyperliquid:scope([spot('hyperliquid','@1234','DOGE','USDC',['new','quote'])])};
  const ids={binance:{DOGEUSDT:{base:'DOGE',quote:'USDT',coinId:'dogecoin'}},
    aster:{DOGEUSDT:{base:'DOGE',quote:'USDT',coinId:'unrelated-doge'}},
    hyperliquid:{'@1234':{base:'DOGE',quote:'USDC',coinId:'dogecoin',assetIds:['old','quote']}}};
  const assets=searchAssets(cat,'',{owner:true,ownerIdentities:ids,limit:Infinity}).assets;
  const keys=ownerValuationIds(assets,ids);
  assert.equal(keys.size,4);
  const values={bitcoin:1000,ethereum:500,dogecoin:100,'unrelated-doge':10};
  const caps=await loadOwnerCapitalizations(assets,undefined,async batch=>Object.fromEntries(batch.map(({canonicalId:k})=>[k,{usd:values[k],priceUsd:1,at:new Date(now).toISOString()}])),ids);
  const sorted=searchAssets(cat,'',{owner:true,ownerIdentities:ids,caps,limit:Infinity}).assets;
  assert.deepEqual(sorted.map(a=>a.marketCap?.usd??null),[1000,500,100,10,null]);
  assert.deepEqual(searchAssets(cat,'',{owner:true,ownerIdentities:ids,caps,offset:2,limit:2}).assets.map(a=>a.marketCap.usd),[100,10]);
  assert.equal(sorted.filter(a=>a.ticker==='DOGE').length,2);
  assert.ok(sorted.filter(a=>a.ticker==='DOGE').every(a=>a.markets.length===1&&!a.canonicalId));
  assert.match(ownerCvdConnectPolicy,/https:\/\/api\.coingecko\.com/);
});

test('owner capitalization batches once per ID and stops on rate limiting',async()=>{
  const {loadOwnerCapitalizations}=await import('../assets/owner-capitalization.mjs');
  const assets=Array.from({length:420},(_,i)=>({key:'asset-'+i,canonicalId:'coin-'+i,markets:[]}));
  const calls=[];
  const result=await loadOwnerCapitalizations(assets,undefined,async batch=>{
    calls.push(batch.length);
    if(calls.length===2) throw Object.assign(Error('limited'),{status:429});
    return Object.fromEntries(batch.map(({canonicalId:k})=>[k,{usd:1,priceUsd:1,at:new Date(now).toISOString()}]));
  });
  assert.deepEqual(calls,[200,200]);
  assert.equal(Object.keys(result).length,200);
});

test('owner display names follow exact valuation identity, not a ticker-only guess', async () => {
  const { ownerMarketName } = await import('../assets/asset-valuation-ids.mjs');
  const ada = { venue:'binance', id:'ADAUSDT', base:'ADA', quote:'USDT', type:'spot', active:true };
  assert.equal(ownerMarketName(ada,null),'Cardano');
  assert.equal(ownerMarketName({...ada,id:'ADAOTHER'},null),null);
  const scope=markets=>[{scope:'spot',markets,retrievedAt:new Date(now).toISOString()}];
  const cat={binance:scope([ada]),aster:scope([{...ada,venue:'aster',id:'ADAUSDT'}])};
  const cards=searchAssets(cat,'',{owner:true,limit:Infinity}).assets;
  assert.equal(cards.length,1);
  assert.equal(cards[0].markets[0].venue,'binance');
  assert.equal(cards[0].name,'Cardano');
  assert.equal(searchAssets(cat,'Cardano',{owner:true}).total,1);
  assert.ok(cards.every(card=>card.canonicalId===null&&card.verified===false));
  const hl={venue:'hyperliquid',id:'@123',base:'ADA',quote:'USDC',type:'spot',active:true,assetIds:['new-id','usdc']};
  const identities={hyperliquid:{'@123':{base:'ADA',quote:'USDC',coinId:'cardano',assetIds:['old-id','usdc']}}};
  assert.equal(ownerMarketName(hl,null,identities,{cardano:'Cardano'}),null);
});

// Presentation deduplication must not authorize cross-market CVD joins.
test('owner shows one HYPE card before pagination without combining native market identities', async () => {
  const registry = (await import('../assets/owner-cap-identities.json', { with: { type: 'json' } })).default;
  const row = registry.markets.hyperliquid['@107'];
  const spot = (venue, id, base, quote, assetIds) => ({venue,id,base,quote,type:'spot',active:true,...(assetIds&&{assetIds})});
  const scope = markets => [{scope:'spot',markets,retrievedAt:new Date(now).toISOString()}];
  const catalogue = {binance:scope([spot('binance','HYPEUSDT','HYPE','USDT')]),
    hyperliquid:scope([spot('hyperliquid','@107','HYPE','USDC',row.assetIds)])};
  const {assets,total} = searchAssets(catalogue,'HYPE',{owner:true,limit:1});
  assert.equal(total,1);
  assert.equal(assets[0].markets.length,1);
  assert.equal(assets[0].displayKeys.length,2);
  for(const key of assets[0].displayKeys) assert.equal(searchAssets(catalogue,'',{owner:true,only:new Set([key])}).total,1);
  // The original native catalogue remains untouched.
  assert.equal(catalogue.binance[0].markets.length + catalogue.hyperliquid[0].markets.length,2);
  assert.equal(searchAssets(catalogue,'',{owner:true,offset:1,limit:1}).assets.length,0);
});

test('owner catalogue restores dated real cache, preserves caps and stale markets across a failed refresh', async () => {
  const { readOwnerSnapshot, mergeOwnerSnapshots, ownerCapsForAssets } = await import('../assets/owner-catalogue-cache.mjs');
  const { reconcileScopes } = await import('../assets/venue-catalogue.mjs');
  const market={venue:'binance',type:'spot',id:'BTCUSDT',base:'BTC',quote:'USDT',active:true};
  const at=new Date(now-60000).toISOString();
  const snapshot={schema:1,at,catalogue:{binance:[{scope:'spot',status:'complete',markets:[market],retrievedAt:at}]},caps:{bitcoin:{usd:1000,priceUsd:1,at}}};
  const restored=readOwnerSnapshot(snapshot,now);
  assert.equal(restored.catalogue.binance[0].markets[0].stale,true);
  const scopes=reconcileScopes(restored.catalogue.binance,[{scope:'spot',status:'unavailable',markets:[]}],new Date(now).toISOString());
  assert.equal(scopes[0].markets.length,1);
  const catalogue={binance:scopes};
  const assets=searchAssets(catalogue,'',{owner:true,limit:Infinity}).assets;
  assert.equal(ownerCapsForAssets(assets,restored.caps).BTC.usd,1000);
  assert.equal(readOwnerSnapshot({...snapshot,at:new Date(now-8*86400000).toISOString()},now).catalogue.binance,undefined);
  const newer=readOwnerSnapshot({...snapshot,at:new Date(now).toISOString(),caps:{bitcoin:{usd:2000,priceUsd:2,at:new Date(now).toISOString()}}},now);
  assert.equal(mergeOwnerSnapshots(restored,newer).caps.bitcoin.usd,2000);
  assert.equal(mergeOwnerSnapshots(newer,restored).caps.bitcoin.usd,2000);
  assert.equal(reconcileScopes(scopes,[{scope:'spot',status:'complete',markets:[]}],new Date(now).toISOString())[0].markets.length,0);
});

test('owner dated bootstrap has the measured complete catalogue, actual caps and one HYPE', async () => {
  const { readFileSync } = await import('node:fs');
  const { gunzipSync } = await import('node:zlib');
  const { readOwnerSnapshot, ownerCapsForAssets } = await import('../assets/owner-catalogue-cache.mjs');
  const seed = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/issue-128/owner-market-seed.json.gz',import.meta.url))));
  const restored = readOwnerSnapshot(seed, Date.parse(seed.at));
  const assets = searchAssets(restored.catalogue,'',{owner:true,limit:Infinity}).assets;
  const caps = ownerCapsForAssets(assets,restored.caps);
  const ranked = searchAssets(restored.catalogue,'',{owner:true,caps,limit:Infinity}).assets;
  assert.equal(ranked.length,892);
  assert.equal(Object.keys(caps).length,575);
  assert.deepEqual(ranked.slice(0,2).map(x=>x.ticker),['BTC','ETH']);
  assert.equal(ranked.filter(x=>x.ticker==='HYPE').length,1);
  assert.ok(ranked.every(a=>a.markets.every(m=>m.stale)));
  assert.ok(ranked.every((a,i)=>i===0||(ranked[i-1].marketCap?.usd??-1)>=(a.marketCap?.usd??-1)));
});

test('owner CVD publishes completed short history without waiting for weekly history', async () => {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  const { windowCvdMatrix } = await import('../assets/numeric-cvd.mjs');
  const source = await readFile(new URL('../assets/instruments.mjs', import.meta.url), 'utf8');
  // Exercise the real asynchronous controller, detached from DOM and external APIs.
  const start = source.indexOf('  async function refreshCvd() {');
  const end = source.indexOf('  async function connectMarket(', start);
  assert.ok(start >= 0 && end > start);
  const day = 86400000, week = 7 * day;
  const controller = new AbortController();
  const market = { venue: 'binance', id: 'BTCUSDT', quote: 'USDT', type: 'spot' };
  const key = (_market, length) => 'binance:BTCUSDT:' + length;
  let releaseWeek, weeklyStarted = false;
  const weeklyGate = new Promise(resolve => { releaseWeek = resolve; });
  const snapshots = new Map(), records = new Map(), pendingSources = new Set(), published = [];
  let cutoff;
  const scope = {
    signal: controller.signal, refreshing: false, lastRefreshAt: 0, ownerCvd: true, duration: 300000,
    Date: { now: () => Date.UTC(2026, 11, 24, 12, 0, 15) },
    cvdDayMs: day, cvdWeekMs: week, feeds: [], minuteSnapshots: snapshots, sourceRecords: records,
    pendingSources, marketKey: () => 'binance:BTCUSDT', minuteKey: key,
    minuteFeeds: [{ market, adapter: { async getMinutes(start, end) {
      if (end - start === week) { weeklyStarted = true; await weeklyGate; }
      const resolution = end - start === week ? 3600000 : 60000;
      const scale = resolution / 60000;
      return { unit: 'USDT', minutes: Array.from({ length: (end - start) / resolution }, (_, i) =>
        ({ time: start + i * resolution, resolution, buy: String(7 * scale), sell: String(3 * scale), count: 2 * scale })) };
    } } }],
    marketSpec: (_market, end, length) => {
      cutoff = Math.floor(end / 60000) * 60000;
      return { windowStart: cutoff - length, windowEnd: cutoff };
    },
    assess: (_market, snapshot) => snapshot,
    marketSources: { async fetch({ spec, load }) { await load(controller.signal); return { status: 'healthy', windowEnd: spec.windowEnd }; } },
    publish(end) {
      const observed = length => records.has(key(market,length)) ? [{ market, snapshot: snapshots.get(key(market,length)) }] : [];
      const rows = windowCvdMatrix(observed(day), observed(week), 'spot', end, { quote: 'USDT', candidates: 1 });
      published.push({ end, day: records.has(key(market, day)), week: records.has(key(market, week)),
        pending: [...pendingSources], rows });
    },
    repairRequested: false, timer: null, setTimeout: () => 1,
  };
  const run = vm.runInNewContext(source.slice(start, end) + '\nrefreshCvd', scope);
  const work = run();
  try {
    for (let i=0; i<10 && !weeklyStarted; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(weeklyStarted, true, 'weekly history is deliberately still pending');
    const short = published.find(row => row.day && !row.week);
    assert.ok(short, 'day result must be published before the weekly promise resolves');
    assert.equal(short.pending.includes(key(market, week)), true);
    assert.equal(short.pending.includes(key(market, day)), false);
    for (const row of short.rows.slice(0, -1)) {
      assert.equal(row.end, cutoff);
      assert.deepEqual([row.result.status, row.result.buy, row.result.sell, row.result.value],
        ['complete', 7 * row.minutes, 3 * row.minutes, 4 * row.minutes]);
    }
    assert.equal(short.rows.at(-1).result.value, null);
    assert.equal(records.get(key(market,day)).windowEnd, cutoff);
  } finally { releaseWeek(); await work; }
  const last = published.at(-1);
  assert.equal(last.day, true);
  assert.equal(last.week, true);
  assert.equal(last.pending.length, 0);
  assert.deepEqual([last.rows.at(-1).result.status, last.rows.at(-1).result.value], ['complete', 40320]);
  assert.equal(records.get(key(market,week)).windowEnd, cutoff);
});

test('independently reviewed HYPE and ASTER identities retain all eligible spot CVD sources without changing chart identity', async () => {
  const { readFileSync } = await import('node:fs');
  const { gunzipSync } = await import('node:zlib');
  const { windowCvdMatrix } = await import('../assets/numeric-cvd.mjs');
  const seed = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/issue-128/owner-market-seed.json.gz',import.meta.url))));
  const cards = searchAssets(seed.catalogue,'',{owner:true,limit:Infinity}).assets;
  const hype = cards.find(asset=>asset.ticker==='HYPE');
  const aster = cards.find(asset=>asset.ticker==='ASTER');
  const native = market=>[market.venue,market.type,market.id,market.quote].join(':');
  assert.deepEqual(hype.markets.map(native),['hyperliquid:spot:@107:USDC']);
  assert.deepEqual(hype.cvdMarkets.filter(m=>m.type==='spot').map(native).sort(),['binance:spot:HYPEUSDT:USDT','hyperliquid:spot:@107:USDC']);
  assert.deepEqual(hype.cvdMarkets.filter(m=>m.type==='perp').map(native),['hyperliquid:perp:HYPE:USDC']);
  assert.deepEqual(aster.cvdMarkets.map(native).sort(),['aster:spot:ASTERUSDT:USDT','binance:spot:ASTERUSDT:USDT']);
  assert.equal(aster.markets.length,1);
  const row = (market,buy,sell) => ({market,snapshot:{unit:market.quote,minutes:Array.from({length:5},(_,i)=>({time:now-300000+i*60000,buy,sell,count:1}))}});
  const asterRows=aster.cvdMarkets.map(market=>row(market,'7','3'));
  const combined=windowCvdMatrix(asterRows,[],'spot',now,{quote:'USDT',candidates:2})[0].result;
  assert.deepEqual([combined.status,combined.complete,combined.buy,combined.sell,combined.value],['complete',2,70,30,40]);
  const hypeRows=hype.cvdMarkets.map(market=>row(market,'7','3'));
  for(const quote of ['USDT','USDC']){
    const result=windowCvdMatrix(hypeRows,[],'spot',now,{quote,candidates:1})[0].result;
    assert.deepEqual([result.status,result.complete,result.buy,result.sell,result.value],['complete',1,35,15,20]);
  }
  const corrupted=structuredClone(seed.catalogue);
  corrupted.hyperliquid.find(s=>s.scope==='spot').markets.find(m=>m.id==='@107').assetIds[0]='another-token';
  const invalid=searchAssets(corrupted,'HYPE',{owner:true,limit:Infinity}).assets;
  assert.ok(invalid.every(card=>!card.cvdMarkets||!card.cvdMarkets.some(m=>m.venue==='hyperliquid')));
  const purr=cards.find(card=>card.ticker==='PURR');
  assert.deepEqual(purr.cvdMarkets.map(native).sort(),['hyperliquid:perp:PURR:USDC','hyperliquid:spot:PURR/USDC:USDC']);
  assert.ok(cards.filter(card=>!['ASTER','HYPE','PURR','SOL','BNB','USD1','GIGGLE','ALLO','BANK','HEMI','BREV','OPEN','AT','BANANAS31','BICO','BIO','BMT','DEXE','FORM','KERNEL','MMT','TUT'].includes(card.ticker)).every(card=>card.cvdMarkets===undefined));
});

test('owner SOL keeps its existing card but includes the independently reviewed Aster native spot', async () => {
  const { readFileSync } = await import('node:fs');
  const { gunzipSync } = await import('node:zlib');
  const { windowCvdMatrix, cvdTimeframes } = await import('../assets/numeric-cvd.mjs');
  const seed = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/issue-128/owner-market-seed.json.gz',import.meta.url))));
  const getSol = catalogue => searchAssets(catalogue,'',{owner:true,limit:Infinity}).assets.filter(a=>a.ticker==='SOL');
  const [sol] = getSol(seed.catalogue);
  assert.equal(getSol(seed.catalogue).length,1);
  assert.equal(sol.key,'["binance","spot","SOLUSDT"]');
  assert.deepEqual(sol.markets.map(m=>m.venue),['binance']);
  assert.deepEqual(sol.cvdMarkets.map(m=>[m.venue,m.id,m.quote,m.type]).sort(),[
    ['aster','SOLUSDT','USDT','spot'],['binance','SOLUSDT','USDT','spot'],
  ]);
  assert.equal(searchAssets(seed.catalogue,'',{owner:true,limit:Infinity}).total,892);
  const bins = (market,length) => ({market,snapshot:{unit:'USDT',minutes:Array.from({length},(_,i)=>({
    time:now-(length-i)*60000,buy:market.venue==='binance'?'7':'3',sell:market.venue==='binance'?'2':'5',count:1
  }))}});
  const sources=sol.cvdMarkets.map(m=>bins(m,1440));
  const week=sol.cvdMarkets.map(m=>bins(m,10080));
  const rows=windowCvdMatrix(sources,week,'spot',now,{quote:'USDT',candidates:2});
  assert.equal(rows.length,cvdTimeframes.length);
  for(const row of rows) assert.deepEqual([row.result.status,row.result.complete,row.result.buy,row.result.sell,row.result.value],
    ['complete',2,10*row.minutes,7*row.minutes,3*row.minutes]);
  for(const wrong of [{id:'SOLUSDC',quote:'USDC'},{base:'WSOL'},{active:false}]){
    const changed=structuredClone(seed.catalogue);
    const market=changed.aster.find(s=>s.scope==='spot').markets.find(m=>m.id==='SOLUSDT');
    Object.assign(market,wrong);
    const [card]=getSol(changed);
    assert.ok(!card.cvdMarkets?.some(m=>m.venue==='aster'));
  }
  const isolated = searchAssets(seed.catalogue,'SOL',{owner:false,limit:Infinity}).assets;
  assert.ok(isolated.every(card=>card.cvdMarkets===undefined));
});

test('owner contract-reviewed spot pairs extend only CVD and preserve representative cards', async()=>{
  const {readFileSync}=await import('node:fs');
  const {gunzipSync}=await import('node:zlib');
  const {windowCvdMatrix}=await import('../assets/numeric-cvd.mjs');
  const seed=JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/issue-128/owner-market-seed.json.gz',import.meta.url))));
  const get=c=>searchAssets(c,'',{owner:true,limit:Infinity}).assets;
  const expected={BNB:'binance',USD1:'aster',GIGGLE:'aster',ALLO:'binance',BANK:'binance',HEMI:'aster',BREV:'binance',OPEN:'binance',AT:'aster',BANANAS31:'binance',BICO:'binance',BIO:'binance',BMT:'binance',DEXE:'aster',FORM:'aster',KERNEL:'binance',MMT:'aster',TUT:'binance'};
  const cards=get(seed.catalogue);
  assert.equal(cards.length,892);
  for(const [ticker,venue] of Object.entries(expected)){
    const selected=cards.filter(a=>a.ticker===ticker);
    assert.equal(selected.length,1,ticker);
    const [card]=selected;
    assert.equal(card.key,JSON.stringify([venue,'spot',ticker+'USDT']));
    assert.deepEqual(card.markets.map(m=>m.venue),[venue]);
    assert.deepEqual(card.cvdMarkets?.filter(m=>m.type==='spot').map(m=>[m.venue,m.id,m.quote]).sort(),[
      ['aster',ticker+'USDT','USDT'],['binance',ticker+'USDT','USDT']
    ],ticker);
    const feeds=card.cvdMarkets.filter(m=>m.type==='spot').map(m=>({market:m,snapshot:{unit:'USDT',minutes:Array.from({length:10080},(_,i)=>({
      time:now-(10080-i)*60000,buy:m.venue==='binance'?'7':'3',sell:m.venue==='binance'?'2':'5',count:1
    }))}}));
    const rows=windowCvdMatrix(feeds,feeds,'spot',now,{quote:'USDT',candidates:2});
    assert.equal(rows.length,8);
    for(const row of rows) assert.deepEqual([row.result.status,row.result.complete,row.result.buy,row.result.sell,row.result.value],
      ['complete',2,10*row.minutes,7*row.minutes,3*row.minutes],ticker);
    if(['BICO','KERNEL'].includes(ticker)){
      const only=feeds.filter(f=>f.market.venue==='binance');
      const subset=windowCvdMatrix(only,only,'spot',now,{quote:'USDT',candidates:2});
      for(const row of subset) assert.deepEqual([row.result.status,row.result.complete,row.result.buy,row.result.sell,row.result.value],
        ['confirmed',1,7*row.minutes,2*row.minutes,5*row.minutes],ticker);
    }
  }
  for(const wrong of [{id:'BNBUSDC',quote:'USDC'},{base:'WBNB'},{active:false}]){
    const changed=structuredClone(seed.catalogue);
    const market=changed.aster.find(s=>s.scope==='spot').markets.find(m=>m.id==='BNBUSDT');
    Object.assign(market,wrong);
    const card=get(changed).find(a=>a.ticker==='BNB');
    assert.ok(!card.cvdMarkets?.some(m=>m.type==='spot'&&m.venue==='aster'));
  }
  const identities=JSON.parse(readFileSync(new URL('../assets/owner-cap-identities.json',import.meta.url))).markets;
  identities.aster.BNBUSDT={coinId:'different-asset',base:'BNB',quote:'USDT'};
  const conflicting=searchAssets(seed.catalogue,'BNB',{owner:true,limit:Infinity,ownerIdentities:identities}).assets.filter(a=>a.ticker==='BNB');
  assert.equal(conflicting.length,2);
  assert.ok(conflicting.every(card=>!card.cvdMarkets?.some(m=>m.type==='spot'&&m.venue!==card.markets[0].venue)));
  for(const card of cards.filter(a=>a.ticker==='USDC')) assert.ok(!card.cvdMarkets?.some(m=>m.type==='spot'&&m.venue!==card.markets[0].venue));
  assert.ok(searchAssets(seed.catalogue,'BNB',{owner:false,limit:Infinity}).assets.every(a=>a.cvdMarkets===undefined));
});

test('owner Binance futures CVD uses reviewed native markets, separate caches and all eight windows', async()=>{
  const {binanceOwnerFuturesCatalogue,createBinanceFuturesRequest,binanceFuturesCvdAdapter,minuteCvdFeedKey}=await import('../assets/binance-cvd.mjs');
  const {windowCvdMatrix}=await import('../assets/numeric-cvd.mjs');
  const make=base=>({symbol:base+'USDT',baseAsset:base,quoteAsset:'USDT',marginAsset:'USDT',status:'TRADING',contractType:'PERPETUAL',underlyingType:'COIN'});
  const request=createBinanceFuturesRequest(async url=>{
    assert.equal(url,'https://fapi.binance.com/fapi/v1/exchangeInfo');
    return {symbols:[make('BTC'),make('ETH'),make('SOL'),{...make('BNB'),underlyingType:'INDEX'},{...make('XRP'),contractType:'CURRENT_QUARTER'},{...make('DOGE'),status:'PENDING_TRADING'}]};
  });
  const {binance:[scope]}=await binanceOwnerFuturesCatalogue(request);
  assert.equal(scope.status,'complete');
  assert.deepEqual(scope.markets.map(m=>m.id),['BTCUSDT','ETHUSDT','SOLUSDT']);
  const spot=scope.markets.map(m=>({...m,type:'spot',settle:null,linear:null,inverse:null}));
  const assets=searchAssets({binance:[{scope:'spot',markets:spot},scope]},'',{owner:true,limit:Infinity}).assets;
  assert.equal(assets.length,3);
  assert.ok(assets.every(a=>a.markets.every(m=>m.type==='spot')));
  assert.equal(assets.find(a=>a.ticker==='SOL').cvdMarkets,undefined);
  assert.equal(searchAssets({binance:[scope]},'',{owner:true}).total,0);
  const end=now+17*60000, day=86400000, week=7*day;
  for(const ticker of ['BTC','ETH']){
    const asset=assets.find(a=>a.ticker===ticker);
    assert.deepEqual(asset.cvdMarkets.map(m=>m.type),['spot','perp']);
    const [s,p]=asset.cvdMarkets;
    assert.notEqual(minuteCvdFeedKey(s),minuteCvdFeedKey(p));
    const fake=(host,buy)=>async url=>{
      const target=new URL(url),q=target.searchParams;
      assert.equal(target.host,host); assert.equal(q.get('symbol'),ticker+'USDT');
      const resolution=q.get('interval')==='1h'?3600000:60000;
      return Array.from({length:Number(q.get('limit'))},(_,i)=>{
        const t=Number(q.get('startTime'))+i*resolution, mult=resolution/60000;
        return [t,'1','1','1','1','1',t+resolution-1,String(10*mult),mult,String(buy*mult),String(buy*mult),'0'];
      });
    };
    const f=binanceFuturesCvdAdapter(p,createBinanceFuturesRequest(fake('fapi.binance.com',8)),{now:()=>end});
    assert.equal(f.getAggTrades,undefined);
    const spotFeed=binanceCvdAdapter(s,fake('data-api.binance.vision',2),undefined,{now:()=>end});
    const short=await Promise.all([[s,spotFeed],[p,f]].map(async([market,adapter])=>({market,snapshot:await adapter.getMinutes(end-day,end)})));
    const weekly=await Promise.all([[s,spotFeed],[p,f]].map(async([market,adapter])=>({market,snapshot:await adapter.getMinutes(end-week,end)})));
    for(const type of ['spot','perp']) for(const {minutes,result} of windowCvdMatrix(short,weekly,type,end,{quote:'USDT',candidates:1})){
      assert.equal(result.status,'complete'); assert.equal(result.value,(type==='spot'?-6:6)*minutes);
    }
  }
  let calls=0;
  const denied=createBinanceFuturesRequest(async()=>{calls++;throw Object.assign(Error('denied'),{status:451});});
  await assert.rejects(denied('https://fapi.binance.com/fapi/v1/order'),/Unapproved/);
  await assert.rejects(denied('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1m&startTime=0&endTime=1&limit=1&signature=a'),/Unapproved/);
  await assert.rejects(denied('https://fapi.binance.com/fapi/v1/exchangeInfo'),/denied/);
  await assert.rejects(denied('https://fapi.binance.com/fapi/v1/exchangeInfo'),/denied/);
  assert.equal(calls,1);
});

test('owner CVD checks Binance native index identity on demand before adding new futures flows',async()=>{
  const {createBinanceFuturesRequest,binanceFuturesCvdAdapter}=await import('../assets/binance-cvd.mjs');
  const spot=base=>({venue:'binance',type:'spot',id:base+'USDT',base,quote:'USDT',active:true});
  const perp=base=>({...spot(base),type:'perp',settle:'USDT',linear:true,inverse:false});
  const cat={binance:[{scope:'spot',markets:[spot('SOL'),spot('DOGE'),spot('XRP'),{...spot('LTC'),stale:true},{...spot('ADA'),stale:true,observedAt:new Date(Date.now()-60000).toISOString()}]},
    {scope:'perp',markets:[perp('SOL'),perp('DOGE'),perp('XRP'),perp('LTC'),perp('ADA'),perp('NOBASE')]}],
    aster:[{scope:'spot',markets:[{...spot('NOBASE'),venue:'aster'}]}]};
  const assets=searchAssets(cat,'',{owner:true,limit:Infinity}).assets;
  assert.equal(assets.length,6);
  for(const ticker of ['SOL','DOGE','XRP','ADA']){
    const asset=assets.find(a=>a.ticker===ticker);
    assert.equal(asset.markets.length,1); assert.equal(asset.markets[0].type,'spot');
    assert.equal(asset.cvdMarkets,undefined);
    assert.deepEqual(asset.binanceFuturesCandidate?.market.id,ticker+'USDT');
    assert.deepEqual(asset.binanceFuturesCandidate?.spot.id,ticker+'USDT');
  }
  for(const ticker of ['LTC','NOBASE']) assert.equal(assets.find(a=>a.ticker===ticker).binanceFuturesCandidate,undefined);
  const {market,spot:referenceSpot}=assets.find(a=>a.ticker==='SOL').binanceFuturesCandidate;
  const end=now+17*60000, day=86400000, week=7*day;
  const binance={exchange:'binance',symbol:'SOLUSDT',price:'12.3',weight:'0.3'};
  const proof={symbol:'SOLUSDT',time:end,constituents:[binance,{exchange:'other',symbol:'SOLUSD',price:'12.3',weight:'0.7'}]};
  const counts={proof:0,klines:0};
  const get=createBinanceFuturesRequest(async url=>{
    const target=new URL(url),q=target.searchParams;
    if(target.pathname.endsWith('/constituents')){counts.proof++;return proof;}
    counts.klines++;
    const res=q.get('interval')==='1h'?3600000:60000;
    return Array.from({length:Number(q.get('limit'))},(_,i)=>{
      const t=Number(q.get('startTime'))+i*res, mult=res/60000;
      return [t,'1','1','1','1','1',t+res-1,String(10*mult),mult,String(6*mult),String(6*mult),'0'];
    });
  });
  const a=binanceFuturesCvdAdapter(market,get,{now:()=>end,referenceSpot:{...referenceSpot,stale:true,observedAt:new Date(end-600000).toISOString()}});
  const [short,long]=await Promise.all([a.getMinutes(end-day,end),a.getMinutes(end-week,end)]);
  const {windowCvdMatrix}=await import('../assets/numeric-cvd.mjs');
  const matrix=windowCvdMatrix([{market,snapshot:short}],[{market,snapshot:long}],'perp',end,{quote:'USDT',candidates:1});
  assert.equal(counts.proof,1);assert.ok(counts.klines>0);
  assert.ok(matrix.every(({minutes,result})=>result.status==='complete'&&result.value===2*minutes));
  for (const invalid of [
    {...proof,symbol:'DOGEUSDT'}, {...proof,time:end-600000}, {...proof,time:end+60000},
    {...proof,constituents:[{...binance,symbol:'1000SOLUSDT'}]},
    {...proof,constituents:[{...binance,exchange:'other'}]},
    {...proof,constituents:[binance,binance]},
    {...proof,constituents:[{...binance,weight:'0'}]},
    {...proof,constituents:[{...binance,price:'-1'}]},
  ]){
    let requests=0;
    const rejected=binanceFuturesCvdAdapter(market,createBinanceFuturesRequest(async url=>{
      assert.match(url,/\/constituents\?symbol=SOLUSDT$/);requests++;return invalid;
    }),{now:()=>end,referenceSpot});
    await assert.rejects(rejected.getMinutes(end-5*60000,end),/identity/i);
    await assert.rejects(rejected.getMinutes(end-15*60000,end),/identity/i);
    assert.equal(requests,1);
  }
  assert.throws(()=>binanceFuturesCvdAdapter(market,get,{now:()=>end,referenceSpot:spot('DOGE')}),/identity/i);
  assert.throws(()=>binanceFuturesCvdAdapter(market,get,{now:()=>end}),/identity/i);
  await assert.rejects(get('https://fapi.binance.com/fapi/v1/constituents?symbol=SOLUSDT&symbol=DOGEUSDT'),/Unapproved/);
  await assert.rejects(get('https://fapi.binance.com/fapi/v1/constituents?symbol=SOLUSDT&signature=x'),/Unapproved/);
  assert.equal(counts.proof,1);
});

test('owner CVD expands Aster perpetuals only after exact current index reference and retains USDC native Hyperliquid identities',async()=>{
  const {asterCvdAdapter,binanceFuturesCvdAdapter,createAsterOwnerRequest,createBinanceFuturesRequest}=await import('../assets/binance-cvd.mjs');
  const end=now+17*60000, day=86400000, week=7*day;
  const spot=base=>({venue:'binance',type:'spot',id:base+'USDT',base,quote:'USDT',active:true});
  const perp=(venue,base)=>({...spot(base),venue,type:'perp',settle:'USDT',linear:true,inverse:false});
  const nativeSpot=(base,id,token)=>({venue:'hyperliquid',type:'spot',base,id,quote:'USDC',active:true,
    assetIds:[token,'0x6d1e7cde53ba9467b783cb7c530ce054']});
  const nativePerp=base=>({venue:'hyperliquid',type:'perp',base,id:base,quote:'USDC',settle:'USDC',linear:true,inverse:false,active:true});
  const cat={binance:[{scope:'spot',markets:[spot('SOL'),spot('HYPE')]},{scope:'perp',markets:[perp('binance','SOL'),perp('binance','HYPE')]}],
    aster:[{scope:'perp',markets:[perp('aster','SOL'),perp('aster','HYPE'),perp('aster','NOBASE')]}],
    hyperliquid:[{scope:'spot',markets:[nativeSpot('PURR','PURR/USDC','0xc1fb593aeffbeb02f85e0308e9956a90'),nativeSpot('HYPE','@107','0x0d01dc56dcaaca66ad901c959b4011ec')]},
      {scope:'perp',markets:[nativePerp('PURR'),nativePerp('HYPE')]}]};
  const assets=searchAssets(cat,'',{owner:true,limit:Infinity}).assets;
  assert.equal(assets.length,3);
  const sol=assets.find(a=>a.ticker==='SOL');
  assert.equal(sol.markets.length,1);
  assert.deepEqual(sol.asterFuturesCandidate?.market.id,'SOLUSDT');
  assert.deepEqual(sol.asterFuturesCandidate?.spot.id,'SOLUSDT');
  const hype=assets.find(a=>a.ticker==='HYPE'),purr=assets.find(a=>a.ticker==='PURR');
  assert.ok([hype,purr].every(a=>a.cvdMarkets?.some(m=>m.venue==='hyperliquid'&&m.type==='perp'&&m.quote==='USDC')));
  assert.ok([hype,purr].every(a=>a.markets.every(m=>m.type==='spot')));
  const wrong=structuredClone(cat);
  wrong.hyperliquid[0].markets[0].assetIds[0]='wrong-token';
  assert.ok(!searchAssets(wrong,'PURR',{owner:true}).assets[0].cvdMarkets?.some(m=>m.type==='perp'));
  assert.equal(searchAssets({aster:cat.aster},'',{owner:true}).total,0);
  const ref={symbol:'SOLUSDT',time:end,references:[{exchange:'binance',symbol:'SOLUSDT',weight:'0.3'}]};
  const {market,spot:referenceSpot}=sol.asterFuturesCandidate;
  const {market:bMarket,spot:bSpot}=sol.binanceFuturesCandidate;
  let proofs=0;
  const fake=(host,buy)=>async url=>{
    const t=new URL(url),q=t.searchParams;
    assert.equal(t.host,host);
    if(t.pathname.endsWith('/indexreferences')){proofs++;return ref;}
    if(t.pathname.endsWith('/constituents'))return {symbol:'SOLUSDT',time:end,constituents:[{exchange:'binance',symbol:'SOLUSDT',weight:'0.3',price:'12'}]};
    const res=q.get('interval')==='1h'?3600000:60000;
    return Array.from({length:Number(q.get('limit'))},(_,i)=>{
      const x=Number(q.get('startTime'))+i*res, mult=res/60000;
      return [x,'1','1','1','1','1',x+res-1,String(10*mult),mult,String(buy*mult),String(buy*mult),'0'];
    });
  };
  const a=asterCvdAdapter(market,createAsterOwnerRequest(fake('fapi.asterdex.com',3)),{now:()=>end,referenceSpot});
  const b=binanceFuturesCvdAdapter(bMarket,createBinanceFuturesRequest(fake('fapi.binance.com',8)),{now:()=>end,referenceSpot:bSpot});
  const short=await Promise.all([[market,a],[bMarket,b]].map(async([market,adapter])=>({market,snapshot:await adapter.getMinutes(end-day,end)})));
  const weekly=await Promise.all([[market,a],[bMarket,b]].map(async([market,adapter])=>({market,snapshot:await adapter.getMinutes(end-week,end)})));
  const {windowCvdMatrix}=await import('../assets/numeric-cvd.mjs');
  assert.equal(proofs,1);
  assert.ok(windowCvdMatrix(short,weekly,'perp',end,{quote:'USDT',candidates:2}).every(({minutes,result})=>
    result.status==='complete'&&result.complete===2&&result.value===2*minutes));
  for (const invalid of [{...ref,time:end-600000},{...ref,symbol:'DOGEUSDT'},
    {...ref,references:[{exchange:'binance',symbol:'1000SOLUSDT',weight:'0.2'}]},
    {...ref,references:[...ref.references,...ref.references]},
    {...ref,references:[{exchange:'binance',symbol:'SOLUSDT',weight:'0'}]}]){
    let calls=0;
    const rejected=asterCvdAdapter(market,createAsterOwnerRequest(async url=>{
      assert.match(url,/\/indexreferences\?symbol=SOLUSDT$/);calls++;return invalid;
    }),{now:()=>end,referenceSpot});
    await assert.rejects(rejected.getMinutes(end-5*60000,end),/identity/i);
    assert.equal(calls,1);
  }
  assert.throws(()=>asterCvdAdapter(market,undefined,{now:()=>end}),/identity/i);
  const gate=createAsterOwnerRequest(async()=>{throw Error('must not fetch')});
  await assert.rejects(gate('https://sapi.asterdex.com/api/v3/indexreferences?symbol=SOLUSDT'),/Unapproved/);
  await assert.rejects(gate('https://fapi.asterdex.com/fapi/v3/indexreferences?symbol=SOLUSDT&signature=x'),/Unapproved/);
});

test('Hyperliquid CVD certifies only closed buckets with exact native trade count and base volume',async()=>{
  const market={venue:'hyperliquid',type:'perp',id:'PURR',base:'PURR',quote:'USDC',settle:'USDC',linear:true};
  const end=now,start=end-5*60000;
  const trade=(minute,time,tid,sz,px,side,coin=market.id)=>({coin,tid,time:start+minute*60000+time,sz,px,side});
  const rows=[trade(0,100,7,'0.1','10','B'),trade(0,200,7,'0.2','10','A'),
    trade(2,100,8,'0.3','20','B'),trade(3,100,9,'0.4','10','A'),trade(4,100,10,'0.5','2','B')];
  const candle=(minute,n,v,coin=market.id)=>({s:coin,i:'1m',t:start+minute*60000,T:start+(minute+1)*60000-1,n,v,o:'1',h:'1',l:'1',c:'1'});
  const bars=[candle(0,2,'0.3'),candle(1,0,'0'),candle(2,1,'0.3'),candle(3,1,'0.4'),candle(4,1,'0.5')];
  let calls=0;
  const adapter=hyperliquidAdapter(market,async(url,signal,body)=>{
    calls++;
    if(body.type==='recentTrades')return [...rows,rows[0],trade(0,100,7,'15','3','B','OTHER')];
    assert.deepEqual(body,{type:'candleSnapshot',req:{coin:'PURR',interval:'1m',startTime:end-60*60000,endTime:end-1}});
    return bars;
  });
  const sample=await adapter.getTrades();
  assert.equal(sample.trades.length,5,'tid is not globally unique');
  const proof=await adapter.getTradeProof(end);
  sample.coverageRanges=adapter.applyTradeProof(sample,proof);
  assert.equal(sample.coverageRanges.length,5);
  const c=windowCvd([{market,snapshot:sample}],'perp',start,end,{quote:'USDC',candidates:1,details:true,flows:true,progressive:true});
  assert.deepEqual([c.status,c.buy,c.sell,c.value,c.trades],['complete',8,6,2,5]);
  assert.equal(calls,2);
  const incomplete={...sample,trades:sample.trades.filter(t=>t.time!==start+200)};
  assert.equal(adapter.applyTradeProof(incomplete,proof).length,4);
  const changed={...sample,trades:[...sample.trades,{...sample.trades[0],id:'additional'}]};
  assert.equal(adapter.applyTradeProof(changed,proof).length,4);
  const displaced={...sample,trades:[...sample.trades,{...sample.trades[0],time:start+60000+100}]};
  assert.equal(adapter.applyTradeProof(displaced,proof).length,3);
  const conflict={...sample,tradeConflictTimes:[start+100]};
  assert.equal(adapter.applyTradeProof(conflict,proof).length,4);
  for(const bad of [{...bars[0],n:1},{...bars[0],v:'0.30000000000000001'},{...bars[0],s:'OTHER'},
    {...bars[0],T:bars[0].T+1},{...bars[0],i:'5m'}]){
    assert.equal(adapter.applyTradeProof(sample,{...proof,bars:[bad,...bars.slice(1)]}).length,4);
  }
  assert.equal(adapter.applyTradeProof(sample,{...proof,bars:[...bars,bars[0]]}).length,4);
  assert.equal(adapter.applyTradeProof(sample,{...proof,bars:[]}).length,0);
  assert.equal(adapter.applyTradeProof({...sample,source:'foreign'},proof).length,0);
});

test('Hyperliquid retains certified minute CVD across a week without retaining all raw trades',async()=>{
  const {createHyperliquidCvdLedger}=await import('../assets/hyperliquid-market.mjs');
  const {windowCvdMatrix}=await import('../assets/numeric-cvd.mjs');
  const market={venue:'hyperliquid',id:'PURR',base:'PURR',type:'perp',quote:'USDC',settle:'USDC',linear:true};
  const source='Hyperliquid perp · PURR',unit='PURR',min=60000,hour=60*min,week=168*hour;
  const end=now,start=end-week;
  function observation(left, right, skip=-1){
    const trades=[],bars=[];
    for(let time=left;time<right;time+=min){
      if(time===skip)continue;
      trades.push({id:time+':PURR:1',time:time+1,price:10,quantity:0.1,side:'Buy'},
        {id:time+':PURR:2',time:time+2,price:10,quantity:0.2,side:'Sell'});
      bars.push({s:'PURR',i:'1m',t:time,T:time+min-1,n:2,v:'0.3'});
    }
    return {snapshot:{source,unit,trades},proof:{start:left,end:right,bars}};
  }
  const ledger=createHyperliquidCvdLedger(market,{identityLimit:128});
  for(let i=0;i<168;i++){
    const {snapshot,proof}=observation(start+i*hour,start+(i+1)*hour);
    ledger.observe(snapshot);
    ledger.reconcile(snapshot,proof);
  }
  const result=ledger.read(start,end);
  assert.equal(result.unit,'USDC');assert.equal(result.minutes.length,10080);
  assert.ok(result.minutes.every(m=>m.buy==='1'&&m.sell==='2'&&m.count===2));
  assert.ok(ledger.stats().identities<=128,'trade identities must be bounded');
  const sample={market,snapshot:result};
  const raw={market,snapshot:observation(end-hour,end).snapshot};
  const matrix=windowCvdMatrix([sample,raw],[sample,raw],'perp',end,{quote:'USDC',candidates:1});
  assert.ok(matrix.every(({minutes,result})=>result.status==='complete'&&result.complete===1&&result.value===-minutes));
  // A late trade for a compacted minute is not silently assumed to be a duplicate.
  ledger.observe({source,unit,trades:[{id:start+':PURR:3',time:start+3,price:10,quantity:0.1,side:'Buy'}]});
  assert.equal(ledger.read(start,end).minutes.length,10079);
  const old=observation(start,start+hour);
  ledger.reconcile(old.snapshot,old.proof); // stale candle/partial historical replay cannot restore a disputed minute
  assert.equal(ledger.read(start,end).minutes.length,10079);
  const gap={market,snapshot:ledger.read(start,end)};
  const missing=windowCvdMatrix([gap],[gap],'perp',end,{quote:'USDC',candidates:1});
  assert.equal(missing.at(-1).result.value,null);
  assert.equal(missing[0].result.status,'complete');
  // A real later candle correction invalidates the minute unless complete new actual trades prove it.
  const tail=observation(end-hour,end);
  const revised={...tail.proof,bars:tail.proof.bars.map((bar,i)=>i===59?{...bar,n:3,v:'0.4'}:bar)};
  ledger.reconcile(tail.snapshot,revised);
  assert.equal(ledger.read(end-min,end).minutes.length,0);
  assert.equal(windowCvdMatrix([{market,snapshot:ledger.read(start,end)}],[],'perp',end,{quote:'USDC',candidates:1})[0].result.value,null);
  // Matching new evidence repairs a revised candle, never an unknown gap.
  const corrected={...tail.snapshot,trades:[...tail.snapshot.trades,{id:(end-min)+':PURR:3',time:end-min+3,price:10,quantity:0.1,side:'Buy'}]};
  ledger.observe(corrected);
  ledger.reconcile(corrected,revised);
  assert.deepEqual(ledger.read(end-min,end).minutes,[{time:end-min,buy:'2',sell:'2',count:3}]);
  const late={...corrected.trades.at(-1),side:'Sell'};
  ledger.observe({source,unit,trades:[late]});ledger.reconcile(corrected,revised);
  assert.equal(ledger.read(end-min,end).minutes.length,0);
  // Newest 60 minutes roll the week; no unobserved gaps are backfilled.
  const next=observation(end,end+hour,end+5*min);
  ledger.observe(next.snapshot);ledger.reconcile(next.snapshot,next.proof);
  assert.ok(ledger.read(start,end+hour).minutes.every(m=>m.time>=start+hour));
  assert.equal(ledger.read(end+5*min,end+6*min).minutes.length,0);
  assert.ok(ledger.stats().minutes<=10080);

  const precision=createHyperliquidCvdLedger(market);
  const t=end-min*2;
  const exact={source,unit,trades:[{id:t+':PURR:1',time:t+1,price:1.2345678901234567,
    priceDecimal:'1234567890123456789e-18',quantity:0.1,side:'Buy'}]};
  const two={start:end-hour,end,bars:[{s:'PURR',i:'1m',t,T:t+min-1,n:1,v:'0.1'},
    {s:'PURR',i:'1m',t:t+min,T:end-1,n:0,v:'0'}]};
  precision.observe(exact);precision.reconcile(exact,two);
  assert.deepEqual(precision.read(t,end).minutes,[{time:t,buy:'0.1234567890123456789',sell:'0',count:1},
    {time:t+min,buy:'0',sell:'0',count:0}]);
});

test('reviewed United Stables single-letter spot is admitted without allowing other one-letter symbols', async()=>{
  const {ownerValuationIds}=await import('../assets/owner-capitalization.mjs');
  const {loadBinanceSpotPrices,loadAsterPrices,binanceSpotQuote,asterQuote}=await import('../assets/owner-native-prices.mjs');
  const symbols=['U','X'].map(baseAsset=>({symbol:baseAsset+'USDT',baseAsset,quoteAsset:'USDT',status:'TRADING',isSpotTradingAllowed:true,symbolType:0}));
  const {binance}=await binanceOwnerCatalogue(async()=>({symbols}));
  const {aster}=await asterOwnerCatalogue(async url=>({symbols:url.includes('/api/v3/')?symbols:[]}));
  const catalogue={binance,aster};
  assert.deepEqual(binance[0].markets.map(m=>m.id),['UUSDT']);
  assert.deepEqual(aster.find(s=>s.scope==='spot').markets.map(m=>m.id),['UUSDT']);
  const cards=searchAssets(catalogue,'',{owner:true,limit:Infinity}).assets;
  assert.equal(cards.length,1);const [card]=cards;
  assert.equal(card.ticker,'U');assert.equal(card.name,'United Stables');
  assert.equal(ownerValuationIds(cards).get(card.key),'united-stables');
  assert.deepEqual(card.cvdMarkets.map(m=>m.venue).sort(),['aster','binance']);
  const prices=async()=>[{symbol:'UUSDT',price:'1.002'},{symbol:'XUSDT',price:'2'}];
  const [b,a]=await Promise.all([loadBinanceSpotPrices(prices),loadAsterPrices(prices,'spot')]);
  for(const market of card.cvdMarkets){
    const isBinance=market.venue==='binance';
    const mids=isBinance?b:a;
    assert.equal(Object.hasOwn(mids,'XUSDT'),false);
    assert.equal((isBinance?binanceSpotQuote:asterQuote)({at:now,mids},market,now).value,1.002);
    const get=async url=>{
      const p=new URL(url).searchParams;assert.equal(p.get('symbol'),'UUSDT');
      return Array.from({length:Number(p.get('limit'))},(_,i)=>{
        const t=Number(p.get('startTime'))+i*60000;
        return [t,'1','1','1','1','12',t+59999,'12',2,'8','8','0'];
      });
    };
    const adapter=isBinance?binanceCvdAdapter(market,get,undefined,{now:()=>now}):asterCvdAdapter(market,get,{now:()=>now});
    const s=await adapter.getMinutes(now-300000,now);
    assert.equal(s.minutes.length,5);
    assert.ok(s.minutes.every(m=>m.buy==='8'&&m.sell==='4'));
  }
  const conflicting=searchAssets(catalogue,'',{owner:true,limit:Infinity,ownerIdentities:{aster:{UUSDT:{base:'U',quote:'USDT',coinId:'unrelated'}}}}).assets;
  assert.equal(conflicting.length,2);
  assert.ok(conflicting.every(a=>!a.cvdMarkets));
});

test('owner CVD changed module dependencies use matching content fingerprints for returning sessions',async()=>{
  const {readFileSync}=await import('node:fs');
  const {createHash}=await import('node:crypto');
  const read=name=>readFileSync(new URL('../assets/'+name,import.meta.url),'utf8');
  for(const [parent,children] of Object.entries({
    'owner-native-prices.mjs':['binance-cvd.mjs'],
    'venue-catalogue.mjs':['binance-cvd.mjs','asset-valuation-ids.mjs'],
    'owner-capitalization.mjs':['asset-valuation-ids.mjs'],
    'instruments.mjs':['owner-native-prices.mjs','venue-catalogue.mjs','owner-capitalization.mjs','binance-cvd.mjs']
  })) for(const child of children){
    const digest=createHash('sha256').update(read(child)).digest('hex').slice(0,12);
    assert.ok(read(parent).includes("./"+child+"?v="+digest),parent+" must request exact "+child);
  }
});
