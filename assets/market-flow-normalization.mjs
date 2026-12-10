import { derivativeObservation, finite } from './public-market.mjs';

const recentWindow = 300_000;
const invalid = () => Object.assign(new Error('Invalid market observation'), { code: 'invalid_observation' });
const empty = () => Object.assign(new Error('No normalized observations'), { code: 'empty_observation' });

export function marketFlowSpec(market, metric, end, unit) {
  const point = metric === 'price';
  const window = point ? 60_000 : recentWindow;
  return { source: market.venue, market: market.type, instrument: market.id, unit, metric, window,
    windowStart: end - window, windowEnd: end, ...(point ? { kind: 'point' } : { kind: 'sample', maxAge: recentWindow }) };
}

export function marketPriceObservation(spec, quote, expectedSource) {
  const value = finite(quote?.price);
  const asOf = finite(quote?.timestamp);
  if (!(value > 0) || !Number.isSafeInteger(asOf) || asOf <= 0 || !quote?.source ||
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
  let first = Infinity, last;
  for (const row of snapshot.trades) {
    if (!row || !Number.isSafeInteger(row.time) || !row.id || !['Buy', 'Sell'].includes(row.side) ||
        !Number.isFinite(row.quantity) || row.quantity <= 0 || !Number.isFinite(row.price) || row.price <= 0) throw invalid();
    if (!inWindow(row.time)) continue;
    const previous = trades.get(row.id);
    if (previous && (previous.time !== row.time || previous.side !== row.side ||
        previous.price !== row.price || previous.quantity !== row.quantity)) throw invalid();
    trades.set(row.id, row);
    first = Math.min(first, row.time);
    if (!last || row.time > last.time) last = row;
  }
  if (!last) throw empty();
  return { asOf: last.time, resolution: 1, coverageIntervals: [], unit: spec.unit,
    value: { count: trades.size, observedStart: first, observedEnd: last.time, lastPrice: last.price } };
}

export function derivativeSpec(market, metric, end) {
  const nativeOi = {
    bybit: market.inverse ? market.quote : market.base,
    okx: market.base,
    hyperliquid: market.base,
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
