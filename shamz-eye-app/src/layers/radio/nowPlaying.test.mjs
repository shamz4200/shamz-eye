import test from 'node:test';
import assert from 'node:assert/strict';
import { createNowPlaying } from './nowPlaying.js';
import { createState } from './state.js';

function station(id, name) {
  return {
    id,
    name,
    lat: 0,
    lon: 0,
    streamUrl: `https://stream.example.org/${id}.mp3`,
    homepage: null,
    tags: [],
    languages: [],
    state: '',
    country: '',
    countryCode: '',
    metadataTrust: 'untrusted-community',
    codec: 'MP3',
    bitrate: 128,
  };
}

function createHarness({ source }) {
  const state = createState({ services: {} });
  const emitted = [];
  const parts = {
    queries: {
      selectedStation: () =>
        state._selectedId ? state._stationById.get(state._selectedId) : null,
      visibleStations: () => [...state._stations],
    },
    presentation: {
      emitState: () => emitted.push(true),
    },
  };
  const nowPlaying = createNowPlaying({
    state,
    services: {},
    parts,
    source,
  });
  return { state, parts, nowPlaying, emitted };
}

test('radio now-playing resolves the selected station song from the server map', async () => {
  const first = station('00000000-0000-4000-8000-000000000001', 'One FM');
  const second = station('00000000-0000-4000-8000-000000000002', 'Two FM');
  const calls = [];
  const { state, nowPlaying } = createHarness({
    source: {
      async getNowPlaying(stations) {
        calls.push(stations.map((entry) => entry.streamUrl));
        return {
          songs: { [first.streamUrl]: 'Artist - Track One' },
          updatedAt: '2026-12-09T00:00:00.000Z',
          stale: false,
        };
      },
    },
  });
  state._enabled = true;
  state._stations = [first, second];
  state._stationById.set(first.id, first);
  state._stationById.set(second.id, second);
  state._selectedId = first.id;
  assert.equal(await nowPlaying.updateNowPlaying(), true);
  assert.equal(nowPlaying.selectedNowPlayingSong(), 'Artist - Track One');
  assert.equal(nowPlaying.nowPlayingSongFor(second), null);
  assert.equal(state._nowPlayingUpdatedAt, '2026-12-09T00:00:00.000Z');
  assert.equal(state._nowPlayingStale, false);
  // The selected station is requested first, then the visible list.
  assert.equal(calls[0][0], first.streamUrl);
  assert.deepEqual(calls[0].slice().sort(), [
    first.streamUrl,
    second.streamUrl,
  ]);
});

test('radio now-playing keeps the previous songs when the refresh fails', async () => {
  const first = station('00000000-0000-4000-8000-000000000001', 'One FM');
  let fail = false;
  const { state, nowPlaying } = createHarness({
    source: {
      async getNowPlaying() {
        if (fail) throw new Error('directory down');
        return {
          songs: { [first.streamUrl]: 'Artist - Track One' },
          updatedAt: '2026-12-09T00:00:00.000Z',
          stale: false,
        };
      },
    },
  });
  state._enabled = true;
  state._stations = [first];
  state._stationById.set(first.id, first);
  state._selectedId = first.id;
  assert.equal(await nowPlaying.updateNowPlaying(), true);
  fail = true;
  assert.equal(await nowPlaying.updateNowPlaying(), false);
  assert.equal(nowPlaying.selectedNowPlayingSong(), 'Artist - Track One');
});

test('radio now-playing does nothing while disabled or without stations', async () => {
  let calls = 0;
  const { state, nowPlaying } = createHarness({
    source: {
      async getNowPlaying() {
        calls += 1;
        return { songs: {}, updatedAt: null, stale: false };
      },
    },
  });
  assert.equal(await nowPlaying.updateNowPlaying(), false);
  state._enabled = true;
  assert.equal(await nowPlaying.updateNowPlaying(), false);
  assert.equal(calls, 0);
  nowPlaying.stopNowPlayingRefresh();
});
