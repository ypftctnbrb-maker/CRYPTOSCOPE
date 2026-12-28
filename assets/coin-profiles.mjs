// Fixed pilot identities: the first five in the verified 24 December catalogue.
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
    release:{at:'2027-01-01T00:00:00Z',amount:1000000000,observed:'2026-12-28T17:50:00Z',url:'https://xrp-insights.com/xrp-radar/escrow',crosscheck:'https://xrpflows.com/en/escrow'},
    links:[['Сайт XRP Ledger','https://xrpl.org/'],['Отчётность Ripple','https://ripple.com/xrp/'],['Обозреватель сети','https://xrpscan.com/']]
  }
});
export const profileIds = Object.keys(coinProfiles);
export const profileMarketUrl = 'https://api.coingecko.com/api/v3/coins/markets?'+new URLSearchParams({vs_currency:'usd',ids:profileIds.join(','),sparkline:'false'});
const finite = value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
export function normalizeProfileMarkets(rows, now=Date.now()) {
  if(!Array.isArray(rows))return {};
  return Object.fromEntries(rows.flatMap(row=>{
    if(!row||!Object.hasOwn(coinProfiles,row.id)||typeof row.symbol!=='string'||row.symbol.toUpperCase()!==coinProfiles[row.id].symbol)return [];
    const at=Date.parse(row.last_updated);
    if(!Number.isFinite(at)||at>now+300000||at<=0)return [];
    return [[row.id,{at,price:finite(row.current_price),cap:finite(row.market_cap),volume:finite(row.total_volume),fdv:finite(row.fully_diluted_valuation),circulating:finite(row.circulating_supply),total:finite(row.total_supply),max:finite(row.max_supply)}]];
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
let marketCache={}, marketChecked=0, inflight;
async function loadMarkets(onSnapshot) {
  if(Date.now()-marketChecked<300000)return marketCache;
  if(inflight)return inflight;
  marketChecked=Date.now();
  inflight=(async()=>{
    if(!Object.keys(marketCache).length) {
      try {
        const snapshot=await fetch('./assets/coin-profile-snapshot.json',{signal:AbortSignal.timeout(3000)});
        if(snapshot.ok) marketCache=normalizeProfileMarkets(await snapshot.json());
        if(Object.keys(marketCache).length)onSnapshot?.(marketCache);
      } catch {}
    }
    try {
      const response=await fetch(profileMarketUrl,{signal:AbortSignal.timeout(10000),credentials:'omit'});
      if(!response.ok)throw Error('HTTP '+response.status);
      const data=normalizeProfileMarkets(await response.json());
      for(const [id,value] of Object.entries(data))if(!marketCache[id]||value.at>=marketCache[id].at)marketCache[id]=value;
    } catch { /* Leave unavailable values explicitly absent, never estimate supply. */ }
    finally {inflight=null;}
    return marketCache;
  })();
  return inflight;
}
function fillNews(target,profile) {
  target.replaceChildren();
  const matches=[...document.querySelectorAll('#market-news-list li')].filter(li=>{
    const a=li.querySelector('a');
    return a&&profile.news.test(a.textContent+' '+(a.title||'')+' '+li.querySelector('small')?.textContent);
  }).slice(0,5);
  for(const item of matches){const a=item.querySelector('a');const row=node('div',null,'coin-profile-news');row.append(link(a.textContent,a.href));const meta=item.querySelector('small');if(meta)note(row,meta.textContent);target.append(row);}
  if(!matches.length)note(target,'В подключённой ленте пока нет публикаций об этой монете.');
}
export function createCoinProfileController(list) {
  let openKey=null, panel=null, observer=null;
  function close(){observer?.disconnect();observer=null;panel?.remove();panel=null;openKey=null;list.classList.remove('coin-profile-open');for(const b of list.querySelectorAll('button[data-market-key][aria-expanded]')){b.setAttribute('aria-expanded','false');b.removeAttribute('aria-controls');}}
  function attach(row,button,key,id) {
    if(!Object.hasOwn(coinProfiles,id))return;
    button.setAttribute('aria-expanded',String(openKey===key));
    button.dataset.coinProfile=id;
    if(openKey===key)button.setAttribute('aria-controls','coin-profile-'+id);
    if(openKey===key&&panel){row.append(panel);list.classList.add('coin-profile-open');}
  }
  function reconcile(){if(openKey&&!panel?.isConnected)close();}
  function toggle(row,button,key,id) {
    if(!Object.hasOwn(coinProfiles,id)){close();return;}
    if(openKey===key){close();return;}
    close();openKey=key;const profile=coinProfiles[id];
    const current=panel=node('div',null,'coin-profile');current.id='coin-profile-'+id;
    button.setAttribute('aria-expanded','true');button.setAttribute('aria-controls',current.id);
    row.append(current);list.classList.add('coin-profile-open');
    const intro=section(current,profile.name+' · '+profile.symbol);
    intro.append(node('p',profile.summary),link('О проекте',profile.source));
    const metrics=section(current,'Токеномика'),marketBody=node('div'),releaseBody=node('div');
    metrics.append(marketBody);
    const events=section(current,'Предстоящие события');
    const upcoming=futureMilestones(profile);
    if(upcoming.event){const e=upcoming.event;events.append(link(e.title,e.url),node('p',e.period),node('p',e.detail));note(events,'Проверено '+profileChecked);}
    else if(upcoming.release){events.append(link('Разблокирование escrow XRP',upcoming.release.url));note(events,date.format(Date.parse(upcoming.release.at))+' МСК');}
    else note(events,'Нет подтверждённых дат в пилотной карточке.');
    const unlock=section(current,'Разлоки и эмиссия');unlock.append(node('p',profile.unlock),link('Источник',profile.supplySource),releaseBody);
    const news=section(current,'Новости'),newsBody=node('div');news.append(newsBody);fillNews(newsBody,profile);
    const newsList=document.getElementById('market-news-list');if(newsList){observer=new MutationObserver(()=>fillNews(newsBody,profile));observer.observe(newsList,{childList:true,subtree:true});}
    const official=section(current,'Ресурсы и ончейн');note(official,'Ончейн-метрики пока доступны по ссылкам на обозреватели.');for(const [label,url] of profile.links)official.append(link(label,url));
    const renderMarket=market=>{
      marketBody.replaceChildren();releaseBody.replaceChildren();
      fields(marketBody,[['Объём торгов 24ч',display(market?.volume,usd)],['FDV',display(market?.fdv,usd)],['В обращении',market?.circulating==null?'Нет данных':display(market.circulating)+' '+profile.symbol],['Общее предложение',market?.total==null?'Нет данных':display(market.total)+' '+profile.symbol],['Макс. предложение',market?.max==null?'Нет данных':display(market.max)+' '+profile.symbol]]);
      if(market){note(marketBody,'CoinGecko · '+date.format(market.at)+' МСК'+(Date.now()-market.at>300000?' · данные не свежие':''));marketBody.append(link('Powered by CoinGecko','https://www.coingecko.com/en/api'));}
      else note(marketBody,'CoinGecko · данные недоступны');
      if(upcoming.release){const r=upcoming.release,estimate=releaseEstimate(r,market);
        fields(releaseBody,[['Дата',date.format(Date.parse(r.at))+' МСК'],['Доступно к разблокированию',num.format(r.amount)+' XRP'],['Оценка стоимости',display(estimate?.usd,usd)],['Доля от обращения',estimate?.percent==null?'Нет данных':num.format(estimate.percent)+'%']]);
        note(releaseBody,'Снимок реестра от '+date.format(Date.parse(r.observed))+' МСК; оценка по цене CoinGecko, не прогноз продажи.');
        releaseBody.append(link('XRP Insights · данные XRPL',r.url),link('Сверка XRPFlows',r.crosscheck));
      }
    };
    note(marketBody,'Загрузка показателей CoinGecko…');
    if(marketCache[id])renderMarket(marketCache[id]);
    const applyMarkets=data=>{if(panel===current)renderMarket(data[id]);};
    void loadMarkets(applyMarkets).then(applyMarkets);
  }
  return {attach,reconcile,toggle,close};
}
