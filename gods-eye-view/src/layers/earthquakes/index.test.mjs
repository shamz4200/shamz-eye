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
