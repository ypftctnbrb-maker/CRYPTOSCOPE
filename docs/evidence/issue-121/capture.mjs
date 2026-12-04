import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { candlePlan, chartTimeframes, normalizeHistory, priceHistory, shiftCandle } from '../../../assets/candle-history.mjs';

const exec = promisify(execFile);
const target = resolve(process.argv[2] ?? './capture');
const catalogue = JSON.parse(readFileSync(new URL('../../../assets/venue-catalogue.json', import.meta.url))).catalogue;
const markets = { bybit: 'BTCUSDT', okx: 'BTC-USDT', bitfinex: 'BTCUSD', hyperliquid: 'PURR/USDC', mexc: 'BTCUSDT' };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const checksum = source => createHash('sha256').update(source).digest('hex');
const selectedVenues = process.env.VENUES?.split(',') ?? Object.keys(markets);
const selectedFrames = process.env.FRAMES?.split(',').map(Number) ?? chartTimeframes;
const maxPages = Number(process.env.MAX_PAGES ?? 8);
const origin = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
mkdirSync(target, { recursive: true });

async function capture(venue, id) {
  const market = catalogue[venue].filter(item => item.scope === 'spot').flatMap(item => item.markets)
    .find(market => market.id === id && market.active);
  if (!market) throw Error('Missing spot market: ' + venue + '/' + id);
  const { [venue + 'Adapter']: factory } = await import('../../../assets/' + venue + '-market.mjs');
  let requests = [];
  let retryAt = 0;
  let nextAt = 0;
  async function getJson(url, _signal, body) {
    if (Date.now() < retryAt) throw Error('Retry-After until ' + new Date(retryAt).toISOString());
    await delay(Math.max(0, nextAt - Date.now()));
    nextAt = Date.now() + (venue === 'bitfinex' ? 1450 : 650);
    const call = { url, ...(body && { body }), start: new Date().toISOString() };
    requests.push(call);
    const args = ['--proto', '=https', '-4sS', '--max-time', '12', '-i', '-H', 'Origin: ' + origin];
    if (body) args.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
    try {
      const { stdout } = await exec('curl', [...args, url], { maxBuffer: 2 ** 21 });
      const match = [...stdout.matchAll(/^HTTP\/\S+ (\d+)[^\r\n]*\r?$/gm)].at(-1);
      if (!match) throw Error('No HTTP response');
      const headers = stdout.slice(match.index).split(/\r?\n\r?\n/, 1)[0];
      const header = name => headers.match(new RegExp('^' + name + ':\\s*(.+)$', 'im'))?.[1].trim() ?? null;
      const raw = stdout.slice(match.index + headers.length).trim();
      Object.assign(call, { http: Number(match[1]), serverDate: header('date'),
        cors: header('access-control-allow-origin'), sha256: checksum(raw), receivedAt: new Date().toISOString() });
      if (call.http === 429) {
        const after = header('retry-after');
        const now = Date.now();
        const deadline = /^\d+$/.test(after ?? '') ? now + Number(after) * 1000 : Date.parse(after);
        retryAt = Math.max(now + 30000, Number.isFinite(deadline) ? deadline : 0);
      }
      if (call.http !== 200) throw Error('HTTP ' + call.http);
      const data = JSON.parse(raw);
      call.api = data.code ?? data.retCode ?? null;
      return data;
    } catch (error) {
      call.error = String(error.message).slice(0, 180);
      throw error;
    }
  }
  const adapter = factory(market, getJson);
  for (const frame of selectedFrames) {
    requests = [];
    const plan = candlePlan(venue, 'spot', frame);
    const at = Date.now();
    const result = { venue, id, frame, native: plan.minutes, interval: plan.interval, units: [market.quote, adapter.volumeUnit],
      observedAt: new Date(at).toISOString(), source: adapter.source };
    let raw = [];
    let rows = [];
    try {
      const snapshot = await adapter.getCandles(undefined, plan.minutes);
      result.sourceTimestamp = snapshot.timestamp;
      raw = normalizeHistory(snapshot.candles, plan.minutes, Math.floor(at / 1000));
      rows = priceHistory(raw, plan, Math.floor(at / 1000));
      for (let page = 0; page < maxPages && raw.length && rows.length < 900; page++) {
        const start = raw[0].time;
        const older = await adapter.getOlderCandles(start, undefined, plan.minutes);
        const usable = normalizeHistory(older, plan.minutes, Math.floor(at / 1000)).filter(row => row.time < start);
        if (!usable.length) break;
        raw = [...usable, ...raw];
        rows = priceHistory(raw, plan, Math.floor(at / 1000));
      }
    } catch (error) {
      result.error = String(error.message).slice(0, 180);
    }
    const payload = JSON.stringify({ ...result, raw, rows });
    writeFileSync(resolve(target, venue + '-' + frame + '.json'), payload);
    console.log(JSON.stringify({ ...result, rawCount: raw.length, rows: rows.length,
      closed: rows.filter(row => shiftCandle(row.time, frame) * 1000 <= at).length,
      first: rows[0]?.time ?? null, last: rows.at(-1)?.time ?? null, sha256: checksum(payload), requests }));
  }
}

await Promise.all(selectedVenues.map(venue => capture(venue, markets[venue])));
