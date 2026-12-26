import { validCandle } from './candle-history.mjs';

export function finite(value) {
  return (typeof value === 'number' || typeof value === 'string' && value.trim()) &&
    Number.isFinite(Number(value)) ? Number(value) : null;
}

// Point observations share the source controller's one-second clock tolerance.
// Callers still enforce their own age and coverage rules.
export function validMarketTimestamp(timestamp, receivedAt) {
  return Number.isSafeInteger(timestamp) && timestamp > 0 && Number.isSafeInteger(receivedAt) &&
    timestamp - receivedAt <= 1000;
}

export function candle(time, open, high, low, close, volume) {
  const values = [time, open, high, low, close, volume].map(finite);
  if (values.slice(0, 5).some(value => !(value > 0)) || values[5] === null || values[5] < 0) return null;
  const [ms, o, h, l, c, v] = values;
  const row = { time: ms / 1000, open: o, high: h, low: l, close: c, volume: v };
  return validCandle(row) ? row : null;
}

// Bound the coefficient and exponent before constructing BigInts. The limits
// also cover finite JS numbers and products of venue price/size decimals.
export function decimalParts(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const input = String(value).trim();
  if (input.length > 192) return null;
  const match = /^\+?(\d*)(?:\.(\d+))?(?:e([+-]?\d{1,3}))?$/i.exec(input);
  if (!match || !(match[1] || match[2])) return null;
  const fraction = match[2] ?? '';
  const digits = (match[1] + fraction).replace(/^0+/, '');
  if (!digits) return [0n, 0];
  const coefficient = digits.replace(/0+$/, '');
  return [BigInt(coefficient), Number(match[3] ?? 0) - fraction.length + digits.length - coefficient.length];
}

const decimalText = ([coefficient, exponent]) => `${coefficient}e${exponent}`;

export function trade(id, time, price, quantity, side, quantityFactor) {
  const timestamp = finite(time);
  if (typeof id !== 'string' && !Number.isSafeInteger(id) || id === '' ||
      !['Buy', 'Sell'].includes(side) || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
  const exactPrice = decimalParts(price);
  let exactQuantity = decimalParts(quantity);
  if (!exactPrice?.[0] || !exactQuantity?.[0]) return null;
  if (quantityFactor !== undefined) {
    const factor = decimalParts(quantityFactor);
    if (!factor?.[0]) return null;
    exactQuantity = decimalParts(decimalText([exactQuantity[0] * factor[0], exactQuantity[1] + factor[1]]));
    if (!exactQuantity) return null;
  }
  const priceText = decimalText(exactPrice), quantityText = decimalText(exactQuantity);
  const priceNumber = Number(priceText), quantityNumber = Number(quantityText);
  if (![priceNumber, quantityNumber].every(value => Number.isFinite(value) && value > 0)) return null;
  // Keep the numeric fields for chart and legacy checkpoint consumers. Store
  // an exact decimal alongside them only when the numeric form loses digits.
  return { id: String(id), time: timestamp, price: priceNumber, quantity: quantityNumber, side,
    ...(priceText !== decimalText(decimalParts(priceNumber)) && { priceDecimal: priceText }),
    ...(quantityText !== decimalText(decimalParts(quantityNumber)) && { quantityDecimal: quantityText }) };
}

export function sameTrade(left, right) {
  return left.time === right.time && left.side === right.side &&
    (left.priceDecimal ?? left.price) === (right.priceDecimal ?? right.price) &&
    (left.quantityDecimal ?? left.quantity) === (right.quantityDecimal ?? right.quantity);
}

export function snapshot(source, unit, rows, kind) {
  if (kind === 'candles') {
    // Retain competing rows until the timeframe-aware revision checks run.
    const candles = rows.filter(validCandle).sort((a, b) => a.time - b.time);
    return { source, unit, timestamp: candles.length ? candles.at(-1).time * 1000 : null, candles };
  }
  const unique = new Map();
  const tradeConflictTimes = new Set();
  for (const row of rows.filter(Boolean)) {
    const key = row.id ?? row.time;
    const previous = unique.get(key);
    if (kind === 'trades' && previous && !sameTrade(previous, row)) {
      tradeConflictTimes.add(previous.time);
      tradeConflictTimes.add(row.time);
    }
    unique.set(key, row);
  }
  const normalized = [...unique.values()].sort((a, b) => a.time - b.time);
  return { source, unit, timestamp: normalized.at(-1)?.time ?? null,
    [kind]: normalized, ...(tradeConflictTimes.size ? { tradeConflictTimes: [...tradeConflictTimes] } : {}) };
}

export function transportUnavailable(error) {
  return error instanceof TypeError || error?.name === 'TimeoutError' ||
    error?.status >= 500 || error?.transportUnavailable === true;
}

export function rest({ rateLimited } = {}) {
  const circuits = new Map();
  return async (url, signal, body) => {
    const key = new URL(url, 'https://preview.invalid').origin;
    const circuit = circuits.get(key) ?? { failures: 0, retryAt: 0 };
    circuits.set(key, circuit);
    const deferred = () => Object.assign(Error('REST temporarily deferred'), {
      retryAt: circuit.retryAt, status: circuit.status, transportUnavailable: circuit.transportUnavailable,
    });
    function limit(response) {
      const now = Date.now();
      const after = response.headers.get('Retry-After');
      const deadline = /^\d+$/.test(after ?? '') ? now + Number(after) * 1000 : Date.parse(after);
      const reset = Number(response.headers.get('X-Bapi-Limit-Reset-Timestamp'));
      circuit.retryAt = Math.max(now + 30000, Number.isFinite(deadline) ? deadline : 0,
        Number.isFinite(reset) ? reset : 0);
      circuit.status = 429;
      circuit.transportUnavailable = false;
      return deferred();
    }
    if (Date.now() < circuit.retryAt) throw deferred();
    try {
      const response = await fetch(url, {
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (response.status === 429) throw limit(response);
      if (response.status === 403 || response.status === 451) {
        circuit.retryAt = Date.now() + 60000;
        circuit.status = response.status;
        circuit.transportUnavailable = false;
        throw deferred();
      }
      if (!response.ok) throw Object.assign(Error('HTTP ' + response.status), { status: response.status });
      const result = await response.json();
      if (rateLimited?.(result)) throw limit(response);
      circuit.failures = 0;
      circuit.status = undefined;
      circuit.transportUnavailable = false;
      return result;
    } catch (error) {
      if (!signal?.aborted && transportUnavailable(error)) {
        circuit.failures++;
        if (circuit.failures >= 3) {
          circuit.retryAt = Date.now() + 15000;
          circuit.status = undefined;
          circuit.transportUnavailable = true;
        }
      }
      throw error;
    }
  };
}

export function sharedSnapshot(load, ttl) {
  let saved, active;
  return signal => {
    signal?.throwIfAborted();
    if (saved?.expires > Date.now()) return Promise.resolve(saved.value);
    if (!active || active.controller.signal.aborted) {
      const current = { controller: new AbortController(), listeners: 0 };
      current.promise = Promise.resolve().then(() => load(current.controller.signal)).then(value => {
        if (!current.controller.signal.aborted) saved = { value, expires: Date.now() + ttl };
        return value;
      }).finally(() => { if (active === current) active = null; });
      active = current;
    }
    const current = active;
    current.listeners++;
    return new Promise((resolve, reject) => {
      let released = false;
      function release(settle, value) {
        if (released) return;
        released = true;
        signal?.removeEventListener('abort', abort);
        if (--current.listeners === 0 && active === current) current.controller.abort();
        settle(value);
      }
      function abort() { release(reject, signal.reason); }
      signal?.addEventListener('abort', abort, { once: true });
      current.promise.then(value => release(resolve, value), error => release(reject, error));
    });
  };
}

const sockets = new Map();
function openSocket(url, ping, key, period) {
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  const messages = new Map();
  let heartbeat, opened = false;
  let closed = false;
  const send = value => !closed && opened && socket.send(typeof value === 'string' ? value : JSON.stringify(value));
  function close(notify) {
    if (closed) return;
    closed = true;
    if (key) sockets.delete(key);
    clearInterval(heartbeat);
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    if (socket.readyState < 2 || socket.readyState == null) socket.close();
    const entries = [...messages.values()];
    messages.clear();
    if (notify) for (const entry of entries) for (const listener of entry.listeners) listener.onDisconnect();
  }
  socket.onopen = () => {
    opened = true;
    for (const { message } of messages.values()) send(message);
    if (ping) heartbeat = setInterval(() => send(ping), period);
  };
  socket.onmessage = ({ data }) => {
    let frame;
    try { frame = typeof data === 'string' ? JSON.parse(data) : data; } catch { return; }
    for (const entry of messages.values()) for (const listener of entry.listeners) listener.receive(frame);
  };
  socket.onerror = socket.onclose = () => close(true);
  return { messages, send, close };
}

export function subscribe(url, message, receive, onDisconnect, ping, unsubscribe, period = 15000) {
  const key = unsubscribe ? JSON.stringify([url, ping, period]) : null;
  let connection = key && sockets.get(key);
  if (!connection) {
    connection = openSocket(url, ping, key, period);
    if (key) sockets.set(key, connection);
  }
  const id = JSON.stringify(message);
  const entry = connection.messages.get(id) ?? { message, listeners: new Set() };
  const listener = { receive, onDisconnect };
  entry.listeners.add(listener);
  if (!connection.messages.has(id)) {
    connection.messages.set(id, entry);
    connection.send(message);
  }
  return () => {
    if (!entry.listeners.delete(listener) || entry.listeners.size || !connection.messages.has(id)) return;
    connection.messages.delete(id);
    if (!connection.messages.size) connection.close(false);
    else if (unsubscribe) connection.send(unsubscribe);
  };
}

// Adapters expose either a native OI quantity or a funding ratio. Funding feeds
// differ in cadence and settlement semantics, so their observations are dated
// without implying a common funding interval.
export function derivativeObservation(kind, observation, expectedSource, now) {
  const { value, timestamp, unit, source, timestampKind = 'source' } = observation ?? {};
  if (!Number.isFinite(value) || !validMarketTimestamp(timestamp, now) || !expectedSource || source !== expectedSource ||
      !['source', 'received'].includes(timestampKind)) return null;
  if (kind === 'funding' && unit === 'ratio' && Number.isFinite(value * 100)) {
    return { value: value * 100, unit: '%', timestamp, timestampKind, source, status: 'observed' };
  }
  if (kind === 'oi' && value >= 0 && typeof unit === 'string' && unit.trim()) {
    return { value, unit, timestamp, timestampKind, source, status: now - timestamp > 900000 ? 'stale' : 'observed' };
  }
  return null;
}

// An observed difference between adjacent realizations, with no prediction of the next one.
export function settledFundingInterval(latest, previous) {
  if (!Number.isSafeInteger(latest) || !Number.isSafeInteger(previous) || previous <= 0) return null;
  const interval = latest - previous;
  return interval >= 60_000 && interval <= 86_400_000 && interval % 60_000 === 0 ? interval : null;
}
