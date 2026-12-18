import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MOBILE_LAYERS_HELD_BACK_EVENT,
  MOBILE_RESTORE_ALLOW_LIST,
  filterMobileRestoreLayerIds,
  getMobileHeldBackLayerIds,
  isCoarsePointerDevice,
  publishMobileHeldBackLayerIds,
  setMobileHeldBackLayerIds,
} from './mobileLayerRestore.js';

test('the mobile restore allow-list is exactly the light layers', () => {
  assert.deepEqual([...MOBILE_RESTORE_ALLOW_LIST], [
    'earthquakes',
    'satellites',
  ]);
});

test('the gate restores only the allow-list and holds the heavy layers back', () => {
  const { restored, heldBack } = filterMobileRestoreLayerIds([
    'satellites',
    'flights',
    'ais-live-vessels',
    'weather-radar',
    'weather-satellite',
    'cctv',
    'transit',
    'earthquakes',
  ]);
  assert.deepEqual(restored, ['satellites', 'earthquakes']);
  assert.deepEqual(heldBack, [
    'flights',
    'ais-live-vessels',
    'weather-radar',
    'weather-satellite',
    'cctv',
    'transit',
  ]);
});

test('the filter keeps input order and passes an empty set through', () => {
  assert.deepEqual(filterMobileRestoreLayerIds([]), {
    restored: [],
    heldBack: [],
  });
  assert.deepEqual(filterMobileRestoreLayerIds(null), {
    restored: [],
    heldBack: [],
  });
  const { restored, heldBack } = filterMobileRestoreLayerIds([
    'transit',
    'satellites',
  ]);
  assert.deepEqual(restored, ['satellites']);
  assert.deepEqual(heldBack, ['transit']);
});

test('the held-back store round-trips and hands out copies', () => {
  try {
    setMobileHeldBackLayerIds(['flights', 'cctv']);
    const read = getMobileHeldBackLayerIds();
    assert.deepEqual(read, ['flights', 'cctv']);
    read.push('transit');
    assert.deepEqual(getMobileHeldBackLayerIds(), ['flights', 'cctv']);
    setMobileHeldBackLayerIds([]);
    assert.deepEqual(getMobileHeldBackLayerIds(), []);
  } finally {
    setMobileHeldBackLayerIds([]);
  }
});

test('publishing held-back layers notifies a listening window', () => {
  const previousWindow = globalThis.window;
  const target = new EventTarget();
  const seen = [];
  target.addEventListener(MOBILE_LAYERS_HELD_BACK_EVENT, (event) => {
    seen.push(event.detail);
  });
  globalThis.window = target;
  try {
    const heldBack = publishMobileHeldBackLayerIds(['flights', 'cctv']);
    assert.deepEqual(heldBack, ['flights', 'cctv']);
    assert.deepEqual(getMobileHeldBackLayerIds(), ['flights', 'cctv']);
    assert.deepEqual(seen, [{ layerIds: ['flights', 'cctv'] }]);
    // Nothing held back publishes nothing.
    publishMobileHeldBackLayerIds([]);
    assert.equal(seen.length, 1);
    assert.deepEqual(getMobileHeldBackLayerIds(), []);
  } finally {
    setMobileHeldBackLayerIds([]);
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('publishing without a window still records the held-back set', () => {
  const previousWindow = globalThis.window;
  delete globalThis.window;
  try {
    assert.deepEqual(publishMobileHeldBackLayerIds(['flights']), ['flights']);
    assert.deepEqual(getMobileHeldBackLayerIds(), ['flights']);
  } finally {
    setMobileHeldBackLayerIds([]);
    if (previousWindow !== undefined) globalThis.window = previousWindow;
  }
});

test('coarse-pointer detection follows matchMedia and fails closed', () => {
  const previousMatchMedia = globalThis.matchMedia;
  try {
    globalThis.matchMedia = (query) => ({
      matches: query === '(pointer: coarse)',
      media: query,
    });
    assert.equal(isCoarsePointerDevice(), true);
    globalThis.matchMedia = () => ({ matches: false, media: '' });
    assert.equal(isCoarsePointerDevice(), false);
    delete globalThis.matchMedia;
    assert.equal(isCoarsePointerDevice(), false);
  } finally {
    if (previousMatchMedia === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = previousMatchMedia;
  }
});
