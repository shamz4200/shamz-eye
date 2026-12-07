import test from 'node:test';
import assert from 'node:assert/strict';
import { createLazyLayer } from './lazyLayer.js';
import { createApplicationCatalog } from './constructCatalog.js';
import { createStandaloneLayerSources } from '../standalone/layerSources.js';
import { createSurfaceServices } from './surfaceServices.js';
import { fakeStreetLevelProvider } from '../testSupport/streetLevelFakes.mjs';

function stubLayer(overrides = {}) {
  const calls = [];
  return {
    layer: {
      id: 'test-layer',
      name: 'Test Layer',
      icon: 'T',
      source: 'Test Source',
      showInTogglePanel: true,
      requiresKeyId: null,
      enable: async (...args) => {
        calls.push(['enable', ...args]);
        return true;
      },
      disable: async (...args) => {
        calls.push(['disable', ...args]);
        return true;
      },
      update: async (...args) => {
        calls.push(['update', ...args]);
        return true;
      },
      setParams: (params) => {
        calls.push(['setParams', params]);
        return true;
      },
      getParams: () => ({ mode: 'stub' }),
      getStats: () => ({ count: 3, lastUpdate: 'now' }),
      getAllPositions: () => [{ id: 'p1' }],
      getUIState: () => ({ enabled: true }),
      getRowControls: () => ({ info: 'stub controls' }),
      getDiagnostics: () => ({ clock: { target: 'stub' } }),
      subscribe: (listener) => {
        calls.push(['subscribe', listener]);
        return () => calls.push(['unsubscribe', listener]);
      },
      setRowControlsListener: (listener) => {
        calls.push(['setRowControlsListener', listener]);
      },
      attachDataManager: (manager) => {
        calls.push(['attachDataManager', manager]);
      },
      attachMapStackController: (controller) => {
        calls.push(['attachMapStackController', controller]);
      },
      setLifecyclePresentation: (presentation) => {
        calls.push(['setLifecyclePresentation', presentation]);
      },
      destroy: async () => {
        calls.push(['destroy']);
        return true;
      },
      ...overrides,
    },
    calls,
  };
}

test('lazy shell answers presentation fields without loading', async () => {
  let loads = 0;
  const { layer } = stubLayer();
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  assert.equal(shell.id, 'test-layer');
  assert.equal(shell.name, 'Test Layer');
  assert.equal(shell.icon, 'T');
  assert.equal(shell.source, 'Test Source');
  assert.equal(shell.showInTogglePanel, true);
  assert.equal(shell.requiresKeyId, null);
  assert.equal(shell.isLoaded, false);
  assert.equal(shell.getRowControls, undefined);
  assert.equal(shell.getDiagnostics, undefined);
  assert.equal(shell.getParams(), null);
  assert.deepEqual(shell.getStats(), { count: 0, lastUpdate: null });
  assert.deepEqual(shell.getAllPositions(10), []);
  assert.equal(shell.getUIState(), null);
  assert.equal(loads, 0);
  assert.equal(await shell, shell, 'the shell is never thenable');
  assert.equal(loads, 0);
});

test('lazy shell loads once and forwards lifecycle calls', async () => {
  let loads = 0;
  const { layer, calls } = stubLayer();
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  const manager = { id: 'manager' };
  shell.attachDataManager(manager);
  shell.attachMapStackController({ id: 'stack' });
  shell.setParams({ mode: 'queued' }, { origin: 'test' });
  assert.equal(loads, 1, 'setParams starts the load in the background');
  assert.equal(await shell.enable('viewer'), true);
  assert.equal(loads, 1, 'the chunk loads once');
  assert.equal(shell.isLoaded, true);
  assert.deepEqual(
    calls.map(([name]) => name),
    ['attachDataManager', 'attachMapStackController', 'setParams', 'enable'],
    'captured attaches and queued params replay before the first enable',
  );
  assert.equal(shell.getParams().mode, 'stub');
  assert.equal(shell.getStats().count, 3);
  assert.equal(shell.getRowControls().info, 'stub controls');
  assert.equal(shell.getDiagnostics().clock.target, 'stub');
  assert.equal(shell.getUIState().enabled, true);
  assert.equal(await shell.disable('viewer'), true);
  assert.equal(await shell.destroy(), true);
  assert.equal(calls.filter(([name]) => name === 'destroy').length, 1);
});

test('lazy shell never loads a chunk just to destroy it', async () => {
  let loads = 0;
  const { layer } = stubLayer();
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  assert.equal(await shell.destroy(), true);
  assert.equal(loads, 0);
});

test('lazy shell replays attachSceneController on materialization', async () => {
  let loads = 0;
  const { layer, calls } = stubLayer({
    attachSceneController: (controller) => {
      calls.push(['attachSceneController', controller]);
    },
  });
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  const controller = { id: 'scene-director' };
  shell.attachSceneController(controller);
  assert.equal(loads, 0, 'capturing the controller must not load the chunk');
  await shell.ensureLoaded();
  assert.deepEqual(
    calls.filter(([name]) => name === 'attachSceneController'),
    [['attachSceneController', controller]],
    'the startup attach replays onto the real layer',
  );
});

test('lazy shell endTuning is a no-op before load and forwards after', async () => {
  let loads = 0;
  const { layer, calls } = stubLayer({
    endTuning: () => {
      calls.push(['endTuning']);
    },
  });
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  assert.equal(shell.endTuning(), undefined);
  assert.equal(loads, 0, 'teardown of an unloaded layer must not load it');
  await shell.ensureLoaded();
  shell.endTuning();
  assert.equal(
    calls.filter(([name]) => name === 'endTuning').length,
    1,
    'once loaded the real endTuning runs',
  );
});

test('lazy shell init awaits the load and forwards the result', async () => {
  let loads = 0;
  const { layer, calls } = stubLayer({
    init: async (...args) => {
      calls.push(['init', ...args]);
      return true;
    },
  });
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  assert.equal(await shell.init('viewer', { signal: null }), true);
  assert.equal(loads, 1);
  assert.deepEqual(calls[0], ['init', 'viewer', { signal: null }]);
});

test('lazy shell default unknown method forwards in the background', async () => {
  let loads = 0;
  const { layer, calls } = stubLayer({
    customFireAndForget: (...args) => {
      calls.push(['customFireAndForget', ...args]);
    },
  });
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  assert.equal(typeof shell.customFireAndForget, 'function');
  assert.equal(shell.customFireAndForget('a', 1), undefined);
  assert.equal(loads, 1, 'the call starts the load in the background');
  // A method the real layer never defines is swallowed, not thrown.
  assert.equal(shell.neverDefinedMethod(), undefined);
  await shell.ensureLoaded();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    calls.filter(([name]) => name === 'customFireAndForget'),
    [['customFireAndForget', 'a', 1]],
    'the call forwards once the chunk lands',
  );
  assert.equal(shell.isLoaded, true);
});

test('lazy shell denylist stays undefined before load', async () => {
  let loads = 0;
  const { layer } = stubLayer({
    findByQuery: () => ({ id: 'found' }),
    setSceneMediaPlayback: () => {},
    getSceneShotMediaHold: () => ({ maxWaitMs: 0 }),
    resolveTrackingRestoreTarget: async () => ({ status: 'found' }),
    getSelectedInfo: () => ({}),
    getTrackedInfo: () => ({}),
    getSourceAvailability: () => ({}),
  });
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      loads += 1;
      return layer;
    },
  );
  for (const key of [
    'getRowControls',
    'getDiagnostics',
    'ui',
    'testing',
    'providerIds',
    'orbitFrameModelMatrix',
    'mapAnalystRecord',
    'resolveTrackingRestoreTarget',
    'findByQuery',
    'setSceneMediaPlayback',
    'getSceneShotMediaHold',
    'getSelectedInfo',
    'getTrackedInfo',
    'getSourceAvailability',
    'getContextSnapshot',
    'focusTarget',
    'receiver',
    'feeds',
  ]) {
    assert.equal(shell[key], undefined, `${key} stays absent pre-load`);
    assert.equal(
      typeof shell[key],
      'undefined',
      `${key} must not flip a typeof guard pre-load`,
    );
  }
  assert.equal(loads, 0, 'probing the denylist must not load the chunk');
  await shell.ensureLoaded();
  assert.equal(typeof shell.findByQuery, 'function');
  assert.deepEqual(shell.findByQuery('x'), { id: 'found' });
  assert.equal(typeof shell.setSceneMediaPlayback, 'function');
});

test('lazy shell answers hoisted receiver/feeds sessions before load', async () => {
  const receiver = {
    getState: () => ({ connected: false, mode: 'fm' }),
    subscribe: () => () => {},
    connect: async () => true,
  };
  const feeds = {
    getState: () => ({ configured: null }),
    subscribe: () => () => {},
    probe: async () => {},
  };
  const { layer } = stubLayer({ receiver, feeds });
  const shell = createLazyLayer(
    {
      id: 'test-layer',
      name: 'Test Layer',
      icon: 'T',
      source: 'Test Source',
      receiver,
      feeds,
    },
    async () => layer,
  );
  // The Radio panel card drives the receiver at startup, before the layer
  // loads: the shell must answer the real session objects, not a lazy
  // function (which would be truthy and crash on `receiver.getState`).
  assert.equal(shell.receiver, receiver);
  assert.equal(shell.feeds, feeds);
  assert.deepEqual(shell.receiver.getState(), {
    connected: false,
    mode: 'fm',
  });
  await shell.ensureLoaded();
  assert.equal(
    shell.receiver,
    receiver,
    'the layer factory receives the same instances, so identity holds',
  );
  assert.equal(shell.feeds, feeds);
});

test('lazy shell getSnapshot answers the recent-imagery initial snapshot before load', async (t) => {
  const { catalog, lifetime } = fixtureCatalog();
  t.after(() => lifetime.abort());
  const shell = catalog.get('recent-imagery');
  assert.equal(shell.isLoaded, false);
  const before = shell.getSnapshot();
  assert.equal(before.mode, 'image');
  assert.deepEqual(before.candidates, []);
  assert.equal(before.split, 0.5);
  await shell.ensureLoaded();
  assert.deepEqual(
    shell.getSnapshot(),
    before,
    'the pre-load default matches the real initial snapshot',
  );
  // Any other layer has no snapshot to answer.
  assert.equal(catalog.get('flights').getSnapshot(), undefined);
});

test('lazy shell getSourceAvailability answers Street Level before load, without loading', async (t) => {
  const { catalog, lifetime } = fixtureCatalog();
  t.after(() => lifetime.abort());
  const shell = catalog.get('street-level');
  assert.equal(shell.isLoaded, false);
  assert.deepEqual(shell.getSourceAvailability(), {
    available: true,
    source: 'street-level',
    reason: null,
  });
  assert.equal(shell.isLoaded, false, 'answering must not load the chunk');
  await shell.ensureLoaded();
  assert.deepEqual(
    shell.getSourceAvailability(),
    {
      available: true,
      source: 'street-level',
      reason: null,
    },
    'the pre-load answer matches the real layer',
  );
  // Any other layer keeps the absent answer pre-load.
  const { catalog: otherCatalog, lifetime: otherLifetime } = fixtureCatalog();
  t.after(() => otherLifetime.abort());
  assert.equal(otherCatalog.get('flights').getSourceAvailability, undefined);
});

test('lazy shell getSourceAvailability reports an unconfigured Street Level unavailable before load', async (t) => {
  const { catalog, lifetime } = fixtureCatalog({ sources: {} });
  t.after(() => lifetime.abort());
  const shell = catalog.get('street-level');
  assert.equal(shell.isLoaded, false);
  assert.deepEqual(shell.getSourceAvailability(), {
    available: false,
    source: 'street-level',
    reason: 'No street-level imagery providers configured',
  });
  assert.equal(shell.isLoaded, false, 'answering must not load the chunk');
  await shell.ensureLoaded();
  assert.deepEqual(
    shell.getSourceAvailability(),
    {
      available: false,
      source: 'street-level',
      reason: 'No street-level imagery providers configured',
    },
    'the pre-load answer matches the real layer',
  );
});

test('lazy shell replays subscriptions and row-controls listeners', async () => {
  const { layer, calls } = stubLayer();
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => layer,
  );
  const listener = () => {};
  const rowListenerCalls = [];
  const rowListener = () => rowListenerCalls.push('fired');
  shell.subscribe(listener);
  shell.setRowControlsListener(rowListener);
  assert.equal(
    calls.filter(([name]) => name === 'subscribe').length,
    0,
    'no subscription before load',
  );
  await shell.ensureLoaded();
  assert.equal(
    calls.filter(([name]) => name === 'subscribe').length,
    1,
    'the subscription replays onto the real layer',
  );
  assert.deepEqual(rowListenerCalls, ['fired'], 'row controls settle once');
});

test('lazy shell retries a failed load on next use', async () => {
  let attempts = 0;
  const { layer } = stubLayer();
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk failed');
      return layer;
    },
  );
  await assert.rejects(shell.ensureLoaded(), /chunk failed/);
  assert.equal(shell.isLoaded, false);
  assert.match(String(shell.loadError), /chunk failed/);
  await shell.ensureLoaded();
  assert.equal(shell.isLoaded, true);
  assert.equal(attempts, 2);
});

test('lazy shell rejects a layer whose id does not match the descriptor', async () => {
  const shell = createLazyLayer(
    { id: 'test-layer', name: 'Test Layer', icon: 'T', source: 'Test Source' },
    async () => ({ id: 'other-layer' }),
  );
  await assert.rejects(shell.ensureLoaded(), /mismatched layer/);
});

function fixtureCatalog(options = {}) {
  const lifetime = new AbortController();
  const surface = createSurfaceServices({
    terrainSource: { getHeights: async () => [] },
    signal: lifetime.signal,
    eventTarget: null,
  });
  const catalog = createApplicationCatalog({
    sources: createStandaloneLayerSources(),
    signal: lifetime.signal,
    surface,
    ...options,
  });
  return { catalog, lifetime };
}

function shellFields(layer) {
  return {
    id: layer.id,
    name: layer.name,
    icon: layer.icon,
    source: layer.source,
    // Most real layers leave this undefined; the panel reads `!== false`,
    // so the effective value is what the shell must match.
    showInTogglePanel: layer.showInTogglePanel !== false,
    requiresKeyId: layer.requiresKeyId ?? null,
    ...(layer.providerIds ? { providerIds: [...layer.providerIds] } : {}),
  };
}

test('S1 drift guard: shell fields match the real layer for all 47 layers', async (t) => {
  const { catalog, lifetime } = fixtureCatalog();
  t.after(() => lifetime.abort());
  assert.equal(catalog.layers.length, 47);
  for (const layer of catalog.layers)
    assert.equal(layer.isLoaded, false, `${layer.id} loads nothing at build`);
  // S1: the local ADS-B receiver/feeds sessions are created at catalog
  // build and shared with the Radio panel card, so they must exist before
  // the chunk loads — and be the same instances the layer receives.
  const localAdsbPre = catalog.get('local-adsb');
  const receiverPre = localAdsbPre.receiver;
  const feedsPre = localAdsbPre.feeds;
  assert.equal(typeof receiverPre?.getState, 'function');
  assert.equal(receiverPre.getState().connected, false);
  assert.equal(typeof feedsPre?.getState, 'function');
  const before = catalog.layers.map(shellFields);
  for (const layer of catalog.layers) await layer.ensureLoaded();
  const after = catalog.layers.map(shellFields);
  assert.deepEqual(
    after,
    before,
    'every shell field matches the materialized layer',
  );
  for (const layer of catalog.layers)
    assert.equal(layer.isLoaded, true, `${layer.id} materialized`);
  assert.deepEqual(catalog.get('street-level').providerIds, [
    'mapillary',
    'google',
    'kartaview',
    'panoramax',
  ]);
  assert.equal(
    catalog.get('local-adsb').receiver,
    receiverPre,
    'the layer factory receives the hoisted receiver instance',
  );
  assert.equal(catalog.get('local-adsb').feeds, feedsPre);
});

test('S1 drift guard: street-level shell follows supplied providers', async (t) => {
  const provider = fakeStreetLevelProvider({
    id: 'example',
    pickPrefix: 'example:',
  });
  const { catalog, lifetime } = fixtureCatalog({
    streetLevelProviders: [provider],
  });
  t.after(() => lifetime.abort());
  const street = catalog.get('street-level');
  assert.equal(street.isLoaded, false);
  assert.deepEqual(street.providerIds, ['example']);
  assert.equal(street.source, 'Mapillary');
  assert.equal(street.requiresKeyId, null);
  await street.ensureLoaded();
  assert.deepEqual(street.providerIds, ['example']);
  assert.equal(street.source, 'Mapillary');
  assert.equal(street.requiresKeyId, null);
  assert.equal(provider.calls.activate, 0, 'loading must not acquire');
});
