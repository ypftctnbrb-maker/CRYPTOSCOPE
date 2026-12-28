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
