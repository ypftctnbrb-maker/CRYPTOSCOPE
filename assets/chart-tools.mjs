import { themedChartStyle } from './instrument-charts.mjs';
import { indicatorDefinitions, indicatorSeries, validateIndicator } from './technical-indicators.mjs';

const colors = ['#c49bef', '#83a995', '#e3b97e', '#b7777b'];
const overlay = new Set(['sma', 'ema', 'bollinger']);
const drawTypes = { horizontal: 'Горизонтальная линия', trend: 'Трендовая линия', fibonacci: 'Fibonacci retracement' };
const retracements = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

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

export function mountChartTools({ controls, panes, host, chart, prices, volumes, assetKey, source, timeframe }) {
  const form = controls.querySelector('fieldset');
  const status = controls.querySelector('[data-tool-status]');
  const mode = controls.querySelector('[data-draw-mode]');
  const drawingList = controls.querySelector('[data-drawing-list]');
  const remove = controls.querySelector('[data-remove-drawing]');
  const reset = controls.querySelector('[data-reset-drawings]');
  const settingKey = 'cryptoscope-indicators-v1:' + JSON.stringify([assetKey, timeframe]);
  const drawingKey = 'cryptoscope-drawings-v1:' + JSON.stringify([assetKey, timeframe, source]);
  const settings = stored(settingKey);
  let drawings = loadDrawings(drawingKey);
  const drawingHandles = [];
  const widgets = new Map(), groups = new Map();
  let bars = [], first, pointer, frame, updatingPane = false, volumeVisible = true;

  function updateStatus(message) { status.textContent = message; }
  function syncRange(range) {
    if (!range || updatingPane) return;
    for (const { paneChart } of groups.values()) paneChart?.timeScale().setVisibleLogicalRange(range);
  }

  function removeGroup(id) {
    const group = groups.get(id);
    if (!group) return;
    if (group.paneChart) {
      group.resize.disconnect();
      group.paneChart.remove();
      group.section.remove();
    } else {
      for (const series of group.tracks.values()) chart.removeSeries(series);
    }
    groups.delete(id);
  }

  function createGroup(id) {
    const tracks = new Map();
    if (overlay.has(id)) return { tracks, target: chart };
    const section = node('section');
    section.className = 'chart-indicator-pane';
    section.dataset.indicator = id;
    const title = node('h4', indicatorDefinitions[id].label);
    const legend = node('p');
    const host = node('div');
    host.className = 'chart-indicator-plot';
    host.setAttribute('aria-label', title.textContent);
    section.append(title, legend, host);
    panes.append(section);
    const paneChart = window.LightweightCharts.createChart(host, { ...themedChartStyle(),
      width: host.clientWidth, height: host.clientHeight, handleScale: false, handleScroll: false,
      rightPriceScale: { minimumWidth: 62, borderVisible: false },
    });
    const axis = paneChart.addLineSeries({ visible: false });
    const resize = new ResizeObserver(() => paneChart.resize(host.clientWidth, host.clientHeight));
    resize.observe(host);
    return { tracks, target: paneChart, paneChart, section, legend, axis, resize };
  }

  function paintIndicator(id, params) {
    const series = indicatorSeries(bars, timeframe, id, params);
    let group = groups.get(id);
    if (!group) {
      group = createGroup(id);
      groups.set(id, group);
    }
    const included = new Set(series.map(series => series.key));
    for (const [key, track] of group.tracks) {
      if (included.has(key)) continue;
      group.target.removeSeries(track);
      group.tracks.delete(key);
    }
    group.axis?.setData(bars.map(bar => ({ time: bar.time })));
    const readings = [];
    for (const [i, { key, label, histogram, points }] of series.entries()) {
      let track = group.tracks.get(key);
      if (!track) {
        const options = { color: colors[i % colors.length], priceLineVisible: false,
          lastValueVisible: false, crosshairMarkerVisible: false, title: label };
        track = histogram ? group.target.addHistogramSeries(options)
          : group.target.addLineSeries({ ...options, lineWidth: 1 });
        group.tracks.set(key, track);
      }
      track.setData(points);
      const value = points.at(-1)?.value;
      readings.push(value == null ? label + ' —' : label + ' ' + value.toLocaleString('ru-RU', { maximumSignificantDigits: 7 }));
    }
    const ready = series.some(series => Number.isFinite(series.points.at(-1)?.value));
    if (group.section) {
      group.section.dataset.ready = String(ready);
      group.legend.textContent = ready ? readings.join(' · ') : 'Недостаточно непрерывной истории';
    }
    const widget = widgets.get(id);
    widget.status.textContent = ready ? readings.join(' · ') : 'Недостаточно истории';
  }

  function paint() {
    frame = null;
    updatingPane = true;
    for (const [id, widget] of widgets) {
      if (id === 'volume') {
        if (volumeVisible !== widget.check.checked) {
          volumeVisible = widget.check.checked;
          volumes.applyOptions({ visible: volumeVisible });
        }
        continue;
      }
      const params = validateIndicator(id, widget.values.map(input => input.value));
      if (widget.check.checked && params) paintIndicator(id, params);
      else {
        removeGroup(id);
        widget.status.textContent = widget.check.checked ? 'Проверьте параметры' : '';
      }
    }
    updatingPane = false;
    syncRange(chart.timeScale().getVisibleLogicalRange());
  }
  function requestPaint() { frame ??= requestAnimationFrame(paint); }

  form.replaceChildren();
  for (const [id, definition] of Object.entries(indicatorDefinitions)) {
    const row = node('div');
    row.className = 'chart-indicator-row';
    const label = node('label', definition.label);
    const check = node('input');
    check.type = 'checkbox';
    check.dataset.indicatorToggle = id;
    label.prepend(check);
    row.append(label);
    const defaults = definition.parameters.map(parameter => parameter.initial);
    const previous = settings?.[id];
    const initial = validateIndicator(id, previous?.values) ? previous.values : defaults;
    check.checked = previous?.enabled === true || id === 'volume' && previous?.enabled !== false;
    const values = definition.parameters.map(({ label, kind }, i) => {
      const field = node('label', label);
      const input = node('input');
      input.type = kind === 'periods' ? 'text' : 'number';
      input.inputMode = kind === 'periods' ? 'numeric' : 'decimal';
      input.value = initial[i];
      input.dataset.indicatorParameter = id;
      if (kind !== 'periods') {
        input.min = kind === 'deviation' ? '0.1' : '2';
        input.max = kind === 'deviation' ? '10' : '500';
        input.step = kind === 'deviation' ? '0.1' : '1';
      }
      field.append(input);
      row.append(field);
      return input;
    });
    const line = node('small');
    row.append(line);
    form.append(row);
    widgets.set(id, { check, status: line, values });
  }

  function changeIndicators() {
    const next = {};
    for (const [id, widget] of widgets) {
      const values = widget.values.map(input => input.value);
      const valid = validateIndicator(id, values);
      for (const input of widget.values) input.setAttribute('aria-invalid', String(!valid));
      // Keep the last valid configuration when a field is temporarily invalid.
      if (valid) next[id] = { enabled: widget.check.checked, values };
      else next[id] = (stored(settingKey) ?? {})[id];
    }
    save(settingKey, next);
    requestPaint();
  }

  function paintDrawings() {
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
          String(ratio * 100) + '%', colors[2]);
      }
      if (drawing.type === 'trend' && bars.some(bar => bar.time === first.time) && bars.some(bar => bar.time === second.time)) {
        const track = chart.addLineSeries({ color: colors[1], lineWidth: 2, priceLineVisible: false,
          lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
        track.setData([first, second].sort((a, b) => a.time - b.time).map(point => ({ time: point.time, value: point.price })));
        drawingHandles.push(() => chart.removeSeries(track));
      }
    }
    remove.disabled = !drawings.length;
    reset.disabled = !drawings.length;
    controls.dataset.drawings = String(drawings.length);
    save(drawingKey, drawings);
  }

  function changeMode() {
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
    if (!Object.hasOwn(drawTypes, type) || y < 0 || y >= bounds.height - chart.timeScale().height()) return;
    const point = { time: chart.timeScale().coordinateToTime(event.clientX - bounds.left),
      price: prices.coordinateToPrice(y) };
    if (!validPoint(point)) return;
    if (drawings.length >= 30) { updateStatus('Сначала удалите одну из 30 разметок'); return; }
    if (type === 'horizontal') drawings.push({ type, first: point });
    else if (first && first.time !== point.time) drawings.push({ type, first, second: point });
    else {
      first = point;
      updateStatus('Выберите вторую свечу');
      return;
    }
    mode.value = '';
    first = null;
    paintDrawings();
    updateStatus('Разметка сохранена');
  }
  const deleteDrawing = () => {
    if (drawingList.selectedIndex < 0) return;
    drawings.splice(drawingList.selectedIndex, 1);
    paintDrawings();
    updateStatus('Разметка удалена');
  };
  const resetDrawings = () => {
    drawings = [];
    paintDrawings();
    updateStatus('Разметка сброшена');
  };
  const recolor = () => {
    for (const { paneChart } of groups.values()) paneChart?.applyOptions(themedChartStyle());
  };

  form.disabled = false;
  mode.disabled = false;
  mode.value = '';
  updateStatus('');
  paintDrawings();
  form.addEventListener('input', changeIndicators);
  mode.addEventListener('change', changeMode);
  remove.addEventListener('click', deleteDrawing);
  reset.addEventListener('click', resetDrawings);
  host.addEventListener('pointerdown', press, { passive: true });
  host.addEventListener('pointermove', rejectDrag, { passive: true });
  host.addEventListener('pointerup', pick, { passive: true });
  host.addEventListener('pointercancel', cancel);
  chart.timeScale().subscribeVisibleLogicalRangeChange(syncRange);
  window.addEventListener('cryptoscope-theme', recolor);

  return {
    setRows(rows) {
      const boundsChanged = rows[0]?.time !== bars[0]?.time || rows.at(-1)?.time !== bars.at(-1)?.time;
      bars = rows;
      if (boundsChanged && drawings.some(drawing => drawing.type === 'trend')) paintDrawings();
      requestPaint();
    },
    stop() {
      if (frame != null) cancelAnimationFrame(frame);
      form.replaceChildren();
      form.disabled = true;
      for (const button of [mode, remove, reset]) button.disabled = true;
      drawingList.replaceChildren();
      updateStatus('');
      form.removeEventListener('input', changeIndicators);
      mode.removeEventListener('change', changeMode);
      remove.removeEventListener('click', deleteDrawing);
      reset.removeEventListener('click', resetDrawings);
      host.removeEventListener('pointerdown', press);
      host.removeEventListener('pointermove', rejectDrag);
      host.removeEventListener('pointerup', pick);
      host.removeEventListener('pointercancel', cancel);
      delete controls.dataset.drawings;
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncRange);
      window.removeEventListener('cryptoscope-theme', recolor);
      for (const id of groups.keys()) removeGroup(id);
      for (const clean of drawingHandles.splice(0)) clean();
    },
  };
}
