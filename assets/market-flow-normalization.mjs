import { derivativeObservation, finite, sameTrade, validMarketTimestamp } from './public-market.mjs?v=74c8190b923c';

const recentWindow = 300_000;
const invalid = () => Object.assign(new Error('Invalid market observation'), { code: 'invalid_observation' });
const empty = () => Object.assign(new Error('No normalized observations'), { code: 'empty_observation' });

export function marketFlowSpec(market, metric, end, unit) {
  const point = metric === 'price';
  const window = point ? 60_000 : recentWindow;
  return { source: market.venue, market: market.type, instrument: market.id, unit, metric, window,
    windowStart: end - window, windowEnd: end, ...(point ? { kind: 'point' } : { kind: 'sample', maxAge: recentWindow }) };
}

export function marketPriceObservation(spec, quote, expectedSource, receivedAt = spec.windowEnd) {
  const value = finite(quote?.price);
  const asOf = finite(quote?.timestamp);
  if (!(value > 0) || !validMarketTimestamp(asOf, receivedAt) || !quote?.source ||
      quote.unit && quote.unit !== spec.unit ||
      expectedSource && quote.source !== expectedSource && quote.source !== expectedSource + ' · WS') throw invalid();
  return { asOf, resolution: 1, coverageIntervals: [], unit: spec.unit, value, reportedSource: quote.source };
}

export function recentTradeObservation(spec, snapshot, expectedSource) {
  if (snapshot?.source !== expectedSource || snapshot.unit !== spec.unit || !Array.isArray(snapshot.trades))
    throw invalid();
  const inWindow = time => time >= spec.windowStart && time < spec.windowEnd;
  if (snapshot.tradeConflictTimes?.some(inWindow)) throw invalid();
  const trades = new Map();
  let first = Infinity, lastTime = -Infinity, lastPrice = null;
  for (const row of snapshot.trades) {
    if (!row || !Number.isSafeInteger(row.time) || !row.id || !['Buy', 'Sell'].includes(row.side) ||
        !Number.isFinite(row.quantity) || row.quantity <= 0 || !Number.isFinite(row.price) || row.price <= 0) throw invalid();
    if (!inWindow(row.time)) continue;
    const previous = trades.get(row.id);
    if (previous && !sameTrade(previous, row)) throw invalid();
    trades.set(row.id, row);
    first = Math.min(first, row.time);
    if (row.time > lastTime) {
      lastTime = row.time;
      lastPrice = row.price;
    } else if (row.time === lastTime && row.price !== lastPrice) {
      // Without a venue ordering key, this sample cannot identify the last execution price.
      lastPrice = null;
    }
  }
  if (!trades.size) throw empty();
  return { asOf: lastTime, resolution: 1, coverageIntervals: [], unit: spec.unit,
    value: { count: trades.size, observedStart: first, observedEnd: lastTime, lastPrice } };
}

export function derivativeSpec(market, metric, end) {
  const nativeOi = {
    bybit: market.inverse ? market.quote : market.base,
    demo: market.base,
    okx: market.base,
    hyperliquid: market.base,
    aster: 'ед. API',
    bitfinex: 'контрактов',
    mexc: 'контрактов',
  };
  const settled = metric === 'funding' && ['bybit', 'okx'].includes(market.venue);
  const window = settled ? 86_400_000 : market.venue === 'hyperliquid' ? 120_000 : 900_000;
  return { source: market.venue, market: market.type, instrument: market.id, metric, window,
    unit: metric === 'funding' ? '%' : nativeOi[market.venue],
    windowStart: end - window, windowEnd: end, maxAge: window, kind: 'point' };
}

export function marketDerivativeObservation(spec, snapshot, expectedSource, now) {
  const normalized = derivativeObservation(spec.metric, snapshot, expectedSource, now);
  if (spec.market !== 'perp' || !normalized || normalized.unit !== spec.unit) throw invalid();
  const { fundingKind, intervalMs } = snapshot;
  const validPeriod = Number.isSafeInteger(intervalMs) && intervalMs >= 60_000 &&
    intervalMs <= 86_400_000 && intervalMs % 60_000 === 0;
  return { asOf: normalized.timestamp, value: normalized.value, unit: normalized.unit, resolution: 1,
    coverageIntervals: [], reportedSource: expectedSource,
    ...(spec.metric === 'funding' && fundingKind === 'settled' && validPeriod &&
      { validForMs: intervalMs + 600_000 }),
    derivative: { timestampKind: normalized.timestampKind,
      ...(spec.metric === 'funding' && {
        fundingKind: ['settled', 'indicative'].includes(fundingKind) ? fundingKind : 'unclassified',
        intervalMs: validPeriod ? intervalMs : null,
      }),
    },
  };
}

const day = 86_400_000;
const contextIntervals = { long_short: recentWindow, liquidation: 1, fear_greed: day };

export function contextSpec(market, metric, unit, end) {
  const window = { long_short: 3 * recentWindow, liquidation: recentWindow, fear_greed: 2 * day }[metric];
  return { source: market.venue, market: market.type, instrument: market.id, metric, unit, window,
    windowStart: end - window, windowEnd: end, maxAge: window, kind: 'sample' };
}

function contextSample(spec, asOf, value, reportedSource) {
  return { asOf, value, reportedSource, unit: spec.unit, resolution: contextIntervals[spec.metric], coverageIntervals: [] };
}

// The provider returns fractions of accounts. Validate the partition on a decimal lattice.
function ratioAtoms(value) {
  if (typeof value !== 'string' || !/^[01](?:\.\d{1,12})?$/.test(value)) throw invalid();
  const [whole, fraction = ''] = value.split('.');
  return Number(whole + fraction.padEnd(12, '0'));
}

export function longShortObservation(spec, snapshot, source) {
  if (spec.market !== 'perp' || spec.unit !== '%' || snapshot?.source !== source || !Array.isArray(snapshot.rows)) throw invalid();
  const rows = snapshot.rows.filter(row => row?.symbol === spec.instrument);
  if (!rows.length) throw empty();
  const asOf = Math.max(...rows.map(row => Number(row.timestamp)));
  if (!Number.isSafeInteger(asOf) || asOf <= 0 || asOf > spec.windowEnd) throw invalid();
  const shares = rows.filter(row => Number(row.timestamp) === asOf).map(row => ({
    long: ratioAtoms(row.buyRatio), short: ratioAtoms(row.sellRatio),
  }));
  const { long, short } = shares[0];
  if (long + short !== 1e12 || shares.some(pair => pair.long !== long || pair.short !== short)) throw invalid();
  return contextSample(spec, asOf, { long: long / 1e10, short: short / 1e10 }, source);
}

const positiveDecimal = value => typeof value === 'string' && /^\d{1,30}(?:\.\d{1,20})?$/.test(value) && /[1-9]/.test(value);

export function liquidationObservation(spec, rows, quote, after = -1) {
  if (spec.market !== 'perp') return null;
  let selected, signature;
  for (const row of rows) {
    if (row?.s !== spec.instrument || !Number.isSafeInteger(row.T) || row.T <= after ||
        row.T < spec.windowStart || row.T > spec.windowEnd || !['Buy', 'Sell'].includes(row.S) ||
        !positiveDecimal(row.v) || !positiveDecimal(row.p)) continue;
    const tie = [row.S, row.v, row.p].join(':');
    if (!selected || row.T > selected.T || row.T === selected.T && tie < signature) {
      selected = row;
      signature = tie;
    }
  }
  if (!selected) return null;
  return contextSample(spec, selected.T, { position: selected.S === 'Buy' ? 'long' : 'short',
    quantity: selected.v, bankruptcyPrice: selected.p, quote });
}

function sentimentRow(row) {
  if (!/^\d{1,3}$/.test(row.value ?? '')) return null;
  const score = Number(row.value);
  const classification = score <= 25 ? 'Extreme Fear' : score <= 46 ? 'Fear' : score <= 54 ? 'Neutral'
    : score <= 75 ? 'Greed' : 'Extreme Greed';
  if (score > 100 || row.value_classification !== classification) return null;
  return { score, classification, time: Number(row.timestamp) * 1000 };
}

export function sentimentObservation(spec, payload) {
  if (payload?.metadata?.error || !Array.isArray(payload?.data) || !payload.data.length) throw invalid();
  const timed = payload.data.filter(row => /^\d{10}$/.test(row?.timestamp ?? ''));
  const currentTime = Math.max(...timed.map(row => Number(row.timestamp) * 1000));
  const rows = timed.map(sentimentRow).filter(Boolean).sort((a, b) => b.time - a.time);
  const [current] = rows;
  if (!current || current.time !== currentTime || current.time > spec.windowEnd ||
      rows.some(row => row.time === current.time && row.score !== current.score)) throw invalid();
  const previous = rows.filter(row => Math.abs(current.time - row.time - day) <= 2 * 3_600_000);
  const delta = previous.length === 1 ? current.score - previous[0].score : null;
  return contextSample(spec, current.time, { score: current.score, classification: current.classification, delta }, 'Alternative.me');
}
