import { once } from 'node:events';
import { createWriteStream, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { candleBucket, validCandle } from '../../../assets/candle-history.mjs';
import { candle } from '../../../assets/public-market.mjs';
import { decodeMexc } from '../../../assets/mexc-protobuf.mjs';

const [destination, requestedSeconds = '90', mode = 'catalogue'] = process.argv.slice(2);
const seconds = Number(requestedSeconds);
if (!destination || !Number.isInteger(seconds) || seconds < 20 || seconds > 600 ||
    !['catalogue', 'sample', 'retry'].includes(mode)) {
  throw Error('Usage: node --use-env-proxy live.mjs <output.jsonl> <20–600 seconds> [catalogue|sample|retry]');
}
const source = gunzipSync(readFileSync(new URL('../issue-126/venue-coverage.tsv.gz', import.meta.url))).toString().split('\n');
const catalogue = new Map();
const reserves = [];
for (const line of source.slice(1)) {
  const [asset, ticker, frame, venue, visibility, , status, symbol] = line.split('\t');
  if (frame !== '5' || visibility !== 'visible') continue;
  if (['history_needs_transport', 'history_cors'].includes(status)) {
    catalogue.set(asset, { asset, ticker, venue, symbol });
  } else if (status === 'alternative_not_probed') {
    reserves.push(...symbol.split(',').map(symbol => ({ asset, ticker, venue, symbol })));
  }
}
if (catalogue.size !== 994) throw Error('Expected 994 public identities');
const primary = [...catalogue.values()];
const retryIds = mode === 'retry'
  ? new Set(readFileSync(process.env.BASELINE_LIVE ?? '', 'utf8').trim().split('\n')
    .map(line => JSON.parse(line)).filter(row => row.asset && row.status !== 'PASS').map(row => row.asset))
  : null;
const assets = retryIds ? [...primary, ...reserves].filter(row => retryIds.has(row.asset)) : primary;

const options = {
  bybit: { url: 'wss://stream.bybit.com/v5/public/spot', width: 30, concurrency: 2, heartbeat: { op: 'ping' }, period: 18000 },
  okx: { url: 'wss://ws.okx.com:443/ws/v5/business', width: 30, concurrency: 2, heartbeat: 'ping', period: 18000 },
  bitfinex: { url: 'wss://api-pub.bitfinex.com/ws/2', width: 12, concurrency: 1 },
  hyperliquid: { url: 'wss://api.hyperliquid.xyz/ws', width: 30, concurrency: 1, heartbeat: { method: 'ping' }, period: 20000 },
  mexc: { url: 'wss://wbs-api.mexc.com/ws', width: 20, concurrency: 3, heartbeat: { method: 'PING' }, period: 15000 },
};
const out = createWriteStream(destination, { flags: 'wx' });
const enc = value => typeof value === 'string' ? value : JSON.stringify(value);
const mexcChannel = symbol => 'spot@public.kline.v3.api.pb@' + symbol + '@Min5';
const at = () => new Date().toISOString();
const started = at();
const counts = { PASS: 0, FAIL: 0, UNAVAILABLE: 0 };
async function emit(value) { if (!out.write(JSON.stringify(value) + '\n')) await once(out, 'drain'); }

function subscription(venue, symbols) {
  if (venue === 'bybit') {
    return Array.from({ length: Math.ceil(symbols.length / 10) }, (_, i) =>
      ({ op: 'subscribe', args: symbols.slice(i * 10, i * 10 + 10).map(id => 'kline.5.' + id) }));
  }
  if (venue === 'mexc') return [{ method: 'SUBSCRIPTION', params: symbols.map(mexcChannel) }];
  if (venue === 'okx') return [{ op: 'subscribe', args: symbols.map(instId => ({ channel: 'candle5m', instId })) }];
  if (venue === 'bitfinex') return symbols.map(id => ({ event: 'subscribe', channel: 'candles', key: 'trade:5m:t' + id }));
  return symbols.map(coin => ({ method: 'subscribe', subscription: { type: 'candle', coin, interval: '5m' } }));
}

async function observe(venue, assets) {
  const config = options[venue];
  const startedAt = Date.now();
  const markets = new Map(assets.map(row => [row.symbol, { ...row, messages: 0, acknowledgements: 0 }]));
  const bitfinexChannels = new Map();
  const errors = new Set();
  let opened, ended, heartbeat, ws, finish;
  const done = new Promise(resolve => { finish = resolve; });
  const deadline = setTimeout(() => finish(), seconds * 1000 + 8000);
  const write = payload => { if (ws.readyState === WebSocket.OPEN) ws.send(enc(payload)); };

  function track(symbol, bar, eventTime) {
    const item = markets.get(symbol);
    if (!item || !validCandle(bar) || bar.time !== candleBucket(bar.time, 5) ||
        bar.time < candleBucket(Date.now() / 1000, 5) - 300 || bar.time > candleBucket(Date.now() / 1000, 5)) return;
    const received = Date.now();
    item.messages++;
    item.firstReceivedMs ??= received - startedAt;
    item.latestCandle = bar.time;
    item.lastEventMs = Number.isFinite(eventTime) && eventTime > 0 ? eventTime : null;
    if (item.lastEventMs > 0) {
      const lag = received - item.lastEventMs;
      item.minLagMs = Math.min(item.minLagMs ?? lag, lag);
      item.maxLagMs = Math.max(item.maxLagMs ?? lag, lag);
    }
  }

  function readFrame(data) {
    if (venue === 'mexc' && data instanceof ArrayBuffer) {
      for (const symbol of markets.keys()) {
        const record = decodeMexc(data, mexcChannel(symbol), symbol);
        if (record?.candle) { track(symbol, candle(...record.candle), record.timestamp); break; }
      }
      return;
    }
    if (typeof data !== 'string' || data === 'pong') return;
    let frame;
    try { frame = JSON.parse(data); } catch { return; }
    const ack = symbol => { if (markets.has(symbol)) markets.get(symbol).acknowledgements++; };
    if (venue === 'bybit') {
      if (frame.op === 'subscribe' && frame.success === false) errors.add(frame.ret_msg ?? 'bybit subscription refused');
      const symbol = frame.topic?.match(/^kline\.5\.(.+)$/)?.[1];
      if (symbol) for (const row of frame.data ?? []) {
        track(symbol, candle(row.start, row.open, row.high, row.low, row.close, row.volume), Number(row.timestamp ?? frame.ts));
      }
    } else if (venue === 'okx') {
      if (frame.event === 'subscribe') ack(frame.arg?.instId);
      if (frame.event === 'error') errors.add(frame.msg ?? String(frame.code));
      if (frame.arg?.channel === 'candle5m') for (const row of frame.data ?? []) track(frame.arg.instId, candle(...row.slice(0, 6)));
    } else if (venue === 'bitfinex') {
      if (frame.event === 'subscribed') {
        const symbol = frame.key.split(':').slice(2).join(':').slice(1);
        bitfinexChannels.set(frame.chanId, symbol);
        ack(symbol);
      }
      if (frame.event === 'error') errors.add(frame.msg ?? String(frame.code));
      const row = Array.isArray(frame) && Array.isArray(frame[1]) && !Array.isArray(frame[1][0]) ? frame[1] : null;
      if (row) {
        const [timestamp, open, close, high, low, volume] = row;
        track(bitfinexChannels.get(frame[0]), candle(timestamp, open, high, low, close, volume));
      }
    } else if (venue === 'hyperliquid') {
      if (frame.channel === 'subscriptionResponse') ack(frame.data?.subscription?.coin);
      if (frame.channel === 'error') errors.add(String(frame.data));
      if (frame.channel === 'candle' && frame.data?.i === '5m') {
        const row = frame.data;
        track(row.s, candle(row.t, row.o, row.h, row.l, row.c, row.v));
      }
    } else if (typeof frame.msg === 'string') {
      for (const symbol of markets.keys()) {
        if (frame.msg.includes(mexcChannel(symbol))) ack(symbol);
      }
      if (frame.code !== 0) errors.add(frame.msg);
    }
  }

  try {
    ws = new WebSocket(config.url);
    ws.binaryType = 'arraybuffer';
    ws.addEventListener('open', async () => {
      opened = at();
      clearTimeout(deadline);
      const watch = setTimeout(() => finish(), seconds * 1000);
      done.then(() => clearTimeout(watch));
      if (config.heartbeat) heartbeat = setInterval(() => write(config.heartbeat), config.period);
      for (const message of subscription(venue, [...markets.keys()])) {
        write(message);
        await sleep(85);
      }
    });
    ws.addEventListener('message', event => readFrame(event.data));
    ws.addEventListener('error', event => { errors.add(event.message || 'WebSocket transport error'); finish(); });
    ws.addEventListener('close', event => { ended = event.code; finish(); });
    await done;
  } catch (error) { errors.add(error.message); }
  finally {
    clearTimeout(deadline);
    clearInterval(heartbeat);
    if (ws?.readyState === WebSocket.OPEN || ws?.readyState === WebSocket.CONNECTING) ws.close();
  }
  for (const row of markets.values()) {
    const status = row.messages ? 'PASS' : opened ? 'UNAVAILABLE' : 'FAIL';
    counts[status]++;
    await emit({ ...row, status, started: new Date(startedAt).toISOString(), opened, ended: at(),
      closeCode: ended, requestedSeconds: seconds, reason: row.messages ? null : [...errors].join('; ') || 'no validated live event in window' });
  }
}
console.error(JSON.stringify({ started, seconds, mode, routes: assets.length, assets: new Set(assets.map(row => row.asset)).size }));
await Promise.all(Object.entries(options).map(async ([venue, config]) => {
  const eligible = assets.filter(row => row.venue === venue);
  const source = mode === 'sample' ? eligible.slice(0, 3) : eligible;
  const batches = Array.from({ length: Math.ceil(source.length / config.width) }, (_, i) =>
    source.slice(i * config.width, (i + 1) * config.width));
  let cursor = 0;
  await Promise.all(Array.from({ length: config.concurrency }, async (_, worker) => {
    await sleep(worker * 350);
    while (cursor < batches.length) await observe(venue, batches[cursor++]);
  }));
}));
out.end(JSON.stringify({ summary: { started, ended: at(), mode, seconds, counts } }) + '\n');
await once(out, 'finish');
