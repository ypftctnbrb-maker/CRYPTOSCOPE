import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nativeMidQuote, createOwnerPriceFeed, binanceSpotQuote, loadBinanceSpotPrices } from '../assets/owner-native-prices.mjs';
const now=Date.UTC(2026,11,23,0,0,0);
const spot={venue:'hyperliquid',type:'spot',id:'@107',base:'HYPE',quote:'USDC',active:true};
const perp={venue:'hyperliquid',type:'perp',id:'HYPE',base:'HYPE',quote:'USDC',active:true};
const btc={...perp,id:'BTC',base:'BTC',quote:'USDT'};
const snapshot={mids:{'@107':'12.34567',HYPE:'12.9',BTC:'47112.5','@999':'0',OTHER:'11'},at:now};
test('owner price uses native pair, actual currency and receipt timestamp; no alias or invented USD',()=>{
  assert.deepEqual(nativeMidQuote(snapshot,spot,now),{value:12.34567,at:now,stale:false,unit:'USDC',source:'Hyperliquid · allMids',pair:'@107',transport:'native-mid'});
  assert.equal(nativeMidQuote(snapshot,perp,now).value,12.9);
  assert.equal(nativeMidQuote(snapshot,btc,now).unit,'USDT');
  for(const market of [{...spot,id:'@999'},{...spot,id:'@0'},{...spot,id:'HYPE'},{...spot,active:false},{...spot,venue:'okx'},{...perp,id:'other:BTC'},{...spot,quote:'USD'}])
    assert.equal(nativeMidQuote(snapshot,market,now),null);
  assert.equal(nativeMidQuote(snapshot,spot,now+60_001).stale,true);
  assert.equal(nativeMidQuote({...snapshot,at:now+5000},spot,now),null);
});
test('one batch refreshes all cards, retains genuine stale quote, respects retry and cancels', async()=>{
  let time=now, calls=0, scheduled, changed=0;
  const feed=createOwnerPriceFeed({now:()=>time, onChange:()=>changed++,
    schedule:(fn,ms)=>{scheduled={fn,ms};return 1}, cancel:()=>{scheduled=null},
    load:async signal=>{calls++; assert.equal(signal.aborted,false); if(calls===1)return snapshot.mids;
      throw Object.assign(Error('Rate limit'),{status:429,retryAt:time+90_000});}});
  feed.start(); feed.start(); await new Promise(setImmediate);
  assert.equal(calls,1); assert.equal(feed.quote(spot).value,12.34567); assert.equal(feed.quote(perp).value,12.9);
  assert.equal(scheduled.ms,12_000);
  time+=12_000; await scheduled.fn(); await new Promise(setImmediate);
  assert.equal(calls,2); assert.equal(scheduled.ms,90_000);
  time+=60_001; assert.equal(feed.quote(btc).stale,true);
  feed.stop(); assert.equal(scheduled,null); assert.ok(changed>=3);
});
test('late quote from stopped feed cannot replace new active sample',async()=>{
  let finish, calls=0;
  const feed=createOwnerPriceFeed({now:()=>now,onChange(){},schedule:()=>1,cancel(){},
    load:()=>++calls===1?new Promise(resolve=>{finish=resolve}):Promise.resolve({'@107':'13'})});
  feed.start(); feed.stop(); feed.start(); await new Promise(setImmediate);
  finish({'@107':'99'}); await new Promise(setImmediate);
  assert.equal(feed.quote(spot).value,13); feed.stop();
});

test('Binance spot quote is distinct from Hyperliquid mid and rejects conflicting ticker rows',async()=>{
  const market={venue:'binance',type:'spot',base:'BTC',quote:'USDT',id:'BTCUSDT',active:true};
  const mids=await loadBinanceSpotPrices(async url=>{
    assert.equal(url,'https://data-api.binance.vision/api/v3/ticker/price');
    return [{symbol:'BTCUSDT',price:'23'},{symbol:'ETHUSDT',price:'10'},{symbol:'ETHUSDT',price:'11'}];
  });
  assert.equal(binanceSpotQuote({mids,at:now},market,now).value,23);
  assert.equal(binanceSpotQuote({mids,at:now},{...market,type:'perp'},now),null);
  assert.equal(binanceSpotQuote({mids,at:now},{...market,id:'ETHUSDT',base:'ETH'},now),null);
  assert.equal(nativeMidQuote({mids,at:now},market,now),null);
});

test('Aster prices retain native market type and receipt time',async()=>{
  const {asterQuote,loadAsterPrices}=await import('../assets/owner-native-prices.mjs');
  const at=Date.UTC(2026,11,23,8,0);
  const market={venue:'aster',type:'perp',id:'BTCUSDT',base:'BTC',quote:'USDT',settle:'USDT',linear:true,active:true};
  const mids=await loadAsterPrices(async url=>{
    assert.equal(url,'https://fapi.asterdex.com/fapi/v3/ticker/price');
    return [{symbol:'BTCUSDT',price:'23.5'},{symbol:'ETHUSDT',price:'0'}];
  },'perp');
  const quote=asterQuote({mids,at},market,at);
  assert.deepEqual([quote.value,quote.at,quote.source,quote.unit],[23.5,at,'Aster perp · ticker/price','USDT']);
  assert.equal(asterQuote({mids,at},{...market,venue:'binance'},at),null);
  assert.equal(asterQuote({mids,at},market,at+61000).stale,true);
});
