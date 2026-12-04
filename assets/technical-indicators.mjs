import { candleDistance, validCandle } from './candle-history.mjs';

export const indicatorDefinitions = {
  sma: { label: 'SMA', parameters: [{ label: 'Периоды', initial: '20,50,200', kind: 'periods' }] },
  ema: { label: 'EMA', parameters: [{ label: 'Периоды', initial: '20,50,200', kind: 'periods' }] },
  bollinger: { label: 'Bollinger Bands', parameters: [{ label: 'Период', initial: 20 }, { label: 'Отклонения', initial: 2, kind: 'deviation' }] },
  volume: { label: 'Объём', parameters: [] },
  rsi: { label: 'RSI', parameters: [{ label: 'Период', initial: 14 }] },
  macd: { label: 'MACD', parameters: [{ label: 'Быстрый', initial: 12 }, { label: 'Медленный', initial: 26 }, { label: 'Сигнал', initial: 9 }] },
  atr: { label: 'ATR', parameters: [{ label: 'Период', initial: 14 }] },
  adx: { label: 'ADX / +DI / −DI', parameters: [{ label: 'Период', initial: 14 }] },
};

export function validateIndicator(id, values) {
  const definition = indicatorDefinitions[id];
  if (!Object.hasOwn(indicatorDefinitions, id) || !Array.isArray(values) || values.length !== definition.parameters.length) return null;
  const parsed = values.map((value, index) => {
    const kind = definition.parameters[index].kind;
    if (kind === 'periods') {
      const parts = String(value).split(',').map(part => part.trim());
      const numbers = parts.map(Number);
      return parts.length <= 3 && parts.every(part => /^\d+$/.test(part)) &&
        numbers.every(number => number >= 2 && number <= 500) && new Set(numbers).size === numbers.length
        ? numbers : null;
    }
    const number = Number(value);
    return kind === 'deviation' ? number >= 0.1 && number <= 10 ? number : null
      : Number.isInteger(number) && number >= 2 && number <= 500 ? number : null;
  });
  if (parsed.includes(null) || id === 'macd' && parsed[0] >= parsed[1]) return null;
  return parsed;
}

function average(values, start, end) {
  let sum = 0;
  for (let i = start; i <= end; i++) sum += values[i];
  return sum / (end - start + 1);
}

function smooth(values, period, alpha, start = 0) {
  const out = Array(values.length).fill(null);
  const first = start + period - 1;
  if (first >= values.length) return out;
  out[first] = average(values, start, first);
  for (let i = first + 1; i < values.length; i++) out[i] = out[i - 1] + alpha * (values[i] - out[i - 1]);
  return out;
}

export function simpleAverage(values, period) {
  const out = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i + 1 >= period) out[i] = sum / period;
  }
  return out;
}

const line = (key, label, values, histogram = false) => ({ key, label, values, histogram });

function rsi(closes, period) {
  const gains = [0], losses = [0];
  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    gains.push(Math.max(change, 0));
    losses.push(Math.max(-change, 0));
  }
  const up = smooth(gains, period, 1 / period, 1);
  const down = smooth(losses, period, 1 / period, 1);
  return up.map((gain, i) => gain === null ? null : gain + down[i] === 0 ? 0 : 100 * gain / (gain + down[i]));
}

function directions(rows) {
  const range = [0], plus = [0], minus = [0];
  for (let i = 1; i < rows.length; i++) {
    const current = rows[i], previous = rows[i - 1];
    const up = current.high - previous.high, down = previous.low - current.low;
    range.push(Math.max(current.high - current.low, Math.abs(current.high - previous.close), Math.abs(current.low - previous.close)));
    plus.push(up > 0 && up > down ? up : 0);
    minus.push(down > 0 && down > up ? down : 0);
  }
  return { range, plus, minus };
}

function adx(rows, period) {
  const { range, plus, minus } = directions(rows);
  const len = rows.length;
  const positive = Array(len).fill(null), negative = Array(len).fill(null), dx = Array(len).fill(null);
  if (len > period) {
    let r = 0, p = 0, m = 0;
    for (let i = 1; i < period; i++) {
      r += range[i]; p += plus[i]; m += minus[i];
    }
    for (let i = period; i < len; i++) {
      r += range[i] - r / period;
      p += plus[i] - p / period;
      m += minus[i] - m / period;
      positive[i] = r > 0 ? 100 * p / r : 0;
      negative[i] = r > 0 ? 100 * m / r : 0;
      const total = positive[i] + negative[i];
      dx[i] = total > 0 ? 100 * Math.abs(positive[i] - negative[i]) / total : 0;
    }
  }
  return [line('adx', 'ADX', smooth(dx, period, 1 / period, period)),
    line('plus', '+DI', positive), line('minus', '−DI', negative)];
}

function run(rows, id, params) {
  const close = rows.map(row => row.close);
  const [period, second, third] = params;
  if (id === 'sma' || id === 'ema') {
    return period.map(n => line(id + n, id.toUpperCase() + ' ' + n,
      id === 'sma' ? simpleAverage(close, n) : smooth(close, n, 2 / (n + 1))));
  }
  if (id === 'bollinger') {
    const middle = simpleAverage(close, period);
    const widths = middle.map((mean, i) => {
      if (mean === null) return null;
      let variance = 0;
      for (let j = i - period + 1; j <= i; j++) variance += (close[j] - mean) ** 2;
      return Math.sqrt(variance / period) * second;
    });
    return [line('upper', 'BB ↑', middle.map((mean, i) => mean === null ? null : mean + widths[i])),
      line('middle', 'BB', middle),
      line('lower', 'BB ↓', middle.map((mean, i) => mean === null ? null : mean - widths[i]))];
  }
  if (id === 'rsi') return [line('rsi', 'RSI ' + period, rsi(close, period))];
  if (id === 'atr') return [line('atr', 'ATR ' + period, smooth(directions(rows).range, period, 1 / period, 1))];
  if (id === 'adx') return adx(rows, period);
  if (id === 'volume') return [line('volume', 'Объём', rows.map(row => row.volume), true)];
  if (id === 'macd') {
    const fast = smooth(close, period, 2 / (period + 1), second - period);
    const slow = smooth(close, second, 2 / (second + 1));
    const macd = fast.map((value, i) => value === null ? null : value - slow[i]);
    const signal = smooth(macd, third, 2 / (third + 1), second - 1);
    return [line('macd', 'MACD', macd.map((value, i) => signal[i] === null ? null : value)),
      line('signal', 'Сигнал', signal), line('histogram', 'Гистограмма',
        macd.map((value, i) => signal[i] === null ? null : value - signal[i]), true)];
  }
  return [];
}

export function indicatorSeries(rows, frame, id, params) {
  const segments = [];
  let last = null;
  for (const row of rows) {
    if (!validCandle(row)) { last = null; continue; }
    if (last === null || candleDistance(last, row.time, frame) !== 1) segments.push([]);
    segments.at(-1).push(row);
    last = row.time;
  }
  const series = new Map();
  for (const segment of segments) {
    for (const { key, label, values, histogram } of run(segment, id, params)) {
      if (!series.has(key)) series.set(key, { key, label, histogram, points: [] });
      const points = series.get(key).points;
      for (const [i, value] of values.entries()) {
        points.push(Number.isFinite(value) ? { time: segment[i].time, value } : { time: segment[i].time });
      }
    }
  }
  return [...series.values()];
}
