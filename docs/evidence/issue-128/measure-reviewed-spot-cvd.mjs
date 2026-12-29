/* Live, read-only coverage probe. Only coverage metadata leaves memory.
   Run from any directory: node docs/evidence/issue-128/measure-reviewed-spot-cvd.mjs
   One pair at a time; each venue queried via its existing validated adapter.
   No market payload stored, no retry after a denial. */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {searchAssets} from '../../../assets/venue-catalogue.mjs';
import {binanceCvdAdapter,asterCvdAdapter,createBinanceOwnerRequest,createAsterOwnerRequest,binanceOwnerCatalogue,asterOwnerCatalogue} from '../../../assets/binance-cvd.mjs';
import {windowCvdMatrix,cvdDayMs,cvdWeekMs} from '../../../assets/numeric-cvd.mjs';
const exec=promisify(execFile);
const blocked=new Map();
const get=async(url,signal)=>{
  const origin=new URL(url).origin;
  if(blocked.has(origin))throw blocked.get(origin);
  try{
    const {stdout}=await exec('curl',['--fail','--silent','--show-error','--max-time','15',url],{signal,maxBuffer:12*1024*1024});
    return JSON.parse(stdout);
  }catch(e){
    const status=Number(String(e.stderr??'').match(/returned error: (\d{3})/)?.[1]);
    if([403,418,429,451].includes(status)){e.status=status;blocked.set(origin,e);}
    throw e;
  }
};
const seed=JSON.parse(gunzipSync(readFileSync(new URL('./owner-market-seed.json.gz',import.meta.url))));
const args=process.argv.slice(2);
const symbols=args.filter(arg=>arg!=='--live-catalogue');
if(!symbols.length) symbols.push('BNB','USD1','GIGGLE','ALLO','BANK','HEMI','BREV','OPEN');
const catalogue=args.includes('--live-catalogue')
  ? Object.assign({},await binanceOwnerCatalogue((url,signal)=>symbols.length===1
    ? get('https://data-api.binance.vision/api/v3/exchangeInfo?symbol='+encodeURIComponent(symbols[0]+'USDT'),signal)
    : get(url,signal)),await asterOwnerCatalogue(get))
  : seed.catalogue;
const cards=searchAssets(catalogue,'',{owner:true,limit:Infinity}).assets;
const end=Math.floor(Date.now()/60000)*60000;
console.log(JSON.stringify({cutoff:new Date(end).toISOString(),symbols,orderedWindows:[5,15,30,60,240,360,1440,10080],unit:'USDT'}));
let failures=0;
for(const symbol of symbols){
  const card=cards.find(a=>a.ticker===symbol);
  const markets=card.cvdMarkets?.filter(m=>m.type==='spot')??[];
  if(markets.length!==2){console.log(JSON.stringify({symbol,error:'missing pair binding'}));failures++;continue;}
  const observations=await Promise.all(markets.map(async market=>{
    try{
      const feed=market.venue==='binance'?binanceCvdAdapter(market,createBinanceOwnerRequest(get)):asterCvdAdapter(market,createAsterOwnerRequest(get));
      const day=await feed.getMinutes(end-cvdDayMs,end);
      const week=await feed.getMinutes(end-cvdWeekMs,end);
      return {market,day,week};
    }catch(e){return {market,error:String(e.message).split('\n')[0].slice(0,200)};}
  }));
  const short=observations.filter(o=>o.day).map(o=>({market:o.market,snapshot:o.day}));
  const long=observations.filter(o=>o.week).map(o=>({market:o.market,snapshot:o.week}));
  const matrix=windowCvdMatrix(short,long,'spot',end,{quote:'USDT',candidates:2});
  const result={symbol,rows:matrix.map(({minutes,result:r,start,end:e})=>({
    minutes,status:r.status,complete:r.complete,
    bounds:e-start===minutes*60000&&e===end,
    arithmetic:r.value!==null&&Math.abs(r.buy-r.sell-r.value)<=Math.max(1e-8,Math.abs(r.buy+r.sell)*1e-12),
    sources:r.sourceCoverage.map(s=>({venue:s.venue,complete:s.complete,coveredMs:s.coveredMs}))
  })),errors:observations.filter(o=>o.error).map(o=>({venue:o.market.venue,error:o.error}))};
  if(result.rows.some(r=>r.complete!==2||!r.bounds||!r.arithmetic)||result.errors.length)failures++;
  console.log(JSON.stringify(result));
}
process.exitCode=failures?1:0;
