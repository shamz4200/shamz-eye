import { test } from 'node:test';
import assert from 'node:assert/strict';

import { setLocale } from '../../i18n/index.js';
import { createControls } from './controls.js';

function controls(state = {}) {
  const layerState = {
    records: [],
    enabled: true,
    typeFilter: 'all',
    _rowControlsListener: null,
    ...state,
  };
  let renders = 0;
  let notifications = 0;
  const methods = createControls({
    state: layerState,
    services: {},
    parts: {
      rendering: {
        renderRecords() {
          renders += 1;
        },
      },
    },
    source: {},
  }).methods;
  layerState._rowControlsListener = () => {
    notifications += 1;
  };
  return {
    methods,
    layerState,
    renders: () => renders,
    notifications: () => notifications,
  };
}

test('type filter chips: all five, All active by default', () => {
  setLocale('en');
  const { methods } = controls();
  assert.deepEqual(methods.getParams(), { typeFilter: 'all' });
  const chips = methods.getRowControls().chips;
  assert.deepEqual(
    chips.map((chip) => chip.id),
    ['type-all', 'type-airbase', 'type-naval', 'type-army', 'type-other'],
  );
  assert.deepEqual(
    chips.map((chip) => chip.label),
    ['All', 'AIRFIELD', 'NAVAL BASE', 'BARRACKS', 'Other'],
  );
  assert.deepEqual(
    chips.map((chip) => chip.active),
    [true, false, false, false, false],
  );
});

test('setParams accepts a known filter, repaints and notifies; rejects unknown', () => {
  setLocale('en');
  const api = controls();
  assert.equal(api.methods.setParams({ typeFilter: 'naval' }), true);
  assert.deepEqual(api.methods.getParams(), { typeFilter: 'naval' });
  assert.equal(api.renders(), 1);
  assert.equal(api.notifications(), 1);
  assert.equal(
    api.methods.getRowControls().chips.find((c) => c.id === 'type-naval')
      .active,
    true,
  );
  assert.equal(api.methods.setParams({ typeFilter: 'bogus' }), false);
  assert.deepEqual(api.methods.getParams(), { typeFilter: 'naval' });
  assert.equal(api.renders(), 1);
});

test('setting the same filter twice does not repaint', () => {
  const api = controls({ typeFilter: 'army' });
  assert.equal(api.methods.setParams({ typeFilter: 'army' }), true);
  assert.equal(api.renders(), 0);
  assert.equal(api.notifications(), 0);
});
