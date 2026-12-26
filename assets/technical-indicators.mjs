import { candleBucket, candleDistance, validCandle } from './candle-history.mjs';

export const indicatorDefinitions = {
  sma: { label: 'SMA', parameters: [{ label: 'Периоды', initial: '20,50,200', kind: 'periods' }] },
  ema: { label: 'EMA', parameters: [{ label: 'Периоды', initial: '20,50,200', kind: 'periods' }] },
  bollinger: { label: 'Bollinger Bands', parameters: [{ label: 'Период', initial: 20 }, { label: 'Отклонения', initial: 2, kind: 'deviation' }] },
  sar: { label: 'SAR', parameters: [{ label: 'Ускорение', initial: 0.02, kind: 'factor' }, { label: 'Максимум', initial: 0.2, kind: 'factor' }] },
  mavol: { label: 'MAVOL', parameters: [{ label: 'Быстрый', initial: 5 }, { label: 'Медленный', initial: 10 }] },
  kdj: { label: 'KDJ', parameters: [{ label: 'Диапазон', initial: 9 }, { label: 'Сглаживание K', initial: 3 }, { label: 'Сглаживание D', initial: 3 }] },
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
    if (kind === 'factor') return number >= 0.001 && number <= 1 ? number : null;
    return kind === 'deviation' ? number >= 0.1 && number <= 10 ? number : null
      : Number.isInteger(number) && number >= 2 && number <= 500 ? number : null;
  });
  if (parsed.includes(null) || (id === 'macd' || id === 'mavol') && parsed[0] >= parsed[1] || id === 'sar' && parsed[0] > parsed[1]) return null;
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
  let correction = 0;
  // Compensate both addition and removal. A large outgoing volume must
  // not erase small values still in the window.
  function accumulate(value) {
    const next = sum + value;
    correction += Math.abs(sum) >= Math.abs(value) ? (sum - next) + value : (value - next) + sum;
    sum = next;
  }
  for (let i = 0; i < values.length; i++) {
    if (i >= period) accumulate(-values[i - period]);
    accumulate(values[i]);
    if (i + 1 >= period) out[i] = (sum + correction) / period;
  }
  return out;
}

const decayBars = alpha => Math.ceil(Math.log(0.001) / Math.log1p(-alpha));

// Number of consecutive bars ending at the first visible bar. Seeds follow
// the formula; extra bars reduce the influence of an arbitrary history start.
export function indicatorHistory(id, params) {
  const [first, second, third] = params;
  switch (id) {
    case 'sma': return Math.max(...first);
    case 'ema': {
      const period = Math.max(...first);
      return period + decayBars(2 / (period + 1));
    }
    case 'bollinger': return first;
    case 'sar': return 2;
    case 'volume': return 1;
    case 'mavol': return second;
    case 'macd': return second + third - 1 + decayBars(2 / (second + 1)) + decayBars(2 / (third + 1));
    case 'kdj': return first + decayBars(1 / second) + decayBars(1 / third);
    case 'rsi':
    case 'atr': return first + 1 + decayBars(1 / first);
    case 'adx': return 2 * first + 2 * decayBars(1 / first);
    default: return 0;
  }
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

function parabolicSar(rows, acceleration, maximum) {
  const values = Array(rows.length).fill(null);
  if (rows.length < 2) return values;
  const rise = rows[1].high - rows[0].high;
  const fall = rows[0].low - rows[1].low;
  let rising = !(fall > 0 && fall > rise);
  let factor = acceleration;
  let extreme = rising ? rows[1].high : rows[1].low;
  let sar = rising ? rows[0].low : rows[0].high;
  // The first directional movement initializes the trend. TA-Lib starts
  // constraining the projection against two bars after the first output.
  for (let i = 1; i < rows.length; i++) {
    const current = rows[i];
    const previous = i === 1 ? current : rows[i - 1];
    if (rising && current.low <= sar || !rising && current.high >= sar) {
      rising = !rising;
      sar = rising ? Math.min(extreme, previous.low, current.low)
        : Math.max(extreme, previous.high, current.high);
      extreme = rising ? current.high : current.low;
      factor = acceleration;
    } else {
      const next = rising ? current.high : current.low;
      if (rising ? next > extreme : next < extreme) {
        extreme = next;
        factor = Math.min(maximum, factor + acceleration);
      }
    }
    values[i] = sar;
    const projected = sar + factor * (extreme - sar);
    sar = rising ? Math.min(projected, previous.low, current.low)
      : Math.max(projected, previous.high, current.high);
  }
  return values;
}

function stochasticKdj(rows, period, kPeriod, dPeriod) {
  const kValues = Array(rows.length).fill(null);
  const dValues = Array(rows.length).fill(null);
  const jValues = Array(rows.length).fill(null);
  let k = 50;
  let d = 50;
  for (let i = period - 1; i < rows.length; i++) {
    let high = -Infinity;
    let low = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      high = Math.max(high, rows[j].high);
      low = Math.min(low, rows[j].low);
    }
    const rsv = high === low ? 50 : 100 * (rows[i].close - low) / (high - low);
    k += (rsv - k) / kPeriod;
    d += (k - d) / dPeriod;
    kValues[i] = k;
    dValues[i] = d;
    jValues[i] = 3 * k - 2 * d;
  }
  return [line('k', 'K', kValues), line('d', 'D', dValues), line('j', 'J', jValues)];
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
  if (id === 'sar') return [line('sar', 'SAR', parabolicSar(rows, period, second))];
  if (id === 'kdj') return stochasticKdj(rows, period, second, third);
  if (id === 'mavol') {
    const volume = rows.map(row => row.volume);
    return params.map(n => line('mavol' + n, 'MAVOL ' + n, simpleAverage(volume, n)));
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

export function indicatorInput(rows, frame) {
  const segments = [];
  let last = null, latest = -Infinity;
  for (const row of rows) {
    if (!validCandle(row) || row.time !== candleBucket(row.time, frame)) { last = null; continue; }
    if (row.time <= latest) continue;
    if (last === null || candleDistance(last, row.time, frame) !== 1) segments.push([]);
    segments.at(-1).push(row);
    last = latest = row.time;
  }
  return (id, params) => calculateSeries(segments, id, params);
}

function calculateSeries(segments, id, params) {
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

export function indicatorSeries(rows, frame, id, params) {
  return indicatorInput(rows, frame)(id, params);
}
