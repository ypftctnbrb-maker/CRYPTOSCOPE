import { finite, rest, validMarketTimestamp } from './public-market.mjs';

const url = 'https://api.hyperliquid.xyz/info';
const period = 12_000;
const maxAge = 60_000;

// The API publishes mids (last trade if the order book is empty). It does
// not include an exchange event timestamp; "at" is receipt time, not trade time.
export function nativeMidQuote(snapshot, market, now = Date.now()) {
  if (!snapshot || !market || market.active !== true || market.venue !== 'hyperliquid' ||
      !['spot', 'perp'].includes(market.type) ||
      (market.type === 'spot' ? !/^(?:PURR\/USDC|@\d+)$/.test(market.id) : !/^[A-Za-z0-9._-]+$/.test(market.id)) ||
      !['USDC', 'USDT'].includes(market.quote) || !validMarketTimestamp(snapshot.at, now) ||
      !Object.hasOwn(snapshot.mids, market.id)) return null;
  const value = finite(snapshot.mids[market.id]);
  if (!(value > 0)) return null;
  return { value, at: snapshot.at, stale: snapshot.failed === true || now - snapshot.at > maxAge,
    unit: market.quote, source: 'Hyperliquid · allMids', pair: market.id, transport: 'native-mid' };
}

// Market-wide single-flight polling: no request per card, no server relay,
// no ticker aliasing, no persistent storage, and no polling in a hidden tab.
export function createOwnerPriceFeed({
  onChange, load = signal => restJson(url, signal, { type: 'allMids' }),
  now = Date.now, schedule = setTimeout, cancel = clearTimeout,
}) {
  let snapshot, controller, timer, checking = false, retryAt = 0, blocked = false;
  const notify = () => onChange?.();
  function stop() {
    controller?.abort();
    controller = undefined;
    cancel(timer);
    timer = undefined;
    checking = false;
  }
  async function refresh(active) {
    if (active.signal.aborted || blocked) return;
    const wait = retryAt - now();
    if (wait > 0) {
      timer = schedule(() => refresh(active), wait);
      return;
    }
    checking = true;
    notify();
    try {
      const mids = await load(active.signal);
      if (active.signal.aborted) return;
      if (!mids || typeof mids !== 'object' || Array.isArray(mids)) throw Error('Invalid native quote snapshot');
      snapshot = { mids, at: now() };
    } catch (error) {
      if (active.signal.aborted) return;
      if (snapshot) snapshot = { ...snapshot, failed: true };
      if ([403, 451].includes(error?.status)) blocked = true;
      retryAt = Math.max(now() + period, Number(error?.retryAt) || 0);
    } finally {
      if (!active.signal.aborted) {
        checking = false;
        notify();
        if (!blocked) timer = schedule(() => refresh(active), Math.max(period, retryAt - now()));
      }
    }
  }
  function start() {
    if (controller || blocked) return;
    controller = new AbortController();
    void refresh(controller);
  }
  return { start, stop, get checking() { return checking; },
    quote: market => nativeMidQuote(snapshot, market, now()) };
}
const restJson = rest();
