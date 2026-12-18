import assert from 'node:assert/strict';
import test from 'node:test';
import { createAirQualityLayer } from './index.js';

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
  const layer = createAirQualityLayer({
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

const reading = (id, value) => ({
  id: `eccc:${id}`,
  provider: 'eccc',
  scale: 'AQHI',
  value,
  band: 'low',
  stationId: id,
  name: id,
  zone: 'ont',
  lat: 43.65,
  lon: -79.38,
  observedMs: 1_700_000_000_000,
  color: '#4cc9f0',
  label: String(value),
  risk: 'Low health risk',
  note: null,
});

// Fix 4 (2026-12-06 sweep): update() returned false when the direct ECCC
// fetch failed, so the lifecycle rejected the enable (LifecycleRejectedError)
// and the toggle rolled back to OFF. Alive means enabled — a failed fetch
// now returns true with the error in stats, so the layer stays on and the
// readout card reports the failure instead of the toggle rolling back.
test('a failed ECCC fetch keeps the layer enabled with the error in stats', async () => {
  const { layer } = harness({
    getSnapshot: async () => {
      throw new Error('Failed to fetch');
    },
  });
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().count, 0);
  assert.equal(layer.getStats().error, 'Failed to fetch');
  assert.equal(layer.getStats().lastUpdate, null);
  layer.destroy();
});

test('a fetch failure after a good snapshot keeps prior readings and stays enabled', async () => {
  let fail = false;
  const { layer, events } = harness({
    getSnapshot: async () => {
      if (fail) throw new Error('Air quality request failed');
      return [reading('A', 2)];
    },
  });
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getStats().error, null);
  const published = events.length;
  fail = true;
  assert.equal(await layer.update(), true);
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getStats().error, 'Air quality request failed');
  assert.equal(
    events.length,
    published,
    'a failed refresh must not republish the overlay',
  );
  layer.destroy();
});
