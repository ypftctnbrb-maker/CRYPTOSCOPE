import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const exec=promisify(execFile);
const root=process.argv[2];
const mode=process.argv[3] ?? 'red';
const load=path=>import(pathToFileURL(root+'/assets/'+path+'.mjs'));
const { groupPriceBars }=await load('instrument-charts');
const helpers=mode==='green'?await load('candle-history'):null;
const frames=[43200];
const identifiers={bybit:'BTCUSDT',okx:'BTC-USDT',bitfinex:'BTCUSD',hyperliquid:'PURR/USDC',mexc:'BTCUSDT'};
const catalogue=JSON.parse(readFileSync(root+'/assets/venue-catalogue.json')).catalogue;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
for(const [venue,id] of Object.entries(identifiers)){
  const market=catalogue[venue].filter(x=>x.scope==='spot').flatMap(x=>x.markets).find(x=>x.id===id && x.active);
  if(!market){ console.log(JSON.stringify({venue,id,error:'No active spot mapping'})); continue; }
  const calls=[];
  let retryAt=0, lastAt=0;
  const getJson=async(url,_signal,body)=>{
    if(Date.now()<retryAt)throw Error('Retry-After window');
    await delay(Math.max(0,lastAt+600-Date.now()));
    lastAt=Date.now();
    const args=['--proto','=https','-sS','--max-time','9','-i','-H','Origin: https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site'];
    if(body)args.push('-H','Content-Type: application/json','--data-binary',JSON.stringify(body));
    const call={url,...(body&&{body})}; calls.push(call);
    try{
      const {stdout}=await exec('curl',[...args,url],{maxBuffer:2**20});
      const match=[...stdout.matchAll(/^HTTP\/\S+ (\d+)[^\r\n]*\r?$/gm)].at(-1);
      if(!match)throw Error('No HTTP response from endpoint');
      const headers=stdout.slice(match.index).split(/\r?\n\r?\n/,1)[0];
      call.http=Number(match[1]);
      call.cors=headers.match(/^access-control-allow-origin:\s*(.+)$/im)?.[1].trim()??null;
      const retry=headers.match(/^Retry-After:\s*(.+)$/im)?.[1].trim();
      if(call.http===429){
        const now=Date.now();
        const deadline=/^\d+$/.test(retry??'') ? now+Number(retry)*1000 : Date.parse(retry);
        retryAt=Math.max(now+30000,Number.isFinite(deadline)?deadline:0);
      }
      const data=stdout.slice(match.index+headers.length).trim();
      if(call.http!==200)throw Error('HTTP '+call.http+' '+data.slice(0,120));
      const parsed=JSON.parse(data); call.api=parsed.code??parsed.retCode??null;
      return parsed;
    }catch(error){call.error=String(error.message).slice(0,230);throw error;}
  };
  const adapter=(await load(venue+'-market'))[venue+'Adapter'](market,getJson);
  let baseline,err;
  if(mode==='red')try{baseline=await adapter.getCandles();}catch(error){err=error.message;}
  for(const minutes of frames){
    const result={at:new Date().toISOString(),venue,id,minutes};
    try{
      const plan=helpers?.candlePlan(venue, 'spot', minutes);
      const snapshot=mode==='red'?baseline:await adapter.getCandles(undefined,plan.minutes);
      if(!snapshot)throw Error(err);
      const rows=mode==='red'?groupPriceBars(snapshot.candles,minutes):helpers.priceHistory(snapshot.candles,plan);
      Object.assign(result,{native:plan?.minutes, unfiltered:snapshot.candles.length, sample:snapshot.candles.slice(0,2).map(row=>new Date(row.time*1000).toISOString()), rows:rows.length,first:rows[0]?.time??null,last:rows.at(-1)?.time??null,
        historical:rows.filter(row=>(helpers?.shiftCandle(row.time,minutes) ?? row.time+minutes*60)<=Date.now()/1000).length,coverage:snapshot.coverage??null});
      if(mode==='green'&&rows.length&&adapter.getOlderCandles&&minutes===43200){
        const firstRaw=helpers.normalizeHistory(snapshot.candles,plan.minutes)[0].time;
        const older=await adapter.getOlderCandles(firstRaw,undefined,plan.minutes);
        result.olderRaw=helpers.normalizeHistory(older.filter(row=>row.time<firstRaw),plan.minutes).length;
        result.olderMonthly=helpers.priceHistory(older.filter(row=>row.time<firstRaw),plan).length;
      }
    }catch(error){result.error=String(error.message).slice(0,230);}
    result.requests=mode==='red'?calls.slice(0,1):calls.splice(0);
    console.log(JSON.stringify(result));
  }
}
