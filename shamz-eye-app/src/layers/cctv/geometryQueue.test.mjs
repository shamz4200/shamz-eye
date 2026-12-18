// src/layers/cctv/geometryQueue.test.mjs
// Slow-enable fix (2026-12-09): the enable-time geometry drain runs in two
// phases — a capped initial phase (active camera first, then nearest to the
// viewer) that settles the layer to ON, then a background stream for the
// remainder at the same staggered pacing. The full catalog still drains to
// _geoLoadTotal, every record is visited exactly once, and stopping the queue
// ends both phases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeometryQueue } from './geometryQueue.js';
import { GEO_INITIAL_LOAD_CAP } from './policy.js';

function makeRecord(id, lat, lon) {
  return { camera: { id, lat, lon }, groundResolved: {} };
}

function makeQueue({ recordCount }) {
  const records = [];
  for (let i = 0; i < recordCount; i++) {
    records.push(makeRecord(`cam-${i}`, 30 + i * 0.001, -97.7 + i * 0.001));
  }
  const state = {
    _viewer: { camera: { positionCartographic: null }, trackedEntity: null },
    _enabled: true,
    _records: records,
    _recordById: new Map(records.map((record) => [record.camera.id, record])),
    _activeCameraId: records[0]?.camera.id ?? null,
    _geoQueue: [],
    _geoQueueTimer: 0,
    _geoLoading: false,
    _geoLoadTotal: 0,
    _geoLoadDone: 0,
    _geoStreaming: false,
    _geoRemainder: [],
    _geoProgressNotifier: null,
    _tilesReadyReenqueued: false,
  };
  const visited = [];
  const notified = [];
  let styleRefreshes = 0;
  let cardRefreshes = 0;
  const parts = {
    selection: {
      getActiveRecord: () => records[0] ?? null,
    },
    model: {
      haversineKm: (lat1, lon1, lat2, lon2) =>
        Math.abs(lat2 - lat1) * 111 + Math.abs(lon2 - lon1) * 111,
    },
    geometry: {
      updateRecordGeometry: (record) => visited.push(record.camera.id),
    },
    rendering: {
      refreshCoverageStyles: () => {
        styleRefreshes += 1;
      },
    },
    cards: {
      refreshAmbientCards: () => {
        cardRefreshes += 1;
      },
    },
    presentation: {
      notifyListeners: () => notified.push(state._geoLoadDone),
    },
  };
  const queue = createGeometryQueue({
    state,
    services: {},
    parts,
    source: {},
  });
  return {
    state,
    parts,
    queue,
    records,
    visited,
    notified,
    styleRefreshes: () => styleRefreshes,
    cardRefreshes: () => cardRefreshes,
  };
}

test('start caps the initial phase and holds the remainder for streaming', () => {
  const { state, queue } = makeQueue({ recordCount: GEO_INITIAL_LOAD_CAP + 10 });
  queue.startGeometryLoadQueue();
  try {
    assert.equal(state._geoQueue.length, GEO_INITIAL_LOAD_CAP);
    assert.equal(state._geoRemainder.length, 10);
    assert.equal(state._geoLoadTotal, GEO_INITIAL_LOAD_CAP + 10);
    assert.equal(state._geoLoadDone, 0);
    assert.equal(state._geoLoading, true);
    assert.equal(state._geoStreaming, false);
    // Active camera first, then nearest-to-viewer.
    assert.equal(state._geoQueue[0].camera.id, 'cam-0');
    assert.equal(
      new Set(state._geoQueue.map((record) => record.camera.id)).size,
      GEO_INITIAL_LOAD_CAP,
      'initial phase holds distinct records',
    );
    assert.equal(
      state._geoQueue.some((record) =>
        state._geoRemainder.includes(record),
      ),
      false,
      'no record is in both phases',
    );
  } finally {
    queue.stopGeometryLoadQueue();
  }
});

test('a small catalog drains entirely in the initial phase', () => {
  const { state, queue } = makeQueue({ recordCount: 5 });
  queue.startGeometryLoadQueue();
  try {
    assert.equal(state._geoQueue.length, 5);
    assert.equal(state._geoRemainder.length, 0);
    assert.equal(state._geoLoadTotal, 5);
    assert.equal(state._geoLoading, true);
  } finally {
    queue.stopGeometryLoadQueue();
  }
});

test('drain settles ON after the initial phase, then streams the rest to full', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, queue, visited } = makeQueue({
    recordCount: GEO_INITIAL_LOAD_CAP + 10,
  });
  queue.startGeometryLoadQueue();

  // Drive the initial phase: GEO_INITIAL_LOAD_CAP / 4 batches at 120 ms
  // each. The layer must settle to ON at its end, with the stream still
  // running and loaded short of total. (The tick that settles the phase can
  // also fire the stream's first 0-delay batch, so done may already be a
  // few past the cap — the invariant is cap <= done < total.)
  for (let i = 0; i < 200 && state._geoLoading; i++) {
    t.mock.timers.tick(120);
  }
  assert.equal(state._geoLoading, false, 'initial phase clears loading (ON)');
  assert.equal(state._geoStreaming, true, 'remainder streams in background');
  assert.ok(state._geoLoadDone >= GEO_INITIAL_LOAD_CAP);
  assert.ok(state._geoLoadDone < state._geoLoadTotal);
  assert.equal(visited.length, state._geoLoadDone);

  // Drive the stream to completion: loaded reaches total, every record
  // visited exactly once, and the stream flag clears.
  for (let i = 0; i < 200 && state._geoStreaming; i++) {
    t.mock.timers.tick(120);
  }
  assert.equal(state._geoStreaming, false, 'stream clears at full drain');
  assert.equal(state._geoLoadDone, state._geoLoadTotal);
  assert.equal(state._geoLoadTotal, GEO_INITIAL_LOAD_CAP + 10);
  assert.equal(visited.length, GEO_INITIAL_LOAD_CAP + 10);
  assert.equal(new Set(visited).size, visited.length, 'no double visits');
});

test('stop ends both phases and drops the remainder', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, queue } = makeQueue({
    recordCount: GEO_INITIAL_LOAD_CAP + 10,
  });
  queue.startGeometryLoadQueue();
  for (let i = 0; i < 200 && state._geoLoading; i++) {
    t.mock.timers.tick(120);
  }
  assert.equal(state._geoStreaming, true, 'precondition: streaming');
  queue.stopGeometryLoadQueue();
  assert.equal(state._geoLoading, false);
  assert.equal(state._geoStreaming, false);
  assert.equal(state._geoQueue.length, 0);
  assert.equal(state._geoRemainder.length, 0);
  assert.equal(state._geoLoadTotal, 0);
  assert.equal(state._geoLoadDone, 0);
});

test('re-enqueue skips records still waiting in the stream remainder', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, queue, records } = makeQueue({
    recordCount: GEO_INITIAL_LOAD_CAP + 10,
  });
  queue.startGeometryLoadQueue();
  try {
    const remainderRecord = state._geoRemainder[0];
    const queueLengthBefore = state._geoQueue.length;
    queue.enqueueGeometryRefresh([remainderRecord, records[0]]);
    assert.equal(
      state._geoQueue.length,
      queueLengthBefore,
      'remainder record is not duplicated into the live queue',
    );
    assert.equal(
      state._geoQueue.includes(remainderRecord),
      false,
    );
  } finally {
    queue.stopGeometryLoadQueue();
  }
});
