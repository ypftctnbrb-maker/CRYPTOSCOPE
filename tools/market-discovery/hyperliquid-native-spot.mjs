import { collect } from '../../assets/venue-discovery.mjs';
import { hyperliquidSpotRows } from '../../assets/venue-discovery-sources.mjs';

const isIndex = value => Number.isSafeInteger(value) && value >= 0;
const hasText = value => typeof value === 'string' && value.trim().length > 0;

export async function readNativeSpot({ port = 3001, signal } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('Invalid node port');
  const url = `http://127.0.0.1:${port}/info`;
  const body = { type: 'spotMeta' };
  const deadline = AbortSignal.timeout(5000);
  const catalogue = await collect('spot', async () => {
    let response;
    try {
      response = await fetch(url, {
        method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
    } catch (error) {
      throw new Error(`Local spotMeta request failed: ${error.cause?.code ?? error.name}`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Local spotMeta HTTP ${response.status}`);
    }

    const meta = await response.json();
    if (!Array.isArray(meta?.tokens) || !Array.isArray(meta?.universe) || !meta.universe.length) {
      throw new Error('Invalid local spotMeta catalogue');
    }
    const tokens = new Map();
    for (const token of meta.tokens) {
      if (!isIndex(token?.index) || tokens.has(token.index) || !hasText(token.name) ||
          !hasText(token.tokenId) || !isIndex(token.szDecimals)) {
        throw new Error('Invalid or duplicate local spot token');
      }
      tokens.set(token.index, token);
    }
    for (const row of meta.universe) {
      if (!isIndex(row?.index) || (row.index === 0 && row.name !== 'PURR/USDC') ||
          !Array.isArray(row.tokens) || row.tokens.length !== 2 || !row.tokens.every(index => tokens.has(index))) {
        throw new Error('Invalid local spot market identity');
      }
    }

    const rows = hyperliquidSpotRows(meta.universe, tokens, { url, body });
    const identities = new Map();
    for (const row of rows) {
      const identity = JSON.stringify(row);
      if (identities.has(row.id) && identities.get(row.id) !== identity) {
        throw new Error(`Conflicting local spot market ID ${row.id}`);
      }
      identities.set(row.id, identity);
    }
    return { rows };
  });

  return {
    source: 'Hyperliquid native node', retrievedAt: new Date().toISOString(), catalogue,
    price: null, ohlcv: null, trades: null, cvd: null, marketCap: null, openInterest: null, funding: null,
  };
}

if (import.meta.main) {
  const result = await readNativeSpot();
  console.log(JSON.stringify(result, null, 2));
  if (result.catalogue.status !== 'complete') process.exitCode = 1;
}
