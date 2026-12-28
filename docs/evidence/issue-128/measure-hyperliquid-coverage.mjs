/* One bounded, read-only Hyperliquid probe. Only coverage metadata emitted.
   No raw trades, monetary amounts or account IDs persisted. No paid archive,
   private route, proxy or retry. A fresh session cannot certify prior windows
   solely from historical candle volume. */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {hyperliquidAdapter,createHyperliquidCvdLedger} from '../../../assets/hyperliquid-market.mjs';
import {windowCvdMatrix,cvdDayMs,cvdWeekMs} from '../../../assets/numeric-cvd.mjs';
const exec=promisify(execFile);
let blocked;
const get=async(url,signal,body)=>{
  if(blocked)throw blocked;
  if(url!=='https://api.hyperliquid.xyz/info'||!['recentTrades','candleSnapshot'].includes(body?.type))throw Error('Unapproved probe request');
  try{
    const {stdout}=await exec('curl',['--fail','--silent','--show-error','--max-time','15','-H','Content-Type: application/json','--data',JSON.stringify(body),url],{signal,maxBuffer:3*1024*1024});
    return JSON.parse(stdout);
  }catch(e){if(/returned error: (403|418|429|451)/.test(String(e.stderr??'')))blocked=e;throw e;}
};
const seed=JSON.parse(gunzipSync(readFileSync(new URL('./owner-market-seed.json.gz',import.meta.url))));
const markets=seed.catalogue.hyperliquid.flatMap(s=>s.markets).filter(m=>m.active&&['BTC','ETH','HYPE','PURR','@107','PURR/USDC'].includes(m.id));
const end=Math.floor(Date.now()/60000)*60000;
console.log(JSON.stringify({cutoff:new Date(end).toISOString(),marketCount:markets.length,proofWindowMinutes:60}));
let failures=0;
for(const market of markets){
  const adapter=hyperliquidAdapter(market,get),ledger=createHyperliquidCvdLedger(market);
  try{
    const sample=await adapter.getTrades();
    const proof=await adapter.getTradeProof(end);
    ledger.reconcile(sample,proof);
    const short=[{market,snapshot:ledger.read(end-cvdDayMs,end)}];
    const week=[{market,snapshot:ledger.read(end-cvdWeekMs,end)}];
    const matrix=windowCvdMatrix(short,week,market.type,end,{quote:market.quote,candidates:1});
    console.log(JSON.stringify({instrument:market.id,type:market.type,quote:market.quote,recentTradeCount:sample.trades.length,
      proofBars:proof.bars.length,certifiedMinutes:ledger.stats().minutes,
      rows:matrix.map(r=>({minutes:r.minutes,status:r.result.status,coveredMs:r.result.sourceCoverage[0]?.coveredMs??0,hasValue:r.result.value!==null}))}));
  }catch(e){failures++;console.log(JSON.stringify({instrument:market.id,type:market.type,quote:market.quote,error:String(e.message).split('\n')[0].slice(0,200)}));}
}
process.exitCode=failures?1:0;
