import { briefSources, fomcSchedule } from './market-brief-data.mjs?v=a6b377089dbe';
const fmt = new Intl.DateTimeFormat('ru-RU', {timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const sourceName = source => source === 'fomc' ? 'ФРС' : briefSources[source]?.name;
const now = () => Date.now();
function cleanRows(source, rows) {
  if(!Array.isArray(rows))return [];
  return rows.filter(row=>{
    try {
      const url=new URL(row.url);
      return row.source===source && typeof row.title==='string' && row.title.length<=700 && (briefSources[source].kind!=='news'||row.language==='ru'&&/\p{Script=Cyrillic}/u.test(row.title)&&(!row.excerpt||typeof row.excerpt==='string'&&/\p{Script=Cyrillic}/u.test(row.excerpt))) && Number.isFinite(row.time) && url.protocol==='https:' && !url.username && !url.password && !url.port && url.hostname===new URL(briefSources[source].page).hostname;
    } catch {return false;}
  });
}
export function briefSelection(data, time=now()) {
  const calendar=[...fomcSchedule,...(data.bls??[]),...(data.bea??[])].filter(r=>r.time>=time).sort((a,b)=>a.time-b.time).slice(0,6);
  const recent=source=>(data[source]??[]).filter(r=>r.time<=time+300000&&r.time>=time-30*86400000).sort((a,b)=>b.time-a.time);
  const news=[...recent('desk').slice(0,3),...recent('sec').slice(0,1),...recent('fed').slice(0,1)].sort((a,b)=>b.time-a.time);
  return {calendar,news};
}

const translationKey='cryptoscope.news.translation.v1';
const cyrillic=value=>typeof value==='string'&&value.length<=700&&/\p{Script=Cyrillic}/u.test(value)&&!/[<>]/.test(value);
let localCache=[];
try { const saved=JSON.parse(localStorage.getItem(translationKey)||'[]');if(Array.isArray(saved))localCache=saved.filter(v=>Array.isArray(v)&&v.length===3&&cyrillic(v[1])&&now()-v[2]<30*86400000).slice(-80); } catch {}
let browserBudget=0, browserBlocked=false;
async function browserTranslate(text) {
  if(typeof text!=='string')return null;
  const bytes=new TextEncoder().encode(text).length;
  if(!bytes||bytes>500)return null;
  const cached=localCache.find(x=>x[0]===text);
  if(cached)return cached[1];
  if(browserBlocked||browserBudget+bytes>4500)return null;
  browserBudget+=bytes;
  const url=new URL('https://api.mymemory.translated.net/get');
  url.search=new URLSearchParams({q:text,langpair:'en|ru'});
  try{
    const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6500)});
    if(!r.ok){if(r.status===429||r.status===403)browserBlocked=true;return null;}
    const data=await r.json();
    if(data.quotaFinished||Number(data.responseStatus)===429){browserBlocked=true;return null;}
    const value=data.responseData?.translatedText;
    if(Number(data.responseStatus)!==200||!cyrillic(value))return null;
    localCache.push([text,value,now()]);localCache=localCache.slice(-80);
    try{localStorage.setItem(translationKey,JSON.stringify(localCache));}catch{}
    return value;
  }catch{return null;}
}
export async function localizePendingNews(source, pending, translate=browserTranslate) {
  if(briefSources[source]?.kind!=='news'||!Array.isArray(pending))return [];
  const selected=pending.slice(0,source==='desk'?3:1);
  return (await Promise.all(selected.map(async row=>{
    try{
      const u=new URL(row.url);
      if(row.source!==source||u.protocol!=='https:'||u.hostname!==new URL(briefSources[source].page).hostname||u.username||u.password||u.port||typeof row.title!=='string'||row.title.length>350||!Number.isFinite(row.time)||row.excerpt&&typeof row.excerpt!=='string')return null;
      const [title,excerpt]=await Promise.all([translate(row.title),row.excerpt?translate(row.excerpt):null]);
      if(!cyrillic(title)||row.excerpt&&!cyrillic(excerpt))return null;
      return {...row,title,...(excerpt&&{excerpt}),language:'ru',translation:'machine'};
    }catch{return null;}
  }))).filter(Boolean);
}

async function mountBrief() {
  const targets={calendar:document.getElementById('market-calendar-list'),news:document.getElementById('market-news-list')};
  if(!targets.calendar||!targets.news)return;
  const statuses={},data={};
  const render=()=>{
    const chosen=briefSelection(data);
    for(const kind of ['calendar','news']){
      const target=targets[kind],status=document.getElementById('market-'+kind+'-status');
      const rows=chosen[kind];
      target.replaceChildren();
      for(const row of rows){
        const li=document.createElement('li'),a=document.createElement('a'),detail=document.createElement('small'),date=document.createElement('time');
        a.href=row.url; a.target='_blank'; a.rel='noopener noreferrer'; a.textContent=row.title;
        if(row.original)a.title=row.original;
        date.dateTime=new Date(row.time).toISOString(); date.textContent=fmt.format(row.time)+' МСК';
        detail.append(date,' · '+sourceName(row.source),row.topic?' · '+row.topic:'',row.tentative?' · предварительно':'');
        li.append(a);
        if(kind==='news'){
          if(row.excerpt){const excerpt=document.createElement('div');excerpt.className='market-news-excerpt';excerpt.textContent=row.excerpt;li.append(excerpt);}
          const translation=document.createElement('a');translation.className='market-news-translate';translation.href='https://translate.google.com/translate?sl=auto&tl=ru&u='+encodeURIComponent(row.url);translation.target='_blank';translation.rel='noopener noreferrer';translation.textContent='Открыть перевод статьи';
          li.append(detail,translation);
        }else li.append(detail);
        target.append(li);
      }
      if(!rows.length){const li=document.createElement('li');li.textContent='Нет подтверждённых данных';target.append(li);}
      const sources=Object.entries(briefSources).filter(([,s])=>s.kind===kind).map(([id,s])=>{
        const result=statuses[id]; return s.name+': '+(!result?'проверка':result.live?'обновлено '+fmt.format(result.checkedAt):result.checkedAt?'снимок '+fmt.format(result.checkedAt):'недоступно');
      });
      status.textContent=sources.join(' · ')+(kind==='calendar'?' · даты ФРС предварительные':' · русский перевод; полная статья у источника');
    }
  };
  try{
    const r=await fetch('./assets/market-brief-snapshot.json?v=0adecab6bce7',{cache:'no-cache'});
    if(r.ok){const snapshot=await r.json();for(const id of Object.keys(briefSources)){data[id]=cleanRows(id,snapshot.sources?.[id]);statuses[id]={checkedAt:Number.isFinite(snapshot.checkedAt)?snapshot.checkedAt:0,live:false};}}
  }catch{/* no synthetic fallback */}
  render();
  await Promise.all(Object.keys(briefSources).map(async id=>{
    try{
      const r=await fetch('./market-brief/'+id,{signal:AbortSignal.timeout(18000)});
      if(!r.ok)return;
      const body=await r.json();
      if(!Array.isArray(body.rows)||!Number.isFinite(body.checkedAt))return;
      const local=await localizePendingNews(id,body.pending);
      const cleaned=cleanRows(id,[...body.rows,...local]);
      if(briefSources[id].kind==='news'&&(body.rows.length||body.pending?.length)&&!cleaned.length)return;
      data[id]=cleaned;statuses[id]={checkedAt:body.checkedAt,live:true};
    }catch{/* retain dated snapshot */}
    finally{render();}
  }));
}
if(typeof document!=='undefined')void mountBrief();
