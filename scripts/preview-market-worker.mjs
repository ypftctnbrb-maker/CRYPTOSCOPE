import { briefSources, normalizeBrief } from '../assets/market-brief-data.mjs';
// This Worker is packaged only for the isolated PREVIEW.
const dayMs = 86400000;
const mexcIntervals = new Map([['5m', 300000], ['15m', 900000], ['30m', 1800000],
  ['60m', 3600000], ['4h', 14400000], ['1d', dayMs], ['1W', 7 * dayMs], ['1M', 31 * dayMs]]);
const bitfinexIntervals = new Set(['5m', '15m', '30m', '1h', '4h', '6h', '1D', '1W', '1M']);
const relayPath = /^\/market-data\/(mexc|bitfinex)\/klines$/;
const valuationPath = '/market-data/valuation';
const valuationFx = ['bitcoin', 'ethereum', 'tether', 'usd-coin'];
const maxResponseBytes = 256000;
export const isolatedConnectPolicy = "connect-src 'self'";
export const ownerCvdConnectPolicy = "connect-src 'self' https://api.hyperliquid.xyz wss://api.hyperliquid.xyz https://data-api.binance.vision https://fapi.binance.com https://sapi.asterdex.com https://fapi.asterdex.com https://api.coingecko.com https://api.alternative.me https://api.mymemory.translated.net https://tokenunlocks.org/api/unlocks.json https://api.llama.fi/v2/chains https://api.llama.fi/tvl/";
export const marketSnapshotPaths = ['/assets/venue-catalogue.json', '/assets/market-cap-snapshot.json'];

function candleRequest(url, venue, pairs, now) {
  const params = url.searchParams;
  const symbol = params.get('symbol');
  const interval = params.get('interval');
  if (params.get('limit') !== '120' || !pairs.has(symbol)) return null;
  const range = venue === 'mexc' ? ['startTime', 'endTime'] : ['end'];
  const fields = new Set(['symbol', 'interval', 'limit', ...range]);
  if ([...params.keys()].some(field => !fields.has(field) || params.getAll(field).length !== 1)) return null;
  const times = range.map(field => params.get(field));
  if (times.some(time => time !== null && (!/^\d{1,13}$/.test(time) || Number(time) > now))) return null;
  const historical = times.some(time => time !== null);
  if (historical && times.some(time => time === null)) return null;
  let upstream;
  if (venue === 'mexc') {
    const step = mexcIntervals.get(interval);
    if (!step || historical && (Number(times[0]) > Number(times[1]) || Number(times[1]) - Number(times[0]) > 120 * step)) return null;
    upstream = new URL('https://api.mexc.com/api/v3/klines');
    upstream.search = new URLSearchParams({ symbol, interval, limit: '120' });
  } else {
    if (!bitfinexIntervals.has(interval)) return null;
    upstream = new URL('https://api-pub.bitfinex.com/v2/candles/trade:' + interval + ':t' + symbol + '/hist');
    upstream.searchParams.set('limit', '120');
  }
  if (historical) for (const [index, field] of range.entries()) upstream.searchParams.set(field, times[index]);
  return { upstream, expiresIn: historical ? 300 : 15, normalize: data => Array.isArray(data) && data };
}

function valuationRequest(url, assets) {
  const asset = assets?.get(url.searchParams.get('asset'));
  if (url.searchParams.size !== 1 || !asset) return null;
  const ids = [...new Set([asset, ...valuationFx])].sort();
  const upstream = new URL('https://api.coingecko.com/api/v3/simple/price');
  upstream.search = new URLSearchParams({ ids: ids.join(','), vs_currencies: 'usd',
    include_market_cap: 'true', include_last_updated_at: 'true' });
  function normalize(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const entries = ids.flatMap(id => {
      const row = Object.hasOwn(data, id) && data[id];
      if (!row || !Number.isSafeInteger(row.last_updated_at)) return [];
      const usd = valuationFx.includes(id) && Number.isFinite(row.usd) && row.usd > 0;
      const cap = id === asset && Number.isFinite(row.usd_market_cap) && row.usd_market_cap > 0;
      if (!usd && !cap) return [];
      return [[id, { last_updated_at: row.last_updated_at,
        ...(usd && { usd: row.usd }), ...(cap && { usd_market_cap: row.usd_market_cap }) }]];
    });
    return entries.length ? Object.fromEntries(entries) : null;
  }
  return { upstream, expiresIn: 35, normalize };
}

async function readLimited(response) {
  if (Number(response.headers.get('content-length')) > maxResponseBytes) {
    await response.body?.cancel();
    throw Error('Market response exceeds byte limit');
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let count = 0, body = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return body + decoder.decode();
      count += value.byteLength;
      if (count > maxResponseBytes) {
        await reader.cancel();
        throw Error('Market response exceeds byte limit');
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}

const errorResponse = (status, error, extra = {}) => Response.json({ error }, {
  status, headers: { 'cache-control': 'no-store', ...extra },
});
const marketResponse = (body, venue, ttl) => new Response(body, {
  headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=' + ttl, 'x-market-source': venue },
});

// Browser security is applied to every response, including cached replies and errors.
const framePolicy = "frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com";
const browserPolicy = "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; form-action 'none'";
function protectResponse(request, response) {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (new URL(request.url).protocol === 'https:') headers.set('strict-transport-security', 'max-age=86400');
  const mime = headers.get('content-type') || '';
  if (mime.startsWith('text/html')) {
    const connect = headers.get('content-security-policy');
    headers.set('content-security-policy', connect ? browserPolicy + '; ' + connect + '; ' + framePolicy : framePolicy);
  } else if (mime.startsWith('application/json')) {
    headers.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    headers.set('x-frame-options', 'DENY');
  }
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}

export function createPreviewWorker(files, pairs, load, { noMarketData = false, ownerCvd = false } = {}) {
  if (ownerCvd && !noMarketData) throw Error('Owner CVD profile must isolate market relay');
  const markets = Object.fromEntries(['mexc', 'bitfinex'].map(venue => [venue, new Set(pairs[venue])]));
  const valuations = new Map(pairs.coingecko);
  const limits = Object.fromEntries(Object.entries({ mexc: 180, bitfinex: 2200, coingecko: 4000 })
    .map(([venue, gap]) => [venue, { gap, next: 0, retry: 0, failures: 0 }]));
  // Bounded per-isolate budget for public relay requests. No IPs are logged or persisted.
  const requestBudgets = new Map();
  const budgetWindowMs = 60000, budgetLimit = 120, budgetCapacity = 2048;
  let budgetEpoch = -1;
  function relayBudget(request, url) {
    if (!url.pathname.startsWith('/market-brief/') && !url.pathname.startsWith('/market-data/')) return null;
    const ip = request.headers.get('cf-connecting-ip');
    if (!ip || ip.length > 64 || !/^[0-9a-f:.]+$/i.test(ip)) return null;
    const now = Date.now(), epoch = Math.floor(now / budgetWindowMs);
    if (epoch !== budgetEpoch) { requestBudgets.clear(); budgetEpoch = epoch; }
    const count = requestBudgets.get(ip) || 0;
    const retry = String(Math.max(1, Math.ceil(((epoch + 1) * budgetWindowMs - now) / 1000)));
    if (count >= budgetLimit || (!count && requestBudgets.size >= budgetCapacity)) {
      if (count === budgetLimit) { requestBudgets.set(ip, count + 1); console.warn('Public relay request budget reached'); }
      return errorResponse(429, 'Request budget exceeded', { 'retry-after': retry });
    }
    requestBudgets.set(ip, count + 1);
    return null;
  }
  const responses = new Map();
  const briefCache = new Map();
  const translations = new Map();
  let translateBlockedUntil = 0, translationDay = '', translationBytes = 0;
  // Translate only public headline/excerpt metadata selected from fixed feeds.
  // MyMemory anonymous free quota: 5,000 characters/day; cap below that per isolate
  // and honor service-side limits. No arbitrary text endpoint, account or paid API.
  async function translateBriefText(text, origin, context) {
    const input = new TextEncoder().encode(text);
    if (!text || input.length > 500) return null;
    const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input)), b=>b.toString(16).padStart(2,'0')).join('');
    if(translations.has(key))return translations.get(key);
    const cacheKey=origin+'/market-brief/translation-cache/'+key;
    const cached=await globalThis.caches?.default?.match(cacheKey).catch(()=>null);
    if(cached){const value=await cached.text();if(/\p{Script=Cyrillic}/u.test(value))return value;}
    const day=new Date().toISOString().slice(0,10);
    if(day!==translationDay){translationDay=day;translationBytes=0;}
    if(Date.now()<translateBlockedUntil || translationBytes+input.length>4500)return null;
    translationBytes+=input.length;
    const url=new URL('https://api.mymemory.translated.net/get');
    url.search=new URLSearchParams({q:text,langpair:'en|ru'});
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    try{
      const options={redirect:'manual',signal:controller.signal,headers:{accept:'application/json'}};
      const response=await(load?load(url,options):globalThis.fetch(url.href,options));
      if(!response.ok){await response.body?.cancel();if(response.status===429||response.status===403)translateBlockedUntil=Date.now()+3600000;return null;}
      const data=JSON.parse(await readLimited(response));
      if(data.quotaFinished || Number(data.responseStatus)===429){translateBlockedUntil=Date.now()+3600000;return null;}
      const value=data.responseData?.translatedText;
      if(Number(data.responseStatus)!==200||typeof value!=='string'||value.length>700||! /\p{Script=Cyrillic}/u.test(value)||/[<>]/.test(value))return null;
      if(translations.size>=200)translations.delete(translations.keys().next().value);
      translations.set(key,value);
      if(globalThis.caches?.default && context?.waitUntil)context.waitUntil(globalThis.caches.default.put(cacheKey,new Response(value,{headers:{'cache-control':'public, max-age=2592000'}})).catch(()=>{}));
      return value;
    }catch{return null;}finally{clearTimeout(timer);}
  }
  async function localizeBrief(rows, source, origin, context) {
    const selected=rows.slice(0,source==='desk'?3:1);
    return (await Promise.all(selected.map(async row=>{
      const titleRu=await translateBriefText(row.title,origin,context);
      if(!titleRu)return null;
      const {title,excerpt,...rest}=row;
      return {...rest,title:titleRu,language:'ru',translation:'machine'};
    }))).filter(Boolean);
  }

  // Public release metadata, separate from exchange routes. No caller-supplied URLs.
  async function brief(request, url, source, context) {
    if (request.method !== 'GET') return errorResponse(405, 'GET required', { allow: 'GET' });
    if (!ownerCvd || url.search || !Object.hasOwn(briefSources, source)) return errorResponse(404, 'Unknown news source');
    const now = Date.now();
    const local = briefCache.get(source);
    if (local?.expires > now) return local.body ? marketResponse(local.body, source, 300) : errorResponse(503, 'Feed unavailable');
    const cached = await globalThis.caches?.default?.match(url.href).catch(() => null);
    if (cached) return cached;
    // Back off after failures, including 429, rather than repeatedly requesting the publisher.
    briefCache.set(source, { expires: now + 60000 });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const spec = briefSources[source];
      const options = { redirect: 'manual', signal: controller.signal, headers: { accept: 'application/rss+xml, application/xml, text/calendar, text/plain' } };
      const response = await (load ? load(new URL(spec.url), options) : globalThis.fetch(spec.url, options));
      if (!response.ok) {
        await response.body?.cancel();
        const retry = response.headers.get('retry-after');
        const ms = /^\d+$/.test(retry ?? '') ? Number(retry)*1000 : Date.parse(retry)-Date.now();
        briefCache.set(source,{expires:Date.now()+Math.max(900000, Number.isFinite(ms)?ms:0)});
        return errorResponse(503, 'Feed unavailable');
      }
      let rows = normalizeBrief(source, await readLimited(response), Date.now());
      if (!rows) throw Error('Invalid feed');
      let pending=[];
      if(spec.kind==='news'){
        const selected=rows.slice(0,source==='desk'?3:1);
        rows=await localizeBrief(selected,source,url.origin,context);
        const localized=new Set(rows.map(row=>row.url));
        // The UI may translate these bounded public excerpts directly if the
        // provider cannot be reached from the hosting region. Never display English.
        pending=selected.filter(row=>!localized.has(row.url));
      }
      const body = JSON.stringify({checkedAt:Date.now(), rows, ...(pending.length&&{pending})});
      briefCache.set(source,{body,expires:Date.now()+900000});
      const result = marketResponse(body,source,900);
      if (globalThis.caches?.default && context?.waitUntil) context.waitUntil(globalThis.caches.default.put(url.href,result.clone()).catch(()=>{}));
      return result;
    } catch {
      briefCache.set(source,{expires:Date.now()+900000});
      return errorResponse(503,'Feed unavailable');
    } finally { clearTimeout(timer); }
  }


  async function market(request, url, venue, context) {
    if (request.method !== 'GET') return errorResponse(405, 'GET required', { allow: 'GET' });
    const plan = venue === 'coingecko' ? valuationRequest(url, valuations)
      : candleRequest(url, venue, markets[venue], Date.now());
    if (!plan) return errorResponse(400, 'Unsupported market request');
    const key = plan.upstream.href;
    const cacheUrl = new URL(url);
    cacheUrl.searchParams.sort();
    function cachedBytes() {
      const saved = responses.get(key);
      if (saved?.expires > Date.now()) {
        // Worker streams belong to the invocation that created them.
        return marketResponse(saved.body, venue, Math.max(0, Math.floor((saved.expires - Date.now()) / 1000)));
      }
      return null;
    }
    const local = cachedBytes();
    if (local) return local;
    const cached = await globalThis.caches?.default?.match(cacheUrl.href).catch(() => null);
    if (cached) return cached;
    const limit = limits[venue];
    const failure = status => {
      if (status === 403 || status === 451) limit.retry = Date.now() + 60000;
      else if (++limit.failures >= 3) limit.retry = Date.now() + 15000;
    };
    const now = Date.now();
    if (limit.retry > now || limit.next > now + 2 * limit.gap) {
      return errorResponse(429, 'Market source rate limit', { 'retry-after': String(Math.ceil((Math.max(limit.next, limit.retry) - now) / 1000)) });
    }
    const readyAt = Math.max(now, limit.next);
    limit.next = readyAt + limit.gap;
    const controller = new AbortController();
    let timer;
    try {
      if (readyAt > now) {
        await new Promise(resolve => setTimeout(resolve, readyAt - now));
        const filled = cachedBytes();
        if (filled) return filled;
      }
      if (limit.retry > Date.now()) return errorResponse(429, 'Market source rate limit', {
        'retry-after': String(Math.ceil((limit.retry - Date.now()) / 1000)),
      });
      timer = setTimeout(() => controller.abort(), 8000);
      const options = { headers: { accept: 'application/json' }, redirect: 'manual', signal: controller.signal };
      const upstream = await (load ? load(plan.upstream, options) : globalThis.fetch(plan.upstream.href, options));
      if (upstream.status === 429) {
        const after = upstream.headers.get('retry-after');
        const delay = /^\d+$/.test(after ?? '') ? Number(after) * 1000 : Date.parse(after) - Date.now();
        limit.retry = Date.now() + Math.max(30000, Number.isFinite(delay) ? delay : 0);
        await upstream.body?.cancel();
        return errorResponse(429, 'Market source rate limit', { 'retry-after': String(Math.ceil((limit.retry - Date.now()) / 1000)) });
      }
      if (!upstream.ok) {
        await upstream.body?.cancel();
        if (upstream.status === 403 || upstream.status === 451 || upstream.status >= 500) failure(upstream.status);
        if (upstream.status === 403 || upstream.status === 451) {
          return errorResponse(upstream.status, 'Market source access restricted', { 'retry-after': '60' });
        }
        return errorResponse(502, 'Market source HTTP ' + upstream.status);
      }
      const original = await readLimited(upstream);
      const data = plan.normalize(JSON.parse(original));
      if (!data) throw Error('Unrecognized market response');
      const body = venue === 'coingecko' ? JSON.stringify(data) : original;
      limit.failures = 0;
      const fresh = marketResponse(body, venue, plan.expiresIn);
      responses.delete(key);
      responses.set(key, { expires: Date.now() + plan.expiresIn * 1000, body });
      if (responses.size > 96) responses.delete(responses.keys().next().value);
      if (globalThis.caches?.default && context?.waitUntil) {
        context.waitUntil(globalThis.caches.default.put(cacheUrl.href, fresh.clone()).catch(() => {}));
      }
      return fresh;
    } catch (error) {
      failure();
      console.error('Preview market upstream', venue, error?.name, String(error?.message ?? '').slice(0, 160));
      return errorResponse(502, 'Market data unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  async function dispatch(request, env, context) {
      const url = new URL(request.url);
      const limited = relayBudget(request, url);
      if (limited) return limited;
      if (url.pathname.startsWith('/market-brief/')) return brief(request, url, url.pathname.slice('/market-brief/'.length), context);
      if (noMarketData && (url.pathname.startsWith('/market-data/') || marketSnapshotPaths.includes(url.pathname))) {
        return errorResponse(404, 'Market data unavailable in this build');
      }
      const match = url.pathname.match(relayPath);
      if (match) return market(request, url, match[1], context);
      if (url.pathname === valuationPath) return market(request, url, 'coingecko', context);
      if (request.method !== 'GET' && request.method !== 'HEAD') return errorResponse(405, 'GET or HEAD required');
      const name = url.pathname.replace(/^\//, '');
      const item = files[name] ?? files[name.replace(/\/?$/, '/') + 'index.html'] ??
        files[(name ? name.replace(/\/$/, '') : 'index') + '.html'];
      if (!Array.isArray(item)) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
      const [mime, zipped, encoded, etag] = item;
      const headers = { 'content-type': mime, 'cache-control': 'public, max-age=0, must-revalidate', etag,
        'x-content-type-options': 'nosniff' };
      if (noMarketData) {
        headers['cache-control'] = 'no-store';
        if (mime.startsWith('text/html')) headers['content-security-policy'] = ownerCvd ? ownerCvdConnectPolicy : isolatedConnectPolicy;
      }
      if (!noMarketData && request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
      if (request.method === 'HEAD') return new Response(null, { headers });
      const bytes = Uint8Array.from(atob(encoded), value => value.charCodeAt(0));
      const body = zipped ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')) : bytes;
      return new Response(body, { headers });
  }
  return {
    async fetch(request, env, context) {
      return protectResponse(request, await dispatch(request, env, context));
    },
  };
}
