import snapshot from './coin-onchain-snapshot.json' with { type: 'json' };

// DefiLlama explicitly identifies the corresponding CoinGecko asset.
// Keep individual deployment/chain and protocol rows separate; no aggregation,
// token prices, or market cap derived from TVL. Time is API receipt, not block time.
export const onchainBindings=snapshot.records;
const chainUrl='https://api.llama.fi/v2/chains';
const slugOK=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,127}$/.test(s);
const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const interval=30*60000;
function sourceTime(value,now){const time=Date.parse(value);return Number.isFinite(time)&&time>0&&time<=now+300000?time:null;}
export function normalizeChainTvl(rows,bindings=onchainBindings,received=Date.now()){
  const data=new Map();
  if(!Array.isArray(rows)||rows.length>2000)return data;
  for(const [id,binding] of Object.entries(bindings)){
    for(const chain of binding.chains){
      const matches=rows.filter(r=>r?.gecko_id===id&&r.name===chain.name&&(r.chainId??null)===(chain.chainId??null));
      if(matches.length!==1||!positive(matches[0].tvl))continue;
      data.set(id+'|'+chain.name,{tvl:matches[0].tvl,received});
    }
  }
  return data;
}
export function normalizeProtocolTvl(value){return positive(value)?value:null;}
export function createOnchainLoader({fetcher=globalThis.fetch,clock=Date.now,bindings=onchainBindings}={}){
  const chainCache=new Map(),protocolCache=new Map(),requested=new Map();
  let chainPending=null,chainAttempt=0,protocolQueue=Promise.resolve(),blockedUntil=0;
  for(const [id,b] of Object.entries(bindings)){
    for(const c of b.chains){const received=sourceTime(c.receivedAt,clock());if(received&&positive(c.tvl))chainCache.set(id+'|'+c.name,{tvl:c.tvl,received});}
    for(const p of b.protocols){const received=sourceTime(p.receivedAt,clock());if(received&&slugOK(p.slug)&&positive(p.tvl))protocolCache.set(p.slug,{tvl:p.tvl,received});}
  }
  async function fetchJson(url,limit){
    try{
      const response=await fetcher(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
      if(!response.ok){if([403,429].includes(response.status))blockedUntil=clock()+3600000;return null;}
      const body=await response.text();
      return body.length<=limit?JSON.parse(body):null;
    } catch {blockedUntil=clock()+60000;return null;}
  }
  async function refreshChains(){
    if(chainPending)return chainPending;
    if(clock()<chainAttempt||clock()<blockedUntil)return;
    chainAttempt=clock()+interval;
    chainPending=(async()=>{
      const rows=await fetchJson(chainUrl,250000);
      if(!Array.isArray(rows))return;
      for(const [key,value] of normalizeChainTvl(rows,bindings,clock()))chainCache.set(key,value);
    })();
    try{await chainPending;}finally{chainPending=null;}
  }
  async function refreshProtocol(slug,active){
    if(!slugOK(slug)||clock()<blockedUntil)return;
    const existing=requested.get(slug);
    if(existing&&clock()-existing.at<interval)return existing.promise;
    const pending=protocolQueue.then(async()=>{
      if(!active()||clock()<blockedUntil)return;
      const value=normalizeProtocolTvl(await fetchJson('https://api.llama.fi/tvl/'+encodeURIComponent(slug),1000));
      if(value!==null)protocolCache.set(slug,{tvl:value,received:clock()});
    });
    requested.set(slug,{at:clock(),promise:pending});
    protocolQueue=pending.catch(()=>{});
    await pending;
  }
  function view(id){
    if(typeof id!=='string'||!Object.hasOwn(bindings,id))return [];
    const b=bindings[id],rows=[];
    const append=(kind,name,url,entry)=>{
      if(entry&&clock()-entry.received<=7*86400000)rows.push({kind,name,url,...entry,stale:clock()-entry.received>3600000});
    };
    for(const c of b.chains)append('chain',c.name,'https://defillama.com/chain/'+encodeURIComponent(c.name),chainCache.get(id+'|'+c.name));
    for(const p of b.protocols)if(slugOK(p.slug))append('protocol',p.name,'https://defillama.com/protocol/'+p.slug,protocolCache.get(p.slug));
    return rows;
  }
  async function load(id,active=()=>true){
    if(typeof id!=='string'||!Object.hasOwn(bindings,id))return [];
    const b=bindings[id],work=[];
    if(b.chains.some(c=>clock()-(chainCache.get(id+'|'+c.name)?.received??0)>interval))work.push(refreshChains());
    for(const p of b.protocols.slice(0,1)){
      if(clock()-(protocolCache.get(p.slug)?.received??0)>interval)work.push(refreshProtocol(p.slug,active));
    }
    await Promise.all(work);return view(id);
  }
  return {view,load};
}
