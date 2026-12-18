import assert from 'node:assert/strict';
import test from 'node:test';
import { createEarthquakesLayer } from './index.js';

function harness(source) {
  const sources = [];
  const events = [];
  const viewer = {
    dataSources: {
      add(value) {
        sources.push(value);
      },
      remove(value) {
        sources.splice(sources.indexOf(value), 1);
      },
    },
  };
  const layer = createEarthquakesLayer({
    source,
    overlayHost: {
      setEntries(...args) {
        events.push(args);
      },
      setVisible() {},
      clearSource() {},
    },
  });
  layer.init(viewer);
  layer.enable(viewer);
  return { layer, viewer, sources, events };
}

const row = {
  stableId: 'event-a',
  usgsId: 'event-a',
  lon: 30,
  lat: 20,
  depthKm: 3,
  mag: 4,
  place: 'Fixture',
  time: 1000,
};

// Fix 4 (2026-12-06 sweep): update() returned false when the direct USGS
// fetch failed, so the lifecycle rejected the enable (LifecycleRejectedError)
// and the toggle rolled back to OFF. Alive means enabled — a failed fetch
// now returns true with the error in stats, so the layer stays on and the
// row reports the failure instead of the toggle rolling back.
test('a failed USGS fetch keeps the layer enabled with the error in stats', async () => {
  const { layer } = harness({
    getSnapshot: async () => {
      throw new Error('USGS HTTP 502');
    },
  });
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().count, 0);
  assert.equal(layer.getStats().error, 'USGS HTTP 502');
  assert.equal(layer.getStats().lastUpdate, null);
  layer.destroy();
});

test('a fetch failure after a good snapshot keeps prior data and stays enabled', async () => {
  let fail = false;
  const { layer, events } = harness({
    getSnapshot: async () => {
      if (fail) throw new Error('Failed to fetch');
      return [row];
    },
  });
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getStats().error, null);
  const published = events.length;
  fail = true;
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getStats().error, 'Failed to fetch');
  assert.equal(
    events.length,
    published,
    'a failed refresh must not republish the overlay',
  );
  layer.destroy();
});

test('panel defaults are USGS, 24h, M2.5+ and the chips show them', () => {
  const { layer } = harness({ getSnapshot: async () => [row] });
  assert.deepEqual(layer.getParams(), {
    window: '24h',
    minMag: 2.5,
    source: 'usgs',
  });
  const chips = layer.getRowControls().chips;
  assert.equal(chips.length, 6);
  const active = chips.filter((chip) => chip.active).map((chip) => chip.id);
  assert.deepEqual(active, ['window-24h', 'mag-2-5', 'feed-usgs']);
  layer.destroy();
});

test('setParams validates window, floor and feed and refetches on change', async () => {
  const seen = [];
  const { layer } = harness({
    getSnapshot: async (options) => {
      seen.push({ ...options, signal: undefined });
      return [row];
    },
  });
  assert.equal(layer.setParams({ window: '7d' }), false);
  assert.equal(layer.setParams({ minMag: 3.0 }), false);
  assert.equal(layer.setParams({ source: 'geofon' }), false);
  assert.deepEqual(layer.getParams(), {
    window: '24h',
    minMag: 2.5,
    source: 'usgs',
  });

  assert.equal(layer.setParams({ window: '30d' }), true);
  assert.equal(layer.setParams({ minMag: 1.0 }), true);
  assert.equal(layer.setParams({ source: 'emsc' }), true);
  assert.deepEqual(layer.getParams(), {
    window: '30d',
    minMag: 1.0,
    source: 'emsc',
  });
  // Each accepted change refetches at once; the last call carries all three.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(seen.length >= 1, 'a param change refetches');
  assert.deepEqual(seen.at(-1), {
    window: '30d',
    minMag: 1.0,
    source: 'emsc',
    signal: undefined,
  });
  const chips = layer.getRowControls().chips;
  assert.deepEqual(
    chips.filter((chip) => chip.active).map((chip) => chip.id),
    ['window-30d', 'mag-1-0', 'feed-emsc'],
  );
  layer.destroy();
});

test('a param change while disabled does not fetch until the next update', async () => {
  let calls = 0;
  const { layer, viewer } = harness({
    getSnapshot: async () => {
      calls += 1;
      return [row];
    },
  });
  layer.disable(viewer);
  assert.equal(layer.setParams({ window: '30d' }), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 0);
  layer.destroy();
});

test('tsunami-flagged quakes get a wave badge and a tsunami count in stats', async () => {
  const tsunamiRow = {
    ...row,
    stableId: 'event-tsunami',
    usgsId: 'event-tsunami',
    source: 'usgs',
    mag: 5.7,
    tsunami: true,
  };
  const plainRow = { ...row, source: 'usgs', tsunami: false };
  const { layer, events } = harness({
    getSnapshot: async () => [tsunamiRow, plainRow],
  });
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().count, 2);
  assert.equal(layer.getStats().tsunamiCount, 1);
  assert.equal(layer.getStats().source, 'USGS');
  assert.equal(layer.getStats().window, '24h');
  assert.equal(layer.getStats().minMag, 2.5);
  const publication = events.at(-1);
  const titles = publication[1].map(({ title }) => title);
  assert.ok(titles.includes('M5.7 🌊'), 'tsunami quake is badged');
  assert.ok(titles.includes('M4.0'), 'plain quake keeps a bare title');
  layer.destroy();
});

test('EMSC feed reports EMSC in stats and keeps its ids in analyst records', async () => {
  const emscRow = {
    stableId: '20261209_0000157',
    usgsId: null,
    source: 'emsc',
    lon: -71.4,
    lat: -19.89,
    depthKm: 24.8,
    mag: 2.8,
    place: 'OFF COAST OF TARAPACA, CHILE',
    time: 1796818545000,
    tsunami: false,
  };
  const { layer, viewer, sources } = harness({
    getSnapshot: async () => [emscRow],
  });
  layer.setParams({ source: 'emsc' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().source, 'EMSC');
  assert.equal(layer.getStats().count, 1);
  const records = layer.getAnalystRecords();
  assert.equal(records.length, 1);
  assert.equal(records[0].id, '20261209_0000157');
  assert.equal(records[0].source, 'emsc');
  assert.equal(records[0].tsunami, false);
  assert.equal(records[0].place, 'OFF COAST OF TARAPACA, CHILE');
  assert.equal(sources.length, 1);
  layer.destroy();
});
