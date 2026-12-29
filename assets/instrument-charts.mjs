import { simpleAverage } from './technical-indicators.mjs';

const layout = { background: { color: '#191620' }, textColor: '#cbc3d4' };
const grid = { vertLines: { color: '#2b2534' }, horzLines: { color: '#2b2534' } };
export const chartStyle = { layout, grid, rightPriceScale: { borderColor: '#3b3148' },
  timeScale: { borderColor: '#3b3148', timeVisible: true } };
export function themedChartStyle() {
  const css = getComputedStyle(document.documentElement);
  const value = (name, otherwise) => css.getPropertyValue(name).trim() || otherwise;
  const border = value('--workspace-border', '#3b3148');
  return { layout: { background: { color: value('--panel-bg', '#191620') }, textColor: value('--workspace-ink', '#cbc3d4') },
    grid: { vertLines: { color: border }, horzLines: { color: border } },
    rightPriceScale: { borderColor: border }, timeScale: { borderColor: border, timeVisible: true } };
}
const locale = 'ru-RU';
const dateOptions = { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' };
const utcDate = new Intl.DateTimeFormat(locale, dateOptions);
const utcMinute = new Intl.DateTimeFormat(locale, { ...dateOptions, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const utcSecond = new Intl.DateTimeFormat(locale, { ...dateOptions, hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23' });

export function formatUtc(value, accuracy = 'second') {
  const time = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time) || Math.abs(time) > 8.64e15) return 'время неизвестно';
  const formatter = accuracy === 'date' ? utcDate : accuracy === 'minute' ? utcMinute : utcSecond;
  return formatter.format(time) + ' UTC';
}

export const chartLocalization = { locale, timeFormatter: seconds => formatUtc(seconds * 1000, 'minute') };

// Only mobile chart-axis labels are abbreviated. Exact OHLC and quotes are untouched.
const compactNumbers = Array.from({ length: 11 }, (_, i) => new Intl.NumberFormat(locale,
  { useGrouping: false, maximumSignificantDigits: i + 5 }));
export function compactChartPrice(value, significant = 5) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  const number = compactNumbers[Math.max(0, Math.min(10, significant - 5))];
  const units = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  const unit = units.find(([factor]) => magnitude >= factor);
  if (unit) return number.format(value / unit[0]) + unit[1];
  if (magnitude < 0.0001) {
    const [mantissa, exponent] = value.toExponential(significant - 1).split('e');
    return number.format(Number(mantissa)) + 'e' + exponent;
  }
  return number.format(value);
}

export function chartPriceFormat(step, { compact = false } = {}) {
  const hasTick = Number.isFinite(step) && step > 0;
  const [digits, exponent = '0'] = String(step).split('e');
  const decimals = Math.min(20, Math.max(0, (digits.split('.')[1]?.length ?? 0) - Number(exponent)));
  const number = new Intl.NumberFormat(locale, hasTick
    ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals } : { maximumSignificantDigits: 10 });
  const exact = value => Number.isFinite(value) ? number.format(value === 0 ? 0 : value) : '—';
  return { type: 'custom', ...(hasTick && { minMove: step }),
    formatter: compact ? value => compactChartPrice(value) : exact,
    ...(compact && { tickmarksFormatter: values => {
      // A close zoom must never show the same label for distinct prices.
      for (let precision = 5; precision <= 15; precision++) {
        const labels = values.map(value => compactChartPrice(value, precision));
        if (new Set(labels).size === new Set(values).size) return labels;
      }
      return values.map(exact);
    } }) };
}

export const candleStyle = {
  upColor: '#83a995', wickUpColor: '#83a995', borderUpColor: '#83a995',
  downColor: '#b7777b', wickDownColor: '#b7777b', borderDownColor: '#b7777b',
};

export function createCvdChart(host, unit, tooltip) {
  let chart, historySeries, liveSeries, resize, frame, axisSeries;
  const recolor = () => chart?.applyOptions(themedChartStyle());
  window.addEventListener('cryptoscope-theme', recolor);
  let history = [], live = [], axis = [], range = null, minutes = 5;
  const format = value => value.toLocaleString('ru-RU', { maximumSignificantDigits: 9 }) + (unit ? ' ' + unit : '');
  const points = bars => bars.map(({ time, open, high, low, close }) =>
    ({ time: time / 1000, open, high, low, close }));

  function paint() {
    frame = null;
    const current = groupCvdBars(live, minutes);
    const historical = groupCvdBars(history, minutes).filter(bar => !current.length || bar.time < current[0].time);
    const updateTooltip = bar => {
      tooltip.textContent = bar
        ? ['open', 'high', 'low', 'close'].map((field, i) => 'OHLC'[i] + ' ' + format(bar[field])).join(' · ')
        : 'O — · H — · L — · C —';
    };
    updateTooltip(current.at(-1) ?? historical.at(-1));
    host.hidden = !historical.length && !live.length;
    host.dataset.historyBars = historical.length;
    host.dataset.liveBars = current.length;
    host.dataset.minutes = minutes;
    if (host.hidden) return;
    const newChart = !chart;
    if (newChart) {
      chart = window.LightweightCharts.createChart(host, {
        ...themedChartStyle(), width: host.clientWidth, height: host.clientHeight, handleScroll: false, handleScale: false,
      });
      const priceFormat = { type: 'custom', formatter: format };
      axisSeries = chart.addLineSeries({ visible: false });
      historySeries = chart.addCandlestickSeries({ ...candleStyle, priceFormat, priceLineVisible: false, lastValueVisible: false,
        upColor: '#637a6e', downColor: '#79565f', wickUpColor: '#83a995', wickDownColor: '#b7777b',
        borderUpColor: '#637a6e', borderDownColor: '#79565f' });
      liveSeries = chart.addCandlestickSeries({ ...candleStyle, priceFormat });
      chart.subscribeCrosshairMove(event => {
        const bar = event.seriesData.get(liveSeries) ?? event.seriesData.get(historySeries);
        if (bar) tooltip.textContent = ['open', 'high', 'low', 'close']
          .map((field, i) => 'OHLC'[i] + ' ' + format(bar[field])).join(' · ');
      });
      resize = new ResizeObserver(() => chart.applyOptions({ width: host.clientWidth, height: host.clientHeight }));
      resize.observe(host);
    }
    axisSeries.setData(axis.map(time => ({ time })));
    historySeries.setData(points(historical));
    historySeries.setMarkers(historical.filter((bar, index) => index === 0 || historical[index - 1].segment !== bar.segment)
      .map(bar => ({ time: bar.time / 1000, position: 'aboveBar', color: '#bca8cb', shape: 'circle' })));
    liveSeries.setData(points(current));
    liveSeries.setMarkers(current.filter((bar, index) => index === 0 || current[index - 1].segment !== bar.segment)
      .map(bar => ({ time: bar.time / 1000, position: 'belowBar', color: '#bca8cb', shape: 'circle' })));
    if (range) chart.timeScale().setVisibleRange(range);
    else if (newChart) chart.timeScale().fitContent();
  }

  function schedule() {
    frame ??= requestAnimationFrame(paint);
  }

  return {
    setTimeframe(value) { minutes = value; schedule(); },
    setAxis(times) { axis = times; schedule(); },
    setRange(value) { range = value; schedule(); },
    setHistory(bars) { history = bars; schedule(); },
    setLive(bars) { live = bars; schedule(); },
    stop() {
      if (frame != null) cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener('cryptoscope-theme', recolor);
      chart?.remove();
      host.hidden = true;
      delete host.dataset.historyBars;
      delete host.dataset.liveBars;
    },
  };
}

export function initialPriceRange(count, width) {
  const visible = Math.max(12, Math.min(80, Math.floor(width / 11) - 1));
  return { from: Math.max(0, count - visible), to: count + 1 };
}

export function prependPriceBars(current, history, limit = 3000) {
  if (!current.length || current.length >= limit) return current;
  const distinct = new Map(history.filter(row => row.time < current[0].time).map(row => [row.time, row]));
  return [...distinct.values()].sort((a, b) => a.time - b.time)
    .slice(-(limit - current.length)).concat(current);
}

// The venue adapters all supply five-minute bars. Larger intervals keep only
// contiguous coverage and allow a partial bucket at the right edge.
export function groupPriceBars(rows, minutes) {
  const width = minutes * 60;
  const buckets = [];
  for (const row of rows) {
    const offset = minutes === 10080 ? 4 * 86400 : 0;
    const time = Math.floor((row.time - offset) / width) * width + offset;
    let bucket = buckets.at(-1);
    if (bucket?.time !== time) {
      bucket = { ...row, time, complete: row.time === time, last: row.time };
      buckets.push(bucket);
    } else {
      bucket.complete &&= row.time === bucket.last + 300;
      bucket.last = row.time;
      bucket.high = Math.max(bucket.high, row.high);
      bucket.low = Math.min(bucket.low, row.low);
      bucket.close = row.close;
      bucket.volume = bucket.volume == null || row.volume == null ? null : bucket.volume + row.volume;
    }
  }
  return buckets.filter((row, index) => row.complete &&
    (index === buckets.length - 1 || row.last + 300 === row.time + width))
    .map(({ complete, last, ...row }) => row);
}

export function movingAverage(rows, periods = 7, seconds = 300, distance = (a, b) => (b - a) / seconds) {
  return simpleAverage(rows.map(row => row.close), periods).flatMap((value, index) => {
    if (value === null || distance(rows[index - periods + 1].time, rows[index].time) !== periods - 1) return [];
    return [{ time: rows[index].time, value }];
  });
}

export function groupCvdBars(bars, minutes) {
  const width = minutes * 60000;
  const result = [];
  for (const row of bars) {
    const time = Math.floor(row.time / width) * width;
    const previous = result.at(-1);
    if (previous?.time === time && previous.segment === row.segment) {
      previous.high = Math.max(previous.high, row.high);
      previous.low = Math.min(previous.low, row.low);
      previous.close = row.close;
    } else {
      if (previous?.time === time) result.pop();
      result.push({ ...row, time });
    }
  }
  return result;
}
