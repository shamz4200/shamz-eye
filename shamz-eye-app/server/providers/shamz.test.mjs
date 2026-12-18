import test from 'node:test';
import assert from 'node:assert/strict';
import { shamzMarketsProxy } from './shamz.js';

// Live Kraken /0/public/Ticker payload, captured 2026-12-07 ~12:16 GMT
// (pair=XBTUSD,SOLUSD,XETHZUSD,XXRPZUSD,XDGUSD). Kept verbatim so the
// parse path is proven against the real response shape, including the
// X-prefixed result keys for BTC/ETH/XRP and the plain SOLUSD key.
const CAPTURED = {
  error: [],
  result: {
    SOLUSD: {
      a: ['61.86000', '173', '173.000'],
      b: ['61.85000', '384', '384.000'],
      c: ['61.86000', '3.89356227'],
      v: ['409970.40138257', '1058740.15576368'],
      p: ['61.85571', '61.61505'],
      t: [19064, 50160],
      l: ['60.30000', '60.11000'],
      h: ['62.94000', '62.96000'],
      o: '61.15000',
    },
    XDGUSD: {
      a: ['0.049746200', '21272', '21272.000'],
      b: ['0.049741400', '1891', '1891.000'],
      c: ['0.049680500', '22154.95738480'],
      v: ['47837763.17171083', '157736369.58982611'],
      p: ['0.049894669', '0.049117690'],
      t: [5237, 14685],
      l: ['0.048597900', '0.046984600'],
      h: ['0.050777800', '0.050777800'],
      o: '0.048997600',
    },
    XETHZUSD: {
      a: ['1475.29000', '1', '1.000'],
      b: ['1475.28000', '8', '8.000'],
      c: ['1475.47000', '0.20064547'],
      v: ['29951.20558165', '70742.90112768'],
      p: ['1479.50800', '1455.09128'],
      t: [24247, 56425],
      l: ['1411.60000', '1405.17000'],
      h: ['1516.96000', '1516.96000'],
      o: '1430.70000',
    },
    XXBTZUSD: {
      a: ['47469.70000', '1', '1.000'],
      b: ['47459.80000', '1', '1.000'],
      c: ['47474.80000', '0.01510344'],
      v: ['4512.77924374', '10807.52579536'],
      p: ['47664.25911', '46877.78919'],
      t: [84373, 186746],
      l: ['45846.10000', '45062.00000'],
      h: ['48736.60000', '48736.60000'],
      o: '46385.80000',
    },
    XXRPZUSD: {
      a: ['0.79715000', '8000', '8000.000'],
      b: ['0.79714000', '8697', '8697.000'],
      c: ['0.79696000', '2267.87611956'],
      v: ['30118617.08042694', '63431786.97848043'],
      p: ['0.79699021', '0.78531147'],
      t: [20455, 48992],
      l: ['0.76336000', '0.75136000'],
      h: ['0.81562000', '0.81562000'],
      o: '0.76920000',
    },
  },
};

function captureHandler() {
  let handler;
  shamzMarketsProxy().configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockRes() {
  return {
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function callHandler(handler, { method = 'GET', url = '/' } = {}) {
  const res = mockRes();
  await handler({ method, url }, res);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

function stubFetch(payload, { ok = true, status = 200 } = {}) {
  let calls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok,
      status,
      text: async () =>
        typeof payload === 'string' ? payload : JSON.stringify(payload),
    };
  };
  return {
    calls: () => calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

test('shamz-markets returns all five coins with price and 24h change', async (t) => {
  const fetchStub = stubFetch(CAPTURED);
  t.after(fetchStub.restore);
  const { status, body } = await callHandler(captureHandler());
  assert.equal(status, 200);
  assert.equal(body.stale, false);
  assert.equal(body.error, null);
  assert.equal(body.source, 'Kraken public ticker');
  assert.deepEqual(
    body.assets.map(({ symbol, pair, price, change24hPct }) => ({
      symbol,
      pair,
      price,
      change24hPct,
    })),
    [
      { symbol: 'BTC', pair: 'XBTUSD', price: 47474.8, change24hPct: 2.35 },
      { symbol: 'SOL', pair: 'SOLUSD', price: 61.86, change24hPct: 1.16 },
      { symbol: 'ETH', pair: 'XETHZUSD', price: 1475.47, change24hPct: 3.13 },
      { symbol: 'XRP', pair: 'XXRPZUSD', price: 0.79696, change24hPct: 3.61 },
      { symbol: 'DOGE', pair: 'XDGUSD', price: 0.0496805, change24hPct: 1.39 },
    ],
  );
  // Levels are untouched: still the recorded scan #447 calls.
  assert.equal(body.levels.asOfLabel, 'Scan #447, 2026-10-24 22:28 BST');
  assert.equal(body.levels.btc.floor, 80470);
  assert.equal(body.levels.sol.setup, 'SOL-S4 SHORT');
  assert.equal(body.levels.eth, undefined);
  assert.equal(body.levels.xrp, undefined);
  assert.equal(body.levels.doge, undefined);
});

test('shamz-markets serves the 60s cache without refetching', async (t) => {
  const fetchStub = stubFetch(CAPTURED);
  t.after(fetchStub.restore);
  const handler = captureHandler();
  await callHandler(handler);
  await callHandler(handler);
  assert.equal(fetchStub.calls(), 1);
});

test('shamz-markets reports unavailable when Kraken returns an error', async (t) => {
  const fetchStub = stubFetch({ error: ['EGeneral:Internal error'], result: {} });
  t.after(fetchStub.restore);
  const { status, body } = await callHandler(captureHandler());
  assert.equal(status, 200);
  assert.equal(body.stale, true);
  assert.equal(body.error, 'shamz_markets_unavailable');
  assert.deepEqual(body.assets, []);
});

test('shamz-markets reports unavailable when a coin pair is missing', async (t) => {
  const partial = structuredClone(CAPTURED);
  delete partial.result.XDGUSD;
  const fetchStub = stubFetch(partial);
  t.after(fetchStub.restore);
  const { body } = await callHandler(captureHandler());
  assert.equal(body.stale, true);
  assert.equal(body.error, 'shamz_markets_unavailable');
  assert.deepEqual(body.assets, []);
});

test('shamz-markets keeps the price when the open is missing, with null change', async (t) => {
  const noOpen = structuredClone(CAPTURED);
  delete noOpen.result.XETHZUSD.o;
  const fetchStub = stubFetch(noOpen);
  t.after(fetchStub.restore);
  const { body } = await callHandler(captureHandler());
  assert.equal(body.stale, false);
  const eth = body.assets.find((asset) => asset.symbol === 'ETH');
  assert.equal(eth.price, 1475.47);
  assert.equal(eth.open24h, null);
  assert.equal(eth.change24hPct, null);
});

test('shamz-markets rejects non-GET', async (t) => {
  const fetchStub = stubFetch(CAPTURED);
  t.after(fetchStub.restore);
  const { status, body } = await callHandler(captureHandler(), {
    method: 'POST',
  });
  assert.equal(status, 405);
  assert.equal(body.error, 'method_not_allowed');
  assert.equal(fetchStub.calls(), 0);
});
