import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hyperliquidNativeCvdCatalogue } from '../assets/venue-discovery-sources.mjs';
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
test('owner private profile opens only direct native origin, never server market relay', async()=>{
  const worker=createPreviewWorker({'index.html':['text/html',false,'PGgxPkNW RDwvaDE+'.replace(/ /g,''),'"test"']},{},()=>{throw Error('No relay allowed')},{noMarketData:true,ownerCvd:true});
  const html=await worker.fetch(new Request('https://example.test/'));
  assert.equal(html.headers.get('content-security-policy'),ownerCvdConnectPolicy);
  for(const path of ['/market-data/valuation?asset=bitcoin','/market-data/bitfinex/klines','/assets/venue-catalogue.json']) assert.equal((await worker.fetch(new Request('https://example.test'+path))).status,404);
});
