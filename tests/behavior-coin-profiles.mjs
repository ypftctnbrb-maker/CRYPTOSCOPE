import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { coinProfiles, normalizeProfileMarkets, futureMilestones, releaseEstimate, profileMarketUrl } from '../assets/coin-profiles.mjs';
const now=Date.parse('2026-12-29T00:00:00Z');
test('five exact provider IDs; a single batched request',()=>{
  assert.deepEqual(Object.keys(coinProfiles),['bitcoin','ethereum','usd-coin','binancecoin','ripple']);
  assert.equal(new URL(profileMarketUrl).searchParams.get('ids'),Object.keys(coinProfiles).join(','));
  const rows=JSON.parse(fs.readFileSync(new URL('../assets/coin-profile-snapshot.json',import.meta.url)));
  const normalized=normalizeProfileMarkets(rows,Date.parse('2026-12-29T02:00:00Z'));
  assert.equal(Object.keys(normalized).length,5);
  assert.equal(normalized.ethereum.max,null);
  assert.equal(normalized['usd-coin'].max,null);
});
test('invalid rows, mismatched ticker, absent or invalid values not promoted to observations',()=>{
  const base={id:'ripple',symbol:'xrp',last_updated:'2026-12-28T22:32:00Z',current_price:0.8,max_supply:null,circulating_supply:0,total_volume:-1};
  assert.deepEqual(normalizeProfileMarkets([null,{...base,symbol:'btc'},{...base,id:'fake'},{...base,last_updated:'2027-01-02'}],now),{});
  const m=normalizeProfileMarkets([base],now).ripple;
  assert.equal(m.max,null);assert.equal(m.volume,null);assert.equal(m.circulating,0);
  assert.equal(releaseEstimate(coinProfiles.ripple.release,m).percent,null);
});
test('scheduled XRP escrow amount, market-value estimate and expiry are separate from circulating supply',()=>{
  const r=futureMilestones(coinProfiles.ripple,now).release;
  assert.equal(r.amount,1e9);assert.equal(r.at,'2027-01-01T00:00:00Z');
  assert.deepEqual(releaseEstimate(r,{price:0.8,circulating:64e9}),{usd:8e8,percent:1.5625});
  assert.equal(futureMilestones(coinProfiles.ripple,Date.parse(r.at)).release,null);
  assert.equal(futureMilestones(coinProfiles.ethereum,Date.parse('2027-07-01')).event,null);
  assert.equal(futureMilestones(coinProfiles['usd-coin'],now).event,null);
});

test('universal profile: verified ID used, unverified native market remains expandable but cannot query by ticker', async()=>{
  const {profileDescriptor,marketUrl,normalizeProject}=await import('../assets/coin-profiles.mjs');
  const sol=profileDescriptor({key:'SOL',ticker:'SOL',name:'Solana'},'solana');
  assert.equal(sol.id,'solana');assert.equal(sol.summary,null);
  assert.equal(profileDescriptor({key:'unknown',ticker:'SOL',name:'Unknown'},undefined).id,null);
  assert.equal(profileDescriptor({key:'unknown',ticker:'SOL',name:'Unknown'},'https://example.com').id,null);
  assert.equal(new URL(marketUrl(['solana','solana','https://bad','bitcoin'])).searchParams.get('ids'),'solana,bitcoin');
  assert.equal(normalizeProject({id:'other'},'solana'),null);
  const meta=normalizeProject({id:'solana',description:{ru:'Описание <b>проекта</b>'},links:{homepage:['javascript:bad','https://solana.com/'],blockchain_site:['http://bad','https://explorer.solana.com/']}},'solana');
  assert.equal(meta.summary,'Описание проекта');
  assert.deepEqual(meta.links.map(x=>x[1]),['https://solana.com/','https://explorer.solana.com/']);
});
test('bulk observations are returned only for requested exact IDs',()=>{
  const data=JSON.parse(fs.readFileSync(new URL('../assets/coin-profile-snapshot.json',import.meta.url)));
  const allowed=new Set(data.map(r=>r.id));
  const result=normalizeProfileMarkets(data,Date.parse('2026-12-29T04:00:00Z'),allowed);
  assert(Object.keys(result).length>=570);
  assert(result.solana.circulating>0);
  assert.deepEqual(Object.keys(normalizeProfileMarkets(data,Date.parse('2026-12-29T04:00:00Z'),new Set(['solana']))),['solana']);
});

test('supplemental exact spot bindings expand profiles without changing catalogue grouping or existing IDs',async()=>{
  const {verifiedProfileIdentities}=await import('../assets/coin-profiles.mjs');
  const registry=JSON.parse(fs.readFileSync(new URL('../assets/coin-profile-identities.json',import.meta.url)));
  const binding=registry.markets.hyperliquid['@1196'];
  const market={venue:'hyperliquid',id:'@1196',base:binding.base,quote:binding.quote,assetIds:binding.assetIds,type:'spot',active:true};
  const assets=[{key:'verified',markets:[market]},{key:'new',markets:[market]},
    {key:'wrongToken',markets:[{...market,assetIds:['other',binding.assetIds[1]]}]},
    {key:'wrongQuote',markets:[{...market,quote:'USDT'}]},
    {key:'wrongPair',markets:[{...market,id:'@90000'}]},
    {key:'perp',markets:[{...market,type:'perp'}]},
    {key:'closed',markets:[{...market,active:false}]}];
  const base=new Map([['verified','original']]);
  assert.deepEqual([...verifiedProfileIdentities(assets,base)],[['verified','original'],['new','diam']]);
  assert.deepEqual([...base],[['verified','original']]);
  const conflict={...registry.markets,hyperliquid:{...registry.markets.hyperliquid,'@90000':{...binding,coinId:'different'}}};
  assert.equal(verifiedProfileIdentities([{key:'conflict',markets:[market,{...market,id:'@90000'}]}],new Map(),conflict).size,0);
  const a=registry.markets.aster.HAJIMIUSDT;
  assert.equal(verifiedProfileIdentities([{key:'aster',markets:[{venue:'aster',id:'HAJIMIUSDT',base:a.base,quote:a.quote,type:'spot',active:true,contract:'0xinvalid'}]}],new Map()).size,0);
  assert.equal(registry.deferred.length,4);
});

test('unlock calendar accepts only exact reviewed ID/name/symbol and date-only future schedules',async()=>{
  const {normalizeUnlockEvents,unlockView,unlockBindings}=await import('../assets/coin-unlocks.mjs');
  const current=Date.parse('2026-12-29T00:00:00Z');
  const snapshot=JSON.parse(fs.readFileSync(new URL('../assets/coin-unlock-snapshot.json',import.meta.url)));
  const normalized=normalizeUnlockEvents(snapshot,unlockBindings,current);
  assert.equal(Object.keys(unlockBindings).length,205);
  assert.equal(normalized.byId.size,2);
  assert.equal(unlockView(normalized,'centrifuge-2',current).events[0].amount,25000);
  assert.equal(unlockView(normalized,'limitless-3',current).events[0].date,'2027-01-22');
  assert.equal(unlockView(normalized,'ethereum',current),null);
  const event=snapshot.events.find(e=>e.id==='limitless-3');
  const same={...event};
  const data={updated:snapshot.updated,events:[event,same,{...event,id:'wrong'},{...event,date:'2027-02-31'},{...event,date:'2026-12-20'},{...event,date:'2027-01-23',symbol:'LM'},{...event,date:'2027-01-24',amount:-1},{...event,date:'2027-01-25',name:'Other'}]};
  assert.equal(normalizeUnlockEvents(data,unlockBindings,current).byId.get(event.id).length,1);
  data.events.push({...event,amount:2});
  assert.equal(normalizeUnlockEvents(data,unlockBindings,current).byId.size,0);
  assert.equal(normalizeUnlockEvents({...data,updated:'2027-01-30'},unlockBindings,current),null);
  assert.equal(unlockView(normalized,'limitless-3',current+4*86400000).events.length,0);
});
test('unlock refresh is one shared bounded request, retains last verified snapshot on failure',async()=>{
  const {createUnlockLoader,unlockUrl}=await import('../assets/coin-unlocks.mjs');
  let calls=0,now=Date.parse('2026-12-29T00:00:00Z');
  const loader=createUnlockLoader({clock:()=>now,fetcher:async(url,options)=>{
    calls++;assert.equal(url,unlockUrl);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    return new Response('rate limited',{status:429});
  }});
  const first=loader.peek();
  assert(first.byId.has('limitless-3'));
  await Promise.all([loader.load(),loader.load(),loader.load()]);
  await loader.load();assert.equal(calls,1);assert.equal(loader.peek(),first);
  now+=7*3600000;
  await loader.load();assert.equal(calls,2);
});

test('onchain bindings retain chain/protocol scope and never sum TVL or use ticker identity',async()=>{
  const {createOnchainLoader,normalizeChainTvl,normalizeProtocolTvl,onchainBindings}=await import('../assets/coin-onchain.mjs');
  const current=Date.parse('2026-12-29T00:00:00Z');
  const loader=createOnchainLoader({clock:()=>current,fetcher:async()=>{throw Error('offline');}});
  assert.equal(Object.keys(onchainBindings).length,132);
  const xrp=loader.view('ripple');
  assert.equal(xrp.length,2);
  assert(xrp.every(r=>r.kind==='chain'));
  assert.equal(loader.view('aave')[0].name,'Aave V2');
  assert.equal(loader.view('aave')[0].kind,'protocol');
  assert.deepEqual(loader.view('XRP'),[]);
  const r={gecko_id:'ethereum',name:'Ethereum',chainId:1,tvl:42};
  assert.equal(normalizeChainTvl([r],onchainBindings,current).get('ethereum|Ethereum').tvl,42);
  assert.equal(normalizeChainTvl([{...r,gecko_id:'other'}],onchainBindings,current).size,0);
  assert.equal(normalizeChainTvl([{...r,chainId:2}],onchainBindings,current).size,0);
  assert.equal(normalizeChainTvl([r,r],onchainBindings,current).size,0);
  assert.equal(normalizeChainTvl([{...r,tvl:0}],onchainBindings,current).size,0);
  for(const v of ['42',-1,null,0,Infinity])assert.equal(normalizeProtocolTvl(v),null);
  assert.equal(normalizeProtocolTvl(42),42);
});
test('onchain refresh coalesces chains, caches exact protocol and keeps source receipt time',async()=>{
  const {createOnchainLoader}=await import('../assets/coin-onchain.mjs');
  const current=Date.parse('2026-12-29T00:30:00Z');
  const calls=[];
  const loader=createOnchainLoader({clock:()=>current,fetcher:async(url,options)=>{
    calls.push(url);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    return Response.json(url.endsWith('/v2/chains')?[{gecko_id:'ethereum',name:'Ethereum',chainId:1,tvl:42},{gecko_id:'solana',name:'Solana',chainId:null,tvl:12}]:77);
  }});
  await Promise.all([loader.load('ethereum'),loader.load('solana'),loader.load('aave'),loader.load('aave')]);
  assert.deepEqual(calls.sort(),['https://api.llama.fi/tvl/aave-v2','https://api.llama.fi/v2/chains']);
  assert.equal(loader.view('ethereum')[0].tvl,42);
  assert.equal(loader.view('ethereum')[0].received,current);
  assert.equal(loader.view('aave')[0].tvl,77);
  await loader.load('aave');await loader.load('unknown');
  assert.equal(calls.length,2);
});
