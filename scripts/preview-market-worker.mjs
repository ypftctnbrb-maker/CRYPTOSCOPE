// This Worker is packaged only for the isolated PREVIEW.
const dayMs = 86400000;
const mexcIntervals = new Map([['5m', 300000], ['15m', 900000], ['30m', 1800000],
  ['60m', 3600000], ['4h', 14400000], ['1d', dayMs], ['1W', 7 * dayMs], ['1M', 31 * dayMs]]);
const bitfinexIntervals = new Set(['5m', '15m', '30m', '1h', '4h', '6h', '1D', '1W', '1M']);
const relayPath = /^\/market-data\/(mexc|bitfinex)\/klines$/;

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
  return { upstream, expiresIn: historical ? 300 : 15 };
}

const errorResponse = (status, error, extra = {}) => Response.json({ error }, {
  status, headers: { 'cache-control': 'no-store', ...extra },
});

export function createPreviewWorker(files, pairs, load) {
  const markets = Object.fromEntries(Object.entries(pairs).map(([venue, ids]) => [venue, new Set(ids)]));
  const limits = { mexc: { gap: 180, next: 0, retry: 0 }, bitfinex: { gap: 2200, next: 0, retry: 0 } };
  const pending = new Map();
  const responses = new Map();

  async function candles(request, url, venue, context) {
    if (request.method !== 'GET') return errorResponse(405, 'GET required', { allow: 'GET' });
    const plan = candleRequest(url, venue, markets[venue], Date.now());
    if (!plan) return errorResponse(400, 'Unsupported spot candle request');
    const key = plan.upstream.href;
    const cacheUrl = new URL(url);
    cacheUrl.searchParams.sort();
    const saved = responses.get(key);
    if (saved?.expires > Date.now()) return saved.response.clone();
    const cached = await globalThis.caches?.default?.match(cacheUrl.href).catch(() => null);
    if (cached) return cached;
    if (pending.has(key)) return (await pending.get(key)).clone();
    const limit = limits[venue];
    const now = Date.now();
    if (limit.retry > now || limit.next > now + 2 * limit.gap) {
      return errorResponse(429, 'Market source rate limit', { 'retry-after': String(Math.ceil((Math.max(limit.next, limit.retry) - now) / 1000)) });
    }
    const readyAt = Math.max(now, limit.next);
    limit.next = readyAt + limit.gap;
    const response = (async () => {
      const controller = new AbortController();
      let timer;
      try {
        if (readyAt > now) await new Promise(resolve => setTimeout(resolve, readyAt - now));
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
          return errorResponse(502, 'Market source HTTP ' + upstream.status);
        }
        const body = await upstream.text();
        const data = body.length < 256000 ? JSON.parse(body) : null;
        if (!Array.isArray(data)) return errorResponse(502, 'Unrecognized market response');
        const fresh = new Response(body, { headers: { 'content-type': 'application/json',
          'cache-control': 'public, max-age=' + plan.expiresIn, 'x-market-source': venue } });
        responses.delete(key);
        responses.set(key, { expires: Date.now() + plan.expiresIn * 1000, response: fresh.clone() });
        if (responses.size > 96) responses.delete(responses.keys().next().value);
        if (globalThis.caches?.default && context?.waitUntil) {
          context.waitUntil(globalThis.caches.default.put(cacheUrl.href, fresh.clone()).catch(() => {}));
        }
        return fresh;
      } catch (error) {
        console.error('Preview candle upstream', venue, error?.name, String(error?.message ?? '').slice(0, 200));
        return errorResponse(502, 'Market history unavailable');
      } finally {
        clearTimeout(timer);
      }
    })();
    pending.set(key, response);
    try {
      return (await response).clone();
    } finally {
      pending.delete(key);
    }
  }

  return {
    async fetch(request, env, context) {
      const url = new URL(request.url);
      const match = url.pathname.match(relayPath);
      if (match) return candles(request, url, match[1], context);
      if (request.method !== 'GET' && request.method !== 'HEAD') return errorResponse(405, 'GET or HEAD required');
      const name = url.pathname.replace(/^\//, '');
      const item = files[name] ?? files[name.replace(/\/?$/, '/') + 'index.html'] ??
        files[(name ? name.replace(/\/$/, '') : 'index') + '.html'];
      if (!Array.isArray(item)) return new Response('Not found', { status: 404 });
      const [mime, zipped, encoded, etag] = item;
      const headers = { 'content-type': mime, 'cache-control': 'public, max-age=0, must-revalidate', etag,
        'x-content-type-options': 'nosniff' };
      if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
      if (request.method === 'HEAD') return new Response(null, { headers });
      const bytes = Uint8Array.from(atob(encoded), value => value.charCodeAt(0));
      const body = zipped ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')) : bytes;
      return new Response(body, { headers });
    },
  };
}
