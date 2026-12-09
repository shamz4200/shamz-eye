import test from 'node:test';
import assert from 'node:assert/strict';
import { createControls } from './controls.js';
import { createFirmsState } from './state.js';
import { createFirmsHeatmapLayer } from '../../data/firmsHeatmap.js';

function harness() {
  const layerState = createFirmsState({ services: {}, config: {} });
  let loads = 0;
  let notified = 0;
  const { methods } = createControls({
    layerState,
    services: {},
    components: {
      ingestion: {
        loadHeatmap: async () => {
          loads++;
        },
      },
    },
    config: {},
    feed: {},
  });
  methods.setRowControlsListener(() => {
    notified++;
  });
  return {
    methods,
    layerState,
    loads: () => loads,
    notified: () => notified,
  };
}

test('panel defaults are 24h and the chips show it', () => {
  const { methods } = harness();
  assert.deepEqual(methods.getParams(), { window: '24h' });
  const chips = methods.getRowControls().chips;
  assert.equal(chips.length, 2);
  assert.deepEqual(
    chips.map((chip) => chip.id),
    ['window-24h', 'window-7d'],
  );
  assert.deepEqual(
    chips.filter((chip) => chip.active).map((chip) => chip.id),
    ['window-24h'],
  );
  assert.equal(chips[0].label, '24H');
  assert.equal(chips[1].label, '7D');
});

test('setParams validates the window and refetches on change while enabled', async () => {
  const { methods, layerState, loads, notified } = harness();
  assert.equal(methods.setParams({ window: '30d' }), false);
  assert.deepEqual(methods.getParams(), { window: '24h' });
  assert.equal(loads(), 0);
  // A change while disabled still records the window but does not fetch:
  // there is no data source to reload into yet.
  assert.equal(methods.setParams({ window: '7d' }), true);
  assert.deepEqual(methods.getParams(), { window: '7d' });
  assert.equal(loads(), 0);
  assert.equal(notified(), 1);
  assert.deepEqual(
    methods
      .getRowControls()
      .chips.filter((chip) => chip.active)
      .map((chip) => chip.id),
    ['window-7d'],
  );
  // The same value twice is a no-op: no repaint, no refetch.
  assert.equal(methods.setParams({ window: '7d' }), true);
  assert.equal(notified(), 1);
  assert.equal(loads(), 0);
  // Enabled: the change refetches at once through the ingestion path.
  layerState._enabled = true;
  assert.equal(methods.setParams({ window: '24h' }), true);
  assert.equal(loads(), 1);
  assert.equal(notified(), 2);
});

test('the row-controls listener detaches on null', () => {
  const { methods, notified } = harness();
  methods.setRowControlsListener(null);
  assert.equal(methods.setParams({ window: '7d' }), true);
  assert.equal(notified(), 0);
});

test('the assembled layer exposes the window controls and stats', async () => {
  const layer = createFirmsHeatmapLayer({
    id: 'firms',
    name: 'FIRMS',
    feed: {
      getSnapshot: async () => ({ fires: [] }),
    },
  });
  assert.equal(typeof layer.setParams, 'function');
  assert.equal(typeof layer.getParams, 'function');
  assert.equal(typeof layer.getRowControls, 'function');
  assert.equal(typeof layer.setRowControlsListener, 'function');
  assert.deepEqual(layer.getParams(), { window: '24h' });
  assert.equal(layer.setParams({ window: '7d' }), true);
  assert.deepEqual(layer.getParams(), { window: '7d' });
  assert.equal(layer.getStats().window, '7d');
});
