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
  assert.equal(html.headers.get('content-security-policy'),ownerCvdConnectPolicy);
  assert.match(ownerCvdConnectPolicy,/https:\/\/data-api\.binance\.vision/);
  for (const host of ['https://sapi.asterdex.com','https://fapi.asterdex.com','https://api.alternative.me']) assert.ok(ownerCvdConnectPolicy.includes(host));
  assert.doesNotMatch(ownerCvdConnectPolicy,/api\.binance\.com|fapi\.binance|data\.binance\.vision|bybit|okx|mexc|bitfinex/);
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

test('owner metric adapters return verified native trade samples and funding, without changing CVD', async () => {
  const { ownerKlineAdapter } = await import('../assets/binance-cvd.mjs');
  const spot = {venue:'aster',type:'spot',id:'BTCUSDT',base:'BTC',quote:'USDT',active:true};
  const perp = {...spot,type:'perp',linear:true,settle:'USDT'};
  const get = async url => {
    if(url.includes('/trades?')) return [{id:1,time:now-1000,price:'100',qty:'10',baseQty:'0.1',isBuyerMaker:false}];
    if(url.includes('/premiumIndex?')) return {symbol:'BTCUSDT',time:now-1000,lastFundingRate:'-0.0001'};
    if(url.includes('/fundingInfo?')) return {symbol:'BTCUSDT',fundingIntervalHours:8};
    if(url.includes('/openInterest?')) return {symbol:'BTCUSDT',openInterest:'100',time:now-1000};
    throw Error(url);
  };
  const sample = await ownerKlineAdapter(spot,get).getTrades();
  assert.equal(sample.trades[0].quantity,0.1);
  assert.equal(sample.trades[0].side,'Buy');
  const adapter=ownerKlineAdapter(perp,get);
  assert.deepEqual((await adapter.getFunding()).value,-0.0001);
  assert.equal((await adapter.getFunding()).intervalMs,8*3600000);
  assert.equal((await adapter.getOI()).value,100);
});

test('owner metrics preserve reviewed derivative identity, distinguish same-ticker coins and validate observations', async () => {
  const { ownerDerivativeMarkets, dominanceObservation, asterLiquidationObservation } = await import('../assets/owner-market-metrics.mjs');
  const spot = {venue:'aster',type:'spot',id:'XYUSDT',base:'XY',quote:'USDT',active:true};
  const future = {...spot,type:'perp',linear:true,settle:'USDT'};
  const foreign = {...future,venue:'hyperliquid',id:'XY'};
  const catalogue = {aster:[{markets:[spot,future]}],hyperliquid:[{markets:[foreign]}]};
  const asset = {key:JSON.stringify(['aster','spot','XYUSDT']),markets:[spot]};
  assert.deepEqual(ownerDerivativeMarkets(asset,catalogue,spot),[future]);
  const unrelated = {...spot,venue:'binance'};
  assert.deepEqual(ownerDerivativeMarkets({key:'unrelated',markets:[unrelated]},catalogue,unrelated),[]);
  assert.deepEqual(ownerDerivativeMarkets({key:'unrelated',displayKeys:[asset.key],markets:[unrelated]},catalogue,unrelated),[future]);
  const spec = {windowEnd:now};
  assert.equal(dominanceObservation(spec,{data:{updated_at:now/1000,market_cap_percentage:{btc:54.21}}}).value,54.21);
  assert.throws(()=>dominanceObservation(spec,{data:{updated_at:now/1000+60,market_cap_percentage:{btc:54.21}}}));
  assert.throws(()=>dominanceObservation(spec,{data:{updated_at:now/1000,market_cap_percentage:{btc:101}}}));
  const frame = {e:'forceOrder',o:{s:'XYUSDT',S:'SELL',X:'FILLED',z:'1.2',ap:'2.3',T:now-1000}};
  assert.deepEqual(asterLiquidationObservation(frame,future,now),{asOf:now-1000,position:'Лонг',quantity:'1.2',price:'2.3',unit:'XY',quote:'USDT'});
  assert.equal(asterLiquidationObservation({...frame,o:{...frame.o,S:'BUY'}},future,now).position,'Шорт');
  assert.equal(asterLiquidationObservation({...frame,o:{...frame.o,z:'0'}},future,now),null);
  assert.equal(asterLiquidationObservation(frame,future,now,now-1000),null);
  assert.equal(asterLiquidationObservation({...frame,o:{...frame.o,s:'OTHER'}},future,now),null);
  assert.ok(ownerCvdConnectPolicy.includes('wss://fstream.asterdex.com'));
});
