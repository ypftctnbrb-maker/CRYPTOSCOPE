import { indicatorDefinitions, indicatorHistory, indicatorInput, validateIndicator } from './technical-indicators.mjs?v=ea98dbda1edd';

const colors = ['#c49bef', '#83a995', '#e3b97e', '#b7777b'];
const averagePeriods = [7, 14, 28, 50, 100, 200];
const averageColors = ['#9cb490', '#e08bb6', '#e3b97e', '#f4cc64', '#76cde6', '#c49bef'];
const shortcuts = { sma: 'MA', ema: 'EMA', bollinger: 'BOLL', sar: 'SAR', volume: 'VOL', mavol: 'MAVOL',
  macd: 'MACD', kdj: 'KDJ', rsi: 'RSI', atr: 'ATR', adx: 'ADX' };
const overlays = new Set(['sma', 'ema', 'bollinger', 'sar']);
const drawTypes = { horizontal: 'Горизонтальная линия', trend: 'Трендовая линия', fibonacci: 'Fibonacci retracement' };
const retracements = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
// Indicator choices are workspace preferences, not properties of a candle interval.
const sessionIndicatorSettings = new Map();
const sessionScaleSettings = new Map();

function node(tag, text = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}
function stored(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Session state remains available. */ }
}
function validPoint(point) {
  return Number.isSafeInteger(point?.time) && point.time > 0 && Number.isFinite(point.price) && point.price > 0;
}
function loadDrawings(key) {
  const drawings = stored(key);
  if (!Array.isArray(drawings)) return [];
  return drawings.filter(drawing => drawing && Object.hasOwn(drawTypes, drawing.type) &&
    validPoint(drawing.first) && (drawing.type === 'horizontal' || validPoint(drawing.second) &&
      drawing.first.time !== drawing.second.time)).slice(0, 30);
}

const averageId = id => id === 'sma' || id === 'ema';
const defaultAverage = (id, period, index) => ({
  period, color: averageColors[index % averageColors.length], width: 1,
  enabled: id === 'ema' || period === 50 || period === 100 || period === 200,
});
const validAverage = row => Number.isInteger(row?.period) && row.period >= 2 && row.period <= 500 &&
  /^#[0-9a-f]{6}$/i.test(row.color) && Number.isInteger(row.width) && row.width >= 1 && row.width <= 4 &&
  typeof row.enabled === 'boolean';

function loadSettings(settings, previous) {
  const result = {};
  for (const id of Object.keys(shortcuts)) {
    const saved = settings?.[id];
    const legacy = previous?.[id];
    const defaults = indicatorDefinitions[id].parameters.map(parameter => parameter.initial);
    const enabled = saved?.enabled ?? legacy?.enabled ?? (id === 'sma' || id === 'volume');
    if (averageId(id)) {
      const oldPeriods = validateIndicator(id, legacy?.values)?.[0];
      let lines = averagePeriods.map((period, i) => defaultAverage(id, period, i));
      if (oldPeriods) {
        for (const period of oldPeriods) {
          if (!averagePeriods.includes(period)) lines.push(defaultAverage(id, period, lines.length));
        }
        lines = lines.map(line => ({ ...line, enabled: oldPeriods.includes(line.period) }));
      }
      if (Array.isArray(saved?.lines) && saved.lines.length >= 6 && saved.lines.length <= 9 &&
          saved.lines.every(validAverage) && new Set(saved.lines.map(line => line.period)).size === saved.lines.length) {
        lines = saved.lines;
      }
      result[id] = { enabled: enabled === true, lines };
    } else {
      const values = [saved?.values, legacy?.values, defaults].find(values => validateIndicator(id, values));
      result[id] = { enabled: enabled === true, values };
    }
  }
  return result;
}

const paneKey = id => overlays.has(id) ? 'price' : id === 'mavol' ? 'volume' : id;
const format = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 7 });

function priceDifferenceFormat(close) {
  // Price-derived values can be much smaller than either a cent or a tick.
  const minMove = Math.min(0.01, 10 ** (Math.floor(Math.log10(close)) - 6));
  return {
    type: 'custom',
    minMove,
    formatter: value => {
      if (!Number.isFinite(value)) return '—';
      if (value === 0) return '0';
      const magnitude = Math.abs(value);
      return magnitude < 0.0001 ? value.toExponential(3).replace('.', ',') : format.format(value);
    },
  };
}

function reservePaneHeight(host, count) {
  const height = Math.min(108, Math.max(76, 126 - count * 8));
  host.style.setProperty('--indicator-extra', (count * height) + 'px');
  return height;
}

export function prepareChartTools({ host, assetKey, timeframe, storagePrefix = '' }) {
  const scope = JSON.stringify([assetKey, timeframe]);
  const settingKey = storagePrefix + 'cryptoscope-indicators-v3';
  const shared = sessionIndicatorSettings.get(settingKey) ?? stored(settingKey);
  const previous = shared ? null : stored(storagePrefix + 'cryptoscope-indicators-v2:' + scope);
  const legacy = shared || previous ? null : stored(storagePrefix + 'cryptoscope-indicators-v1:' + scope);
  const settings = loadSettings(shared ?? previous, legacy);
  const persist = () => {
    // Preserve a session copy even when Safari/private browsing blocks storage.
    sessionIndicatorSettings.set(settingKey, JSON.parse(JSON.stringify(settings)));
    save(settingKey, settings);
  };
  if (!shared && (previous || legacy)) persist();
  const lower = new Set(Object.keys(settings).filter(id => settings[id].enabled && !overlays.has(id)).map(paneKey));
  reservePaneHeight(host, lower.size);
  return { settings, settingKey, storagePrefix, persist };
}

export function mountChartTools({ controls, toolbar, host, chart, prices, assetKey, source, timeframe, preferences, onHistoryChange, compact = false, scaleButton }) {
  const library = window.LightweightCharts;
  const form = controls.querySelector('fieldset');
  const mode = controls.querySelector('[data-draw-mode]');
  const drawingList = controls.querySelector('[data-drawing-list]');
  const edit = controls.querySelector('[data-edit-drawing]');
  const remove = controls.querySelector('[data-remove-drawing]');
  const reset = controls.querySelector('[data-reset-drawings]');
  const status = controls.querySelector('[data-tool-status]');
  const { settings, persist, storagePrefix } = preferences;
  // Every adapter's source includes its venue, market type, and native symbol.
  const drawingKey = storagePrefix + 'cryptoscope-drawings-v1:' + JSON.stringify([assetKey, timeframe, source]);
  const buttons = new Map();
  const panes = new Map();
  const groups = new Map();
  const legendLayer = node('div');
  legendLayer.className = 'chart-legends';
  host.append(legendLayer);
  let bars = [], drawings = loadDrawings(drawingKey), drawingHandles = [];
  let first, pointer, editing = -1, frame, crosshair, fullHistory = true;
  let layoutChanged = true, dirty = true;
  let activatedButton, differenceFormat;
  const scaleKey = storagePrefix + 'cryptoscope-mobile-price-scale-v1';
  let fitAll = !compact || (sessionScaleSettings.get(scaleKey) ?? stored(scaleKey)) === true;
  const overlayScale = base => fitAll ? base() : null;
  function updateScaleButton() {
    if (!scaleButton) return;
    scaleButton.textContent = fitAll ? 'Все линии' : 'Свечи';
    scaleButton.setAttribute('aria-pressed', String(fitAll));
    scaleButton.setAttribute('aria-label', fitAll ? 'Масштаб цены: все линии. Нажмите для масштаба по свечам' : 'Масштаб цены: свечи. Нажмите для масштаба по всем линиям');
    scaleButton.title = scaleButton.getAttribute('aria-label');
  }
  function toggleScale() {
    fitAll = !fitAll;
    sessionScaleSettings.set(scaleKey, fitAll);
    save(scaleKey, fitAll);
    for (const [id, group] of groups) if (overlays.has(id)) {
      for (const track of group.values()) track.series.applyOptions({ autoscaleInfoProvider: overlayScale });
    }
    prices.priceScale().applyOptions({ autoScale: true });
    updateScaleButton();
  }

  function updateStatus(message) { status.textContent = message; }

  function requestPaint() { frame ??= requestAnimationFrame(paint); }

  function applyChange() {
    persist();
    dirty = true;
    fullHistory = true;
    requestPaint();
    onHistoryChange();
  }

  function createField(label, type, value, attributes = {}) {
    const field = node('label', label);
    const input = node('input');
    Object.assign(input, { type, ...attributes });
    if (type === 'checkbox') input.checked = value;
    else input.value = value;
    field.append(input);
    return [field, input];
  }

  function addAverageSettings(container, id) {
    const rows = settings[id].lines.map(line => {
      const row = node('div');
      row.className = 'chart-indicator-row';
      const definitions = [
        ['Показать', 'checkbox', line.enabled],
        ['Период', 'number', line.period, { min: 2, max: 500, step: 1 }],
        ['Цвет', 'color', line.color],
        ['Толщина', 'number', line.width, { min: 1, max: 4, step: 1 }],
      ];
      const inputs = definitions.map(([label, type, value, attributes], i) => {
        const [field, input] = createField(label, type, value, attributes);
        input.dataset.averageSetting = ['enabled', 'period', 'color', 'width'][i];
        row.append(field);
        return input;
      });
      row.dataset.averageRow = String(line.period);
      container.append(row);
      return inputs;
    });
    container.addEventListener('change', () => {
      const lines = rows.map(([enabled, period, color, width]) => ({
        enabled: enabled.checked, period: period.valueAsNumber, color: color.value, width: width.valueAsNumber,
      }));
      const periods = lines.map(line => line.period);
      for (const [i, [, period, , width]] of rows.entries()) {
        period.setAttribute('aria-invalid', String(!period.validity.valid || !period.value ||
          periods.indexOf(periods[i]) !== periods.lastIndexOf(periods[i])));
        width.setAttribute('aria-invalid', String(!width.validity.valid || !width.value));
      }
      if (!lines.every(validAverage) || new Set(periods).size !== periods.length) return;
      settings[id].lines = lines;
      applyChange();
    });
  }

  function addParameters(container, id) {
    const inputs = indicatorDefinitions[id].parameters.map(({ label, kind }, i) => {
      const [min, max, step] = kind === 'factor' ? [0.001, 1, 0.001] : kind === 'deviation' ? [0.1, 10, 0.1] : [2, 500, 1];
      const [field, input] = createField(label, 'number', settings[id].values[i], { min, max, step });
      container.append(field);
      return input;
    });
    container.addEventListener('change', () => {
      const values = inputs.map(input => input.value);
      const valid = Boolean(validateIndicator(id, values));
      for (const input of inputs) input.setAttribute('aria-invalid', String(!valid));
      if (!valid) return;
      settings[id].values = values;
      applyChange();
    });
  }

  for (const [id, label] of Object.entries(shortcuts)) {
    const button = node('button', label);
    button.type = 'button';
    button.dataset.indicatorToggle = id;
    button.setAttribute('aria-pressed', String(settings[id].enabled));
    toolbar.append(button);
    buttons.set(button, id);
    if (!indicatorDefinitions[id].parameters.length) continue;
    const section = node('details');
    section.dataset.indicatorSettings = id;
    const fields = node('div');
    fields.className = averageId(id) ? '' : 'chart-indicator-row';
    section.append(node('summary', label), fields);
    if (averageId(id)) addAverageSettings(fields, id);
    else addParameters(fields, id);
    form.append(section);
  }

  function toggle(event) {
    const button = event.target.closest('button');
    const id = buttons.get(button);
    if (!id) return;
    activatedButton = button;
    settings[id].enabled = !settings[id].enabled;
    button.setAttribute('aria-pressed', String(settings[id].enabled));
    applyChange();
  }

  function getPane(key) {
    let view = panes.get(key);
    if (!view) {
      const pane = key === 'price' ? chart.panes()[0] : chart.addPane(true);
      const legend = node('div');
      legend.className = 'chart-pane-legend';
      legend.dataset.pane = key;
      legend.tabIndex = 0;
      legend.setAttribute('role', 'group');
      legend.setAttribute('aria-label', key === 'price' ? 'Индикаторы цены' : 'Показания ' + shortcuts[key]);
      legendLayer.append(legend);
      view = { pane, legend };
      panes.set(key, view);
      layoutChanged = true;
    }
    return view;
  }

  function removeTrack(group, key) {
    const track = group.get(key);
    chart.removeSeries(track.series);
    track.readout.remove();
    group.delete(key);
  }

  function paintIndicator(id, series, enabledLines) {
    let group = groups.get(id);
    if (!group) {
      group = new Map();
      groups.set(id, group);
    }
    const keys = new Set(series.map(item => item.key));
    for (const key of group.keys()) {
      if (!keys.has(key)) removeTrack(group, key);
    }
    for (const [i, { key, label, histogram, points }] of series.entries()) {
      const appearance = enabledLines?.[i];
      const color = appearance?.color ?? colors[i % colors.length];
      const options = { color, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
      if (compact && overlays.has(id)) options.autoscaleInfoProvider = overlayScale;
      if (id === 'volume' || id === 'mavol') options.priceFormat = { type: 'volume' };
      if (id === 'atr' || id === 'macd') {
        differenceFormat ??= priceDifferenceFormat(bars.at(-1).close);
        options.priceFormat = differenceFormat;
      }
      if (!histogram) options.lineWidth = appearance?.width ?? 1;
      if (id === 'sar') Object.assign(options, { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2 });
      let track = group.get(key);
      if (!track) {
        const { pane, legend } = getPane(paneKey(id));
        const reading = node('span');
        reading.dataset.indicator = id;
        legend.append(reading);
        track = { series: pane.addSeries(histogram ? library.HistogramSeries : library.LineSeries, options), readout: reading };
        group.set(key, track);
      } else if (track.color !== color || track.width !== options.lineWidth) track.series.applyOptions(options);

      track.label = id === 'sma' ? 'MA ' + appearance.period : id === 'volume' ? 'VOL' : label;
      track.color = color;
      track.width = options.lineWidth;
      track.readout.style.setProperty('--reading-color', color);
      const withColor = (point, index) => ({ ...point, color: (id === 'volume'
        ? bars[index].close >= bars[index].open : point.value >= 0) ? '#83a995' : '#b7777b' });
      if (!fullHistory && track.length) {
        for (let index = track.length - 1; index < points.length; index++) {
          track.series.update(histogram ? withColor(points[index], index) : points[index]);
        }
      } else track.series.setData(histogram ? points.map(withColor) : points);
      track.length = points.length;
      track.last = points.at(-1);
    }
  }

  function renderLegends() {
    const showLatest = crosshair === undefined;
    const index = crosshair == null ? null : chart.timeScale().timeToIndex(crosshair);
    for (const [id, group] of groups) {
      for (const track of group.values()) {
        const point = showLatest ? track.last : index == null ? null : track.series.dataByIndex(index);
        const value = point?.value;
        const text = track.label + ' ' + (Number.isFinite(value) ? format.format(value) : '—');
        if (track.readout.textContent !== text) track.readout.textContent = text;
        if (Number.isFinite(value)) {
          if (track.readout.title) track.readout.removeAttribute('title');
        } else track.readout.title = 'Недостаточно непрерывной истории';
      }
      const legend = panes.get(paneKey(id))?.legend;
      if (legend) legend.dataset.time = (showLatest ? bars.at(-1)?.time : crosshair) ?? '';
    }
  }

  function resize() {
    const lower = [...panes.values()].filter(({ pane }) => pane.paneIndex() > 0);
    const height = reservePaneHeight(host, lower.length);
    const total = host.clientHeight;
    const available = Math.max(200, total - chart.timeScale().height() - lower.length * height);
    for (const { pane } of lower) pane.setStretchFactor(height);
    chart.panes()[0].setStretchFactor(available);
    chart.resize(host.clientWidth, total, true);
    const top = host.getBoundingClientRect().top;
    for (const { pane, legend } of panes.values()) {
      const element = pane.getHTMLElement();
      if (element) legend.style.insetBlockStart = Math.max(0, element.getBoundingClientRect().top - top) + 'px';
    }
    layoutChanged = false;
  }

  function parameters(id) {
    const configuration = settings[id];
    if (!configuration.enabled) return null;
    if (!configuration.lines) return { params: validateIndicator(id, configuration.values) };
    const lines = configuration.lines.filter(line => line.enabled);
    return lines.length ? { lines, params: [lines.map(line => line.period)] } : null;
  }

  function historyDepth() {
    let needed = 0;
    for (const id of Object.keys(settings)) {
      const active = parameters(id);
      if (active) needed = Math.max(needed, indicatorHistory(id, active.params));
    }
    return needed;
  }

  function paint() {
    frame = null;
    const button = activatedButton;
    activatedButton = null;
    const before = button?.getBoundingClientRect();
    if (dirty) {
      const calculate = indicatorInput(bars, timeframe);
      for (const id of Object.keys(settings)) {
        const active = parameters(id);
        if (active) {
          paintIndicator(id, calculate(id, active.params), active.lines);
        } else if (groups.has(id)) {
          const group = groups.get(id);
          for (const key of group.keys()) removeTrack(group, key);
          groups.delete(id);
        }
      }
      for (const [key, { pane, legend }] of panes) {
        if (legend.childElementCount) continue;
        if (pane.paneIndex() > 0) chart.removePane(pane.paneIndex());
        legend.remove();
        panes.delete(key);
        layoutChanged = true;
      }
      dirty = false;
      fullHistory = false;
    }
    if (layoutChanged) {
      resize();
      if (before && before.top >= 0 && before.bottom <= window.innerHeight) {
        const displacement = button.getBoundingClientRect().top - before.top;
        if (Math.abs(displacement) >= 1) window.scrollBy({ top: displacement, behavior: 'instant' });
      }
    }
    renderLegends();
  }

  function moveCrosshair(event) {
    crosshair = event.point ? event.time ?? null : undefined;
    renderLegends();
  }
  function paintDrawings(selected = drawingList.selectedIndex) {
    for (const clean of drawingHandles.splice(0)) clean();
    drawingList.replaceChildren();
    for (const [i, drawing] of drawings.entries()) {
      const option = node('option', (i + 1) + '. ' + drawTypes[drawing.type]);
      option.value = String(i);
      drawingList.append(option);
      const horizontal = (price, title, color) => {
        const line = prices.createPriceLine({ price, color, title, lineWidth: 1, lineStyle: 2, axisLabelVisible: true });
        drawingHandles.push(() => prices.removePriceLine(line));
      };
      const { first, second } = drawing;
      if (drawing.type === 'horizontal') horizontal(first.price, 'Уровень', colors[0]);
      if (drawing.type === 'fibonacci') {
        for (const ratio of retracements) horizontal(first.price + ratio * (second.price - first.price),
          Number((ratio * 100).toFixed(1)) + '%', colors[2]);
      }
      if (drawing.type === 'trend' && bars.some(bar => bar.time === first.time) && bars.some(bar => bar.time === second.time)) {
        const track = chart.addSeries(library.LineSeries, { color: colors[1], lineWidth: 2, priceLineVisible: false,
          lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
        track.setData([first, second].sort((a, b) => a.time - b.time).map(point => ({ time: point.time, value: point.price })));
        drawingHandles.push(() => chart.removeSeries(track));
      }
    }
    drawingList.selectedIndex = Math.min(Math.max(selected, 0), drawings.length - 1);
    edit.disabled = !drawings.length;
    remove.disabled = !drawings.length;
    reset.disabled = !drawings.length;
    controls.dataset.drawings = String(drawings.length);
    save(drawingKey, drawings);
  }

  function changeMode() {
    editing = -1;
    first = null;
    updateStatus(mode.value ? 'Коснитесь графика или щёлкните по нему' : '');
  }
  function press(event) {
    if (event.isPrimary && event.button === 0 && Object.hasOwn(drawTypes, mode.value)) {
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
  }
  function cancel() { pointer = null; }
  function rejectDrag(event) {
    if (pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 8) cancel();
  }
  function pick(event) {
    const start = pointer;
    cancel();
    if (!start || start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
    const type = mode.value;
    const bounds = host.getBoundingClientRect();
    const y = event.clientY - bounds.top;
    if (!Object.hasOwn(drawTypes, type) || y < 0 || y >= chart.panes()[0].getHeight()) return;
    const point = { time: chart.timeScale().coordinateToTime(event.clientX - bounds.left),
      price: prices.coordinateToPrice(y) };
    if (!validPoint(point)) return;
    if (editing < 0 && drawings.length >= 30) { updateStatus('Сначала удалите одну из 30 разметок'); return; }
    const drawing = type === 'horizontal' ? { type, first: point }
      : first && first.time !== point.time ? { type, first, second: point } : null;
    if (!drawing) {
      first = point;
      updateStatus('Выберите вторую свечу');
      return;
    }
    const index = editing < 0 ? drawings.length : editing;
    drawings[index] = drawing;
    mode.value = '';
    editing = -1;
    first = null;
    paintDrawings(index);
    updateStatus('Разметка сохранена');
  }
  const editDrawing = () => {
    editing = drawingList.selectedIndex;
    if (editing < 0) return;
    first = null;
    mode.value = drawings[editing].type;
    updateStatus('Укажите новое положение разметки на графике');
  };
  const deleteDrawing = () => {
    if (drawingList.selectedIndex < 0) return;
    drawings.splice(drawingList.selectedIndex, 1);
    mode.value = '';
    changeMode();
    paintDrawings();
    updateStatus('Разметка удалена');
  };
  const resetDrawings = () => {
    drawings = [];
    mode.value = '';
    changeMode();
    paintDrawings();
    updateStatus('Разметка сброшена');
  };
  const observer = new ResizeObserver(() => {
    layoutChanged = true;
    requestPaint();
  });
  observer.observe(host);

  form.disabled = false;
  mode.disabled = false;
  mode.value = '';
  updateStatus('');
  paintDrawings();
  toolbar.addEventListener('click', toggle);
  if (scaleButton && compact) { scaleButton.disabled = false; updateScaleButton(); scaleButton.addEventListener('click', toggleScale); }
  mode.addEventListener('change', changeMode);
  edit.addEventListener('click', editDrawing);
  remove.addEventListener('click', deleteDrawing);
  reset.addEventListener('click', resetDrawings);
  host.addEventListener('pointerdown', press, { passive: true });
  host.addEventListener('pointermove', rejectDrag, { passive: true });
  host.addEventListener('pointerup', pick, { passive: true });
  host.addEventListener('pointercancel', cancel);
  chart.subscribeCrosshairMove(moveCrosshair);

  return {
    historyDepth,
    setRows(rows, incremental) {
      const boundsChanged = rows[0]?.time !== bars[0]?.time || rows.at(-1)?.time !== bars.at(-1)?.time;
      bars = rows;
      if (boundsChanged && drawings.some(drawing => drawing.type === 'trend')) paintDrawings();
      fullHistory ||= !incremental;
      dirty = true;
      requestPaint();
    },
    stop() {
      if (frame != null) cancelAnimationFrame(frame);
      observer.disconnect();
      chart.unsubscribeCrosshairMove(moveCrosshair);
      toolbar.removeEventListener('click', toggle);
      if (scaleButton) { scaleButton.removeEventListener('click', toggleScale); scaleButton.disabled = true; }
      toolbar.replaceChildren();
      form.replaceChildren();
      form.disabled = true;
      for (const button of [mode, edit, remove, reset]) button.disabled = true;
      drawingList.replaceChildren();
      updateStatus('');
      mode.removeEventListener('change', changeMode);
      edit.removeEventListener('click', editDrawing);
      remove.removeEventListener('click', deleteDrawing);
      reset.removeEventListener('click', resetDrawings);
      host.removeEventListener('pointerdown', press);
      host.removeEventListener('pointermove', rejectDrag);
      host.removeEventListener('pointerup', pick);
      host.removeEventListener('pointercancel', cancel);
      delete controls.dataset.drawings;
      host.style.removeProperty('--indicator-extra');
      legendLayer.remove();
    },
  };
}
