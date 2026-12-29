import snapshot from './coin-unlock-snapshot.json' with { type: 'json' };

// Published anonymous endpoint: https://tokenunlocks.org/api/
// Provider records describe scheduled release, not realized selling or total
// marketwide vesting. Only independently matched ID/name/symbol/image bindings.
export const unlockUrl='https://tokenunlocks.org/api/unlocks.json';
export const unlockBindings=snapshot.bindings;
const day=86400000;
export function normalizeUnlockEvents(data,bindings=unlockBindings,now=Date.now()) {
  const at=Date.parse(data?.updated);
  if(!Number.isFinite(at)||at<=0||at>now+300000||!Array.isArray(data?.events)||data.events.length>5000)return null;
  const byId=new Map(), seen=new Map(), rejected=new Set();
  for(const row of data.events){
    if(!row||typeof row.id!=='string'||!Object.hasOwn(bindings,row.id))continue;
    const binding=bindings[row.id];
    if(row.symbol!==binding.symbol||row.name!==binding.name||typeof row.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||
      typeof row.amount!=='number'||!Number.isFinite(row.amount)||row.amount<=0||!Number.isInteger(row.streams)||row.streams<=0)continue;
    const start=Date.parse(row.date+'T00:00:00Z');
    if(!Number.isFinite(start)||new Date(start).toISOString().slice(0,10)!==row.date||start+day<=now||start>now+367*day)continue;
    const key=row.id+'|'+row.date;
    const value={date:row.date,amount:row.amount,streams:row.streams};
    if(seen.has(key)){
      const prev=seen.get(key);
      if(prev.amount!==value.amount||prev.streams!==value.streams)rejected.add(key);
    }else seen.set(key,value);
  }
  for(const [key,value] of seen){
    if(rejected.has(key))continue;
    const id=key.split('|')[0];
    if(!byId.has(id))byId.set(id,[]);
    byId.get(id).push(value);
  }
  for(const rows of byId.values())rows.sort((a,b)=>a.date.localeCompare(b.date));
  return {at,byId};
}
export function unlockView(data,id,now=Date.now(),bindings=unlockBindings) {
  if(!Object.hasOwn(bindings,id))return null;
  const binding=bindings[id];
  const age=data?now-data.at:Infinity;
  // A stale schedule is not an authoritative current upcoming date.
  const rows=age<=3*day?(data?.byId.get(id)??[]).filter(r=>Date.parse(r.date+'T00:00:00Z')+day>now).slice(0,3):[];
  return {at:data?.at??null,stale:age>2*day,expired:age>3*day,events:rows,kind:binding.kind,symbol:binding.symbol,
    url:'https://tokenunlocks.org/token/'+encodeURIComponent(id)+'/'};
}
export function createUnlockLoader({fetcher=globalThis.fetch,clock=Date.now,initial=snapshot}={}) {
  let cached=normalizeUnlockEvents(initial,unlockBindings,clock()),inFlight=null,nextAttempt=0;
  async function load(){
    if(inFlight)return inFlight;
    if(clock()<nextAttempt)return cached;
    nextAttempt=clock()+6*3600000;
    inFlight=(async()=>{
      try{
        const res=await fetcher(unlockUrl,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
        if(!res.ok)return cached;
        const body=await res.text();
        if(body.length>256000)return cached;
        const next=normalizeUnlockEvents(JSON.parse(body),unlockBindings,clock());
        if(next&&(!cached||next.at>=cached.at))cached=next;
      }catch{}
      return cached;
    })();
    try{return await inFlight;}finally{inFlight=null;}
  }
  return {load,peek:()=>cached};
}
