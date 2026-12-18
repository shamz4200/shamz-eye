import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FIRMS_WINDOW_MS, filterTrailing24h, parseFirmsCsv } from './firmsCsv.js';

const config = fs.readFileSync(new URL('../../server/providers/firms.js', import.meta.url), 'utf8');
const start = config.indexOf("  async function refreshUpstream(key, window = '24h', previous = null) {");
assert.notEqual(start, -1, 'FIRMS refresh function exists');
const end = config.indexOf('\n  }', start);
assert.notEqual(end, -1, 'FIRMS refresh function closes');
const refreshSource = config.slice(start, end + 4);
const SOURCES = ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT', 'VIIRS_SNPP_NRT', 'MODIS_NRT'];
const NOW = Date.UTC(2026, 8, 11, 12);
const recent = { acqDate: '2026-09-11', acqTime: '1100' };

// Exercise the production refresh without opening a server or using a MAP_KEY.
// Inject only its upstream, clock and filter dependencies; keep its aggregation
// and source-status code intact, including failures while consuming records.
function createRefresh(fetchSource, filter = filterTrailing24h) {
  return new Function('SOURCES', 'fetchSource', 'filterTrailing24h', 'FIRMS_WINDOW_MS', 'Date', 'console',
    `return (${refreshSource});`)(SOURCES, fetchSource, filter, FIRMS_WINDOW_MS, { now: () => NOW }, { warn() {} });
}

test('FIRMS retains large sources in order and filters expired rows', async () => {
  const header = 'latitude,longitude,acq_date,acq_time,confidence,frp\n';
  const large = parseFirmsCsv(header + '1,2,2026-09-11,1100,n,4\n'.repeat(200_000));
  const expired = { ...recent, acqDate: '2026-09-09' };
  const last = { ...recent, marker: 'last' };
  const calls = [];
  let active = 0;
  const refresh = createRefresh(async (key, source) => {
    assert.equal(active++, 0, 'sources must be fetched sequentially');
    calls.push(source);
    await Promise.resolve();
    active--;
    return source === SOURCES[0] ? [...large, expired] : source === SOURCES[1] ? [last] : [];
  });
  const result = await refresh('fixture');
  assert.deepEqual(calls, SOURCES);
  assert.equal(result.fires.length, 200_001);
  assert.equal(result.fires[0], large[0]);
  assert.equal(result.fires[199_999], large.at(-1));
  assert.equal(result.fires.at(-1), last);
  assert.deepEqual(result.sources, SOURCES.map((source, index) => ({
    source, count: [200_000, 1, 0, 0][index], ok: true,
  })));
});

test('FIRMS keeps successful sources when another upstream fails', async () => {
  const result = await createRefresh(async (key, source) => {
    if (source === SOURCES[1]) throw new Error('upstream unavailable');
    return [recent];
  })('fixture');
  assert.equal(result.fires.length, 3);
  assert.deepEqual(result.sources, SOURCES.map((source, index) => ({
    source, count: index === 1 ? 0 : 1, ok: index !== 1,
  })));
});

test('FIRMS reports one failure if consuming a source throws before append', async () => {
  const failing = [];
  const result = await createRefresh(async (key, source) => source === SOURCES[0] ? failing : [recent],
    (records, now) => {
      if (records !== failing) return filterTrailing24h(records, now);
      // Fault injection for aggregation; ordinary parsed CSV returns an array.
      return { length: 1, [Symbol.iterator]() { throw new Error('aggregation failed'); } };
    })('fixture');
  assert.equal(result.fires.length, 3);
  assert.deepEqual(result.sources, SOURCES.map((source, index) => ({
    source, count: index === 0 ? 0 : 1, ok: index !== 0,
  })));
});

test('FIRMS distinguishes all-source failure from successful empty sources', async () => {
  await assert.rejects(createRefresh(async () => { throw new Error('upstream unavailable'); })('fixture'),
    /all FIRMS sources failed/);
  const result = await createRefresh(async () => [])('fixture');
  assert.deepEqual(result.fires, []);
  assert.deepEqual(result.sources, SOURCES.map(source => ({ source, count: 0, ok: true })));
});

test('FIRMS 7-day refresh fetches days=5 (the API cap) and keeps 3-day-old detections', async () => {
  const threeDaysOld = { ...recent, acqDate: '2026-09-08' };
  const days = [];
  const result = await createRefresh(async (key, source, range) => {
    days.push(range);
    return [threeDaysOld, recent];
  })('fixture', '7d');
  assert.deepEqual(days, [5, 5, 5, 5]);
  assert.equal(result.fires.length, 8);
  assert.deepEqual(result.sources, SOURCES.map((source) => ({
    source, count: 2, ok: true,
  })));
  // The 24 h refresh drops the 3-day-old record with the same stub.
  const day = await createRefresh(async (key, source, range) => {
    assert.equal(range, 2);
    return [threeDaysOld, recent];
  })('fixture');
  assert.equal(day.fires.length, 4);
});

test('FIRMS 7-day refresh unions the fresh 5-day pull with the previous cache', async () => {
  // The FIRMS area API caps days at 5, so a 7-day view only reaches a true
  // 7 days by carrying detections forward from the previous cache entry.
  const sixDaysOld = { lat: 3, lon: 4, acqDate: '2026-09-05', acqTime: '1100', satellite: 'NOAA-20' };
  const eightDaysOld = { lat: 5, lon: 6, acqDate: '2026-09-03', acqTime: '1100', satellite: 'NOAA-20' };
  const previous = { at: NOW - 86_400_000, sources: [], fires: [sixDaysOld, eightDaysOld, recent] };
  const days = [];
  const result = await createRefresh(async (key, source, range) => {
    days.push(range);
    return [recent];
  })('fixture', '7d', previous);
  assert.deepEqual(days, [5, 5, 5, 5]);
  // 4 fresh `recent` detections (one per source) + the 6-day-old one carried
  // forward once; `recent` is NOT duplicated from the previous cache, and
  // the 8-day-old detection is clamped out of the trailing 7 days.
  assert.equal(result.fires.length, 5);
  assert.equal(result.fires.filter((f) => f.acqDate === '2026-09-05').length, 1);
  assert.equal(result.fires.filter((f) => f.acqDate === '2026-09-03').length, 0);
});

test('FIRMS 7-day refresh without a previous cache is just the 5-day pull', async () => {
  const result = await createRefresh(async () => [recent])('fixture', '7d', null);
  assert.equal(result.fires.length, 4);
});
