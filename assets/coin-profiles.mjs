import {createOnchainLoader} from './coin-onchain.mjs?v=7e7ef9b33a64';
import {createUnlockLoader,unlockView} from './coin-unlocks.mjs?v=267b512b72a9';
import supplemental from './coin-profile-identities.json' with { type: 'json' };
import { browserTranslate } from './market-brief.mjs?v=9b6befcf3f93';
// Reviewed milestones for the initial five profiles. All other catalogue cards use verified provider identity.
// Facts and upcoming milestones are explicitly dated, not inferred from price.
export const profileChecked = '2026-12-29';
export const coinProfiles = Object.freeze({
  bitcoin: {
    symbol:'BTC', name:'Bitcoin',
    summary:'Децентрализованная платёжная сеть с ограниченной эмиссией. Новые BTC получают майнеры за блоки.',
    source:'https://bitcoin.org/en/faq', news:/биткоин|bitcoin|\bBTC\b/iu,
    unlock:'Вестинг токенов не предусмотрен протоколом; выпуск идёт через майнинг.',
    supplySource:'https://bitcoin.org/en/faq',
    event:{title:'Следующий халвинг',period:'2028 · ориентировочно',end:'2029-01-01',detail:'Блок 1 050 000: награда за блок уменьшится с 3,125 до 1,5625 BTC. Дата зависит от скорости появления блоков.',url:'https://bitcoin.org/en/halving'},
    links:[['Сайт','https://bitcoin.org/'],['Разработка','https://github.com/bitcoin/bitcoin'],['Блоки и комиссии','https://mempool.space/']]
  },
  ethereum: {
    symbol:'ETH',name:'Ethereum',summary:'Сеть смарт-контрактов и приложений. ETH используется для комиссий и обеспечения работы валидаторов.',
    source:'https://ethereum.org/en/',news:/ethereum|эфириум|эфир(?:а|ом|е)?(?![а-я])|\bETH\b/iu,
    unlock:'Нет подтверждённого единого календаря разлоков ETH. Предложение меняется из-за наград валидаторам, сжигания комиссий и вывода средств из стейкинга.',
    supplySource:'https://ethereum.org/roadmap/merge/issuance/',
    event:{title:'Обновление Hegotá',period:'II квартал 2027 · предварительно',end:'2027-07-01',detail:'Планируется улучшение механизма авторизации аккаунтов и подготовка к постквантовой криптографии. Дата активации не утверждена.',url:'https://ethereum.org/roadmap/hegota/'},
    links:[['Сайт','https://ethereum.org/en/'],['Дорожная карта','https://ethereum.org/roadmap/'],['Обозреватель сети','https://etherscan.io/']]
  },
  'usd-coin': {
    symbol:'USDC',name:'USD Coin',summary:'Стейблкоин Circle, ориентированный на стоимость одного доллара США; выпускается и погашается эмитентом.',
    source:'https://www.circle.com/usdc',news:/\bUSDC\b|usd coin|circle|сёркл|серкл/iu,
    unlock:'Классический календарь вестинга неприменим к выпуску и погашению USDC. Для оценки предложения важна динамика резервов и обращения.',
    supplySource:'https://www.circle.com/transparency',
    links:[['USDC','https://www.circle.com/usdc'],['Резервы и выпуск','https://www.circle.com/transparency'],['Обновления Circle','https://www.circle.com/blog']]
  },
  binancecoin: {
    symbol:'BNB',name:'BNB',summary:'Нативная монета экосистемы BNB Chain; используется для комиссий, участия в управлении и стейкинга.',
    source:'https://www.bnbchain.org/en/blog/37th-bnb-burn',news:/\bBNB\b|bnb chain/iu,
    unlock:'Подтверждённой даты следующего разлока нет. Квартальное сжигание BNB сокращает предложение; это не разлок.',
    supplySource:'https://www.bnbchain.org/en/blog/37th-bnb-burn',
    event:{title:'Обновление Hooke (BSC)',period:'Середина — конец января 2027 · предварительно',end:'2027-02-01',detail:'Активация основной сети запланирована на январь, точное время будет объявлено отдельно.',url:'https://docs.bnbchain.org/announce/hooke-bsc/'},
    links:[['Сайт','https://www.bnbchain.org/'],['Объявления сети','https://docs.bnbchain.org/announce/hooke-bsc/'],['Обозреватель сети','https://bscscan.com/']]
  },
  ripple: {
    symbol:'XRP',name:'XRP',summary:'Нативная монета XRP Ledger, сети для перевода и обмена активами.',
    source:'https://ripple.com/xrp/',news:/\bXRP\b|ripple|рипл/iu,
    unlock:'Разблокирование escrow делает токены доступными владельцу; часть может снова блокироваться. Разлок не равен продаже или увеличению обращения на всю сумму.',
    supplySource:'https://ripple.com/insights/explanation-ripples-xrp-escrow/',
    release:{at:'2027-01-01T00:00:00Z',amount:1000000000,observed:'2026-12-28T22:35:00Z',url:'https://xrp-insights.com/xrp-radar/escrow',crosscheck:'https://xrpflows.com/en/escrow'},
    links:[['Сайт XRP Ledger','https://xrpl.org/'],['Отчётность Ripple','https://ripple.com/xrp/'],['Обозреватель сети','https://xrpscan.com/']]
  }
});
export const profileIds = Object.keys(coinProfiles);
export const validProfileId = id=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{0,127}$/.test(id);
// Supplemental bindings are profile metadata ONLY. Do not feed them into
// catalogue deduplication, chart selection, valuation, or market/CVD joins.
export function verifiedProfileIdentities(assets, existing, registry=supplemental.markets) {
  const resolved=new Map(existing);
  for(const asset of assets) {
    if(resolved.has(asset.key))continue;
    const matches=new Set();
    for(const market of asset.markets??[]) {
      if(market.type!=='spot'||market.active!==true)continue;
      const venue=Object.hasOwn(registry,market.venue)?registry[market.venue]:null;
      const binding=venue&&Object.hasOwn(venue,market.id)?venue[market.id]:null;
      if(!binding||!validProfileId(binding.coinId)||binding.base!==market.base||binding.quote!==market.quote||
        JSON.stringify(binding.assetIds??null)!==JSON.stringify(market.assetIds??null))continue;
      if(binding.contract&&market.contract&&binding.contract.toLowerCase()!==market.contract.toLowerCase())continue;
      matches.add(binding.coinId);
    }
    if(matches.size===1)resolved.set(asset.key,[...matches][0]);
  }
  return resolved;
}
export function marketUrl(ids) {
  const valid=[...new Set(ids.filter(validProfileId))].slice(0,50);
  return 'https://api.coingecko.com/api/v3/coins/markets?'+new URLSearchParams({vs_currency:'usd',ids:valid.join(','),sparkline:'false',per_page:String(valid.length)});
}
export const profileMarketUrl = marketUrl(profileIds);
export function profileDescriptor(asset,id) {
  const verified=validProfileId(id)?id:null;
  if(verified&&Object.hasOwn(coinProfiles,verified))return {...coinProfiles[verified],id:verified};
  return {id:verified,name:asset.name||asset.ticker,symbol:asset.ticker,summary:null,links:[],news:null};
}
const finite = value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
export function normalizeProfileMarkets(rows, now=Date.now(), allowed=new Set(profileIds)) {
  if(!Array.isArray(rows))return {};
  return Object.fromEntries(rows.flatMap(row=>{
    if(!row||!validProfileId(row.id)||!allowed.has(row.id)||typeof row.symbol!=='string'||!row.symbol||row.symbol.length>32||(Object.hasOwn(coinProfiles,row.id)&&row.symbol.toUpperCase()!==coinProfiles[row.id].symbol))return [];
    const at=Date.parse(row.last_updated);
    if(!Number.isFinite(at)||at>now+300000||at<=0)return [];
    return [[row.id,{at,symbol:row.symbol.toUpperCase(),price:finite(row.current_price),cap:finite(row.market_cap),volume:finite(row.total_volume),fdv:finite(row.fully_diluted_valuation),circulating:finite(row.circulating_supply),total:finite(row.total_supply),max:finite(row.max_supply)}]];
  }));
}
export function futureMilestones(profile,now=Date.now()) {
  return {event:profile.event&&Date.parse(profile.event.end)>now?profile.event:null,
    release:profile.release&&Date.parse(profile.release.at)>now?profile.release:null};
}
export function releaseEstimate(release,market) {
  if(!release||!market)return null;
  return {usd:market.price>0?release.amount*market.price:null,percent:market.circulating>0?release.amount/market.circulating*100:null};
}

const num=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const usd=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'USD',maximumFractionDigits:2,notation:'compact'});
const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Moscow'});
const display=(value,format=num)=>value==null?'Нет данных':format.format(value);
function node(tag,text,cls) {const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
function link(label,url) {const a=node('a',label);a.href=url;a.target='_top';a.rel='noopener noreferrer';return a;}
function section(panel,title) {const x=node('section',null,'coin-profile-section');x.append(node('h3',title));panel.append(x);return x;}
function note(parent,text) {parent.append(node('small',text,'coin-profile-note'));}
function fields(parent,entries) {const dl=node('dl',null,'coin-profile-metrics');for(const [label,value] of entries){const d=node('div');d.append(node('dt',label),node('dd',value));dl.append(d);}parent.append(dl);}
const unlockLoader=createUnlockLoader();
const onchainLoader=createOnchainLoader();
const marketCache=new Map(), requestedAt=new Map(), metadataCache=new Map();
let snapshotPending, marketQueue=Promise.resolve(), marketBlockedUntil=0, metaBlockedUntil=0, metadataQueue=Promise.resolve();
function mergeMarkets(data) {
  for(const [id,value] of Object.entries(data))if(!marketCache.has(id)||value.at>=marketCache.get(id).at)marketCache.set(id,value);
}
async function loadSnapshot() {
  if(!snapshotPending)snapshotPending=(async()=>{
    try {
      const response=await fetch('./assets/coin-profile-snapshot.json',{signal:AbortSignal.timeout(3500)});
      if(response.ok){const rows=await response.json();if(Array.isArray(rows))mergeMarkets(normalizeProfileMarkets(rows,Date.now(),new Set(rows.map(r=>r?.id).filter(validProfileId))));}
    } catch {}
  })();
  return snapshotPending;
}
async function loadMarkets(ids,onSnapshot) {
  const scope=[...new Set(ids.filter(validProfileId))].slice(0,50);
  await loadSnapshot();onSnapshot?.();
  const work=marketQueue.then(async()=>{
    const now=Date.now(),wanted=scope.filter(id=>!requestedAt.has(id)||now-requestedAt.get(id)>300000);
    if(!wanted.length||now<marketBlockedUntil)return;
    for(const id of wanted)requestedAt.set(id,now);
    try {
      const response=await fetch(marketUrl(wanted),{signal:AbortSignal.timeout(10000),credentials:'omit'});
      if(!response.ok){marketBlockedUntil=Date.now()+([403,429].includes(response.status)?300000:30000);return;}
      mergeMarkets(normalizeProfileMarkets(await response.json(),Date.now(),new Set(wanted)));
      marketBlockedUntil=Date.now()+4000;
    } catch { marketBlockedUntil=Date.now()+30000; }
  });
  marketQueue=work.catch(()=>{});
  await work;
}
const safeLink=value=>{
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.hostname.includes('.')&&value.length<=512?u.href:null;}catch{return null;}
};
const stripDescription=text=>typeof text==='string'?text.replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|quot|lt|gt|#\d+);/g,' ').replace(/\s+/g,' ').trim().split(' ').slice(0,25).join(' ').slice(0,350):'';
export function normalizeProject(data,id) {
  if(!validProfileId(id)||data?.id!==id)return null;
  const links=data.links??{}, out=[];
  const append=(label,value)=>{const u=safeLink(value);if(u&&!out.some(x=>x[1]===u))out.push([label,u]);};
  append('Сайт проекта (CoinGecko)',links.homepage?.find?.(safeLink));
  append('Документация',links.whitepaper);
  append('Обозреватель сети',links.blockchain_site?.find?.(safeLink));
  append('Репозиторий',links.repos_url?.github?.find?.(safeLink));
  append('Объявления проекта',links.announcement_url?.find?.(safeLink));
  return {summary:stripDescription(data.description?.ru),english:stripDescription(data.description?.en),links:out,checkedAt:Date.now()};
}
async function loadProject(id,active) {
  if(!validProfileId(id))return null;
  const cached=metadataCache.get(id);
  if(cached&&Date.now()-cached.at<86400000)return cached.promise;
  const pending=metadataQueue.then(async()=>{
    if(!active()||Date.now()<metaBlockedUntil)return null;
    try{
      const url='https://api.coingecko.com/api/v3/coins/'+encodeURIComponent(id)+'?localization=true&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false';
      const response=await fetch(url,{signal:AbortSignal.timeout(10000),credentials:'omit'});
      if(!response.ok){metaBlockedUntil=Date.now()+([403,429].includes(response.status)?300000:30000);return null;}
      const data=normalizeProject(await response.json(),id);
      metaBlockedUntil=Date.now()+4000;
      if(data&&(!data.summary||!/\p{Script=Cyrillic}/u.test(data.summary))&&data.english&&active()){
        const translated=await browserTranslate(data.english);
        if(translated){data.summary=translated;data.machineTranslated=true;}
      }
      return data;
    }catch{metaBlockedUntil=Date.now()+30000;return null;}
  });
  metadataQueue=pending.catch(()=>{});
  if(metadataCache.size>=300)metadataCache.delete(metadataCache.keys().next().value);
  metadataCache.set(id,{at:Date.now(),promise:pending});
  const result=await pending;
  if(!result)metadataCache.delete(id);
  return result;
}
function fillNews(target,profile) {
  target.replaceChildren();
  const matches=[...document.querySelectorAll('#market-news-list li')].filter(li=>{
    const a=li.querySelector('a');
    return a&&profile.news&&profile.news.test(a.textContent+' '+(a.title||'')+' '+li.querySelector('small')?.textContent);
  }).slice(0,5);
  for(const item of matches){const a=item.querySelector('a');const row=node('div',null,'coin-profile-news');row.append(link(a.textContent,a.href));const meta=item.querySelector('small');if(meta)note(row,meta.textContent);target.append(row);}
  if(!matches.length)note(target,'В подключённой ленте пока нет публикаций об этой монете.');
}
export function createCoinProfileController(list) {
  let openKey=null, panel=null, observer=null;
  function close(){observer?.disconnect();observer=null;panel?.remove();panel=null;openKey=null;list.classList.remove('coin-profile-open');for(const b of list.querySelectorAll('button[data-market-key][aria-expanded]')){b.setAttribute('aria-expanded','false');b.removeAttribute('aria-controls');}}
  function attach(row,button,key,profile) {
    const id=profile.id??'unverified';
    button.setAttribute('aria-expanded',String(openKey===key));
    button.dataset.coinProfile=id;
    if(openKey===key)button.setAttribute('aria-controls','coin-profile-'+id);
    if(openKey===key&&panel){row.append(panel);list.classList.add('coin-profile-open');}
  }
  function reconcile(){if(openKey&&!panel?.isConnected)close();}
  function toggle(row,button,key,profile,pageIds=[]) {
    const id=profile.id??'unverified';
    if(openKey===key){close();return;}
    close();openKey=key;
    const current=panel=node('div',null,'coin-profile');current.id='coin-profile-'+id;
    button.setAttribute('aria-expanded','true');button.setAttribute('aria-controls',current.id);
    row.append(current);list.classList.add('coin-profile-open');
    const intro=section(current,profile.name+' · '+profile.symbol);
    const summary=node('p',profile.summary??(profile.id?'Загрузка описания проекта…':'Идентификатор проекта не подтверждён. Сторонние данные не привязываются по одному тикеру.'));
    intro.append(summary);if(profile.source)intro.append(link('О проекте',profile.source));
    const metrics=section(current,'Токеномика'),marketBody=node('div'),releaseBody=node('div');
    metrics.append(marketBody);
    const events=section(current,'Предстоящие события');
    const upcoming=futureMilestones(profile);
    if(upcoming.event){const e=upcoming.event;events.append(link(e.title,e.url),node('p',e.period),node('p',e.detail));note(events,'Проверено '+profileChecked);}
    else if(upcoming.release){events.append(link('Разблокирование escrow XRP',upcoming.release.url));note(events,date.format(Date.parse(upcoming.release.at))+' МСК');}
    else note(events,'Нет подтверждённых дат других событий в подключённых источниках.');
    const unlock=section(current,'Разлоки и эмиссия');
    const unlockBody=node('div');unlock.append(unlockBody);
    function paintUnlock(view){
      unlockBody.replaceChildren();
      if(profile.unlock){unlockBody.append(node('p',profile.unlock));if(profile.supplySource)unlockBody.append(link('Источник',profile.supplySource));return;}
      if(!view){note(unlockBody,'Подтверждённое расписание разлоков отсутствует. Разница общего и циркулирующего предложения не является датой или объёмом разлока.');return;}
      if(view.expired)note(unlockBody,'Расписание недоступно или просрочено.');
      else if(view.events.length){
        fields(unlockBody,view.events.map(e=>[e.date.split('-').reverse().join('.')+' · плановый разлок',display(e.amount)+' '+view.symbol]));
        note(unlockBody,'Показаны ближайшие даты по отслеживаемым контрактам. Не полный объём эмиссии и не прогноз продаж.');
      }else note(unlockBody,view.kind==='schedule'?'В отслеживаемых контрактах нет ближайших дат в полученной ленте.':'Источник отслеживает предложение; календарь разлоков не предоставлен.');
      if(view.at)note(unlockBody,'TokenUnlocks · '+date.format(view.at)+' МСК'+(view.stale?' · данные не свежие':''));
      unlockBody.append(link('TokenUnlocks · источник расписания',view.url));
    }
    const unlockSnapshot=unlockView(unlockLoader.peek(),profile.id);
    paintUnlock(unlockSnapshot);
    if(unlockSnapshot&&!profile.unlock)void unlockLoader.load().then(data=>{if(panel===current)paintUnlock(unlockView(data,profile.id));});
    unlock.append(releaseBody);
    if(profile.id&&!profile.news&&/^[A-Z0-9]{3,12}$/.test(profile.symbol)&&!['THE','ONE','AND','NOT','FOR','ARE','ALL','TOP','NEW','YOU','CAN','USD','TON','GAS','NOW','SUN'].includes(profile.symbol))profile.news=new RegExp('(?:^|[^A-Za-z0-9])'+profile.symbol+'(?:$|[^A-Za-z0-9])','u');
    const news=section(current,'Новости'),newsBody=node('div');news.append(newsBody);fillNews(newsBody,profile);
    const newsList=document.getElementById('market-news-list');if(newsList){observer=new MutationObserver(()=>fillNews(newsBody,profile));observer.observe(newsList,{childList:true,subtree:true});}
    const official=section(current,'Ресурсы и ончейн');
    const onchainBody=node('div');official.append(onchainBody);
    function paintOnchain(rows){
      onchainBody.replaceChildren();
      if(!rows.length){note(onchainBody,'Проверяемые числовые ончейн-метрики недоступны.');return;}
      for(const row of rows){
        fields(onchainBody,[[row.kind==='chain'?'TVL сети · '+row.name:'TVL протокола · '+row.name,display(row.tvl,usd)]]);
        note(onchainBody,'DefiLlama · получено '+date.format(row.received)+' МСК'+(row.stale?' · данные не свежие':''));
        onchainBody.append(link('DefiLlama · источник',row.url));
      }
      note(onchainBody,'TVL — стоимость активов в контрактах по методике DefiLlama; не капитализация и не сумма по всем протоколам.');
    }
    paintOnchain(onchainLoader.view(profile.id));
    if(profile.id)void onchainLoader.load(profile.id,()=>panel===current).then(rows=>{if(panel===current)paintOnchain(rows);});
    for(const [label,url] of profile.links)official.append(link(label,url));
    if(profile.id&&!profile.summary)void loadProject(profile.id,()=>panel===current).then(data=>{
      if(panel!==current)return;
      summary.textContent=data?.summary&&/\p{Script=Cyrillic}/u.test(data.summary)?data.summary:'Русскоязычное описание пока недоступно.';
      if(data){note(intro,'Описание и ссылки · CoinGecko · '+date.format(data.checkedAt)+' МСК'+(data.machineTranslated?' · машинный перевод':''));for(const [label,url] of data.links)official.append(link(label,url));}
      if(!data?.links.length)note(official,'Подтверждённые ссылки пока недоступны.');
    });
    if(!profile.id)note(official,'Нет подтверждённого идентификатора для поиска ресурсов.');
    const renderMarket=market=>{
      marketBody.replaceChildren();releaseBody.replaceChildren();
      fields(marketBody,[['Объём торгов 24ч',display(market?.volume,usd)],['FDV',display(market?.fdv,usd)],['В обращении',market?.circulating==null?'Нет данных':display(market.circulating)+' '+(market.symbol??profile.symbol)],['Общее предложение',market?.total==null?'Нет данных':display(market.total)+' '+(market.symbol??profile.symbol)],['Макс. предложение',market?.max==null?'Нет данных':display(market.max)+' '+(market.symbol??profile.symbol)]]);
      if(market){note(marketBody,'CoinGecko · '+date.format(market.at)+' МСК'+(Date.now()-market.at>300000?' · данные не свежие':''));marketBody.append(link('Powered by CoinGecko','https://www.coingecko.com/en/api'));}
      else note(marketBody,'CoinGecko · данные недоступны');
      if(upcoming.release){const r=upcoming.release,estimate=releaseEstimate(r,market);
        fields(releaseBody,[['Дата',date.format(Date.parse(r.at))+' МСК'],['Доступно к разблокированию',num.format(r.amount)+' XRP'],['Оценка стоимости',display(estimate?.usd,usd)],['Доля от обращения',estimate?.percent==null?'Нет данных':num.format(estimate.percent)+'%']]);
        note(releaseBody,'Снимок реестра от '+date.format(Date.parse(r.observed))+' МСК; оценка по цене CoinGecko, не прогноз продажи.');
        releaseBody.append(link('XRP Insights · данные XRPL',r.url),link('Сверка XRPFlows',r.crosscheck));
      }
    };
    note(marketBody,'Загрузка показателей CoinGecko…');
    if(!profile.id){renderMarket(null);note(marketBody,'Требуется подтверждённый идентификатор.');return;}
    if(marketCache.has(id))renderMarket(marketCache.get(id));
    const applyMarkets=()=>{if(panel===current)renderMarket(marketCache.get(id));};
    void loadMarkets([id,...pageIds],applyMarkets).then(applyMarkets);
  }
  return {attach,reconcile,toggle,close};
}
