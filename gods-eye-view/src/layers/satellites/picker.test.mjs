import test from 'node:test';
import assert from 'node:assert/strict';
import { createSatellitesLayer, createSatelliteSource } from './index.js';
import { PICKER_GROUPS } from './policy.js';

const DEFAULT_GROUPS = [
  'stations',
  'visual',
  'gps-ops',
  'glonass',
  'galileo',
  'geo',
];

function pickerLayer() {
  const services = Object.fromEntries(
    [
      'picking',
      'focus',
      'readout',
      'overlays',
      'context',
      'render',
      'layerState',
    ].map((key) => [key, {}]),
  );
  services.layerState.isExplicitLayerStateOrigin = () => false;
  const source = createSatelliteSource({
    fetchImpl: (...args) => globalThis.fetch(...args),
  });
  return createSatellitesLayer({ source, services });
}

function pickerItems(layer) {
  const controls = layer.getRowControls();
  assert.ok(controls.list, 'the picker list renders while open');
  return controls.list.items;
}

test('the picker defaults to the six core groups and stays shut', () => {
  const layer = pickerLayer();
  assert.deepEqual(layer.getParams().groups, DEFAULT_GROUPS);
  assert.equal(layer.getParams().pickerOpen, false);

  const controls = layer.getRowControls();
  assert.deepEqual(
    controls.chips.map((chip) => chip.id),
    ['catalog', 'groups'],
    'DENSE stays first; GROUPS is the second chip',
  );
  assert.equal(controls.list, null, 'the row stays compact until opened');
});

test('opening the picker lists every CelesTrak group with toggle params', () => {
  const layer = pickerLayer();
  assert.equal(layer.setParams({ pickerOpen: true }), true);
  assert.equal(layer.getParams().pickerOpen, true);

  const items = pickerItems(layer);
  assert.equal(items.length, PICKER_GROUPS.length);
  assert.deepEqual(
    items.map((item) => item.id),
    PICKER_GROUPS.map((group) => `group-${group.tag}`),
    'one row per group, in picker order',
  );
  for (const [index, group] of PICKER_GROUPS.entries()) {
    assert.equal(items[index].lead, group.label);
  }
  const defaults = items.slice(0, DEFAULT_GROUPS.length);
  assert.ok(defaults.every((item) => item.active), 'the six defaults start picked');
  assert.ok(
    items.slice(DEFAULT_GROUPS.length).every((item) => !item.active),
    'nothing else is picked by default',
  );

  const weather = items.find((item) => item.id === 'group-weather');
  assert.equal(weather.lead, 'Weather');
  assert.equal(weather.text, 'Not loaded');
  assert.deepEqual(weather.params, {
    groups: [...DEFAULT_GROUPS, 'weather'],
  });
  const groupsChip = layer
    .getRowControls()
    .chips.find((chip) => chip.id === 'groups');
  assert.equal(groupsChip.active, true, 'the chip shows the picker is open');
  assert.deepEqual(groupsChip.params, { pickerOpen: false });
});

test('picking and unpicking applies through setParams; the last group cannot go', () => {
  const layer = pickerLayer();
  layer.setParams({ pickerOpen: true });

  const weather = pickerItems(layer).find(
    (item) => item.id === 'group-weather',
  );
  assert.equal(layer.setParams(weather.params), true);
  assert.deepEqual(layer.getParams().groups, [...DEFAULT_GROUPS, 'weather']);
  const picked = pickerItems(layer).find(
    (item) => item.id === 'group-weather',
  );
  assert.equal(picked.active, true);
  assert.deepEqual(picked.params, { groups: DEFAULT_GROUPS });

  assert.equal(layer.setParams(picked.params), true);
  assert.deepEqual(layer.getParams().groups, DEFAULT_GROUPS);

  // Down to one group: its row disables so the layer keeps something to load.
  assert.equal(layer.setParams({ groups: ['stations'] }), true);
  const last = pickerItems(layer).find(
    (item) => item.id === 'group-stations',
  );
  assert.equal(last.disabled, true);
  assert.equal(last.active, true);

  // Empty, unknown-only, and non-array selections are rejected outright.
  assert.equal(layer.setParams({ groups: [] }), false);
  assert.equal(layer.setParams({ groups: ['no-such-group'] }), false);
  assert.equal(layer.setParams({ groups: 'weather' }), false);
  assert.deepEqual(layer.getParams().groups, ['stations']);
});

test('unknown tags are dropped and the order is normalised to picker order', () => {
  const layer = pickerLayer();
  assert.equal(
    layer.setParams({ groups: ['weather', 'nope', 'stations'] }),
    true,
  );
  assert.deepEqual(layer.getParams().groups, ['stations', 'weather']);
});

test('picker rows show per-group counts after a rebuild', async (t) => {
  const originalFetch = globalThis.fetch;
  const log = console.log;
  const warn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  const layer = pickerLayer();
  try {
    layer._setDenseCatalogStateForTest({});
    const tle = [
      'ISS (ZARYA)',
      '1 25544U 98067A   24001.50000000  .00016717  00000-0  30370-3 0  9993',
      '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.50377579432323',
    ].join('\n');
    globalThis.fetch = async (url) => ({
      ok: true,
      status: 200,
      text: async () =>
        String(url).endsWith('/stations') ? tle : '',
    });
    await layer.update({ scene: { primitives: { remove() {} } } });
    layer.setParams({ pickerOpen: true });
    const items = pickerItems(layer);
    const stations = items.find((item) => item.id === 'group-stations');
    assert.equal(stations.text, '1 satellite');
    const weather = items.find((item) => item.id === 'group-weather');
    assert.equal(weather.text, 'Not loaded');
  } finally {
    console.log = log;
    console.warn = warn;
    globalThis.fetch = originalFetch;
    layer._clearDenseCatalogStateForTest();
  }
});
