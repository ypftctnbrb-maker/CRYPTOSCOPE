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
      const cleaned=cleanRows(id,body.rows);if(briefSources[id].kind==='news'&&body.rows.length&&!cleaned.length)return;data[id]=cleaned;statuses[id]={checkedAt:body.checkedAt,live:true};
    }catch{/* retain dated snapshot */}
    finally{render();}
  }));
}
if(typeof document!=='undefined')void mountBrief();
