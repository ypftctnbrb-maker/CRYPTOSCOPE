/* One finite live CVD validation; existing native public stream and candle proof.
   No raw data, credentials, persistent activity, archive or paid service. */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {hyperliquidAdapter,createHyperliquidCvdLedger} from '../../../assets/hyperliquid-market.mjs';
import {createTradeWindowHistory} from '../../../assets/instrument-trades.mjs';
import {windowCvdMatrix} from '../../../assets/numeric-cvd.mjs';
const exec=promisify(execFile);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,Math.max(0,ms)));
const min=60000;
let denied=false;
const get=async(url,signal,body)=>{
  if(denied||url!=='https://api.hyperliquid.xyz/info'||body?.type!=='candleSnapshot')throw Error('Unapproved proof request');
  try{
    const {stdout}=await exec('curl',['--fail','--silent','--show-error','--max-time','12','-H','Content-Type: application/json','--data',JSON.stringify(body),url],{signal,maxBuffer:3*1024*1024});
    return JSON.parse(stdout);
  }catch(e){if(/returned error: (403|418|429|451)/.test(String(e.stderr??'')))denied=true;throw e;}
};
const seed=JSON.parse(gunzipSync(readFileSync(new URL('./owner-market-seed.json.gz',import.meta.url))));
const markets=seed.catalogue.hyperliquid.flatMap(s=>s.markets).filter(m=>m.active&&['BTC','ETH','HYPE','PURR','@107','PURR/USDC'].includes(m.id));
const start=(Math.floor(Date.now()/min)+1)*min;
const end=start+5*min;
console.log(JSON.stringify({start:new Date(start).toISOString(),end:new Date(end).toISOString(),markets:markets.length,rawLimit:4096}));
let disconnected=false;
const feeds=markets.map(market=>{
  const adapter=hyperliquidAdapter(market,get),ledger=createHyperliquidCvdLedger(market);
  const history=createTradeWindowHistory(adapter.source,adapter.volumeUnit);
  const feed={market,adapter,history,ledger,frames:0,events:0};
  feed.close=adapter.streamTrades(trades=>{
    feed.frames++;feed.events+=trades.length;
    const sample={source:adapter.source,unit:adapter.volumeUnit,trades};
    ledger.observe(sample);history.append(sample,Date.now());
  },()=>{disconnected=true;});
  return feed;
});
try{
  for(let boundary=start+min;boundary<=end;boundary+=min){
    await pause(boundary+3000-Date.now());
    if(disconnected||denied)break;
    await Promise.all(feeds.map(async f=>{
      try{
        const proof=await f.adapter.getTradeProof(boundary);
        if(denied)return;
        const observation=f.history.read(proof.start,boundary);
        f.ledger.reconcile(observation,proof);
        console.log(JSON.stringify({minute:new Date(boundary-min).toISOString(),market:f.market.id,type:f.market.type,frames:f.frames,events:f.events,
          candleCount:proof.bars.find(b=>b.t===boundary-min)?.n??null,
          retained:observation.trades.filter(t=>t.time>=boundary-min).length,certified:f.ledger.read(boundary-min,boundary).minutes.length===1}));
      }catch(e){console.log(JSON.stringify({market:f.market.id,type:f.market.type,error:String(e.message).split('\n')[0].slice(0,180)}));}
    }));
  }
  for(const f of feeds){
    const snapshot=f.ledger.read(start,end),input={market:f.market,snapshot};
    const {result:r}=windowCvdMatrix([input],[input],f.market.type,end,{quote:f.market.quote,candidates:1})[0];
    console.log(JSON.stringify({final:true,market:f.market.id,type:f.market.type,quote:f.market.quote,frames:f.frames,events:f.events,certifiedMinutes:snapshot.minutes.length,
      status:r.status,arithmetic:r.value!==null&&Math.abs(r.buy-r.sell-r.value)<=Math.max(1e-8,Math.abs(r.buy+r.sell)*1e-12),disconnected,denied}));
  }
}finally{for(const f of feeds)f.close();}
