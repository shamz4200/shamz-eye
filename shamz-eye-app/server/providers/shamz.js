import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// SHAMZ markets feed: Kraken public ticker (no key) plus the recorded
// SHAMZ levels file. Prices are live observations; levels are recorded
// calls stamped with their scan time, never presented as live signals.
// 24h change derives from Kraken's `o` (today's open) vs `c` (last trade).
const KRAKEN_URL =
  'https://api.kraken.com/0/public/Ticker?pair=XBTUSD,SOLUSD,XETHZUSD,XXRPZUSD,XDGUSD';
const CACHE_MS = 60_000;
const STALE_MS = 10 * 60_000;

// Kraken result keys: BTC/SOL arrive under their plain pair names, ETH/XRP
// under the X-prefixed names (verified live 2026-12-07). `pair` is the
// request pair; `keys` are the result-key candidates in preference order.
const COINS = [
  { symbol: 'BTC', pair: 'XBTUSD', keys: ['XXBTZUSD', 'XBTUSD'] },
  { symbol: 'SOL', pair: 'SOLUSD', keys: ['SOLUSD', 'XSOLZUSD'] },
  { symbol: 'ETH', pair: 'XETHZUSD', keys: ['XETHZUSD', 'ETHUSD'] },
  { symbol: 'XRP', pair: 'XXRPZUSD', keys: ['XXRPZUSD', 'XRPUSD'] },
  { symbol: 'DOGE', pair: 'XDGUSD', keys: ['XDGUSD', 'DOGEUSD'] },
];

const levelsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../config/shamz-levels.json',
);

function finiteNumber(value) {
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(n) ? n : null;
}

function pickPair(result, candidates) {
  for (const key of candidates) {
    const entry = result?.[key];
    if (entry && typeof entry === 'object') return entry;
  }
  return null;
}

function change24hPct(entry, price) {
  const open = finiteNumber(entry?.o);
  if (open === null || open === 0) return null;
  return Math.round(((price - open) / open) * 100 * 100) / 100;
}

function parseTicker(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload.error) && payload.error.length > 0) return null;
  const result = payload.result;
  if (!result || typeof result !== 'object') return null;
  const assets = [];
  for (const coin of COINS) {
    const entry = pickPair(result, coin.keys);
    const price = finiteNumber(entry?.c?.[0]);
    if (price === null) return null;
    assets.push({
      symbol: coin.symbol,
      pair: coin.pair,
      price,
      open24h: finiteNumber(entry?.o),
      change24hPct: change24hPct(entry, price),
    });
  }
  return assets;
}

export function shamzMarketsProxy() {
  let cache = null;

  async function acquire(signal) {
    const now = Date.now();
    if (cache && now - cache.fetchedAt <= CACHE_MS) return cache;
    const timeout = AbortSignal.timeout(8000);
    const combined =
      typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeout].filter(Boolean))
        : timeout;
    const [levelsText, response] = await Promise.all([
      readFile(levelsPath, 'utf8').catch(() => null),
      fetch(KRAKEN_URL, {
        signal: combined,
        headers: { Accept: 'application/json' },
      }),
    ]);
    if (!response.ok) throw new Error(`Kraken HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > 256 * 1024) throw new Error('Kraken response too large');
    const assets = parseTicker(JSON.parse(text));
    if (!assets) throw new Error('Malformed Kraken response');
    let levels = cache?.levels ?? null;
    if (levelsText) {
      try {
        levels = JSON.parse(levelsText);
      } catch {
        levels = cache?.levels ?? null;
      }
    }
    cache = {
      assets,
      levels,
      source: 'Kraken public ticker',
      fetchedAt: now,
    };
    return cache;
  }

  function describe(snapshot, stale) {
    return {
      assets: snapshot?.assets ?? [],
      levels: snapshot?.levels ?? null,
      source: 'Kraken public ticker',
      fetchedAt: snapshot ? new Date(snapshot.fetchedAt).toISOString() : null,
      stale: Boolean(stale),
      error: snapshot ? null : 'shamz_markets_unavailable',
    };
  }

  async function handler(req, res) {
    const controller = new AbortController();
    const close = () => controller.abort();
    res.once?.('close', close);
    const json = (status, value) => {
      if (controller.signal.aborted) return;
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method !== 'GET')
        return json(405, { error: 'method_not_allowed' });
      if (req.url !== '/' && req.url !== '')
        return json(400, { error: 'invalid_shamz_markets_query' });
      try {
        json(200, describe(await acquire(controller.signal), false));
      } catch (error) {
        const now = Date.now();
        const usable =
          cache && now - cache.fetchedAt <= STALE_MS ? cache : null;
        if (usable) return json(200, describe(usable, true));
        json(200, describe(null, true));
      }
    } finally {
      res.removeListener?.('close', close);
    }
  }

  return {
    name: 'shamz-markets',
    configureServer({ middlewares }) {
      middlewares.use('/api/shamz-markets', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/shamz-markets', handler);
    },
  };
}
