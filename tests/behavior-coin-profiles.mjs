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
