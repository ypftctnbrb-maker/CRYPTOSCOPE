// Fixed public feeds; only release dates and headline metadata leave the relay.
export const briefSources = {
  bls: { kind: 'calendar', name: 'BLS', url: 'https://www.bls.gov/schedule/news_release/bls.ics', page: 'https://www.bls.gov/schedule/news_release/' },
  bea: { kind: 'calendar', name: 'BEA', url: 'https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics', page: 'https://www.bea.gov/news/schedule' },
  fed: { kind: 'news', name: 'ФРС', url: 'https://www.federalreserve.gov/feeds/press_all.xml', page: 'https://www.federalreserve.gov/newsevents/pressreleases.htm' },
  sec: { kind: 'news', name: 'SEC', url: 'https://www.sec.gov/news/pressreleases.rss', page: 'https://www.sec.gov/newsroom/press-releases' },
  desk: { kind: 'news', name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', page: 'https://www.coindesk.com/' },
};
const NY = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function easternTime(parts) {
  const target = Date.UTC(...parts);
  let time = target;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(NY.formatToParts(time).map(x => [x.type, x.value]));
    time += target - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  }
  return time;
}
function icalTime(value, params) {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return NaN;
  const parts = [+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]];
  const t = Date.UTC(...parts);
  if (new Date(t).toISOString().slice(0,19).replace(/[-:]/g,'') !== value.slice(0,15)) return NaN;
  return m[7] ? t : /TZID=(?:US-Eastern|America\/New_York)(?:;|$)/.test(params) ? easternTime(parts) : NaN;
}
function calendarTitle(s) {
  if (/^Consumer Price Index\b/i.test(s)) return 'Инфляция США (CPI)';
  if (/^Producer Price Index\b/i.test(s)) return 'Цены производителей (PPI)';
  if (/^The Employment Situation\b|^Employment Situation\b/i.test(s)) return 'Рынок труда США (NFP)';
  if (/^Job Openings and Labor Turnover Survey\b/i.test(s)) return 'Вакансии США (JOLTS)';
  if (/^(?:Gross Domestic Product|GDP)\b/i.test(s)) return 'ВВП США';
  if (/^Personal Income and Outlays\b/i.test(s)) return 'Доходы и расходы США (PCE)';
  return null;
}
function decodeXml(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&(#x[\da-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) => {
    if (e.startsWith('#')) {
      const n = e[1] === 'x' ? parseInt(e.slice(2),16) : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
    }
    return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[e];
  }).replace(/\s+/g,' ').trim();
}
function field(xml, name) {
  return decodeXml(xml.match(new RegExp('<'+name+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+name+'>','i'))?.[1] ?? '');
}
export function normalizeBrief(source, body, now = Date.now()) {
  const spec = briefSources[source];
  if (!spec || typeof body !== 'string') return null;
  const rows = [];
  if (spec.kind === 'calendar') {
    if (!body.includes('BEGIN:VCALENDAR') || !body.includes('END:VCALENDAR')) return null;
    for (const [_, event] of body.replace(/\r?\n[ \t]/g,'').matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)) {
      const summary = event.match(/^SUMMARY:(.+)\r?$/m)?.[1]?.trim();
      const start = event.match(/^DTSTART([^:]*):([^\r\n]+)\r?$/m);
      const title = summary && calendarTitle(summary);
      const time = start && icalTime(start[2],start[1]);
      if (!title || !Number.isFinite(time) || time < now || time > now+366*86400000) continue;
      rows.push({title, time, source, url:spec.page, original:summary.replace(/\\,/g,',')});
    }
  } else {
    if (!/<rss\b/i.test(body) || !/<\/rss>/i.test(body) || /<!DOCTYPE/i.test(body)) return null;
    for (const [_, item] of body.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
      const title=field(item,'title'), link=field(item,'link'), time=Date.parse(field(item,'pubDate'));
      let url;
      try { url = new URL(link); } catch { continue; }
      if (url.protocol !== 'https:' || url.hostname !== new URL(spec.page).hostname || url.username || url.password || url.port || !title || title.length>350 || /[<>]/.test(title) || !Number.isFinite(time) || time>now+300000 || time<now-30*86400000) continue;
      if (source==='fed' && !/monetary policy|FOMC|interest rate|capital requirement|capital framework|banking regulation/i.test(title+' '+field(item,'category'))) continue;
      if (source==='sec' && !/crypto|digital asset|stablecoin|exchange.traded|short positions|securities loans|market statistics|regulation NMS/i.test(title)) continue;
      url.search=''; url.hash='';
      const topic = source==='fed' ? 'Денежная политика и банки' : source==='sec' ? 'Регулирование рынка' : /bitcoin|\bBTC\b/i.test(title) ? 'Биткоин' : /ethereum|\bether\b|\bETH\b/i.test(title) ? 'Ethereum' : 'Крипторынок';
      // RSS metadata excerpt only; never ingest article body or content:encoded.
      const raw=field(item,'description').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
      const excerpt=raw && raw!==title && !/[<>]/.test(raw)
        ? raw.split(/(?<=[.!?])\s+/)[0].split(/\s+/).slice(0,25).join(' ').slice(0,230) : '';
      rows.push({title, time, source, url:url.href, topic, ...(excerpt && {excerpt})});
    }
  }
  const seen=new Set();
  return rows.sort((a,b)=>spec.kind==='calendar'?a.time-b.time:b.time-a.time).filter(r=>{
    const k=spec.kind==='calendar'?r.title+'|'+r.time:r.url;
    if(seen.has(k))return false;seen.add(k);return true;
  }).slice(0,spec.kind==='calendar'?30:15);
}
// Official 2027 FOMC meeting calendar, second day statement at 14:00 Eastern.
// The Fed explicitly describes the dates as tentative until the preceding meeting.
export const fomcSchedule = [[1,27],[3,17],[4,28],[6,9],[7,28],[9,15],[10,27],[11,17]].map(([m,d])=>({
  title:'Решение ФРС по ставке (FOMC)', time:easternTime([2027,m-1,d,14,0,0]), source:'fomc',
  url:'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', tentative:true,
}));
